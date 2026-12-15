#!/usr/bin/env node

// Rule gate: run the behavior cases that a rule change can affect, on two local revisions, interleaved.
// `plan` never starts a model. `live` spends quota and needs an explicit token cap.

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { setImmediate } = require('node:timers/promises');
const { resolveCommit, snapshot, digest, runnerIdentity } = require('./revisions');
const { schedule, piProviders } = require('./contract');
const { withWorkspace, prepare } = require('./workspace');
const { execute } = require('./adapter');
const { elapsed, observeHost } = require('./timing');
const { tokenBudget } = require('./budget');
const { normalizeUsage, measuredTotal, gateWorkflow } = require('./usage');
const { median } = require('./accounting');
const { gateCases, loadCase, readablePaths, gradeReply, graderHash } = require('./rule-cases');
const { gradeDelivery, deliveryHash } = require('./delivery');
const { piInvoke, piGateArgs, piEnv, piBaselineTasks } = require('./pi-host');
const { model, monitorPi } = require('./pi-monitor');
const { probePi } = require('./pi-probe');
const { model: claudeModel, env: claudeEnv, claudeArgs, claudeInvoke, claudeScope } = require('./claude-host');
const { monitorClaude } = require('./claude-monitor');
const { results, resultId } = require('./storage');

// Gate results stay outside the folder that the single-use calibration ledger audits.
const gates = path.join(results, 'gates');
const sessionCap = 200000;
const timeoutMs = 300000;
const arms = ['baseline', 'candidate'];
// The four benchmark cases measure cost and turns. They are easy, so they run only when named with --case.
const standardCases = Object.freeze(Object.fromEntries(piBaselineTasks.map(task => [task.id, task])));

function loadTask(id, host) {
  if (Object.hasOwn(standardCases, id)) {
    const task = standardCases[id];
    const grade = (project, reply, timing, invoked) => {
      const result = gradeDelivery(task, project, reply, timing);
      const fired = invoked === task.skill;
      return { ...result, pass: result.pass && fired, checks: { ...result.checks, 'skill-fired': fired } };
    };
    return { ...task, grade, graderHash: deliveryHash };
  }
  const task = host === 'claude' ? loadCase(id, claudeInvoke, undefined,
    `${claudeScope} Available paths: ${claudePaths(id).join(', ')}.`) : loadCase(id, piInvoke);
  return { ...task, grade: (_, reply, __, invoked) => gradeReply(task, reply, invoked), graderHash: graderHash(task) };
}

function claudePaths(id) {
  return readablePaths(gateCases[id].skill, id).map(file => `/plugin/${file}`);
}

function changedFiles(first, second) {
  const index = plugin => new Map(plugin.files.map(file => [file.name, digest(file.bytes)]));
  const before = index(first);
  const after = index(second);
  return [...new Set([...before.keys(), ...after.keys()])].filter(name => before.get(name) !== after.get(name)).sort();
}

function selectCases(changed, requested) {
  if (requested?.length) {
    const unknown = requested.filter(id => !Object.hasOwn(gateCases, id) && !Object.hasOwn(standardCases, id));
    if (unknown.length) throw new Error(`Unknown gate case: ${unknown.join(', ')}`);
    return [...new Set(requested)];
  }
  return Object.keys(gateCases).filter(id => readablePaths(gateCases[id].skill, id).some(file => changed.includes(file)));
}

