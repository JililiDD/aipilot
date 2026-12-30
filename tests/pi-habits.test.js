const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { piSessionRoots, openHabitsMenu } = require('../extensions/lib/habits.ts');
const { isJudgeTask } = require('../extensions/lib/routing.ts');

let habits;
test.before(async () => { habits = await import('../skills/workflow-orchestrator/scripts/habits.mjs'); });

const isReview = prompt => prompt.startsWith('A model proposed');
/** Learns with a synthetic model that accepts every proposal in the review. */
const learn = (sessions, ask, options, file) =>
  habits.learn(sessions, async prompt => isReview(prompt) ? '{"requirements":[]}' : ask(prompt), options, file);

const add = (id, rule = `Rule ${id}`, category = 'product') => ({ action: 'add', id, category, rule, reason: 'said so' });
const reply = (...changes) => JSON.stringify({ changes });

function setup(t, store) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-habits-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'home', 'habits.json');
  const pi = path.join(dir, 'sessions');
  const sessions = { pi, claude: path.join(dir, 'claude'), codex: path.join(dir, 'codex') };
  if (store) {
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, JSON.stringify(store));
  }
  let day = 1;
  function say(texts, folder = '--home-me-app--') {
    const target = path.join(pi, folder);
    fs.mkdirSync(target, { recursive: true });
    const lines = texts.map(content => JSON.stringify({
      type: 'message', timestamp: `2026-01-${String(day++).padStart(2, '0')}T10:00:00.000Z`, message: { role: 'user', content },
    }));
    const header = JSON.stringify({ type: 'session', cwd: '/home/me/app' });
    fs.writeFileSync(path.join(target, `${day}.jsonl`), [header, ...lines, '{"type":"message","message":{"role":"user"'].join('\n'));
  }
  return { file, sessions, say, read: () => habits.loadHabits(file) };
}

test('nothing is read or written until the user asks to learn', async t => {
  const { file, sessions, say } = setup(t);
  say(['delete the subtitle']);
  assert.deepEqual(habits.loadHabits(file), { mode: 'manual', habits: [] });
  assert.equal(habits.describeHabits(habits.loadHabits(file)), undefined);
  assert.equal(fs.existsSync(file), false);
  await learn(sessions, async () => reply(add('fine')), {}, file);
  assert.equal(habits.loadHabits(file).mode, 'manual');
  assert.match(habits.describeHabits(habits.loadHabits(file)), /Rule fine/);
});

test('only text that the user typed is read', async t => {
  const { sessions, say } = setup(t);
  say([
    'delete the subtitle', [{ type: 'text', text: 'one\n line' }, { type: 'image', data: 'x' }], 'ok',
    '[Orca: your items]', '<skill name="x">', '# AGENTS.md', 'x'.repeat(2000), 'token sk-abcdefghijklmnop1234 leaked',
  ]);
  say(['sub-agent task'], '--home-me-app--/child');
  const messages = await habits.readMessages(sessions);
  assert.deepEqual(messages.map(({ text }) => text), ['delete the subtitle', 'one line', 'token [secret] leaked']);
  assert.equal(messages[0].project, 'app');
  assert.deepEqual((await habits.readMessages(sessions, messages[1].time)).map(({ text }) => text), ['token [secret] leaked']);
});

test('pasted blocks, slash commands, interruptions, and secrets are filtered without losing typed text', async t => {
  const { sessions, say } = setup(t);
  say([
    'Keep this <pasted_content title="clipboard">pasted secret text</pasted_content> please',
    '<command-name>/aipilot</command-name><command-args>quick fix the label</command-args>',
    '<command-name>/aipilot</command-name><command-args>   </command-args>',
    '<command-name>/aipilot</command-name>',
    '[Request interrupted by user]',
    'token sk-abcdefghijklmnop1234 and ghp_abcdefghijklmnop1234',
    'x'.repeat(1501),
    'x'.repeat(1500),
  ]);
  assert.deepEqual((await habits.readMessages(sessions)).map(({ text }) => text), [
    'Keep this please', '/aipilot quick fix the label', 'token [secret] and [secret]', 'x'.repeat(1500),
  ]);
});

