const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createInterface } = require('node:readline');
const test = require('node:test');

const cli = path.resolve(__dirname, '../skills/workflow-orchestrator/scripts/habits-cli.mjs');
const server = path.resolve(__dirname, '../skills/workflow-orchestrator/scripts/config-server.mjs');
const habit = { id: 'no-close', category: 'product', rule: 'Drawers have no close button', reason: 'said so', updated: '2026-01-01' };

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
  return { home, file, bin, run, read };
}

function callTool(run, args = {}, options) {
  const input = [{ id: 1, method: 'tools/list' }, { id: 2, method: 'tools/call', params: { name: 'habits', arguments: args } }]
    .map(message => JSON.stringify({ jsonrpc: '2.0', ...message })).join('\n') + '\n';
  const [list, call] = run([server], { input, ...options }).trim().split('\n').map(line => JSON.parse(line).result);
  return { tools: list.tools, text: call.content[0].text, isError: !!call.isError };
}

async function callForm(t, { home, bin }, answer, { env = {} } = {}) {
  const child = spawn(process.execPath, [server], { cwd: home, env: { HOME: home, PATH: bin, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  t.after(() => child.kill());
  const waiting = new Map();
  const forms = [];
  let id = 0;
  const write = message => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  createInterface({ input: child.stdout }).on('line', line => {
    const message = JSON.parse(line);
    if (message.method === 'elicitation/create') {
      forms.push(message.params);
      return Promise.resolve(answer(message.params, forms.length - 1)).then(result => write({ id: message.id, result }));
    }
    waiting.get(message.id)?.(message);
  });
  const call = (method, params) => new Promise(done => {
    const requestId = ++id;
    waiting.set(requestId, done);
    write({ id: requestId, method, params });
  });
  await call('initialize', { protocolVersion: '2025-06-18', capabilities: { elicitation: { form: {} } }, clientInfo: { name: 'test' } });
  write({ method: 'notifications/initialized' });
  const reply = await call('tools/call', { name: 'habits', arguments: {} });
  return { forms, text: reply.result.content[0].text, isError: !!reply.result.isError };
}

const accept = values => ({ action: 'accept', content: values });
const pick = value => accept({ '01_choice': value });

test('the session hook adds habits only when they are not off, warns when full, and never runs in a routed stage', t => {
  const on = setup(t, { mode: 'auto', habits: [habit] });
  const parsed = JSON.parse(on.run([cli, 'session-start', 'claude']));
  assert.equal(parsed.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(parsed.hookSpecificOutput.additionalContext, /Drawers have no close button/);
  assert.equal(parsed.systemMessage, undefined);
  const full = setup(t, { mode: 'manual', settings: { maxActive: 1 }, skipped: ['Second'], habits: [habit] });
  assert.match(JSON.parse(full.run([cli, 'session-start', 'claude'])).systemMessage, /skipped 1 new habit/);
  assert.equal(on.run([cli, 'session-start', 'codex'], { env: { AIPILOT_ROUTED_STAGE: '1' } }), '');
  assert.equal(setup(t, { mode: 'off', habits: [habit] }).run([cli, 'session-start', 'claude']), '');
  const fresh = setup(t);
  assert.equal(fresh.run([cli, 'session-start', 'claude']), '');
  assert.deepEqual(fs.readdirSync(path.join(fresh.home, '.aipilot')), [], 'The default never starts the learner');
});

test('the session-end hook learns in auto mode even for one new message, and skips manual, off, and routed stages', { skip: process.platform === 'win32' }, async t => {
  const writeSession = home => {
    const folder = path.join(home, '.claude', 'projects', '-app');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'a.jsonl'), JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'user', content: 'no close button' } }));
  };
  const writeFakeClaude = bin => fs.writeFileSync(path.join(bin, 'claude'), `#!${process.execPath}
const isReview = require('node:fs').readFileSync(0, 'utf8').startsWith('A model proposed');
console.log(JSON.stringify(isReview ? { requirements: [] } : { changes: [{ action: 'add', id: 'no-close', category: 'product', rule: 'No close button', reason: 'r' }] }));
`, { mode: 0o755 });

  const auto = setup(t, { mode: 'auto', habits: [] });
  writeSession(auto.home);
  writeFakeClaude(auto.bin);
  auto.run([cli, 'session-end', 'claude']);
  const deadline = Date.now() + 5_000;
  while (auto.read().habits.length === 0 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(auto.read().habits[0].id, 'no-close');

  const routed = setup(t, { mode: 'auto', habits: [] });
  writeSession(routed.home);
  writeFakeClaude(routed.bin);
  routed.run([cli, 'session-end', 'claude'], { env: { AIPILOT_ROUTED_STAGE: '1' } });
  const manual = setup(t, { mode: 'manual', habits: [] });
  writeSession(manual.home);
  writeFakeClaude(manual.bin);
  manual.run([cli, 'session-end', 'claude']);
  await new Promise(resolve => setTimeout(resolve, 250));
  assert.equal(routed.read().habits.length, 0);
  assert.equal(manual.read().habits.length, 0);
});

