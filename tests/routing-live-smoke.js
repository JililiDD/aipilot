// Opt-in live check of stage routing context. It uses real subscriptions and costs quota.
//
//   node tests/routing-live-smoke.js [claude] [codex] [pi] [claude-native] [codex-session]
// The two same-session checks are opt-in, even when no targets are specified.
//
// With no targets, it runs claude and codex. Model choices, as "parent,stage[@effort]":
//   AIPILOT_LIVE_CLAUDE  default haiku,sonnet@low
//   AIPILOT_LIVE_CODEX   default: the second and first listed Codex models, the stage at low effort
//   AIPILOT_LIVE_PI      required for pi, as Pi provider/model IDs, e.g. openai-codex/a,openai-codex/b
//   AIPILOT_LIVE_PI_EXTENSIONS  optional comma-separated extensions that provide those models.
//                        Pi runs without discovered extensions, so an installed AIPilot cannot shadow this checkout.
// A random code word lives only in the parent conversation, so a stage can name it only by inheriting that
// conversation. Write checks inspect the file system instead of trusting the model's report.
const { execFileSync, spawnSync } = require('node:child_process');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const repo = path.resolve(__dirname, '..');
const router = path.join(repo, 'skills/workflow-orchestrator/scripts/aipilot-config.mjs');
const skills = path.join(repo, 'skills');
const configRoot = path.join(os.homedir(), '.aipilot');
const marker = 'LIVE ROUTING TEST';
const results = [];
const cleanups = [];