test('Claude Code and Codex sessions count only when a person typed the message', async t => {
  const { sessions } = setup(t);
  const write = (file, entries) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, entries.map(entry => JSON.stringify(entry)).join('\n'));
  };
  const claude = (content, extra) => ({ type: 'user', cwd: '/home/me/web', timestamp: '2026-01-02T10:00:00.000Z', message: { role: 'user', content }, ...extra });
  write(path.join(sessions.claude, '-home-me-web', 'a.jsonl'), [
    { type: 'summary' }, claude('typed in claude'), claude('scripted', { entrypoint: 'sdk-cli' }), claude('skill body', { isMeta: true }),
    claude('sub-agent', { isSidechain: true }), claude([{ type: 'tool_result', content: 'output' }]),
  ]);
  const codex = (source, text) => [
    { type: 'session_meta', timestamp: '2026-01-03T09:00:00.000Z', payload: { cwd: 'C:\\work\\api', source } },
    { type: 'response_item', timestamp: '2026-01-03T10:00:00.000Z', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } },
  ];
  const day = path.join(sessions.codex, '2026', '01', '03');
  write(path.join(day, 'a.jsonl'), codex('cli', 'typed in codex'));
  write(path.join(day, 'b.jsonl'), codex('exec', 'scripted in codex'));
  write(path.join(day, 'c.jsonl'), codex({ subagent: 'review' }, 'sub-agent in codex'));
  assert.deepEqual((await habits.readMessages(sessions)).map(({ project, text }) => [project, text]),
    [['web', 'typed in claude'], ['api', 'typed in codex']]);
});

test('a habit is learned, softly deleted when the user reverses it, and restored on request', async t => {
  const { file, sessions, say, read } = setup(t, { mode: 'auto', habits: [] });
  say(['no close button on drawers']);
  await learn(sessions, async () => reply(add('no-close')), {}, file);
  assert.match(habits.describeHabits(read()), /\[product\] Rule no-close/);

  say(['put the close button back on every drawer']);
  await learn(sessions, async prompt => {
    assert.match(prompt, /ACTIVE HABITS\n.*no-close/);
    assert.match(prompt, /put the close button back/);
    assert.doesNotMatch(prompt.split('NEW MESSAGES')[1], /no close button on drawers/, 'A learned message is not new again');
    return reply({ action: 'delete', id: 'no-close', reason: 'reversed' });
  }, {}, file);
  assert.equal(habits.describeHabits(read()), undefined);
  assert.equal(read().habits[0].deleted, true);

  say(['remove the close button again']);
  await learn(sessions, async prompt => {
    assert.match(prompt, /DELETED HABITS\n.*no-close/);
    return `Here it is:\n${reply(add('no-close', 'No close button'))}`;
  }, {}, file);
  assert.equal(read().habits.length, 1);
  assert.match(habits.describeHabits(read()), /No close button/);
});

test('a failed batch changes no habit and is read again', async t => {
  const { file, sessions, say, read } = setup(t, { mode: 'auto', habits: [] });
  say(['delete the subtitle']);
  for (const bad of ['not json', '{"changes":{}}', reply(add('fine'), { action: 'add', id: '../x', category: 'product', rule: 'x' }),
    reply(add('x', 'Rule', 'security'))]) {
    await assert.rejects(learn(sessions, async () => bad, {}, file));
    assert.deepEqual(read().habits, []);
    assert.equal(read().learnedUntil, undefined);
    assert.ok(read().lastError);
  }
  await learn(sessions, async () => reply(add('fine')), {}, file);
  assert.equal(read().habits.length, 1);
  assert.equal(read().lastError, undefined);
});