test('an unreadable habits file does not disturb a new session, but the tool reports it', t => {
  const { home, run } = setup(t);
  fs.writeFileSync(path.join(home, '.aipilot', 'habits.json'), 'broken');
  assert.equal(run([cli, 'session-start', 'claude']), '');
  assert.equal(callTool(run).isError, true);
});

test('the learn action reports what changed, skipped rules, or why it failed', { skip: process.platform === 'win32' }, async t => {
  const env = setup(t, { mode: 'manual', settings: { maxActive: 1 }, habits: [], lastError: 'old' });
  const learnViaMenu = () => callForm(t, env, (_, index) => [pick('learn'), pick('new')][index]);
  const lock = path.join(env.home, '.aipilot', 'habits.json.lock');
  fs.writeFileSync(lock, String(process.pid));
  assert.match((await learnViaMenu()).text, /already learning/);
  fs.writeFileSync(lock, String(spawnSync(process.execPath, ['-e', '0']).pid)); // The learner was killed.
  assert.match((await learnViaMenu()).text, /No habit changed/);
  const folder = path.join(env.home, '.claude', 'projects', '-app');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'a.jsonl'), JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'user', content: 'no close button' } }));
  const failed = await learnViaMenu();
  assert.equal(failed.isError, true);
  assert.match(failed.text, /Learning failed: claude execution failed/);
  fs.writeFileSync(path.join(env.bin, 'claude'), `#!${process.execPath}
const isReview = require('node:fs').readFileSync(0, 'utf8').startsWith('A model proposed');
console.log(JSON.stringify(isReview ? { requirements: [] } : { changes: [
  { action: 'add', id: 'no-close', category: 'product', rule: 'No close button', reason: 'r' },
  { action: 'add', id: 'extra', category: 'product', rule: 'Extra rule', reason: 'r2' },
] }));
`, { mode: 0o755 });
  const learned = await learnViaMenu();
  assert.match(learned.text, /^Learned: No close button/);
  assert.match(learned.text, /skipped 1 new habit/);
  assert.equal(env.read().habits.length, 1);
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

test('a missing CLI leaves the messages unread and keeps the error for the fallback tables', t => {
  const { home, run, read } = setup(t, { mode: 'auto', habits: [] });
  const folder = path.join(home, '.claude', 'projects', '-app');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'a.jsonl'), JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'user', content: 'no close button' } }));
  run([cli, 'learn', 'claude', 'new']);
  assert.equal(read().learnedUntil, undefined);
  assert.match(callTool(run).text, /last error: claude execution failed/);
});

