const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, readFileSync, symlinkSync, renameSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { delimiter, join, resolve } = require('node:path');

const router = resolve(__dirname, '../skills/workflow-orchestrator/scripts/aipilot-config.mjs');

// Only the temporary PATH is visible. No Pi installation or live credentials take part.
function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'aipilot-agents-'));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  const bin = join(home, 'bin');
  const project = join(home, 'project');
  const other = join(home, 'other');
  for (const dir of [bin, project, other]) mkdirSync(dir);
  function cli(name, source) {
    writeFileSync(join(bin, name), `#!${process.execPath}\nconst args = process.argv.slice(2);\n${source}`, { mode: 0o700 });
  }
  function run(command, { input, cwd = project, fail = false, env = {} } = {}) {
    const result = spawnSync(process.execPath, [router, ...command.split(' ')], {
      cwd, input, encoding: 'utf8', env: { HOME: home, PATH: bin, ...env }, timeout: 12000,
    });
    assert.equal(result.status, fail ? 1 : 0, result.stderr || result.error?.message || command);
    return (fail ? result.stderr : result.stdout).trim();
  }
  return { cli, run, home, project, other };
}

function fakeClaude(cli) {
  cli('claude', `
    if (args[0] === 'auth') {
      console.log(JSON.stringify({loggedIn: !process.env.LOGGED_OUT, email: 'private@example.com'}));
    } else {
      const input = require('node:fs').readFileSync(0, 'utf8');
      if (args.includes('--input-format')) {
        const init = JSON.parse(input);
        if (init.request.subtype !== 'initialize') process.exit(2);
        console.log(JSON.stringify({type:'control_response', response:{request_id:init.request_id,
          response:{models:[{value:'planning',supportedEffortLevels:['high']}]}}}));
      } else console.log(JSON.stringify({args, input, nested: process.env.AIPILOT_ROUTED_STAGE}));
    }
  `);
}

test('status is read-only and zero configuration follows the current host', t => {
  const { run, home } = fixture(t);
  assert.match(run('status'), /simple[\s\S]*Current host/);
  assert.deepEqual(JSON.parse(run('models')).models, []);
  assert.equal(existsSync(join(home, '.aipilot')), false);
});