test('few new messages, a running learner and a late opt-out write nothing', async t => {
  const { file, sessions, say, read } = setup(t, { mode: 'auto', habits: [] });
  say(['delete the subtitle']);
  assert.deepEqual(await learn(sessions, () => assert.fail('No model call'), { minimum: 2 }, file), []);
  fs.writeFileSync(`${file}.lock`, String(process.pid));
  assert.equal(await learn(sessions, () => assert.fail('No model call'), {}, file), undefined);
  assert.equal(habits.isLearning(file), true);
  const old = new Date(Date.now() - 3_600_000);
  fs.utimesSync(`${file}.lock`, old, old);
  await learn(sessions, async () => {
    habits.updateHabits(store => { store.mode = 'off'; }, file);
    return reply(add('late'));
  }, {}, file);
  assert.deepEqual(read().habits, []);
  assert.equal(fs.existsSync(`${file}.lock`), false);
});

test('batches cover all messages and the active list stays bounded', () => {
  const messages = Array.from({ length: 700 }, (_, i) => ({ time: String(i), project: 'app', text: 'hello' }));
  assert.equal(habits.nextBatch(messages).length, 100);
  assert.equal(habits.nextBatch(messages.slice(0, 5)).length, 5);
  const long = messages.slice(0, 3).map(message => ({ ...message, text: 'x'.repeat(50_000) }));
  assert.equal(habits.nextBatch(long).length, 1);
  const store = { mode: 'auto', habits: [] };
  habits.applyChanges(store, Array.from({ length: 30 }, (_, i) => add(`h${i}`)), 'now');
  assert.deepEqual(habits.applyChanges(store, [add('extra')], 'now'), []);
  assert.equal(habits.applyChanges(store, [add('extra'), { action: 'delete', id: 'h0' }], 'now').length, 2);
  assert.deepEqual(habits.applyChanges(store, [{ action: 'update', id: 'none', category: 'product', rule: 'x' }], 'now'), []);
});

test('a new batch comes with earlier messages, but not with those from the time when habits were off', async t => {
  const { file, sessions, say } = setup(t, { mode: 'auto', habits: [], learnedUntil: '2026-01-03T10:00:00.000Z',
    pauses: [{ from: '2026-01-01T09:00:00.000Z', to: '2026-01-01T11:00:00.000Z' }] });
  say(['sent while off', 'keep names on one line', 'something else', 'do not wrap this name']);
  await learn(sessions, async prompt => {
    const [earlier, recent] = prompt.split('EARLIER MESSAGES')[1].split('NEW MESSAGES');
    assert.match(earlier, /keep names on one line[\s\S]*something else/);
    assert.doesNotMatch(prompt, /sent while off/);
    assert.match(recent, /do not wrap this name/);
    return reply();
  }, {}, file);
});

test('a manual run covers the chosen number of messages and leaves older unread ones for later', async t => {
  const { file, sessions, say, read } = setup(t, { mode: 'manual', habits: [] });
  say(['first message', 'second message', 'third message']);
  const recent = async (options, expected) => {
    await learn(sessions, async prompt => {
      assert.equal(prompt.split('NEW MESSAGES')[1].match(/ message/g).length, expected);
      return reply();
    }, options, file);
  };
  await recent({ recent: 1 }, 1);
  assert.equal(read().learnedUntil, undefined);
  await recent({}, 3);
  assert.equal(read().learnedUntil, '2026-01-03T10:00:00.000Z');
  assert.deepEqual(await learn(sessions, () => assert.fail('Nothing is new'), {}, file), []);
  await recent({ recent: 2 }, 2);
  await recent({ recent: habits.parseRecent('all') }, 3);
  assert.equal(read().learnedUntil, '2026-01-03T10:00:00.000Z');
  for (const bad of ['0', '-1', '1.5', 'many', '']) assert.throws(() => habits.parseRecent(bad), /number of messages/);
});

test('learning again from old messages keeps the time of a newer habit', () => {
  const store = { mode: 'auto', habits: [{ id: 'a', category: 'product', rule: 'New', reason: '', updated: '2026-02-01' }] };
  habits.applyChanges(store, [{ action: 'update', id: 'a', category: 'product', rule: 'Merged' }], '2026-01-01');
  assert.equal(store.habits[0].updated, '2026-02-01');
  assert.match(habits.learningPrompt(store.habits, []), /"updated":"2026-02-01"/);
});

