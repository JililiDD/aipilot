const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const cli = path.resolve(__dirname, '../skills/workflow-orchestrator/scripts/habits-cli.mjs');
const server = path.resolve(__dirname, '../skills/workflow-orchestrator/scripts/config-server.mjs');
const habit = { id: 'no-close', category: 'product', rule: 'Drawers have no close button', reason: 'said so', updated: '' };

function setup(t, store) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'habits-cli-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const file = path.join(home, '.aipilot', 'habits.json');
  fs.mkdirSync(path.dirname(file));
  if (store) fs.writeFileSync(file, JSON.stringify(store));
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  const run = (args, { input = '', env = {} } = {}) => {
    const result = spawnSync(process.execPath, args, { cwd: home, input, encoding: 'utf8', timeout: 20_000, env: { HOME: home, PATH: bin, ...env } });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  return { home, bin, run, read };
}

function callTool(run, args, options) {
  const input = [{ id: 1, method: 'tools/list' }, { id: 2, method: 'tools/call', params: { name: 'habits', arguments: args } }]
    .map(message => JSON.stringify({ jsonrpc: '2.0', ...message })).join('\n') + '\n';
  const [list, call] = run([server], { input, ...options }).trim().split('\n').map(line => JSON.parse(line).result);
  return { tools: list.tools.map(tool => tool.name), text: call.content[0].text, isError: !!call.isError };
}

test('the session hook adds habits only when they are not off, and never in a routed stage', t => {
  const on = setup(t, { mode: 'auto', habits: [habit] });
  const { hookSpecificOutput } = JSON.parse(on.run([cli, 'session-start', 'claude']));
  assert.equal(hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(hookSpecificOutput.additionalContext, /Drawers have no close button/);
  assert.equal(on.run([cli, 'session-start', 'codex'], { env: { AIPILOT_ROUTED_STAGE: '1' } }), '');
  assert.equal(setup(t, { mode: 'off', habits: [habit] }).run([cli, 'session-start', 'claude']), '');
  const fresh = setup(t);
  assert.equal(fresh.run([cli, 'session-start', 'claude']), '');
  assert.deepEqual(fs.readdirSync(path.join(fresh.home, '.aipilot')), [], 'The default never starts the learner');
});

test('an unreadable habits file does not disturb a new session, but the tool reports it', t => {
  const { home, run } = setup(t);
  fs.writeFileSync(path.join(home, '.aipilot', 'habits.json'), 'broken');
  assert.equal(run([cli, 'session-start', 'claude']), '');
  assert.equal(callTool(run, { action: 'list' }).isError, true);
});

test('the learn action reports what changed or why it failed', { skip: process.platform === 'win32' }, t => {
  const { home, bin, run, read } = setup(t, { mode: 'manual', habits: [], lastError: 'old' });
  const lock = path.join(home, '.aipilot', 'habits.json.lock');
  fs.writeFileSync(lock, String(process.pid));
  assert.match(callTool(run, { action: 'learn' }).text, /already learning/);
  fs.writeFileSync(lock, String(spawnSync(process.execPath, ['-e', '0']).pid)); // The learner was killed.
  assert.match(callTool(run, { action: 'learn' }).text, /No habit changed/);
  const folder = path.join(home, '.claude', 'projects', '-app');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'a.jsonl'), JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'user', content: 'no close button' } }));
  const failed = callTool(run, { action: 'learn' });
  assert.equal(failed.isError, true);
  assert.match(failed.text, /Learning failed: claude execution failed/);
  fs.writeFileSync(path.join(bin, 'claude'), `#!${process.execPath}
const isReview = require('node:fs').readFileSync(0, 'utf8').startsWith('A model proposed');
console.log(JSON.stringify(isReview ? { requirements: [] } : { changes: [{ action: 'add', id: 'no-close', category: 'product', rule: 'No close button', reason: 'r' }] }));
`, { mode: 0o755 });
  assert.match(callTool(run, { action: 'learn' }).text, /^Learned: No close button/);
  assert.equal(read().habits.length, 1);
});