test('the MCP tool takes no arguments, falls back without forms or in print mode, and is hidden from routed stages', async t => {
  const env = setup(t, { mode: 'auto', habits: [habit] });
  const list = callTool(env.run);
  const habitsSchema = list.tools.find(tool => tool.name === 'habits');
  assert.ok(habitsSchema);
  assert.deepEqual(habitsSchema.inputSchema, { type: 'object', properties: {}, additionalProperties: false });
  assert.match(list.text, /\| # \| ID \| Habit \| Why \| Updated \|/);
  assert.match(list.text, /\| 1 \| no-close \| Drawers have no close button \| said so \| 2026-01-01 \|/);
  assert.match(list.text, /This host cannot show the habits menu/);

  const printMode = await callForm(t, env, () => assert.fail('Print mode must not show forms'), { env: { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' } });
  assert.equal(printMode.forms.length, 0);
  assert.match(printMode.text, /\| 1 \| no-close \|/);

  const routed = callTool(env.run, {}, { env: { AIPILOT_ROUTED_STAGE: '1' } });
  assert.ok(!routed.tools.some(tool => tool.name === 'habits'));
  assert.equal(routed.isError, true);
});

test('the habits MCP menu views tables, deletes, restores, retries custom counts, and confirms dropping deleted habits', async t => {
  const deleted = (id, updated) => ({ id, category: 'engineering', rule: `Deleted ${id}`, reason: 'old', updated, deleted: true });
  const env = setup(t, { mode: 'manual', settings: { maxActive: 1, maxDeleted: 25 }, habits: [
    habit,
    ...Array.from({ length: 21 }, (_, i) => deleted(`d${i}`, `2026-01-${String(i + 1).padStart(2, '0')}`)),
  ] });

  const view = await callForm(t, env, () => pick('view'));
  assert.match(view.text, /\| # \| Habit \| Why \| Updated \|/);
  assert.doesNotMatch(view.text, /no-close/);

  // Restoring when full stops with a clear message.
  const fullRestore = await callForm(t, env, (_, i) => [pick('restore'), pick('d0'), pick('yes'), { action: 'cancel' }][i]);
  assert.match(fullRestore.text, /The habit list is full/);
  assert.equal(env.read().habits.find(h => h.id === 'd0').deleted, true);

  // Delete then restore (deleting the last active habit returns to the main menu automatically).
  const delRestore = await callForm(t, env, (_, i) => [
    pick('delete'), pick('no-close'), pick('yes'),
    pick('restore'), pick('no-close'), pick('yes'), pick('_back'),
    { action: 'cancel' },
  ][i]);
  assert.match(delRestore.text, /Deleted: Drawers have no close button/);
  assert.match(delRestore.text, /Restored: Drawers have no close button/);
  assert.equal(env.read().habits.find(h => h.id === 'no-close').deleted, false);

  // Custom message count retries on invalid input.
  const retry = await callForm(t, env, (_, i) => [
    pick('learn'), pick('custom'), accept({ '01_count': 'many' }), accept({ '01_count': '80' }),
  ][i]);
  assert.match(retry.forms[3].message, /⚠/);
  assert.match(retry.text, /No habit changed/);

  // Lowering maxDeleted asks confirmation; confirming drops oldest deleted habits.
  const cancelDrop = await callForm(t, env, (_, i) => [
    pick('settings'), accept({ '01_mode': 'manual', '02_minimumNew': '20', '03_maxActive': '30', '04_maxDeleted': '20' }),
    pick('_back'), { action: 'cancel' },
  ][i]);
  assert.match(cancelDrop.forms[2].message, /removes the 1 oldest deleted habits/);
  assert.equal(env.read().settings.maxDeleted, 25);

  const confirmDrop = await callForm(t, env, (_, i) => [
    pick('settings'), accept({ '01_mode': 'off', '02_minimumNew': '20', '03_maxActive': '30', '04_maxDeleted': '20' }),
    pick('yes'), { action: 'cancel' },
  ][i]);
  assert.match(confirmDrop.text, /Saved the habit settings\. Mode: off\./);
  assert.equal(env.read().settings.maxDeleted, 20);
  assert.equal(env.read().habits.filter(h => h.deleted).length, 20);
  assert.ok(!env.read().habits.some(h => h.id === 'd0'));
});