test('the habits menu lists, deletes, restores, learns and edits settings with confirmation', async t => {
  const deleted = (id, updated) => ({ id, category: 'engineering', rule: `Deleted ${id}`, reason: 'old', updated, deleted: true });
  const { file, read } = setup(t, { mode: 'off', learnedUntil: '2026-01-01T00:00:00.000Z', settings: { maxDeleted: 25 }, habits: [
    { id: 'a', category: 'product', rule: 'Rule a', reason: 'said so', updated: '2026-01-02' },
    deleted('d1', '2026-01-01'),
    deleted('d2', '2026-01-03'),
  ] });
  const started = [];
  const notices = [];
  const screens = [];
  const picks = [];
  const inputs = [];
  const ctx = { ui: {
    notify: (message, level) => notices.push({ message, level }),
    input: async (title, placeholder) => { screens.push({ title, placeholder }); return inputs.shift(); },
    select: async (title, options) => {
      screens.push({ title, options });
      const pick = picks.shift();
      if (pick !== undefined) assert.ok(options.includes(pick), `Expected ${pick} in ${options.join(', ')}`);
      return pick;
    },
  } };
  const run = () => openHabitsMenu(ctx, recent => started.push(recent), file);

  // Off mode hides Learn now; View all shows grouped list.
  picks.push('View all habits and reasons');
  await run();
  assert.match(screens[0].title, /off · 1\/30 habits/);
  assert.ok(!screens[0].options.includes('Learn now'));
  assert.match(notices[0].message, /product \(1\)\n1\. Rule a\n {3}Why: said so/);

  // Delete a habit (deleting the last active habit returns to the main menu automatically).
  picks.push('Delete a habit (1)', '1. [product] Rule a', 'Delete', undefined);
  await run();
  assert.equal(read().habits.find(h => h.id === 'a').deleted, true);

  // Restore a habit.
  picks.push('Restore a deleted habit (3)', '1. [product] Rule a', 'Restore', 'Back', undefined);
  await run();
  assert.equal(read().habits.find(h => h.id === 'a').deleted, false);

  // Settings: change mode to manual, change minimumNew, and lower maxDeleted (0 expired so no prompt).
  picks.push('Settings', 'Mode: off', 'Manual — learn only when asked', 'New messages before automatic learning: 10', '20',
    'Most deleted habits to keep: 25', '20', 'Back', undefined);
  await run();
  assert.equal(read().mode, 'manual');
  assert.equal(read().settings.minimumNew, 20);
  assert.equal(read().settings.maxDeleted, 20);
  assert.deepEqual(started, []);

  // Learn now with custom number.
  picks.push('Learn now', 'Another number…');
  inputs.push('80');
  await run();
  picks.push('Learn now', 'Last 50 messages');
  await run();
  picks.push('Learn now', 'New messages since last time (2026-01-01)');
  await run();
  assert.deepEqual(started, [80, 50, undefined]);

  // Settings: switch to auto triggers immediate learning and closes the menu.
  picks.push('Settings', 'Mode: manual', 'Automatic — learn now and from future messages');
  await run();
  assert.equal(read().mode, 'auto');
  assert.deepEqual(started, [80, 50, undefined, undefined]);

  // Custom invalid range rejects with error.
  picks.push('Learn now', 'Another number…');
  inputs.push('many');
  await assert.rejects(run(), /number of messages/);

  // Lowering maxDeleted below deleted count asks for confirmation and drops oldest.
  habits.updateHabits(store => {
    store.settings.maxDeleted = 25;
    store.habits = Array.from({ length: 22 }, (_, i) => deleted(`x${i}`, `2026-01-${String(i + 1).padStart(2, '0')}`));
  }, file);
  picks.push('Settings', 'Most deleted habits to keep: 25', '20', 'Back', 'Most deleted habits to keep: 25', '20',
    'Save and remove 2 deleted habits', 'Back', undefined);
  await run();
  assert.equal(read().settings.maxDeleted, 20);
  assert.equal(read().habits.length, 20);
  assert.ok(!read().habits.some(h => h.id === 'x0' || h.id === 'x1'));
});

