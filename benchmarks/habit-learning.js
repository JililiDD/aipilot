#!/usr/bin/env node

// Habit-learning evaluation: a real Pi runs /aipilot-habits learn on synthetic sessions and a synthetic habit store,
// and code grades the store it leaves. `plan` and `report` never start a model. `live` spends quota.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { createInterface } = require('node:readline');
const { resolveCommit, snapshot, runnerIdentity } = require('./revisions');
const { withWorkspace } = require('./workspace');
const { agent, base, network, piEnv } = require('./pi-host');
const { errorCategory } = require('./pi-monitor');
const { results, ensureResults, load } = require('./storage');
const { cases, caseById, fixtureHash } = require('./habit-learning-cases');
const { grade } = require('./habit-learning-grader');

const root = path.join(results, 'habit-learning');
const defaultModel = 'anthropic/claude-sonnet-5-6';
const effort = 'high';
// extensions/lib/habits.ts asks for this effort. The evaluation overrides it, and each record shows both.
const productEffort = 'low';
const timeoutMs = 420000;
// One batch of new messages: the extraction, then the review of added habits.
const maxCalls = 2;
const usageKeys = ['input', 'cacheRead', 'cacheWrite', 'output', 'totalTokens'];

function preparePlan({ revision = 'HEAD', case: only, model = defaultModel, 'max-tokens': cap } = {}) {
  const ids = only ? [...new Set(only.split(','))] : cases.map(entry => entry.id);
  ids.forEach(caseById);
  if (!/^[\w.-]+\/[\w.-]+$/.test(model)) throw new Error('Expected --model provider/id');
  if (cap !== undefined && !/^[1-9]\d*$/.test(cap)) throw new Error('Expected --max-tokens as a positive integer');
  const plugin = snapshot(resolveCommit(revision), undefined, ['extensions', 'skills']);
  const plan = { schema: 1, workflow: 'habit-learning', benchmark: runnerIdentity(), revision, plugin: plugin.identity,
    host: 'pi', path: '/aipilot-habits learn in Pi RPC mode', model, effort, productEffort,
    cases: ids.map(id => ({ id, range: caseById(id).input.range, fixtureHash: fixtureHash(id) })),
    budgets: { tokens: cap ? Number(cap) : null, maxCallsPerCase: maxCalls, caseTimeoutMs: timeoutMs } };
  return { plan, plugin };
}

const command = range => `/aipilot-habits learn${range === 'all' ? ' all' : ''}`;

// The disposable home of one case: only the case input. Pi keeps one session folder for each project.
function homeFiles({ habits, learnedUntil, messages }) {
  const files = {
    '.aipilot/habits.json': JSON.stringify({ mode: 'manual', learnedUntil, habits }, null, 2),
    '.pi/agent/settings.json': JSON.stringify({ retry: { enabled: false }, compaction: { enabled: false } }),
  };
  for (const project of new Set(messages.map(message => message.project))) {
    const own = messages.filter(message => message.project === project);
    const entries = [
      { type: 'session', version: 3, id: randomUUID(), timestamp: own[0].time, cwd: `/synthetic/${project}` },
      ...own.map((message, index) => ({ type: 'message', id: `m${index}`, parentId: index ? `m${index - 1}` : null,
        timestamp: message.time, message: { role: 'user', content: [{ type: 'text', text: message.text }] } })),
    ];
    files[`.pi/agent/sessions/--synthetic-${project}--/session.jsonl`] = entries.map(entry => `${JSON.stringify(entry)}\n`).join('');
  }
  return files;
}

// Follows Pi's RPC events. `answer` goes back to Pi. `done` ends the session.
function driver(range) {
  const notices = [];
  let failed = null;
  function accept(event) {
    if (event.type === 'extension_error') return { done: true, issue: 'extension-error' };
    if (event.type === 'response' && event.success === false) return { done: true, issue: 'command-failed' };
    if (event.type !== 'extension_ui_request') return {};
    if (event.method === 'select') {
      const value = range === 'new' && event.options.find(option => option.startsWith('New messages since last time'));
      return value ? { answer: { type: 'extension_ui_response', id: event.id, value } } : { done: true, issue: 'unexpected-question' };
    }
    if (event.method !== 'notify') return {};
    notices.push({ type: event.notifyType ?? 'info', message: event.message });
    if (event.notifyType === 'error') failed = event.message;
    else if (event.message === 'Another session is already learning.') return { done: true, issue: 'locked' };
    else if (!event.message.startsWith('AIPilot habits:\n')) return {};
    return { done: true };
  }
  return { accept, notices, failed: () => failed };
}

