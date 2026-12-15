const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

const router = resolve(__dirname, '../skills/workflow-orchestrator/scripts/aipilot-config.ts');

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