test('messages sent while habits were off are never used, and older unread ones are', async t => {
  const { file, sessions, say, read } = setup(t, { mode: 'manual', habits: [] });
  habits.saveSettings('off', undefined, file);
  habits.saveSettings('off', undefined, file);
  assert.equal(read().pauses.length, 1);
  assert.equal(read().pauses[0].to, undefined);
  habits.saveSettings('auto', undefined, file);
  assert.ok(read().pauses[0].to >= read().pauses[0].from);
  say(['before the pause', 'during the pause', 'after the pause']);
  habits.updateHabits(store => { store.pauses = [{ from: '2026-01-02T00:00:00.000Z', to: '2026-01-02T23:00:00.000Z' }]; }, file);
  for (const options of [{}, { recent: 3 }]) {
    await learn(sessions, async prompt => {
      assert.match(prompt, /before the pause[\s\S]*after the pause/);
      assert.doesNotMatch(prompt, /during the pause/);
      return reply();
    }, options, file);
  }
});

test('a proposal that is a requirement of one product is not stored', async t => {
  const { file, sessions, say, read } = setup(t, { mode: 'manual', habits: [{ id: 'old', category: 'product', rule: 'Old', reason: '', updated: '' }] });
  say(['show the chess clock in red', 'no close button']);
  const update = { action: 'update', id: 'old', category: 'product', rule: 'Changed' };
  let reviews = 0;
  await habits.learn(sessions, async prompt => {
    if (!isReview(prompt)) return reply(add('clock'), add('no-close'), update);
    reviews++;
    assert.match(prompt, /"id":"clock"[\s\S]*"id":"no-close"/);
    assert.doesNotMatch(prompt, /Changed/);
    return '{"requirements":["clock","old"]}';
  }, {}, file);
  assert.equal(reviews, 1);
  assert.deepEqual(read().habits.map(({ id, rule }) => [id, rule]), [['old', 'Changed'], ['no-close', 'Rule no-close']]);
});

test('without a proposal there is no review, and a failed review stores nothing', async t => {
  const { file, sessions, say, read } = setup(t, { mode: 'manual', habits: [] });
  say(['no close button']);
  await assert.rejects(habits.learn(sessions, async prompt => isReview(prompt) ? '{}' : reply(add('no-close')), {}, file), /no list of requirements/);
  assert.deepEqual(read().habits, []);
  assert.equal(read().learnedUntil, undefined);
  await habits.learn(sessions, async prompt => isReview(prompt) ? assert.fail('Nothing to review') : reply(), {}, file);
  assert.ok(read().learnedUntil);
});

test('a lock from a closed host does not stop learning', async t => {
  const { file, sessions, say, read } = setup(t, { mode: 'manual', habits: [] });
  say(['delete the subtitle']);
  const { pid } = spawnSync(process.execPath, ['-e', '0']);
  fs.writeFileSync(`${file}.lock`, String(pid));
  assert.equal(habits.isLearning(file), false);
  await learn(sessions, async () => reply(add('fine')), {}, file);
  assert.equal(read().habits.length, 1);
});

test('an old error does not look like the result of a new run', async t => {
  const { file, sessions, read } = setup(t, { mode: 'manual', habits: [], lastError: 'old' });
  await learn(sessions, () => assert.fail('Nothing to learn'), {}, file);
  assert.equal(read().lastError, undefined);
});

test('earlier messages stay within a length limit', () => {
  const message = text => ({ time: '', project: '', text });
  assert.equal(habits.lastMessages(Array.from({ length: 300 }, () => message('short'))).length, 100);
  const long = Array.from({ length: 100 }, (_, i) => message(String(i).padEnd(1_500, 'x')));
  assert.deepEqual(habits.lastMessages(long), long.slice(-13));
});