test('CLI discovery uses signed-in catalogs without exposing auth details or hidden models', t => {
  const { cli, run, home } = fixture(t);
  fakeClaude(cli);
  cli('codex', `console.error('Logged in using ChatGPT');`);
  mkdirSync(join(home, '.codex'));
  writeFileSync(join(home, '.codex/models_cache.json'), JSON.stringify({ models: [
    { slug: 'coder', visibility: 'list', supported_reasoning_levels: [{ effort: 'medium' }] },
    { slug: 'hidden', visibility: 'hide' },
  ] }));
  cli('grok', `console.log('You are logged in with grok.com.\\nAvailable models:\\n  * review (default)');`);
  cli('agy', `if (args[0] === 'login') process.exit(process.env.LOGGED_OUT ? 1 : 0);
    console.log('quick-high\\tQuick (High)');`);
  cli('gemini', `console.log('--list-models');`);
  const output = run('models');
  assert.doesNotMatch(output, /private@example|hidden/);
  assert.deepEqual(JSON.parse(output).models, [
    { model: 'claude/planning', thinking: ['high'] }, { model: 'codex/coder', thinking: ['medium'] },
    { model: 'grok/review', thinking: [] }, { model: 'agy/quick-high', thinking: [] },
  ]);
  assert.doesNotMatch(run('models', { env: { LOGGED_OUT: '1' } }), /(?:claude|agy)\//);
});

test('project switches preserve all advanced overrides without affecting other projects', t => {
  const { cli, run, other } = fixture(t);
  fakeClaude(cli);
  cli('agy', `if (args[0] === 'models') console.log('build\\tBuild');`);
  run('--global advanced default=claude/planning@high');
  run('advanced dev-builder=agy/build arbiter=claude/planning');
  assert.match(run('simple'), /simple[\s\S]*claude\/planning/);
  assert.doesNotMatch(run('status'), /agy\/build/);
  assert.match(run('status', { cwd: other }), /advanced[\s\S]*dev-builder: Inherit main/);
  assert.match(run('advanced'), /dev-builder: agy\/build[\s\S]*arbiter: claude\/planning/);
  assert.match(run('advanced dev-builder=inherit'), /dev-builder: Inherit main/);
});

test('Manual ignores saved models and effort without probe access and can be inherited', t => {
  const { cli, run, other } = fixture(t);
  fakeClaude(cli);
  run('--global advanced default=claude/planning@high');
  run('advanced dev-builder=claude/planning@high arbiter=claude/planning');
  const verified = JSON.parse(run('resolve dev-builder --claude-step'));
  const env = { LOGGED_OUT: '1' };
  assert.match(run('manual', { env }), /AIPilot · manual[\s\S]*assignments are inactive/);
  assert.deepEqual(JSON.parse(run(`resolve dev-builder --claude-step ${verified.cacheKey}`, { env })), { context: 'current host' });
  assert.deepEqual(JSON.parse(run('resolve arbiter', { env })), { context: 'fresh judge' });
  assert.match(run('run dev-builder claude/planning', { fail: true }), /Route changed or belongs to the host/);
  assert.match(run('manual default=inherit', { fail: true }), /takes no model assignments/);
  assert.match(run('status', { cwd: other }), /AIPilot · advanced/);
  assert.match(run('advanced', { env }), /dev-builder: claude\/planning · high[\s\S]*arbiter: claude\/planning/);
  run('--global manual', { env });
  assert.match(run('inherit'), /AIPilot · manual/);
  assert.match(run('simple'), /Main agent: claude\/planning · high/);
});

test('a project can inherit the global mode without discarding dormant overrides', t => {
  const { cli, run } = fixture(t);
  fakeClaude(cli);
  run('advanced dev-builder=claude/planning');
  assert.match(run('inherit'), /AIPilot · simple/);
  run('--global advanced');
  assert.match(run('status'), /dev-builder: claude\/planning/);
});

test('invalid or unauthenticated assignments do not partially save a configuration', t => {
  const { cli, run } = fixture(t);
  fakeClaude(cli);
  for (const invalid of ['dev-builder=claude/unknown', 'dev-builder=claude/planning@low', 'other=claude/planning']) {
    run(`advanced default=claude/planning ${invalid}`, { fail: true });
    assert.match(run('status'), /simple[\s\S]*Current host/);
  }
  run('advanced default=claude/planning', { fail: true, env: { LOGGED_OUT: '1' } });
  assert.match(run('status'), /Current host/);
});

test('Antigravity receives one structured handoff and only its successful final report reaches the host', t => {
  const { cli, run } = fixture(t);
  cli('agy', `
    if (args[0] === 'login') process.exit(0);
    if (args[0] === 'models') console.log('build-high\\tBuild');
    else {
      const input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
      if (input.event !== 'user' || !input.message.content.includes('example.md') || !args.includes('stream-json')) process.exit(2);
      console.log(JSON.stringify({ event: 'step_update', step_update: { text_delta: 'intermediate' } }));
      console.log(JSON.stringify({ event: 'result', result: { status: process.env.RESULT, response: 'final report' } }));
    }
  `);
  run('advanced dev-builder=agy/build-high');
  const cmd = 'run dev-builder agy/build-high --write';
  assert.equal(run(cmd, { input: 'example.md', env: { RESULT: 'SUCCESS' } }), '[AIPilot context: document handoff]\nfinal report');
  assert.match(run(cmd, { input: 'example.md', env: { RESULT: 'ERROR' }, fail: true }), /did not return/);
});

test('Codex receives the chosen effort and restricts writes to authorized stage calls', t => {
  const { cli, run, home } = fixture(t);
  mkdirSync(join(home, '.codex'));
  writeFileSync(join(home, '.codex/models_cache.json'), JSON.stringify({ models: [
    { slug: 'coder', visibility: 'list', supported_reasoning_levels: [{ effort: 'high' }] },
  ] }));
  cli('codex', `if (args[0] === 'login') console.error('Logged in'); else console.log(JSON.stringify(args));`);
  run('advanced default=codex/coder@high');
  for (const [suffix, sandbox] of [['', 'read-only'], [' --write', 'workspace-write']]) {
    const args = JSON.parse(run('run dev-builder codex/coder' + suffix, { input: 'feature.md' }).split('\n')[1]);
    assert.deepEqual(args, ['exec', '--ephemeral', '--sandbox', sandbox, '--model', 'coder', '-c', 'model_reasoning_effort="high"', '-']);
  }
});

const thread = '01a27a8b-9448-7672-89aa-90fd6e0d9182';

test('resolve uses signed-in native Claude models, not judges or other providers', t => {
  const { cli, run } = fixture(t);
  fakeClaude(cli);
  cli('agy', `if (args[0] === 'models') console.log('build\\tBuild');`);
  const lookup = (role, flags = '--claude-step') => JSON.parse(run(`resolve ${role} ${flags}`));
  assert.equal(lookup('dev-builder').context, 'current host');
  assert.equal(lookup('arbiter').context, 'fresh judge');
  run('advanced default=claude/planning@high dev-builder=agy/build');
  const { cacheKey, ...route } = lookup('product-spec-builder');
  assert.match(cacheKey, /^[a-f0-9]{64}$/);
  assert.deepEqual(route, { context: 'native step', model: 'claude/planning', thinking: 'high' });
  assert.equal(lookup('product-spec-builder', `--session ${thread}`).context, 'forked host session');
  for (const role of ['dev-builder', 'code-reviewer', 'arbiter']) assert.equal(lookup(role).context, 'document handoff');
  assert.match(run('resolve default --claude-step', { fail: true }), /stage/);
  assert.match(run('resolve release-builder --claude-step', { fail: true, env: { LOGGED_OUT: '1' } }), /unavailable/);
  assert.match(run('resolve dev-builder --claude-step', { fail: true, env: { AIPILOT_ROUTED_STAGE: '1' } }), /parent/);
});

test('native Claude resolves default from the catalog, and revalidates changed settings and projects', t => {
  const { cli, run, other } = fixture(t);
  cli('claude', `
    if (args[0] === 'auth') console.log(JSON.stringify({loggedIn: !process.env.LOGGED_OUT}));
    else {
      const init = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
      const models = [{value:'default', resolvedModel: process.env.RESOLVED}];
      console.log(JSON.stringify({type:'control_response', response:{request_id:init.request_id, response:{models}}}));
    }`);
  run('--global simple default=claude/default');
  const lookup = 'resolve dev-builder --claude-step';
  for (const value of ['', 'default', '--unsafe']) {
    assert.match(run(lookup, { fail: true, env: { RESOLVED: value } }), /default/);
  }
  const route = JSON.parse(run(lookup, { env: { RESOLVED: 'specific-model' } }));
  assert.equal(route.model, 'claude/default');
  assert.equal(route.nativeModel, 'specific-model');
  const cached = `${lookup} ${route.cacheKey}`;
  const env = { LOGGED_OUT: '1' };
  assert.deepEqual(JSON.parse(run(cached, { env })), { context: 'cached step', cacheKey: route.cacheKey });
  assert.match(run(cached, { cwd: other, env, fail: true }), /unavailable/);
  run('advanced');
  assert.match(run(cached, { env, fail: true }), /unavailable/);
  assert.match(run(`${lookup} arbitrary`, { fail: true }), /Invalid/);
});

function controlledCodex(t) {
  const { cli, run, home } = fixture(t);
  const log = join(home, 'calls.jsonl');
  mkdirSync(join(home, '.codex'));
  writeFileSync(join(home, '.codex/models_cache.json'), JSON.stringify({ models: ['writer', 'reader'].map(slug => ({
    slug, visibility: 'list', supported_reasoning_levels: [{ effort: 'high' }],
  })) }));
  cli('codex', `
    if (args[0] === 'login') { console.error('Logged in'); process.exit(); }
    const fs = require('node:fs');
    const input = fs.readFileSync(0, 'utf8');
    fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({args, input, nested:process.env.AIPILOT_ROUTED_STAGE}) + '\\n');
    const emit = event => console.log(JSON.stringify(event));
    const broken = process.env.BROKEN;
    const id = broken === 'mismatch' && args.includes('resume') ? '01a27a8b-9448-7672-89aa-90fd6e0d9183' : '${thread}';
    if (broken === 'exit') { console.error('private diagnostics'); process.exit(3); }
    if (broken === 'malformed') { console.log('private event'); process.exit(); }
    emit({ type: 'thread.started', thread_id: id });
    if (args.includes('resume') || broken === 'fatal') {
      emit({ type: 'item.completed', item: { type: 'error', severity: broken === 'fatal' ? 'error' : 'warning', message: 'private diagnostic' } });
    }
    if (broken !== 'missing-start') emit({ type: 'turn.started' });
    if (broken === 'duplicate-start') emit({ type: 'turn.started' });
    emit({ type: 'item.completed', item: { type: 'agent_message', text: broken === 'bad-report' ? {} : 'report' } });
    if (broken !== 'incomplete') emit({ type: broken === 'error' ? 'turn.failed' : 'turn.completed' });
  `);
  run('advanced default=codex/reader dev-builder=codex/writer@high');
  return { run, calls: () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : [] };
}

const lines = (...requests) => requests.map(request => JSON.stringify({ task: 'approved.md', ...request })).join('\n') + '\n';

test('a controlled Codex thread resumes serially with each stage model, effort and sandbox', t => {
  const { run, calls } = controlledCodex(t);
  const input = lines({ stage: 'product-spec-builder' }, { stage: 'dev-builder', write: true }, { stage: 'release-builder' });
  const result = run('codex-session --write', { input }).split('\n').map(JSON.parse);
  assert.deepEqual(result.map(row => row.context), ['new owned thread', 'resumed owned thread', 'resumed owned thread']);
  const [first, second, last] = calls();
  assert.deepEqual(first.args, ['exec', '--sandbox', 'read-only', '--model', 'reader', '--json', '-']);
  assert.deepEqual(second.args, ['exec', '--sandbox', 'workspace-write', '--model', 'writer', '-c', 'model_reasoning_effort="high"', '--json', 'resume', thread, '-']);
  assert.deepEqual(last.args, ['exec', '--sandbox', 'read-only', '--model', 'reader', '--json', 'resume', thread, '-']);
  assert.equal(second.nested, '1');
  assert.match(second.input, /dev-builder\/SKILL.md/);
  assert.match(last.input, /Read only/);
});

test('the Codex controller refuses caller IDs, model choices, judges and unauthorized writes', t => {
  const { run, calls } = controlledCodex(t);
  for (const request of [{ stage: 'arbiter' }, { stage: 'code-reviewer' }, { stage: 'dev-builder', model: 'foo' },
    { stage: 'dev-builder', thread }, { stage: 'release-builder', write: true }]) {
    run('codex-session --write', { input: lines(request), fail: true });
  }
  run('codex-session', { input: lines({ stage: 'dev-builder', write: true }), fail: true });
  run('simple default=inherit');
  run('codex-session', { input: lines({ stage: 'dev-builder' }), fail: true });
  assert.deepEqual(calls(), []);
});

test('a failed or inconsistent Codex turn terminates the stream without retrying', t => {
  const { run, calls } = controlledCodex(t);
  const input = lines(...Array(3).fill({ stage: 'dev-builder' }));
  for (const env of [{ BROKEN: 'error' }, { BROKEN: 'incomplete' }, { CODEX_THREAD_ID: thread }, { BROKEN: 'mismatch' }]) {
    const before = calls().length;
    assert.match(run('codex-session', { input, env, fail: true }), /Codex (thread|turn)/);
    assert.equal(calls().length - before, env.BROKEN === 'mismatch' ? 2 : 1);
  }
});

test('an abnormal controller exit warns about partial writes and never exposes untrusted output or continues', t => {
  const { run, calls } = controlledCodex(t);
  const input = lines({ stage: 'dev-builder', write: true }, { stage: 'product-spec-builder' });
  for (const BROKEN of ['exit', 'malformed', 'missing-start', 'duplicate-start', 'bad-report', 'incomplete', 'error', 'fatal']) {
    const before = calls().length;
    const error = run('codex-session --write', { input, env: { BROKEN }, fail: true });
    assert.match(error, /partial writes.*before retrying/i);
    assert.doesNotMatch(error, /private|TypeError|\.trim/);
    assert.equal(calls().length - before, 1);
  }
});

function interactiveCodex(t, dayOffset = 0) {
  const { run, home, project, other } = fixture(t);
  mkdirSync(join(home, '.aipilot'));
  writeFileSync(join(home, '.aipilot/agents.json'), JSON.stringify({
    mode: 'advanced', default: { model: 'codex/reader' }, stages: {
      'dev-builder': { model: 'codex/reader', thinking: 'high' },
      'design-spec-builder': { model: 'codex/reader', thinking: 'low' },
      'release-builder': { model: 'codex/writer' },
    },
  }));
  const env = { CODEX_HOME: join(home, 'account'), CODEX_THREAD_ID: thread, CODEX_SESSION_ID: thread, CODEX_TOOL_CALL_ID: 'call_active' };
  if (process.env.TZ) env.TZ = process.env.TZ;
  const date = new Date(0x01a27a8b9448);
  date.setDate(date.getDate() + dayOffset);
  const parts = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0'));
  const folder = join(env.CODEX_HOME, 'sessions', ...parts);
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `rollout-example-${thread}.jsonl`);
  const meta = { type: 'session_meta', payload: { id: thread, session_id: thread, source: 'cli', thread_source: 'user' } };
  const start = { type: 'event_msg', payload: { type: 'task_started', turn_id: 't1' } };
  const context = { type: 'turn_context', payload: { cwd: project, turn_id: 't1', root_turn_id: 't1', model: 'reader', effort: 'high' } };
  const call = { type: 'response_item', timestamp: new Date().toISOString(),
    payload: { type: 'function_call', name: 'exec_command', call_id: env.CODEX_TOOL_CALL_ID } };
  const save = (...rows) => writeFileSync(file, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  const route = (role = 'dev-builder', changes = {}) => JSON.parse(run(`resolve ${role}`, { env: { ...env, ...changes } })).context;
  return { env, file, meta, start, context, call, other, save, route, run };
}

test('interactive Codex checks adjacent creation dates without searching arbitrary history', t => {
  for (const day of [-1, 1, 2]) {
    const { meta, start, context, call, save, route } = interactiveCodex(t, day);
    save(meta, start, context, call);
    assert.equal(route(), day === 2 ? 'forked host session' : 'current host', `offset ${day}`);
  }
});

test('a symlink and its real project share a Codex route, but another project cannot claim it', t => {
  const { meta, start, context, call, save, route, other, env, run } = interactiveCodex(t);
  const alias = join(other, 'link');
  symlinkSync(context.payload.cwd, alias, 'dir');
  save(meta, start, context, call);
  assert.equal(JSON.parse(run('resolve dev-builder', { env, cwd: alias })).context, 'current host');
  save(meta, start, { ...context, payload: { ...context.payload, cwd: alias } }, call);
  assert.equal(route(), 'current host');
  renameSync(alias, `${alias}.old`);
  symlinkSync(other, alias, 'dir');
  assert.equal(route(), 'forked host session');
});

test('a verified interactive Codex call skips the fork only when model and any requested effort match', t => {
  const { env, meta, start, context, call, save, route, run } = interactiveCodex(t);
  const prior = { type: 'response_item', payload: { type: 'message', text: 'private'.repeat(160000) } };
  save(meta, prior, start, context, { type: 'event_msg', payload: { type: 'thread_settings_applied', thread_id: thread,
    thread_settings: { model: 'reader', reasoning_effort: 'high' } } }, call);
  assert.equal(route(), 'current host');
  assert.equal(route('product-spec-builder'), 'current host');
  assert.equal(route('design-spec-builder'), 'forked host session');
  assert.equal(route('release-builder'), 'forked host session');
  for (const judge of ['code-reviewer', 'arbiter']) assert.equal(route(judge), 'document handoff');
  assert.match(run('run dev-builder codex/reader', { env, input: 'task', fail: true }), /No work ran/);
});

test('a stale, unrelated or closed Codex call never authorizes the current-host shortcut', t => {
  const { meta, start, context, call, save, route, other } = interactiveCodex(t);
  save(meta, start, context, call);
  for (const env of [{ CODEX_TOOL_CALL_ID: '' }, { CODEX_TOOL_CALL_ID: 'call_other' }, { CODEX_SESSION_ID: 'another' }]) {
    assert.equal(route('dev-builder', env), 'forked host session');
  }
  const patch = (row, fields) => ({ ...row, payload: { ...row.payload, ...fields } });
  for (const rows of [
    [meta, start, context, call, patch(call, { type: 'function_call_output' })],
    [meta, start, context, call, patch(start, { type: 'task_complete' })],
    [meta, start, context, call, patch(start, { turn_id: 't2' })],
    [meta, start, context, { ...call, timestamp: new Date(Date.now() - 360_000).toISOString() }],
    [meta, start, context, patch(call, { name: 'apply_patch' })],
    [meta, start, context, patch(start, { type: 'thread_settings_applied', thread_id: thread,
      thread_settings: { model: 'reader', reasoning_effort: 'low' } }), call],
    [meta, start, patch(context, { cwd: other }), call],
    [meta, start, patch(context, { turn_id: 't2', root_turn_id: 't2' }), call],
    [meta, start, patch(context, { effort: undefined }), call],
    [meta, start, context, patch(start, { type: 'model_reroute' }), call],
    [patch(meta, { source: 'subagent' }), start, context, call],
    [patch(meta, { id: 'wrong' }), start, context, call],
  ]) {
    save(...rows);
    assert.equal(route(), 'forked host session');
  }
});

test('missing, truncated or oversized turn metadata falls back without exposing transcript text', t => {
  const { file, meta, start, context, call, save, route } = interactiveCodex(t);
  assert.equal(route(), 'forked host session');
  writeFileSync(file, '{"private":"not-for-output');
  assert.equal(route(), 'forked host session');
  save(meta, start, context, { type: 'response_item', payload: { text: 'private'.repeat(160000) } }, call);
  assert.equal(route(), 'forked host session');
});

test('a same-provider main stage forks the Codex host thread; judges and other hosts stay fresh', t => {
  const { cli, run, home } = fixture(t);
  mkdirSync(join(home, '.codex'));
  writeFileSync(join(home, '.codex/models_cache.json'), JSON.stringify({ models: [{ slug: 'coder', visibility: 'list' }] }));
  cli('codex', `if (args[0] === 'login') console.error('Logged in');
    else console.log(JSON.stringify({ args, input: require('node:fs').readFileSync(0, 'utf8') }));`);
  run('advanced default=codex/coder');
  const routed = (cmd, env) => {
    const [context, body] = run(cmd, { input: 'feature.md', env }).split('\n');
    return { context, ...JSON.parse(body) };
  };
  const forked = routed('run dev-builder codex/coder --write', { CODEX_THREAD_ID: thread });
  assert.equal(forked.context, '[AIPilot context: forked host session]');
  assert.deepEqual(forked.args, ['exec', '--sandbox', 'workspace-write', 'fork', thread, '--model', 'coder', '-']);
  assert.match(forked.input, /fork of the parent AIPilot conversation/);
  // A fork still carries the stage, its skill and the write scope, not only the inherited conversation.
  assert.match(forked.input, /AIPilot single-stage handoff: dev-builder\./);
  assert.match(forked.input, /dev-builder\/SKILL\.md/);
  assert.match(forked.input, /AIPilot judge request:.*anchor/);
  assert.match(forked.input, /Write only within the authorized scope/);
  assert.ok(forked.input.includes('feature.md'));
  for (const [cmd, env] of [
    ['run code-reviewer codex/coder', { CODEX_THREAD_ID: thread }],
    ['run dev-builder codex/coder', { CODEX_THREAD_ID: thread, CLAUDECODE: '1' }],
    ['run dev-builder codex/coder', { CODEX_THREAD_ID: 'not-a-thread' }],
    ['run dev-builder codex/coder', {}],
  ]) {
    const fresh = routed(cmd, env);
    assert.equal(fresh.context, '[AIPilot context: document handoff]');
    assert.equal(fresh.args[1], '--ephemeral');
    assert.doesNotMatch(fresh.input, /fork of the parent/);
  }
});

test('a Claude Code host forks its own session only for Claude models', t => {
  const { cli, run, home } = fixture(t);
  fakeClaude(cli);
  mkdirSync(join(home, '.codex'));
  writeFileSync(join(home, '.codex/models_cache.json'), JSON.stringify({ models: [{ slug: 'coder', visibility: 'list' }] }));
  cli('codex', `if (args[0] === 'login') console.error('Logged in'); else console.log(JSON.stringify({ args }));`);
  run('advanced default=claude/planning dev-builder=codex/coder');
  const body = cmd => JSON.parse(run(cmd, { input: 'feature.md', env: { CLAUDECODE: '1', CODEX_THREAD_ID: thread } }).split('\n')[1]);
  const forked = body(`run product-spec-builder claude/planning --session ${thread}`);
  assert.deepEqual(forked.args.slice(0, 6), ['--model', 'planning', '-p', '--resume', thread, '--fork-session']);
  assert.ok(!forked.args.includes('--no-session-persistence'));
  const writer = body(`run product-spec-builder claude/planning --write --session ${thread}`).args;
  assert.equal(writer[writer.indexOf('--permission-mode') + 1], 'acceptEdits');
  assert.equal(writer[writer.indexOf('--tools') + 1], 'Read,Write,Edit,Glob,Grep');
  assert.match(writer[writer.indexOf('--allowedTools') + 1], /^Read\(\/\/.+\/skills\/\*\*\)$/);
  assert.ok(!writer.includes('--add-dir') && !writer.includes('Bash'));
  assert.equal(body(`run dev-builder codex/coder --session ${thread}`).args[1], '--ephemeral');
  assert.ok(body('run product-spec-builder claude/planning --session ${CLAUDE_SESSION_ID}').args.includes('--no-session-persistence'));
  assert.ok(body(`run code-reviewer claude/planning --session ${thread}`).args.includes('--no-session-persistence'));
  assert.match(run(`run dev-builder codex/coder --session ${thread} --session ${thread}`, { input: 'x', fail: true }), /Invalid stage/);
});

test('a Codex host hands a Claude stage only a document handoff', t => {
  const { cli, run } = fixture(t);
  fakeClaude(cli);
  run('advanced product-spec-builder=claude/planning');
  const [context, body] = run('run product-spec-builder claude/planning', { input: 'feature.md', env: { CODEX_THREAD_ID: thread } }).split('\n');
  const report = JSON.parse(body);
  assert.equal(context, '[AIPilot context: document handoff]');
  assert.ok(report.args.includes('--no-session-persistence'));
  assert.ok(!report.args.includes('--resume') && !report.args.includes(thread));
  assert.doesNotMatch(report.input, /fork of the parent/);
});

function reviewProject(t) {
  const { cli, run, project, home } = fixture(t);
  fakeClaude(cli);
  run('simple default=claude/planning@high');
  const git = (...args) => execFileSync('git', args, { cwd: project, encoding: 'utf8' });
  git('init', '-q');
  const write = (name, value) => writeFileSync(join(project, name), value);
  write('main.js', 'original\n');
  write('private', 'old\n');
  git('add', '.');
  git('-c', 'user.name=fixture', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'start');
  const env = { PATH: join(home, 'bin') + delimiter + process.env.PATH, GIT_EXTERNAL_DIFF: 'should-never-run' };
  const review = (flags, fail = false, role = 'code-reviewer') => {
    const output = run(`run ${role} claude/planning ${flags}`, { input: 'Review sample.md', env, fail });
    return fail ? output : JSON.parse(output.split('\n')[1]).input;
  };
  return { review, write, git };
}

test('review evidence covers staged and unstaged edits and lists only authorized untracked paths', t => {
  const { review, write, git } = reviewProject(t);
  write('main.js', 'staged\n');
  git('add', 'main.js');
  write('main.js', 'staged\nunstaged\n');
  write('private', 'unrelated\n');
  write('new.js', 'untracked contents\n');
  const input = review('--anchor HEAD --file main.js --file new.js');
  assert.ok(input.includes(git('rev-parse', 'HEAD').trim()));
  assert.match(input, /new\.js[\s\S]*-original\n\+staged\n\+unstaged/);
  assert.doesNotMatch(input, /unrelated|untracked contents/);
  assert.match(review('--anchor HEAD'), /unrelated/);
});

test('large review patches become a bounded summary, never a partial patch', t => {
  const { review, write } = reviewProject(t);
  write('main.js', 'line\n'.repeat(20000));
  const input = review('--anchor HEAD');
  assert.match(input, /Diff too large.*\n main\.js/);
  assert.doesNotMatch(input, /\+line/);
});

test('review flags reject non-review roles, unsafe paths and invalid refs', t => {
  const { review } = reviewProject(t);
  for (const role of ['dev-builder', 'arbiter']) assert.match(review('--anchor HEAD', true, role), /Invalid stage/);
  for (const flags of ['--anchor --ext-diff', '--anchor --output=x', '--anchor missing', '--anchor HEAD --file ../outside',
    '--anchor HEAD --file /tmp', '--anchor HEAD --anchor HEAD', '--file main.js']) {
    assert.match(review(flags, true), /anchor|stage|paths/i, flags);
  }
});

test('a routed stage uses stdin and model flags; judges never accept write requests', t => {
  const { cli, run } = fixture(t);
  fakeClaude(cli);
  run('simple default=claude/planning@high');
  const input = 'Review feature.md; $(echo literal)';
  const report = JSON.parse(run('run code-reviewer claude/planning', { input }).split('\n')[1]);
  assert.equal(report.nested, '1');
  assert.ok(report.input.includes('code-reviewer/SKILL.md'));
  assert.ok(report.input.includes(input));
  assert.ok(report.args.includes('plan'));
  assert.deepEqual(report.args.slice(0, 2), ['--model', 'planning']);
  assert.equal(report.args[report.args.indexOf('--effort') + 1], 'high');
  assert.match(run('run arbiter claude/planning --write', { input, fail: true }), /read-only/);
  assert.match(run('run dev-builder claude/wrong', { input, fail: true }), /Route changed/);
  assert.match(run('run dev-builder claude/planning', { input, fail: true, env: { AIPILOT_ROUTED_STAGE: '1' } }), /parent/);
});