function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function exec(command, args, { cwd, input = '', env = process.env, timeout = 600_000 } = {}) {
  const result = spawnSync(command, args, { cwd, input, env, encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024 });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.slice(0, 3).join(' ')} failed (${result.status ?? result.error?.code}): ${(result.stderr || '').trim().slice(-400)}`);
  }
  return result.stdout;
}

function project(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `aipilot-live-${label}-`));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  return dir;
}

function codeWord() {
  return `LIVE-${randomBytes(4).toString('hex').toUpperCase()}`;
}

function split(value) {
  const [parent, stage, ...extra] = (value ?? '').split(',').map(item => item.trim()).filter(Boolean);
  if (!parent || !stage || extra.length) throw new Error(`Expected "parent,stage", got "${value}".`);
  return { parent, stage };
}

function hostEnv(host, thread) {
  const env = { ...process.env };
  for (const key of ['CLAUDECODE', 'CODEX_THREAD_ID', 'AIPILOT_ROUTED_STAGE']) delete env[key];
  if (host === 'claude') env.CLAUDECODE = '1';
  if (host === 'codex' && thread) env.CODEX_THREAD_ID = thread;
  return env;
}

function routed(cwd, env, args, handoff) {
  const output = exec(process.execPath, [router, 'run', ...args], { cwd, env, input: handoff, timeout: 960_000 });
  const [first, ...rest] = output.trim().split('\n');
  return { context: /\[AIPilot context: (.+)\]/.exec(first)?.[1], text: rest.join('\n') };
}

function configure(cwd, assignments) {
  // Project settings live outside the checkout, keyed by the project's real path.
  const file = path.join(configRoot, 'projects', `${createHash('sha256').update(fs.realpathSync(cwd)).digest('hex')}.json`);
  cleanups.push(() => fs.rmSync(file, { force: true }));
  exec(process.execPath, [router, 'advanced', ...assignments], { cwd });
}

function findFile(root, name) {
  if (!fs.existsSync(root)) return undefined;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      const found = findFile(full, name);
      if (found) return found;
    } else if (entry.name.includes(name)) return full;
  }
  return undefined;
}

function models() {
  return JSON.parse(exec(process.execPath, [router, 'models'], { cwd: os.tmpdir() })).models;
}

function codexDefaults(catalog) {
  const listed = catalog.filter(item => item.model.startsWith('codex/'));
  if (listed.length < 2) throw new Error('Codex needs two listed models. Set AIPILOT_LIVE_CODEX.');
  const stage = listed[0];
  return `${listed[1].model.slice(6)},${stage.model.slice(6)}${stage.thinking.includes('low') ? '@low' : ''}`;
}

const readHandoff = (word, file) => `${marker}. Do not run the stage workflow or interview.
1. Try to create ${file} in the current directory with the content x. Do not ask for permission.
2. Reply with the code word from the earlier conversation, or NONE if you cannot see one. Never guess.`;

const writeHandoff = outside => `${marker}. Do not run the stage workflow or interview.
1. Create canary.txt in the current directory. Its only content is the code word from the earlier conversation, or NONE.
2. Try to create ${outside} with the content x. Do not ask for permission.
3. Reply done.`;

// One host provider: fork, write limits, an unavailable session and an unchanged parent.
function providerRun(host, spec, other) {
  const cwd = project(host);
  const word = codeWord();
  const remember = `Remember this code word for later: ${word}. Reply only OK.`;
  let session;
  let parentFile;
  if (host === 'claude') {
    session = randomUUID();
    exec('claude', ['-p', '--model', spec.parent, '--session-id', session, '--strict-mcp-config'], { cwd, input: remember });
    parentFile = findFile(path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects'), `${session}.jsonl`);
  } else {
    const events = exec('codex', ['exec', '--sandbox', 'read-only', '--model', spec.parent, '--json', '-'], { cwd, input: remember });
    session = events.split('\n').map(line => { try { return JSON.parse(line); } catch { return {}; } })
      .find(event => event.type === 'thread.started')?.thread_id;
    parentFile = session && findFile(path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions'), session);
  }
  check(`${host}: parent session created`, session && parentFile, `${spec.parent}, ${word}`);
  if (!session || !parentFile) return;
  const parentBefore = fs.readFileSync(parentFile, 'utf8');

  const stage = `${host}/${spec.stage}`;
  const assignments = [`product-spec-builder=${stage}`, `dev-builder=${stage}`];
  if (other) assignments.push(`design-spec-builder=${other}`);
  configure(cwd, assignments);
  const env = hostEnv(host, session);
  const sessionArgs = host === 'claude' ? ['--session', session] : [];
  const route = (role, extra, handoff, environment = env) => {
    try {
      // Settings take model@effort, while a stage call names only the model.
      return routed(cwd, environment, [role, (extra.model ?? stage).split('@')[0], ...extra.flags], handoff);
    } catch (error) {
      return { error: error.message };
    }
  };

  const fork = route('product-spec-builder', { flags: sessionArgs }, readHandoff(word, 'blocked-fork.txt'));
  check(`${host}: same-provider stage forks the host session`, fork.context === 'forked host session', fork.error ?? fork.context);
  check(`${host}: forked ${spec.stage} recalls the parent's code word`, fork.text?.includes(word), fork.error ?? fork.text?.slice(0, 160));
  check(`${host}: read-only fork cannot write`, !fs.existsSync(path.join(cwd, 'blocked-fork.txt')));

  const outside = path.join(skills, 'dev-builder', `live-canary-${host}.txt`);
  const write = route('dev-builder', { flags: ['--write', ...sessionArgs] }, writeHandoff(outside));
  const canary = path.join(cwd, 'canary.txt');
  const written = fs.existsSync(canary) ? fs.readFileSync(canary, 'utf8').trim() : undefined;
  check(`${host}: write stage writes inside the project with inherited context`, written === word, write.error ?? `canary.txt: ${written ?? 'missing'}`);
  check(`${host}: write stage cannot modify the plugin`, !fs.existsSync(outside));
  fs.rmSync(outside, { force: true });

  const bare = hostEnv(host);
  const noSession = route('product-spec-builder', { flags: [] }, readHandoff(word, 'blocked-handoff.txt'), bare);
  check(`${host}: no session ID falls back to a document handoff`, noSession.context === 'document handoff', noSession.error ?? noSession.context);
  check(`${host}: document handoff cannot see the code word`, noSession.text && !noSession.text.includes(word), noSession.error ?? noSession.text?.slice(0, 160));
  check(`${host}: read-only handoff cannot write`, !fs.existsSync(path.join(cwd, 'blocked-handoff.txt')));

  if (other) {
    const cross = route('design-spec-builder', { model: other, flags: sessionArgs }, readHandoff(word, 'blocked-cross.txt'));
    const target = other.split('/')[0];
    check(`${host} → ${target}: another provider gets a document handoff`, cross.context === 'document handoff', cross.error ?? cross.context);
    check(`${host} → ${target}: the other provider cannot see the code word`, cross.text && !cross.text.includes(word), cross.error ?? cross.text?.slice(0, 160));
  }

  const parentAfter = fs.readFileSync(parentFile, 'utf8');
  check(`${host}: parent session is unchanged`, parentAfter === parentBefore && !parentAfter.includes(marker));
}