test('the user sees what changed', () => {
  const state = (...list) => ({ mode: 'manual', habits: list.map(([id, rule, deleted]) => ({ id, rule, deleted })) });
  const before = state(['same', 'Same'], ['edit', 'Old'], ['gone', 'Gone'], ['back', 'Back', true]);
  const after = state(['same', 'Same', false], ['edit', 'New'], ['gone', 'Gone', true], ['back', 'Back'], ['new', 'Added']);
  assert.equal(habits.describeDifference(before, after), 'Updated: New\nDeleted: Gone\nRestored: Back\nLearned: Added');
  assert.equal(habits.describeDifference(after, after), 'No habit changed.');
});

test('judges get only habits that can explain a finding', () => {
  const store = { mode: 'auto', habits: ['product', 'collaboration', 'engineering'].map(category =>
    ({ id: category, category, rule: `Rule ${category}`, reason: '', updated: '' })) };
  assert.doesNotMatch(habits.describeHabits(store, ['product', 'engineering']), /Rule collaboration/);
  assert.equal(habits.describeHabits({ ...store, mode: 'off' }), undefined);
  assert.equal(isJudgeTask({ task: '[aipilot:code-reviewer] check' }), true);
  assert.equal(isJudgeTask({ task: 'check' }), false);
  assert.equal(piSessionRoots('/s/--home-me--').pi, '/s');
  assert.equal(piSessionRoots('/custom').pi, '/custom');
  assert.ok(piSessionRoots('').pi.endsWith('sessions'));
});

test('settings fall back on invalid values, skipped rules warn only while full, and restore respects maxActive', async t => {
  assert.deepEqual(habits.settingsOf({ mode: 'manual', habits: [] }), { minimumNew: 10, maxActive: 30, maxDeleted: 50 });
  assert.deepEqual(habits.settingsOf({ mode: 'manual', settings: { minimumNew: 0, maxActive: 1.5, maxDeleted: 'x' }, habits: [] }),
    { minimumNew: 10, maxActive: 30, maxDeleted: 50 });
  const { file, sessions, say, read } = setup(t, { mode: 'manual', settings: { maxActive: 1, maxDeleted: 2 }, habits: [
    { id: 'one', category: 'product', rule: 'First', reason: 'r1', updated: '2026-01-01' },
    { id: 'del', category: 'product', rule: 'Gone', reason: 'r2', updated: '2026-01-02', deleted: true },
  ] });
  assert.throws(() => habits.setDeleted('del', false, file), /full/);
  say(['second message']);
  await learn(sessions, async () => reply(add('two', 'Second')), {}, file);
  assert.deepEqual(read().skipped, ['Second']);
  assert.match(habits.describeSkipped(read()), /skipped 1 new habit/);
  assert.match(habits.describeState(read()), /1\/1 habits.*the list is full/);
  assert.match(habits.learningPrompt(read().habits, []), /later "updated" time/);
  habits.setDeleted('one', true, file);
  assert.equal(habits.describeSkipped(read()), undefined);
  assert.doesNotMatch(habits.describeTables(read(), { ids: true }), /First/);
  habits.setDeleted('del', false, file);
  assert.match(habits.describeTables({ mode: 'manual', habits: [{ id: 'p', category: 'product', rule: 'A | B', reason: 'r\n2', updated: '2026-01-03T00:00:00Z' }] }),
    /\| 1 \| A \\\| B \| r 2 \| 2026-01-03 \|/);
  assert.match(habits.describeTables({ mode: 'manual', habits: [{ id: 'p', category: 'product', rule: 'A', reason: 'r', updated: '2026-01-03' }] }, { ids: true }),
    /\| 1 \| p \| A \| r \| 2026-01-03 \|/);
  say(['third message']);
  await learn(sessions, async () => reply(), {}, file);
  assert.equal(read().skipped, undefined);
});
