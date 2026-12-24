// Runs a real agent on small fixture projects, and lets code grade the files that it leaves.
// `plan` and `report` never start a model. `live` spends quota and needs an explicit token cap.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { resolveCommit, snapshot, runnerIdentity } = require('./revisions');
const { withWorkspace } = require('./workspace');
const { agent, base, network, piEnv, skillFile } = require('./pi-host');
const { errorCategory } = require('./pi-monitor');
const { piProviders } = require('./contract');
const { piTotals } = require('./usage');
const { results, ensureResults, load } = require('./storage');

const defaultModel = 'anthropic/claude-opus-5-6';
const effort = 'high';
const timeoutMs = 900000;
const sessionCap = 2000000;
const constitution = 'skills/workflow-orchestrator/references/document-system-spec.md';

// Follows Pi's JSON events. Returns a reason to stop the session, or nothing.
function sessionMonitor({ model, allowance }) {
  const messages = [];
  const calls = [];
  let settled = false;
  function accept(event) {
    if (event.type === 'agent_settled') settled = event.aborted === false;
    if (event.type === 'tool_execution_start') calls.push(event.args);
    if (/^(auto_retry_start|compaction_start)$/.test(event.type)) return event.type;
    if (event.type !== 'message_end') return;
    const { message } = event;
    messages.push(message);
    if (message.role !== 'assistant') return;
    if (message.errorMessage || !['stop', 'toolUse'].includes(message.stopReason)) return `host-error: ${errorCategory(message.errorMessage)}`;
    if (`${message.provider}/${message.model}` !== model || (message.responseModel ?? message.model) !== message.model) return 'unexpected-model';
    if (message.thinkingLevel !== effort) return 'unexpected-effort';
    if (tokens() === null) return 'usage-unknown';
    if (tokens() >= allowance) return 'token-limit';
  }
  const assistant = () => messages.filter(message => message.role === 'assistant');
  const tokens = () => piTotals(assistant())?.totalTokens ?? null;
  return { accept, messages, calls, assistant, tokens, settled: () => settled };
}

const textOf = message => typeof message?.content === 'string' ? message.content :
  (message?.content ?? []).filter(part => part.type === 'text').map(part => part.text).join('\n');

// Pi knows these accounts only through their extension. A built-in provider needs its login and nothing else.
function accountArgs(model) {
  if (!piProviders.includes(model.split('/')[0])) return { mounts: [], flags: [] };
  const home = path.join(os.homedir(), '.pi/agent');
  return {
    mounts: ['--ro-bind', path.join(home, 'extensions/codex-accounts/index.ts'), '/opt/ext/index.ts',
      '--ro-bind', path.join(home, 'codex-accounts.json'), `${agent}/codex-accounts.json`],
    flags: ['--extension', '/opt/ext/index.ts'],
  };
}

function hostArgs(binary, dirs, plugin, model, request) {
  const account = accountArgs(model);
  const skills = plugin.files.map(file => /^skills\/([^/]+)\/SKILL\.md$/.exec(file.name)?.[1]).filter(Boolean);
  return [
    ...base(binary, dirs), '--bind', dirs.project, '/project', '--ro-bind', process.execPath, '/cli/node', ...network,
    '--ro-bind', path.join(os.homedir(), '.pi/agent/auth.json'), `${agent}/auth.json`, ...account.mounts,
    '--ro-bind', path.join(dirs.home, 'settings.json'), `${agent}/settings.json`,
    '--ro-bind', path.join(__dirname, 'pi-write-guard.js'), '/opt/tools.ts',
    '--', '/usr/bin/stdbuf', '-oL', '-eL', '/cli/pi', '--offline', '--no-session', '--no-extensions', '--extension', '/opt/tools.ts', ...account.flags,
    '--no-mcp', '--no-context-files', '--no-skills', ...skills.flatMap(name => ['--skill', skillFile(name)]),
    '--no-approve', '--no-prompt-templates', '--no-themes', '--tools', 'read,bash,edit,write',
    '--mode', 'json', '--print', '--model', model, '--thinking', effort, '--', request,
  ];
}

// The login is mounted read-only, so Pi cannot save a refreshed token. A refresh would break the user's own login.
function requireFreshLogin(provider) {
  const login = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.pi/agent/auth.json'), 'utf8'))[provider];
  if (!login) throw new Error(`Pi has no login for ${provider}`);
  if (login.type === 'oauth' && login.expires < Date.now() + timeoutMs + 600000) {
    throw new Error(`The ${provider} login expires too soon. Use Pi once to refresh it, and run again.`);
  }
}