function gatePlan({ baseline, candidate, revision, host = 'pi', cases, repetitions = revision ? 1 : 3,
  maxTokens = null, provider = host === 'pi' ? 'codexJ' : 'claude', label = null }) {
  const single = Boolean(revision);
  if (!['pi', 'claude'].includes(host) || (host === 'claude' && (!single || provider !== 'claude'))) {
    throw new Error('Claude requires --revision and no Pi provider');
  }
  if (single && (baseline || candidate || repetitions !== 1)) throw new Error('Use --revision alone for one run per case');
  if (host === 'pi' && !piProviders.includes(provider)) throw new Error('Unknown Pi provider');
  if (!Number.isSafeInteger(repetitions) || repetitions < 1 || repetitions > 10) throw new Error('Repetitions must be 1..10');
  if (maxTokens !== null && (!Number.isSafeInteger(maxTokens) || maxTokens < 1)) throw new Error('Invalid token cap');
  const first = resolveCommit(revision ?? baseline);
  const plugins = { baseline: snapshot(first) };
  if (!single) {
    const second = resolveCommit(candidate);
    plugins.candidate = first === second ? plugins.baseline : snapshot(second);
  }
  const changed = single ? [] : changedFiles(plugins.baseline, plugins.candidate);
  const ids = single && !cases?.length ? Object.keys(gateCases) : selectCases(changed, cases);
  if (single && ids.some(id => !Object.hasOwn(gateCases, id))) throw new Error('Only structured cases support --revision');
  const tasks = ids.map(id => loadTask(id, host));
  const sessions = tasks.length * repetitions * Object.keys(plugins).length;
  const plan = {
    schema: 1, dataset: 'preview', workflow: gateWorkflow, label, benchmark: runnerIdentity(),
    refs: single ? { baseline: revision } : { baseline, candidate },
    arms: Object.fromEntries(Object.entries(plugins).map(([arm, plugin]) => [arm, plugin.identity])),
    comparison: single ? 'baseline' : plugins.baseline.identity.hash === plugins.candidate.identity.hash ? 'A/A' : 'A/B',
    changed, hosts: [host], provider, models: { [host]: host === 'pi' ? model : claudeModel }, effort: 'high',
    cases: tasks.map(task => ({ id: task.id, skill: task.skill, tools: task.tools, promptHash: digest(task.prompt),
      fixtureHash: task.fixtureHash ?? digest(JSON.stringify(task.files)), graderHash: task.graderHash })),
    repetitions, sessions, priceTable: null,
    budgets: { sessions, tokensPerHost: maxTokens, tokensPerAttempt: maxTokens && Math.min(sessionCap, maxTokens),
      timeoutMs: host === 'claude' ? 180000 : timeoutMs },
  };
  return { plan, plugins, tasks };
}

async function attempt(run, task, plugin, createHost, signal, limitMs, onReply) {
  const setupStart = performance.now();
  // Claude's built-in Read is not Pi's scoped review_read. Limit the mounted plugin itself.
  if (run.host === 'claude') {
    const allowed = new Set(['.claude-plugin/plugin.json', ...readablePaths(task.skill, task.id)]);
    plugin = { ...plugin, files: plugin.files.filter(file => allowed.has(file.name)) };
  }
  return withWorkspace(plugin, task, async dirs => {
    let spec;
    let host;
    try {
      if (run.host === 'claude') fs.mkdirSync(path.join(dirs.source, 'commands'));
      spec = prepare(run, task, dirs);
      host = createHost(run, dirs, spec);
    } catch {
      return {
        ...run, hostVersion: null, observedModel: null, loaded: null, invoked: null, childUsage: null, messages: null,
        usage: normalizeUsage(run.host, null, run.requestedModel, {}), issues: ['setup-error'], grade: null,
        timing: { setupMs: elapsed(setupStart, performance.now()), hostMs: null }, status: 'infrastructure',
      };
    }
    const { start, now = () => performance.now() } = host;
    const setupMs = elapsed(setupStart, performance.now());
    const observer = observeHost(now);
    const { metrics, reply } = await execute(run, spec, {
      start, now, monitor: host.monitor, observe: observer.observe, answers: {}, timeoutMs: limitMs, signal,
    });
    const timing = { ...observer.finish(), setupMs };
    onReply?.(run, reply);
    let grade = null;
    if (!metrics.issues.length) {
      try {
        grade = task.grade(dirs.project, reply, timing, metrics.calibration?.invokedSkill);
      } catch {
        metrics.issues.push('grader-error');
      }
    }
    const status = !grade ? 'infrastructure' : grade.reviewRequired ? 'review-required' : grade.pass ? 'passed' : 'task-failed';
    return { ...run, ...metrics, timing, grade, status };
  });
}

// A wrong answer is what the gate measures, so the schedule continues. An unmeasurable session stops it.
// `onReply` sees each reply for a terminal-only diagnosis. The saved results never hold it.
async function runGate({ plan, plugins, tasks }, createHost, record, signal, onReply) {
  const attempts = [];
  const budget = tokenBudget(plan);
  let stopReason = null;
  for (const run of schedule(plan)) {
    await setImmediate();
    if (signal?.aborted) { stopReason = 'cancelled'; break; }
    run.budget = budget.allocate(run.host);
    record?.('started', run);
    const task = tasks.find(entry => entry.id === run.task);
    const result = await attempt(run, task, plugins[run.arm], createHost, signal, plan.budgets.timeoutMs, onReply);
    attempts.push(result);
    const budgetStop = budget.settle(result, attempts.length < plan.sessions);
    record?.('finished', result);
    stopReason = result.issues.length ? 'infrastructure' : budgetStop;
    if (stopReason) break;
  }
  return { plan, attempts, stopReason };
}