const usageKnown = usage => usageKeys.every(key => Number.isSafeInteger(usage?.[key]) && usage[key] >= 0) && usage.totalTokens > 0;

// The learner must have seen exactly the case's messages, split into processed ones and new ones.
function delivered(prompt, { range, learnedUntil, messages }) {
  const [, rest = ''] = prompt.split('\nEARLIER MESSAGES, already processed\n');
  const [earlier, fresh = ''] = rest.split('\nNEW MESSAGES, oldest first\n');
  const line = message => `[${message.time.slice(0, 16)} ${message.project}] ${message.text}`;
  const isNew = message => range === 'all' || message.time > learnedUntil;
  const block = list => list.map(line).join('\n') || 'none';
  return earlier.trim() === block(messages.filter(message => !isNew(message))) && fresh.trim() === block(messages.filter(isNew));
}

// Reasons that make a session no measurement of the learner. A reply that the learner cannot parse is not one of them.
function callIssues(calls, input, model) {
  const issues = new Set();
  if (!calls.length) issues.add('no-model-call');
  for (const call of calls) {
    const sent = [call.payload, ...(call.wire ?? []).map(attempt => attempt.request)];
    const [, id] = model.split('/');
    if (call.issue) issues.add(call.issue);
    else if (call.wire?.some(attempt => attempt.status === 429)) issues.add('provider-error: rate-limit');
    else if (call.stopReason === 'length') issues.add('reply-truncated');
    else if (call.stopReason !== 'stop') issues.add(`provider-error: ${errorCategory(call.errorMessage)}`);
    else if (`${call.provider}/${call.model}` !== model || (call.responseModel && !new RegExp(`^${id}(-\\d{8})?$`).test(call.responseModel))) {
      issues.add('unexpected-model');
    } else if (!call.wire.length || sent.some(request => !request)) issues.add('effort-unverified');
    else if (sent.some(request => request.model !== id)) issues.add('unexpected-model');
    else if (sent.some(request => request.effort !== effort)) issues.add('unexpected-effort');
    else if (call.wire.length > 1) issues.add('provider-retry');
    else if (!usageKnown(call.usage)) issues.add('usage-unknown');
  }
  if (calls.length && !calls[0].issue && !delivered(calls[0].prompt, input)) issues.add('input-not-delivered');
  return [...issues];
}

// What each stage did: the extraction proposes changes, the review drops product requirements.
function stages(calls, parseChanges) {
  const json = text => JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  try {
    const [extraction, review] = calls;
    const proposed = parseChanges(extraction.reply);
    return { proposed, reviewRan: !!review, dropped: review ? json(review.reply).requirements : [] };
  } catch {
    return { proposed: null, reviewRan: calls.length > 1, dropped: null };
  }
}

const totalUsage = calls => calls.length && calls.every(call => usageKnown(call.usage))
  ? Object.fromEntries(usageKeys.map(key => [key, calls.reduce((sum, call) => sum + call.usage[key], 0)])) : null;

/**
 * Turns what a session left behind into the record of one case.
 * @param {object} entry The case
 * @param {{ issue: string | null, failed: string | null, notices: object[], calls: object[], store: object | null, seconds: number }} session
 */
async function assess(entry, { issue, failed, notices, calls, store, seconds }, model) {
  const { parseChanges } = await import('../skills/workflow-orchestrator/scripts/habits.mjs');
  const after = store?.habits ?? null;
  const issues = [...(issue ? [issue] : []), ...callIssues(calls, entry.input, model), ...(after ? [] : ['store-unreadable'])];
  const graded = after ? grade(entry, entry.input.habits, after) : { status: 'fail', checks: [] };
  // The model answered, and the learner still failed: a miss of the product, whatever the store holds.
  if (!issues.length && failed) graded.checks.unshift({ check: 'learn-failed', outcome: 'fail', detail: failed.slice(0, 300) });
  const status = issues.length ? 'unmeasured' : graded.checks.some(check => check.check === 'learn-failed') ? 'fail' : graded.status;
  const saved = calls.map(({ errorMessage, ...call }) => ({ ...call, ...(errorMessage ? { error: errorCategory(errorMessage) } : {}) }));
  return { id: entry.id, range: entry.input.range, fixtureHash: fixtureHash(entry.id), status, issues, checks: graded.checks,
    seconds, tokens: totalUsage(calls), stages: stages(calls, parseChanges), before: entry.input.habits, after,
    learnedUntil: store?.learnedUntil ?? null, calls: saved,
    // A provider error text can name the account or the request, so only its category is kept.
    notices: notices.map(notice => issues.length && notice.type === 'error' ? { ...notice, message: errorCategory(notice.message) } : notice) };
}