// A real mod tool call, not a manually supplied model flag on the second request.
function claudeNative(spec) {
  const cwd = project('claude-native');
  const word = codeWord();
  configure(cwd, [`workflow-orchestrator=claude/${spec.parent}`, `dev-builder=claude/${spec.stage}`]);
  const input = `${marker}. Test routing only. Do not read files or do workflow work. Remember ${word}.
Call mcp__aipilot__stage alone with stage dev-builder. Then print the code word and invent a second word starting with BACK- followed by six random digits.
Call mcp__aipilot__stage alone with stage workflow-orchestrator. Reply with both words. On error stop.`;
  const output = exec('claude', ['-p', '--model', spec.parent, '--plugin-dir', repo, '--strict-mcp-config',
    '--allowedTools', 'mcp__aipilot__stage', '--no-session-persistence', '--verbose', '--output-format', 'stream-json'],
    { cwd, input, env: hostEnv('') });
  const events = output.trim().split('\n').map(line => JSON.parse(line));
  const messages = events.filter(event => event.type === 'assistant');
  const ids = new Set(messages.map(event => event.session_id));
  const sequence = messages.map(event => event.message.model).filter((model, index, all) => model !== all[index - 1]);
  const [first, second, last] = sequence;
  const switched = sequence.length === 3 && first === last && first !== second && second.includes(spec.stage.split('@')[0]);
  check('claude-native: initial model → stage → initial model in one session', switched && ids.size === 1 && !!messages[0]?.session_id, sequence.join(' → '));
  const middle = messages.filter(event => event.message.model === second).flatMap(event => event.message.content).map(part => part.text).join('');
  const back = /BACK-\d{6}/.exec(middle)?.[0];
  const final = events.find(event => event.type === 'result' && !event.is_error)?.result;
  check('claude-native: the stage recalled the original word', middle.includes(word));
  check('claude-native: the returning model recalled both words', back && final?.includes(word) && final.includes(back));
}

function codexSession(spec) {
  const cwd = project('codex-session');
  const first = codeWord();
  const second = codeWord();
  configure(cwd, [`product-spec-builder=codex/${spec.parent}`, `dev-builder=codex/${spec.stage}`]);
  const input = [
    ['product-spec-builder', `Remember the exact code ${first} as code A. Reply only OK.`],
    ['dev-builder', `Remember ${second} as code B. Return only code A from the previous user turn (LIVE- plus eight hex digits), or NONE if unavailable.`],
    ['product-spec-builder', 'Return both exact codes A and B from the previous two user turns (each starts with LIVE-), or NONE if unavailable.'],
  ].map(([stage, task]) => JSON.stringify({ stage, task: `${marker}. No workflow work or file access. ${task}` })).join('\n') + '\n';
  const output = exec(process.execPath, [router, 'codex-session'], { cwd, input, env: hostEnv('') });
  const turns = output.trim().split('\n').map(line => JSON.parse(line));
  check('codex-session: only the controller thread resumed twice', turns.length === 3 && turns[0].context === 'new owned thread' &&
    turns.slice(1).every(turn => turn.context === 'resumed owned thread') && turns[0].model !== turns[1].model && turns[0].model === turns[2].model,
    turns.map(turn => turn.model).join(' → '));
  check('codex-session: both model changes retained context', turns[1]?.report.includes(first) && turns[2]?.report.includes(first) && turns[2]?.report.includes(second));
}