function summarize({ plan, attempts }) {
  return plan.cases.map(({ id }) => {
    const row = { id };
    for (const arm of arms) {
      const runs = attempts.filter(run => run.task === id && run.arm === arm);
      const graded = runs.filter(run => run.grade && !run.grade.reviewRequired);
      const graders = {};
      for (const run of runs) {
        for (const [name, ok] of Object.entries(run.grade?.checks ?? {})) graders[name] = (graders[name] ?? 0) + (ok === true ? 1 : 0);
      }
      const reads = {};
      for (const run of runs) {
        for (const file of new Set(run.calibration?.reads ?? [])) reads[file] = (reads[file] ?? 0) + 1;
      }
      const tokens = runs.map(measuredTotal);
      row[arm] = {
        attempts: runs.length, graded: graded.length, passes: graded.filter(run => run.grade.pass).length, graders, reads,
        expanded: runs.filter(run => run.calibration?.skillExpanded).length,
        medianTokens: tokens.includes(null) ? null : median(tokens),
        medianMs: median(runs.map(run => run.timing.hostMs).filter(Number.isFinite)),
        medianTurns: median(runs.map(run => run.messages).filter(Number.isFinite)),
      };
    }
    const complete = arms.every(arm => row[arm].graded === plan.repetitions);
    row.delta = complete ? row.candidate.passes - row.baseline.passes : null;
    row.verdict = !complete ? 'incomplete' : row.delta < 0 ? 'candidate-worse' : row.delta > 0 ? 'candidate-better' : 'same';
    return row;
  });
}

function renderSingle({ plan, attempts, stopReason }) {
  const [host] = plan.hosts;
  const lines = [`# Structured eval: ${plan.refs.baseline}`, '',
    `${host} / ${plan.provider} / ${plan.models[host]} / ${plan.effort} requested. ` +
      `Attempts: ${attempts.length} of ${plan.sessions}. Stop reason: ${stopReason ?? 'none'}.`, '',
    '| Case | Status | Failed checks or issues | Tokens | Host s |', '|---|---|---|---:|---:|'];
  for (const { id } of plan.cases) {
    const run = attempts.find(entry => entry.task === id);
    if (!run) { lines.push(`| ${id} | not-started | - | - | - |`); continue; }
    const failed = Object.keys(run.grade?.checks ?? {}).filter(key => !run.grade.checks[key]);
    const hint = run.calibration?.hostError?.category ?? run.calibration?.retry?.category ?? run.calibration?.apiError;
    const issues = [...failed, ...run.issues, ...(hint ? [hint] : [])].join(', ') || '-';
    const seconds = run.timing.hostMs === null ? '?' : (run.timing.hostMs / 1000).toFixed(1);
    lines.push(`| ${id} | ${run.status} | ${issues} | ${measuredTotal(run) ?? '?'} | ${seconds} |`);
  }
  return lines.join('\n') + '\n';
}