/** How a session reaches a model. The offline smoke test passes a scripted one. */
function liveTransport(authExtension) {
  const extension = authExtension && path.resolve(authExtension);
  return { network: true, authFile: path.join(os.homedir(), '.pi/agent/auth.json'), extensions: extension ? [extension] : [] };
}

function hostArgs(binary, dirs, plan, transport) {
  const extensions = transport.extensions.map((source, index) => ({ source, target: `/opt/transport-${index}${path.extname(source)}` }));
  return [
    ...base(binary, dirs), '--bind', dirs.home, '/home/user', ...(transport.network ? network : []),
    '--ro-bind', transport.authFile, `${agent}/auth.json`,
    '--ro-bind', path.join(__dirname, 'habit-learning-observer.js'), '/opt/observer.js',
    ...extensions.flatMap(({ source, target }) => ['--ro-bind', source, target]),
    '--', '/usr/bin/stdbuf', '-oL', '-eL', '/cli/pi', '--mode', 'rpc', '--offline', '--no-session', '--no-mcp',
    '--no-context-files', '--no-extensions', '--no-skills', '--no-approve', '--no-prompt-templates', '--no-themes',
    ...extensions.flatMap(({ target }) => ['-e', target]), '-e', '/plugin', '-e', '/opt/observer.js',
    '--model', plan.model, '--thinking', plan.effort,
  ];
}

function runPi(binary, dirs, plan, range, transport, signal) {
  return new Promise((resolve, reject) => {
    const env = { ...piEnv, HABIT_EVAL_MODEL: plan.model, HABIT_EVAL_EFFORT: plan.effort,
      HABIT_EVAL_LOG: '/home/user/calls.jsonl', HABIT_EVAL_MAX_CALLS: String(maxCalls) };
    const child = spawn('/usr/bin/bwrap', hostArgs(binary, dirs, plan, transport), { cwd: dirs.project, env, stdio: ['pipe', 'pipe', 'pipe'] });
    const session = driver(range);
    let issue = null;
    let isDone = false;
    let diagnostics = '';
    function stop(reason = null) {
      if (isDone) return;
      isDone = true;
      issue = reason;
      child.kill('SIGKILL');
    }
    const cancel = () => stop('cancelled');
    signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(() => stop('timeout'), timeoutMs);
    child.stdin.on('error', () => {});
    child.stderr.setEncoding('utf8').on('data', chunk => { diagnostics = (diagnostics + chunk).slice(-2000); });
    createInterface({ input: child.stdout }).on('line', line => {
      if (isDone) return;
      let step;
      try { step = session.accept(JSON.parse(line)); }
      catch { return stop('malformed-stream'); }
      if (step.answer) child.stdin.write(`${JSON.stringify(step.answer)}\n`);
      if (step.done) stop(step.issue);
    });
    child.on('error', reject);
    child.on('close', () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      resolve({ issue: isDone ? issue : 'abnormal-exit', failed: session.failed(), notices: session.notices,
        ...(isDone ? {} : { diagnostics }) });
    });
    child.stdin.write(`${JSON.stringify({ id: 'learn', type: 'prompt', message: command(range) })}\n`);
  });
}

function readJson(read) {
  try { return read(); } catch { return null; }
}