test('the hook works through a symbolic link', { skip: process.platform === 'win32' }, t => {
  const { home, run } = setup(t, { mode: 'auto', habits: [habit] });
  const link = path.join(home, 'linked');
  fs.symlinkSync(path.dirname(cli), link);
  assert.match(run([path.join(link, 'habits-cli.mjs'), 'session-start', 'claude']), /Drawers/);
});

test('each host learns through its own CLI, or through the configured main model', { skip: process.platform === 'win32' }, t => {
  for (const [host, settings, expected] of [
    ['claude', undefined, /^claude -p .*--tools {2}--effort low$/],
    ['codex', undefined, /^codex exec --ephemeral .*--sandbox read-only --disable hooks/],
    ['claude', { default: { model: 'codex/gpt-x' } }, /^codex .*--model gpt-x -$/],
    ['codex', { mode: 'manual', default: { model: 'claude/opus' } }, /^codex (?!.*--model)/],
    ['codex', { default: { model: 'grok/fast' } }, /^codex (?!.*--model)/],
  ]) {
    const { home, bin, run, read } = setup(t, { mode: 'auto', habits: [] });
    if (settings) fs.writeFileSync(path.join(home, '.aipilot', 'agents.json'), JSON.stringify(settings));
    const folder = path.join(home, '.claude', 'projects', '-app');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'a.jsonl'), JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'user', content: 'no close button' } }));
    for (const name of ['claude', 'codex']) {
      fs.writeFileSync(path.join(bin, name), `#!${process.execPath}
const fs = require('node:fs');
const input = fs.readFileSync(0, 'utf8');
if (input.startsWith('A model proposed')) { console.log('{"requirements":[]}'); process.exit(); }
fs.writeFileSync(${JSON.stringify(path.join(home, 'call.json'))}, JSON.stringify({ call: ['${name}', ...process.argv.slice(2)].join(' '), input, routed: process.env.AIPILOT_ROUTED_STAGE }));
console.log(JSON.stringify({ changes: [{ action: 'add', id: 'no-close', category: 'product', rule: 'No close button', reason: 'r' }] }));
`, { mode: 0o755 });
    }
    run([cli, 'learn', host, 'new']);
    const { call, input, routed } = JSON.parse(fs.readFileSync(path.join(home, 'call.json'), 'utf8'));
    assert.match(call, expected);
    assert.match(input, /no close button/);
    assert.equal(routed, '1', 'The learner must not start another learner');
    assert.equal(read().habits[0].id, 'no-close');
  }
});

test('a missing CLI leaves the messages unread and keeps the error for the list', t => {
  const { home, run, read } = setup(t, { mode: 'auto', habits: [] });
  const folder = path.join(home, '.claude', 'projects', '-app');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'a.jsonl'), JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'user', content: 'no close button' } }));
  run([cli, 'learn', 'claude', 'new']);
  assert.equal(read().learnedUntil, undefined);
  assert.match(callTool(run, { action: 'list' }).text, /last error: claude execution failed/);
});

test('the MCP tool lists, deletes and restores habits, and is hidden from routed stages', t => {
  const { run, read } = setup(t, { mode: 'auto', habits: [habit] });
  const list = callTool(run, { action: 'list' });
  assert.ok(list.tools.includes('habits'));
  assert.match(list.text, /Active:\n- no-close \[product\].*\n {2}Why: said so/);
  callTool(run, { action: 'delete', id: 'no-close' });
  assert.equal(read().habits[0].deleted, true);
  callTool(run, { action: 'restore', id: 'no-close' });
  assert.equal(read().habits[0].deleted, false);
  assert.equal(callTool(run, { action: 'delete', id: 'other' }).isError, true);
  callTool(run, { action: 'off' });
  assert.equal(read().mode, 'off');
  assert.match(callTool(run, { action: 'learn' }).text, /Choose auto or manual first/);
  callTool(run, { action: 'manual' });
  assert.equal(read().mode, 'manual');
  assert.equal(callTool(run, { action: 'learn', last: 'many' }).isError, true);
  const routed = callTool(run, { action: 'list' }, { env: { AIPILOT_ROUTED_STAGE: '1' } });
  assert.ok(!routed.tools.includes('habits'));
  assert.equal(routed.isError, true);
});