function render(data) {
  const { plan, attempts, stopReason } = data;
  if (plan.comparison === 'baseline') return renderSingle(data);
  const lines = [
    `# Rule gate: ${plan.refs.baseline} → ${plan.refs.candidate} (${plan.comparison})`, '',
    `Pi ${plan.provider} / ${plan.models.pi} / ${plan.effort}. ${plan.repetitions} repetitions per arm. ` +
      `Attempts: ${attempts.length} of ${plan.sessions}. Stop reason: ${stopReason ?? 'none'}.`, '',
    'A case passes when every deciding grader matches. In older reports, citations and probes are diagnostics only.', '',
    '| Case | Baseline passes | Candidate passes | Delta | Verdict | Median tokens (B / C) | Median turns (B / C) | ' +
      'Median host s (B / C) |',
    '|---|---:|---:|---:|---|---|---|---|',
  ];
  const seconds = ms => ms === null ? '?' : (ms / 1000).toFixed(1);
  const rows = summarize(data);
  for (const row of rows) {
    const { baseline: b, candidate: c } = row;
    lines.push(`| ${row.id} | ${b.passes}/${b.graded} | ${c.passes}/${c.graded} | ${row.delta ?? '?'} | ${row.verdict} | ` +
      `${b.medianTokens ?? '?'} / ${c.medianTokens ?? '?'} | ${b.medianTurns ?? '?'} / ${c.medianTurns ?? '?'} | ` +
      `${seconds(b.medianMs)} / ${seconds(c.medianMs)} |`);
  }
  lines.push('', '## Graders (matches per arm)', '', '| Case | Grader | Baseline | Candidate |', '|---|---|---:|---:|');
  for (const row of rows) {
    for (const name of new Set([...Object.keys(row.baseline.graders), ...Object.keys(row.candidate.graders)])) {
      lines.push(`| ${row.id} | ${name} | ${row.baseline.graders[name] ?? 0} | ${row.candidate.graders[name] ?? 0} |`);
    }
  }
  const short = file => file.replace(/^\/(?:plugin\/skills|project)\//, '');
  if (rows.some(row => arms.some(arm => Object.keys(row[arm].reads).length))) {
    lines.push('', '## Files read (runs per arm)', '', 'A skill that Pi expanded into the prompt needs no read of its own `SKILL.md`.', '',
      '| Case | File | Baseline | Candidate |', '|---|---|---:|---:|');
    for (const row of rows) {
      lines.push(`| ${row.id} | skill expanded in prompt | ${row.baseline.expanded} | ${row.candidate.expanded} |`);
      for (const file of new Set([...Object.keys(row.baseline.reads), ...Object.keys(row.candidate.reads)])) {
        lines.push(`| ${row.id} | ${short(file)} | ${row.baseline.reads[file] ?? 0} | ${row.candidate.reads[file] ?? 0} |`);
      }
    }
  }
  const issues = [...new Set(attempts.flatMap(run => run.issues))];
  if (issues.length) lines.push('', `Issues: ${issues.join(', ')}.`);
  const failure = attempts.at(-1)?.calibration?.hostError;
  if (failure) lines.push('', `Pi error: ${failure.source} / ${failure.category} (diagnostic hint only).`);
  lines.push('', `${plan.repetitions} repetitions per arm show a rough signal, not a proven effect. ` +
    'Read any candidate-worse case before release.', '');
  return lines.join('\n');
}

// One plan runs once. Running the same comparison again needs a new label, so a retry is always a decision.
function claim(plan, root = gates) {
  fs.mkdirSync(root, { recursive: true });
  const key = digest(JSON.stringify([plan.arms, plan.cases, plan.repetitions, plan.budgets, plan.provider, plan.label])).slice(0, 16);
  const file = path.join(root, `.gate-${key}.claim`);
  try {
    fs.writeFileSync(file, JSON.stringify({ refs: plan.refs, label: plan.label, budgets: plan.budgets }) + '\n', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('This gate already ran. Pass a new --label to run it again.');
    throw error;
  }
  return (event, run) => fs.appendFileSync(file,
    JSON.stringify({ event, id: run.id, total: event === 'finished' ? measuredTotal(run) : null }) + '\n');
}

function save(data, root = gates) {
  fs.mkdirSync(root, { recursive: true });
  const id = randomUUID();
  const dir = path.join(root, id);
  fs.mkdirSync(dir, { mode: 0o700 });
  fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  fs.writeFileSync(path.join(dir, 'summary.md'), render(data), { flag: 'wx' });
  return id;
}

function load(id, root = gates) {
  if (!resultId.test(id)) throw new Error('Expected a gate ID');
  return JSON.parse(fs.readFileSync(path.join(root, id, 'results.json'), 'utf8'));
}

// The only networked process boundary of the gate.
async function live(binary, options) {
  if (options.showReplies && !process.stderr.isTTY) throw new Error('--show-replies requires a terminal on stderr');
  const host = options.host ?? 'pi';
  if (!path.isAbsolute(binary) || path.basename(binary) !== host) throw new Error('Pass the absolute path of the selected binary');
  if (options.maxTokens === null) throw new Error('A live gate needs --max-tokens');
  const prepared = gatePlan(options);
  if (!prepared.tasks.length) return 'No gate case reads the changed plugin files. Nothing to run.\n';
  prepared.plan.dataset = 'live';
  const { provider } = prepared.plan;
  const skills = [...new Set(prepared.tasks.map(task => task.skill.replace(/^aipilot:/, '')))];
  let hostVersion;
  if (host === 'pi') {
    for (const plugin of new Set(Object.values(prepared.plugins))) {
      const probe = await probePi(binary, plugin, undefined, { provider, skills });
      if (probe.status !== 'selection-confirmed') throw new Error(`Pi preflight failed: ${probe.status}`);
      hostVersion = probe.hostVersion;
    }
  }
  const record = claim(prepared.plan);
  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());
  function createHost(run, dirs, spec) {
    const pi = run.host === 'pi';
    if (!pi && (spec.tools.join() !== 'read' || run.skill !== `aipilot:${gateCases[run.task].skill}`)) {
      throw new Error('Invalid Claude gate scope');
    }
    const args = pi ? piGateArgs(binary, dirs, spec, false, provider) : claudeArgs(binary, dirs, run.skill, false, true);
    const monitor = pi ? monitorPi(run, spec.requested, run.budget.allowance, spec.skillBody,
      { provider, skillPath: spec.skillPath, scope: spec.scope, recordReads: true }) :
      monitorClaude(run, spec.requested, run.budget.allowance, claudePaths(run.task));
    if (pi) monitor.evidence.hostVersion = hostVersion;
    function start(_, io) {
      return new Promise((resolve, reject) => {
        const child = spawn('/usr/bin/bwrap', args, { cwd: dirs.project, env: pi ? piEnv : claudeEnv,
          stdio: [pi ? 'ignore' : 'pipe', 'pipe', 'ignore'] });
        const kill = () => child.kill('SIGKILL');
        io.signal.addEventListener('abort', kill, { once: true });
        child.stdout.on('data', io.write).on('error', kill);
        child.stdin?.on('error', kill);
        child.on('error', reject);
        child.on('close', exitCode => {
          io.signal.removeEventListener('abort', kill);
          resolve({ exitCode });
        });
        child.stdin?.end(spec.prompt);
      });
    }
    return { start, monitor };
  }
  const show = options.showReplies ? (run, reply) => process.stderr.write(
    `\n===== reply: ${run.task} / ${run.arm} / repetition ${run.repetition} (not saved) =====\n${reply ?? '(no reply)'}\n`) : undefined;
  const data = await runGate(prepared, createHost, record, controller.signal, show);
  const id = save(data);
  return `${render(data)}\nSaved as gate ${id}. Reprint it with: node benchmarks/gate.js report ${id}\n`;
}

function parse(args) {
  const options = { cases: [], maxTokens: null, label: null, showReplies: false };
  const [command, ...rest] = args;
  for (let i = 0; i < rest.length; i++) {
    const [flag, value] = [rest[i], rest[i + 1]];
    if (!flag.startsWith('--')) { options.positional = flag; continue; }
    if (flag === '--show-replies') { options.showReplies = true; continue; }
    if (value === undefined) throw new Error(`${flag} needs a value`);
    i++;
    if (flag === '--revision') options.revision = value;
    else if (flag === '--host') options.host = value;
    else if (flag === '--claude') options.claude = value;
    else if (flag === '--baseline') options.baseline = value;
    else if (flag === '--candidate') options.candidate = value;
    else if (flag === '--case') options.cases = value.split(',').filter(Boolean);
    else if (flag === '--repetitions') options.repetitions = Number(value);
    else if (flag === '--max-tokens') options.maxTokens = Number(value);
    else if (flag === '--provider') options.provider = value;
    else if (flag === '--label') options.label = value;
    else if (flag === '--pi') options.pi = value;
    else throw new Error(`Unknown option ${flag}`);
  }
  return { command, options };
}

function preview({ plan, tasks }) {
  if (plan.comparison === 'baseline') {
    const [host] = plan.hosts;
    return `Revision: ${plan.refs.baseline} (${host} / ${plan.provider} / ${plan.models[host]} / high)\n` +
      `Selected cases: ${tasks.map(task => task.id).join(', ')}\nSessions: ${plan.sessions}. No model was started.\n`;
  }
  const lines = [
    `Comparison: ${plan.refs.baseline} → ${plan.refs.candidate} (${plan.comparison})`,
    `Changed plugin files: ${plan.changed.length ? plan.changed.join(', ') : 'none'}`,
    `Selected cases: ${tasks.length ? tasks.map(task => task.id).join(', ') : 'none'}`,
    `Sessions: ${plan.sessions} (Pi ${plan.provider} / ${plan.models.pi} / high, ${plan.repetitions} per arm)`,
    'No model was started. A live run needs: node benchmarks/gate.js live --pi /absolute/path/to/pi ' +
      `--baseline ${plan.refs.baseline} --candidate ${plan.refs.candidate} --max-tokens N`,
  ];
  return lines.join('\n') + '\n';
}

async function main(args) {
  const { command, options } = parse(args);
  if (command === 'report' && options.positional) return render(load(options.positional));
  if (!options.revision && (!options.baseline || !options.candidate)) throw new Error('Pass --revision or --baseline and --candidate');
  if (options.host === 'claude' ? options.pi : options.claude) throw new Error('Binary does not match selected host');
  if (command === 'plan') return preview(gatePlan(options));
  if (command === 'live') return live(options.claude ?? options.pi ?? '', options);
  throw new Error('Usage: gate.js plan|live (--revision REF [--host pi|claude] | --baseline REF --candidate REF) [options] | gate.js report ID');
}

module.exports = { changedFiles, selectCases, gatePlan, attempt, runGate, summarize, render, claim, save, load, parse };

if (require.main === module) {
  main(process.argv.slice(2)).then(output => process.stdout.write(output)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