async function runCase(entry, { plan, plugin }, binary, transport, signal) {
  return withWorkspace(plugin, { files: {} }, async dirs => {
    for (const [name, contents] of Object.entries(homeFiles(entry.input))) {
      const file = path.join(dirs.home, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, contents, { flag: 'wx', mode: 0o600 });
    }
    const began = performance.now();
    const session = await runPi(binary, dirs, plan, entry.input.range, transport, signal);
    const seconds = Math.round((performance.now() - began) / 100) / 10;
    const calls = readJson(() => fs.readFileSync(path.join(dirs.home, 'calls.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))) ?? [];
    const store = readJson(() => JSON.parse(fs.readFileSync(path.join(dirs.home, '.aipilot/habits.json'), 'utf8')));
    // Pi's stderr goes to the terminal only, and only for a session that ended without a result.
    if (session.diagnostics) console.error(session.diagnostics);
    return assess(entry, { ...session, calls, store, seconds }, plan.model);
  });
}

const cell = text => String(text).replaceAll('|', '\\|').replaceAll('\n', ' ');

function changes({ before, after, stages: stage }) {
  if (!after) return ['the store is unreadable'];
  const lines = after.flatMap(habit => {
    const previous = before.find(({ id }) => id === habit.id);
    if (previous?.rule === habit.rule && !previous.deleted === !habit.deleted) return [];
    const change = habit.deleted ? 'deleted' : !previous ? 'added' : previous.deleted ? 'restored' : 'updated';
    return [`${change} \`${habit.id}\` [${habit.category}]: ${habit.rule}`];
  });
  for (const id of stage.dropped ?? []) {
    const proposal = stage.proposed?.find(change => change.id === id);
    if (proposal) lines.push(`review dropped \`${id}\`: ${proposal.rule}`);
  }
  return lines.length ? lines : ['no change'];
}

function render({ plan, runs, stop }) {
  const count = status => runs.filter(run => run.status === status).length;
  const missing = plan.cases.filter(({ id }) => !runs.some(run => run.id === id)).map(({ id }) => id);
  const sum = key => runs.reduce((total, run) => total + (run.tokens?.[key] ?? 0), 0);
  const unknown = runs.filter(run => !run.tokens).map(run => run.id);
  const calls = runs.flatMap(run => run.calls);
  const observed = key => [...new Set(calls.map(key).filter(Boolean))].join(', ') || 'none';
  const lines = [`# Habit-learning evaluation: ${plan.revision} (${plan.plugin.commit.slice(0, 7)})`, '',
    `Path: ${plan.path}. Requested ${plan.model} / ${plan.effort}; the product asks for ${plan.productEffort}.`,
    `Observed: model ${observed(call => call.provider && `${call.provider}/${call.model}`)}; response model ${observed(call => call.responseModel)}; ` +
      `wire effort ${observed(call => call.wire?.map(attempt => attempt.request?.effort).join(','))}; ${calls.length} model calls.`, '',
    `Cases: ${plan.cases.length}. pass ${count('pass')}, fail ${count('fail')}, review ${count('review')}, ` +
      `unmeasured ${count('unmeasured')}, not run ${missing.length}.`,
    `Tokens: ${sum('totalTokens')} (input ${sum('input')}, cache read ${sum('cacheRead')}, cache write ${sum('cacheWrite')}, output ${sum('output')})` +
      `${unknown.length ? `, unknown for ${unknown.join(', ')}` : ''}. Session time: ${Math.round(runs.reduce((total, run) => total + run.seconds, 0))} s.`,
    ...(stop ? [`Stopped: ${stop}.`] : []), ...(missing.length ? [`Not run: ${missing.join(', ')}.`] : []), '',
    '| Case | Command | Result | Checks or issues | Calls | Tokens | Seconds |', '|---|---|---|---|---:|---:|---:|'];
  for (const { id, range } of plan.cases) {
    const run = runs.find(entry => entry.id === id);
    if (!run) { lines.push(`| ${id} | ${command(range)} | not run | - | - | - | - |`); continue; }
    const reasons = run.issues.length ? run.issues : [...new Set(run.checks.map(check => check.check))];
    lines.push(`| ${id} | ${command(range)} | ${run.status} | ${cell(reasons.join(', ') || '-')} | ${run.calls.length} | ${run.tokens?.totalTokens ?? '?'} | ${run.seconds} |`);
  }
  for (const run of runs) {
    lines.push('', `## ${run.id}: ${run.status}`, '', ...changes(run).map(line => `- ${line.replaceAll('\n', ' ')}`),
      ...run.checks.map(check => `- ${check.outcome === 'fail' ? 'FAIL' : '[ ] For a person:'} ${check.check}: ${check.detail.replaceAll('\n', ' ')}`));
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Runs the cases in order and saves each one before the next starts. A session that measured nothing stops the
 * batch, and so does the token cap. Nothing is retried.
 * @param {object} plan
 * @param {(id: string) => Promise<object>} run Runs one case
 */
async function runBatch(plan, run, dir, log = () => {}) {
  fs.mkdirSync(path.join(dir, 'cases'), { recursive: true });
  const runs = [];
  let stop = null;
  let used = 0;
  const save = () => {
    const missing = plan.cases.filter(({ id }) => !runs.some(entry => entry.id === id)).map(({ id }) => id);
    fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify({ plan, stop, missing, runs }, null, 2) + '\n');
    fs.writeFileSync(path.join(dir, 'summary.md'), render({ plan, runs, stop }));
  };
  save();
  for (const { id } of plan.cases) {
    if (plan.budgets.tokens !== null && used >= plan.budgets.tokens) { stop = 'token cap reached'; break; }
    let record;
    try {
      record = await run(id);
    } catch (error) {
      stop = `${id}: ${error.message}`;
      break;
    }
    runs.push(record);
    used += record.tokens?.totalTokens ?? 0;
    fs.writeFileSync(path.join(dir, 'cases', `${id}.json`), JSON.stringify(record, null, 2) + '\n', { flag: 'wx' });
    log(`${id}: ${record.status}, ${record.tokens?.totalTokens ?? '?'} tokens, ${record.seconds} s`);
    if (record.status === 'unmeasured') { stop = `${id}: ${record.issues.join(', ')}`; break; }
    save();
  }
  save();
  return { runs, stop };
}

// The login is mounted read-only, so Pi cannot save a refreshed token. A refresh would break the user's own login.
function requireFreshLogin(authFile, provider) {
  const login = JSON.parse(fs.readFileSync(authFile, 'utf8'))[provider];
  if (!login) throw new Error(`Pi has no login for ${provider}`);
  if (login.type === 'oauth' && login.expires < Date.now() + timeoutMs + 600000) {
    throw new Error(`The ${provider} login expires too soon. Use Pi once to refresh it, and run again.`);
  }
}

function requireBinary(binary) {
  if (!binary || !path.isAbsolute(binary) || path.basename(binary) !== 'pi' || !fs.lstatSync(binary).isFile()) {
    throw new Error('Pass --pi with the absolute path of the native Pi binary');
  }
}

async function live(options) {
  const { pi: binary, 'auth-extension': authExtension } = options;
  requireBinary(binary);
  if (!options['max-tokens']) throw new Error('A live run needs --max-tokens');
  const prepared = preparePlan(options);
  const transport = liveTransport(authExtension);
  const version = file => readJson(() => JSON.parse(fs.readFileSync(path.join(file, 'package.json'), 'utf8')).version) ?? null;
  const plan = { ...prepared.plan, piVersion: version(path.dirname(binary)),
    authExtension: authExtension ? { name: path.basename(path.resolve(authExtension)), version: version(authExtension) } : null };
  ensureResults();
  const id = randomUUID();
  const dir = path.join(ensureResults(root), id);
  fs.mkdirSync(dir, { mode: 0o700 });
  console.error(`Run ${id}: ${plan.cases.length} cases, ${plan.model} / ${plan.effort}`);
  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());
  const { runs, stop } = await runBatch(plan, caseId => {
    requireFreshLogin(transport.authFile, plan.model.split('/')[0]);
    return runCase(caseById(caseId), { plan, plugin: prepared.plugin }, binary, transport, controller.signal);
  }, dir, line => console.error(line));
  if (stop || runs.some(run => run.status !== 'pass')) process.exitCode = 1;
  return `${render({ plan, runs, stop })}\nSaved in ${path.relative(process.cwd(), dir)}\n`;
}

// Grades the saved stores again, so a corrected grader needs no new session.
function report(id) {
  const { plan, runs, stop } = load(id, root);
  if (plan.cases.some(entry => entry.fixtureHash !== fixtureHash(entry.id))) {
    throw new Error('A case changed after this run. Read the summary.md of the run instead.');
  }
  return render({ plan, stop, runs: runs.map(run => {
    if (run.status === 'unmeasured') return run;
    const { status, checks } = grade(caseById(run.id), run.before, run.after);
    const failed = run.checks.filter(check => check.check === 'learn-failed');
    return { ...run, status: failed.length ? 'fail' : status, checks: [...failed, ...checks] };
  }) });
}

function preview({ plan }) {
  return [`Revision: ${plan.revision} (${plan.plugin.commit})`, `Path: ${plan.path}`,
    `Model: ${plan.model} / ${plan.effort} (the product asks for ${plan.productEffort})`,
    `Cases: ${plan.cases.length}, one fresh Pi session each, at most ${maxCalls} model calls each. No model was started.`, '',
    ...plan.cases.map(({ id, range }) => {
      const { habits, messages } = caseById(id).input;
      return `${id}: ${command(range)}, ${messages.length} synthetic messages, ${habits.length} stored habits`;
    }), ''].join('\n');
}

async function main([name, ...args]) {
  if (name === 'report' && args.length === 1) return report(args[0]);
  if (!['plan', 'live'].includes(name)) throw new Error('Usage: habit-learning.js plan|live [options] | habit-learning.js report ID');
  const names = ['revision', 'case', 'model', 'max-tokens', ...(name === 'live' ? ['pi', 'auth-extension'] : [])];
  const { values } = parseArgs({ args, options: Object.fromEntries(names.map(option => [option, { type: 'string' }])) });
  return name === 'plan' ? preview(preparePlan(values)) : live(values);
}

module.exports = { preparePlan, homeFiles, driver, delivered, callIssues, assess, runBatch, runCase, render, hostArgs, liveTransport };
if (require.main === module) main(process.argv.slice(2)).then(text => process.stdout.write(text)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