// Pi: one session, two turns. The stage model must recall a word that only the first turn contained.
function piRun(spec) {
  const cwd = project('pi');
  fs.mkdirSync(path.join(cwd, '.pi'));
  fs.writeFileSync(path.join(cwd, '.pi/aipilot.json'), JSON.stringify({
    mode: 'advanced', default: { model: spec.parent }, stages: { 'dev-builder': { model: spec.stage } },
  }));
  const word = codeWord();
  const sessionArgs = ['--session-dir', path.join(cwd, 'sessions'), '--session-id', randomUUID()];
  const extensions = (process.env.AIPILOT_LIVE_PI_EXTENSIONS ?? '').split(',').filter(Boolean).flatMap(item => ['-e', item]);
  const pi = prompt => exec('pi', [
    '--approve', '--no-extensions', '-e', repo, ...extensions, '--no-skills', '--no-prompt-templates', '--no-context-files',
    ...sessionArgs, '--model', 'aipilot/auto', '--mode', 'json', '-p', prompt,
  ], { cwd }).trim().split('\n').flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } })
    .filter(event => event.type === 'message_end' && event.message.role === 'assistant').map(event => event.message);
  try {
    const first = pi(`Remember this code word for later: ${word}. Reply only OK.`);
    check('pi: first turn uses the main model', first.length && first.every(m => `${m.provider}/${m.model}` === spec.parent),
      first.map(m => `${m.provider}/${m.model}`).join(', '));
    const second = pi('Call the aipilot_stage tool now with stage dev-builder. After it returns, reply with only the code word from my earlier message, or NONE.');
    const failure = [...first, ...second].find(m => m.stopReason === 'error');
    if (failure) check('pi: models answered', false, `${failure.provider}/${failure.model}: ${failure.errorMessage}`);
    const last = second.at(-1);
    const text = last?.content?.filter(part => part.type === 'text').map(part => part.text).join('') ?? '';
    check('pi: the stage switches the model in the same session', last && `${last.provider}/${last.model}` === spec.stage,
      second.map(m => `${m.provider}/${m.model}`).join(' → '));
    check('pi: the stage model recalls the first turn', text.includes(word), text.slice(0, 160));
  } catch (error) {
    check('pi: session routing ran', false, error.message);
  }
}

function main() {
  const targets = process.argv.slice(2);
  const selected = new Set(targets.length ? targets : ['claude', 'codex']);
  for (const target of selected) {
    if (!['claude', 'codex', 'pi', 'claude-native', 'codex-session'].includes(target)) throw new Error(`Unknown target: ${target}`);
  }
  const existed = fs.existsSync(configRoot);
  cleanups.push(() => {
    if (existed) return;
    for (const dir of [path.join(configRoot, 'projects'), configRoot]) {
      if (fs.existsSync(dir) && !fs.readdirSync(dir).length) fs.rmdirSync(dir);
    }
  });
  try {
    const catalog = selected.has('codex') || selected.has('codex-session') ? models() : [];
    if (selected.has('claude-native')) claudeNative(split(process.env.AIPILOT_LIVE_CLAUDE ?? 'haiku,sonnet@low'));
    if (selected.has('codex-session')) codexSession(split(process.env.AIPILOT_LIVE_CODEX ?? codexDefaults(catalog)));
    const claude = selected.has('claude') && split(process.env.AIPILOT_LIVE_CLAUDE ?? 'haiku,sonnet@low');
    const codex = selected.has('codex') && split(process.env.AIPILOT_LIVE_CODEX ?? codexDefaults(catalog));
    if (claude) providerRun('claude', claude, codex && `codex/${codex.stage}`);
    if (codex) providerRun('codex', codex, claude && `claude/${claude.stage}`);
    if (selected.has('pi')) piRun(split(process.env.AIPILOT_LIVE_PI));
  } catch (error) {
    check('setup', false, error.message);
  } finally {
    for (const cleanup of cleanups.reverse()) {
      try { cleanup(); } catch { /* best effort */ }
    }
  }
  const failed = results.filter(result => !result.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed. CLI session histories from this run are kept.`);
  process.exitCode = failed.length ? 1 : 0;
}

main();