function runPi(binary, dirs, plugin, plan, request, monitor, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/bwrap', hostArgs(binary, dirs, plugin, plan.model, request),
      { cwd: dirs.project, env: { ...piEnv, PATH: '/cli:/usr/bin' }, stdio: ['ignore', 'pipe', 'ignore'] });
    let issue = null;
    let pending = '';
    function stop(reason) {
      issue ??= reason;
      child.kill('SIGKILL');
    }
    const cancel = () => stop('cancelled');
    signal.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(() => stop('timeout'), timeoutMs);
    child.stdout.setEncoding('utf8').on('data', chunk => {
      const lines = (pending + chunk).split('\n');
      pending = lines.pop();
      for (const line of lines) {
        if (issue) return;
        try {
          const reason = monitor.accept(JSON.parse(line));
          if (reason) stop(reason);
        } catch { stop('malformed-stream'); }
      }
    });
    child.on('error', reject);
    child.on('close', code => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      resolve(issue ?? (code !== 0 ? 'abnormal-exit' : monitor.settled() ? null : 'incomplete'));
    });
  });
}

const passed = checks => Object.values(checks).every(list => list.length === 0);
const statusOf = run => run.issues.length ? 'unmeasured' : passed(run.checks) ? 'passed' : 'failed';

// `cases` holds the scenarios of one evaluation, with their requests, fixture projects and graders.
function evaluation({ name, title, cases }) {
  const { scenarios, project, prompt, grade, requiredReads, fixtureHash, skillOf, rulesOf, ruleFiles = () => [], setupWorkspace } = cases;
  const root = path.join(results, name);
  // A grader reads saved files only, so `report` can repeat it.
  const gradeRun = (id, dir) => grade(id, path.join(dir, 'project'), {
    reply: fs.readFileSync(path.join(dir, 'reply.md'), 'utf8'),
    messages: fs.readFileSync(path.join(dir, 'messages.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)),
  });

  function preparePlan({ revision = 'HEAD', scenario, model = defaultModel, 'max-tokens': cap }) {
    const ids = scenario ? [...new Set(scenario.split(','))] : Object.keys(scenarios);
    if (ids.some(id => !Object.hasOwn(scenarios, id))) throw new Error(`Scenarios: ${Object.keys(scenarios).join(', ')}`);
    if (!/^[\w.-]+\/[\w.-]+$/.test(model)) throw new Error('Expected --model provider/id');
    if (cap !== undefined && !/^[1-9]\d*$/.test(cap)) throw new Error('Expected --max-tokens as a positive integer');
    const plugin = snapshot(resolveCommit(revision));
    const plan = { schema: 1, workflow: name, benchmark: runnerIdentity(), revision, plugin: plugin.identity, host: 'pi', model, effort,
      scenarios: ids.map(id => ({ id, fixtureHash: fixtureHash(id) })), budgets: { tokens: cap ? Number(cap) : null, sessionCap, timeoutMs } };
    return { plan, plugin };
  }

  // Proof of reading is the text itself: every line of a file must have reached the agent, whichever tool it used.
  function evidence({ messages, calls }, plugin, files, id) {
    const seen = messages.filter(message => message.role === 'toolResult').map(textOf).join('\n');
    const delivered = text => text.split('\n').every(line => seen.includes(line.trim()));
    const source = name => plugin.files.find(file => file.name === name).bytes.toString('utf8');
    const skillBody = source(`skills/${skillOf(id)}/SKILL.md`).replace(/^---\n[\s\S]*?\n---\n/, '').trim();
    const user = textOf(messages.find(message => message.role === 'user'));
    const sections = source(constitution).split(/^(?=## )/m);
    const rules = rulesOf(id).map(heading => sections.find(section => section.startsWith(heading)));
    const issues = [];
    if (!user.includes(skillBody)) issues.push('skill-not-loaded');
    if (!rules.every(section => section && delivered(section)) || !ruleFiles(id).every(name => delivered(source(name)))) issues.push('rules-not-read');
    for (const name of requiredReads(id)) if (!delivered(files[name])) issues.push(`not-read: ${name}`);
    const names = plugin.files.map(file => file.name);
    const read = names.filter(name => /^skills\/.*\.md$/.test(name) && delivered(source(name)));
    const requests = JSON.stringify(calls);
    const ran = names.filter(name => /^skills\/.*\/scripts\/.*js$/.test(name) && requests.includes(path.basename(name)));
    return { issues, read, ran };
  }

  async function runScenario(id, { plan, plugin }, binary, allowance, signal, dir) {
    const files = project(id);
    const monitor = sessionMonitor({ model: plan.model, allowance });
    return withWorkspace(plugin, { files }, async dirs => {
      setupWorkspace?.(id, dirs.project);
      fs.writeFileSync(path.join(dirs.home, 'settings.json'), JSON.stringify({ retry: { enabled: false }, compaction: { enabled: false } }));
      const began = performance.now();
      const issue = await runPi(binary, dirs, plugin, plan, prompt(id), monitor, signal);
      const seconds = Math.round((performance.now() - began) / 1000);
      const { issues, read, ran } = evidence(monitor, plugin, files, id);
      fs.cpSync(dirs.project, path.join(dir, id, 'project'), { recursive: true });
      fs.writeFileSync(path.join(dir, id, 'reply.md'), `${textOf(monitor.assistant().at(-1))}\n`);
      fs.writeFileSync(path.join(dir, id, 'messages.jsonl'), monitor.messages.map(message => JSON.stringify(message) + '\n').join(''));
      return { id, issues: issue ? [issue] : issues, checks: gradeRun(id, path.join(dir, id)), read, ran,
        seconds, turns: monitor.assistant().length, tokens: monitor.tokens() };
    });
  }

  function render({ plan, runs }) {
    const lines = [`# ${title}: ${plan.revision} (${plan.plugin.commit.slice(0, 7)})`, '',
      `Pi / ${plan.model} / ${plan.effort}.`, '', '| Scenario | Result | Failed checks or issues | Tokens | Turns | Seconds |', '|---|---|---|---:|---:|---:|'];
    const failures = run => Object.entries(run.checks).filter(([, problems]) => problems.length);
    for (const { id } of plan.scenarios) {
      const run = runs.find(entry => entry.id === id);
      if (!run) { lines.push(`| ${id} | not started | - | - | - | - |`); continue; }
      const reasons = run.issues.length ? run.issues : failures(run).map(([name]) => name);
      lines.push(`| ${id} | ${statusOf(run)} | ${reasons.join(', ') || '-'} | ${run.tokens ?? '?'} | ${run.turns} | ${run.seconds} |`);
    }
    for (const run of runs) {
      lines.push('', `## ${run.id}`, '');
      for (const [name, problems] of failures(run)) lines.push(...problems.map(problem => `- ${name}: ${problem.replaceAll('\n', ' ')}`));
      lines.push(`- Skill files read: ${run.read.join(', ') || 'none'}. Scripts named: ${run.ran.join(', ') || 'none'}.`,
        ...scenarios[run.id].review.map(item => `- [ ] For a person, in ${run.id}/reply.md: ${item}`));
    }
    return lines.join('\n') + '\n';
  }

  async function live(options) {
    const { pi: binary } = options;
    if (!binary || !path.isAbsolute(binary) || path.basename(binary) !== 'pi' || !fs.lstatSync(binary).isFile()) {
      throw new Error('Pass --pi with the absolute path of the native Pi binary');
    }
    if (!options['max-tokens']) throw new Error('A live run needs --max-tokens');
    const prepared = preparePlan(options);
    const { plan } = prepared;
    ensureResults();
    const id = randomUUID();
    const dir = path.join(ensureResults(root), id);
    fs.mkdirSync(dir, { mode: 0o700 });
    const controller = new AbortController();
    process.once('SIGINT', () => controller.abort());
    const runs = [];
    let left = plan.budgets.tokens;
    // An unmeasured session, such as a rate limit, stops the rest. Nothing is retried.
    for (const scenario of plan.scenarios) {
      if (left <= 0 || runs.some(run => run.issues.length)) break;
      requireFreshLogin(plan.model.split('/')[0]);
      console.error(`${scenario.id}: started`);
      const run = await runScenario(scenario.id, prepared, binary, Math.min(left, sessionCap), controller.signal, dir);
      runs.push(run);
      left -= run.tokens ?? left;
      console.error(`${run.id}: ${statusOf(run)}, ${run.tokens ?? '?'} tokens, ${run.seconds} s`);
      fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify({ plan, runs }, null, 2) + '\n');
      fs.writeFileSync(path.join(dir, 'summary.md'), render({ plan, runs }));
    }
    if (runs.length < plan.scenarios.length || runs.some(run => statusOf(run) !== 'passed')) process.exitCode = 1;
    return `${render({ plan, runs })}\nSaved in ${path.relative(process.cwd(), dir)}\n`;
  }

  // Grades the saved files again, so a corrected grader needs no new session.
  function report(id) {
    const { plan, runs } = load(id, root);
    if (plan.scenarios.some(entry => entry.fixtureHash !== fixtureHash(entry.id))) {
      throw new Error('A fixture changed after this run. Read the summary.md of the run instead.');
    }
    return render({ plan, runs: runs.map(run => ({ ...run, checks: gradeRun(run.id, path.join(root, id, run.id)) })) });
  }

  function preview({ plan }) {
    return [`Revision: ${plan.revision} (${plan.plugin.commit})`, `Pi / ${plan.model} / ${plan.effort}`,
      `Sessions: ${plan.scenarios.length}, one per scenario. No model was started.`, '',
      ...plan.scenarios.map(({ id }) => `${id}: ${prompt(id)}`), ''].join('\n');
  }

  async function main([command, ...args]) {
    if (command === 'report' && args.length === 1) return report(args[0]);
    const names = ['revision', 'scenario', 'model', 'max-tokens', ...(command === 'live' ? ['pi'] : [])];
    if (!['plan', 'live'].includes(command)) throw new Error(`Usage: ${name}.js plan|live [options] | ${name}.js report ID`);
    const { values } = parseArgs({ args, options: Object.fromEntries(names.map(name => [name, { type: 'string' }])) });
    return command === 'plan' ? preview(preparePlan(values)) : live(values);
  }

  function run() {
    main(process.argv.slice(2)).then(text => process.stdout.write(text)).catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
  }

  return { preparePlan, evidence, render, run };
}

module.exports = { evaluation, sessionMonitor, hostArgs, passed, statusOf, textOf };
