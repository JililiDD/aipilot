import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { configPaths, saveConfig } from '../skills/workflow-orchestrator/scripts/agent-config.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codexStages } from '../skills/workflow-orchestrator/scripts/codex-stage.mjs';
import { merge, parseConfig } from '../skills/workflow-orchestrator/scripts/config-core.mjs';

test('the TUI switch is a boolean, and a project value overrides the global one', () => {
  assert.throws(() => parseConfig({ codexTuiSwitch: 'yes' }), /true or false/);
  assert.equal(merge(parseConfig({ codexTuiSwitch: true }), parseConfig({ codexTuiSwitch: false })).codexTuiSwitch, false);
  assert.equal(merge({ codexTuiSwitch: true }, {}).codexTuiSwitch, true);
  assert.equal(merge({}, {}).codexTuiSwitch, undefined);
});

const thread = '01a27cc6-0adb-7fe3-ba7a-620b45cdd84d';
const first = '01a27cc6-0b85-7e51-87b4-3b834302accd';
const terra = { model: 'codex/terra', thinking: 'medium' };

// A synthetic shared Codex server. Tests change its state to model interruptions, queues and user choices.
function codex(t, { feature = false, applied = true, routes = { 'dev-builder': terra }, switching = { on: true } } = {}) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'aipilot-codex-stage-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const calls = [];
  const state = {
    thread: { id: thread, sessionId: thread, cwd, originator: 'codex-tui', threadSource: 'user',
      parentThreadId: null, forkedFromId: null, attachedToThreadId: null,
      model: 'luna', reasoningEffort: 'low', status: { type: 'active', activeFlags: [] } },
    turns: [{ id: first, rootTurnId: first, status: 'inProgress', error: null, items: [], metadata: null }],
    queue: [],
  };
  let closed;
  const done = new Promise(resolve => { closed = resolve; });
  const handlers = {
    'thread/read': () => ({ thread: structuredClone(state.thread) }),
    'thread/turns/list': () => ({ data: [structuredClone(state.turns.at(-1))], nextCursor: null }),
    'thread/queue/list': () => ({ data: state.queue, nextCursor: null }),
    'model/list': () => ({ data: ['luna', 'terra'].map(model => ({ model, hidden: false, defaultReasoningEffort: 'low',
      supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }] })) }),
    'experimentalFeature/list': () => ({ data: [{ name: 'step_model_switching', enabled: feature }] }),
    'turn/settings/update': () => { if (!applied) throw new Error('policy'); return { status: 'applied' }; },
    'turn/start': ({ model, effort }) => {
      const id = `01a27cc6-${String(state.turns.length).padStart(4, '0')}-7d82-b9e0-c8d000000000`;
      Object.assign(state.thread, { model, reasoningEffort: effort, status: { type: 'active', activeFlags: [] } });
      state.turns.push({ id, rootTurnId: id, status: 'inProgress', error: null, items: [], metadata: null });
      return { turn: structuredClone(state.turns.at(-1)) };
    },
    'thread/settings/update': ({ model, effort }) => { Object.assign(state.thread, { model, reasoningEffort: effort }); return {}; },
  };
  const rpc = {
    call: async (method, params) => { calls.push([method, params]); return handlers[method](params); },
    close: () => closed(),
  };
  const meta = (turn = first, model = 'luna', effort = 'low', extra = {}) => ({
    plugin_id: 'aipilot@aipilot', callId: `call-${turn}`, threadId: thread, sessionId: thread,
    'x-codex-turn-metadata': { thread_id: thread, session_id: thread, turn_id: turn, thread_source: 'user',
      turn_trigger: turn === first ? 'user' : undefined, model, reasoning_effort: effort, workspaces: { [cwd]: {} }, ...extra },
  });
  // The original turn ends with the given reply, recording the stage call.
  const finish = (text, status = 'completed') => (state.thread.status = { type: 'idle' }, Object.assign(state.turns[0], { status, items: [
    { type: 'userMessage' }, { type: 'agentMessage', text },
  ], metadata: { data: [{ sourceItemId: `call-${first}`, record: { type: 'mcpToolCall', pluginId: 'aipilot@aipilot', tool: 'stage' } }] } }));
  const warnings = [];
  let onWait = () => finish(marker);
  const stages = codexStages({ connect: async () => rpc, resolve: (_, stage) => routes[stage], enabled: () => switching.on,
    wait: async () => onWait(), warn: error => warnings.push(error) });
  const marker = 'AIPilot → dev-builder · terra (medium)';
  return { state, calls, meta, stages, done, warnings, marker, finish, setWait: fn => { onWait = fn; },
    started: () => calls.filter(([method]) => method === 'turn/start') };
}

test('by default the tool routes from call metadata and never opens the control socket', async t => {
  const routes = { 'dev-builder': terra, 'workflow-orchestrator': { model: 'codex/luna' },
    'product-spec-builder': { model: 'claude/sonnet' } };
  let opened = 0;
  const app = codex(t, { routes, switching: { on: false } });
  const stages = codexStages({ connect: async () => { opened++; }, resolve: (_, stage) => routes[stage], enabled: () => false });
  const route = stage => stages.enter({ stage }, app.meta());
  assert.match(await route('dev-builder'), /^Fork to codex\/terra\. .*router run dev-builder codex\/terra/);
  assert.match(await route('workflow-orchestrator'), /same thread/);
  assert.match(await route('product-spec-builder'), /Document handoff to claude\/sonnet/);
  assert.match(await route('release-builder'), /same thread/);
  assert.match(await stages.enter({ stage: 'dev-builder' }, app.meta(first, 'terra', 'medium')), /same thread/);
  assert.match(await stages.enter({ stage: 'dev-builder' }, app.meta(first, 'terra', 'high')), /Fork/);
  await assert.rejects(stages.enter({ stage: 'arbiter' }, app.meta()));
  assert.equal(opened, 0);
});

test('Manual keeps the current Codex model and never opens the control socket', async t => {
  const home = mkdtempSync(join(tmpdir(), 'aipilot-codex-home-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const previous = process.env.HOME;
  process.env.HOME = home;
  t.after(() => {
    if (previous === undefined) delete process.env.HOME;
    else process.env.HOME = previous;
  });
  const app = codex(t);
  const meta = app.meta();
  const { global, project } = configPaths(app.state.thread.cwd);
  saveConfig(global, { default: terra, codexTuiSwitch: true });
  saveConfig(project, { mode: 'manual', stages: { 'dev-builder': terra } });
  const stages = codexStages({ connect: async () => assert.fail('Manual must not open the control socket') });
  assert.match(await stages.enter({ stage: 'dev-builder' }, meta), /same thread: dev-builder/);
});

test('turning the switch off before the follow-up turn cancels it', async t => {
  const switching = { on: true };
  const app = codex(t, { switching });
  app.setWait(() => { app.finish(app.marker); switching.on = false; });
  await app.stages.enter({ stage: 'dev-builder' }, app.meta());
  await app.done;
  assert.equal(app.started().length, 0);
  assert.equal(app.warnings.length, 1);
});

test('a matching Codex model continues in the current turn without control changes', async t => {
  const app = codex(t, { routes: { 'dev-builder': { model: 'codex/luna', thinking: 'low' } } });
  assert.match(await app.stages.enter({ stage: 'dev-builder' }, app.meta()), /same thread/);
  assert.equal(app.started().length, 0);
  assert.deepEqual(app.calls.map(([method]) => method), ['thread/read', 'thread/turns/list']);
});

test('another Codex model starts one follow-up turn in the same thread and restores the defaults', async t => {
  const app = codex(t);
  const reply = await app.stages.enter({ stage: 'dev-builder' }, app.meta());
  assert.ok(reply.includes(app.marker));
  await app.done;
  assert.deepEqual(app.warnings, []);
  const [[, start]] = app.started();
  assert.deepEqual([start.threadId, start.model, start.effort], [thread, 'terra', 'medium']);
  assert.match(start.input[0].text, /not user approval: this session is now in dev-builder on terra/);
  assert.doesNotMatch(start.input[0].text, /Call aipilot\.stage/);
  assert.deepEqual([app.state.thread.model, app.state.thread.reasoningEffort], ['luna', 'low']);
  const next = app.state.turns[1].id;
  // Codex's metadata, not a model's extra call, proves that the follow-up turn runs the requested model.
  await assert.rejects(app.stages.enter({ stage: 'dev-builder' }, app.meta(next, 'luna', 'low')));
  await assert.rejects(app.stages.enter({ stage: 'dev-builder' }, app.meta(next, 'terra', 'high')));
  // The model may skip a repeated declaration and enter the next stage directly.
  const back = await app.stages.enter({ stage: 'release-builder' }, app.meta(next, 'terra', 'medium'));
  assert.match(back, /same thread: release-builder/);
  assert.match(await app.stages.enter({ stage: 'dev-builder' }, app.meta(next, 'terra', 'medium')), /same thread/);
  assert.equal(app.started().length, 1);
});

test('an interruption, another reply, user input, a queue or a settings change cancels the follow-up', async t => {
  const cases = {
    interrupted: app => app.finish(app.marker, 'interrupted'),
    reply: app => app.finish('Something else'),
    queued: app => { app.finish(app.marker); app.state.queue.push({ id: 'user' }); },
    model: app => { app.finish(app.marker); app.state.thread.model = 'terra'; },
    input: app => {
      app.finish(app.marker);
      app.state.thread.status = { type: 'active', activeFlags: [] };
      app.state.turns.push({ id: 'user-turn', rootTurnId: 'user-turn', status: 'inProgress' });
    },
  };
  for (const [name, change] of Object.entries(cases)) {
    const app = codex(t);
    app.setWait(() => change(app));
    await app.stages.enter({ stage: 'dev-builder' }, app.meta());
    await app.done;
    assert.equal(app.started().length, 0, name);
    assert.equal(app.warnings.length, 1, name);
  }
});

test('a configuration change before the follow-up turn cancels it', async t => {
  const routes = { 'dev-builder': terra };
  const app = codex(t, { routes });
  app.setWait(() => { app.finish(app.marker); routes['dev-builder'] = { model: 'codex/terra', thinking: 'low' }; });
  await app.stages.enter({ stage: 'dev-builder' }, app.meta());
  await app.done;
  assert.equal(app.started().length, 0);
});

test('an enabled step switch changes the current turn, and a refused one waits for the next turn', async t => {
  const now = codex(t, { feature: true });
  assert.match(await now.stages.enter({ stage: 'dev-builder' }, now.meta()), /Next step: terra/);
  assert.equal(now.started().length, 0);
  const later = codex(t, { feature: true, applied: false });
  assert.ok((await later.stages.enter({ stage: 'dev-builder' }, later.meta())).includes(later.marker));
  await later.done;
  assert.equal(later.started().length, 1);
});

test('without TUI metadata or control the tool falls back; other providers get a handoff', async t => {
  const app = codex(t, { routes: { 'dev-builder': { model: 'claude/sonnet' } } });
  assert.match(await app.stages.enter({ stage: 'dev-builder' }, undefined), /No shared Codex TUI control/);
  assert.match(await app.stages.enter({ stage: 'dev-builder' }, app.meta()), /router run dev-builder claude\/sonnet/);
  const none = codexStages({ connect: async () => undefined, enabled: () => true });
  assert.match(await none.enter({ stage: 'dev-builder' }, app.meta()), /No shared Codex TUI control/);
  const read = app.calls.length;
  const unknown = codexStages({ connect: async () => ({ call: async () => { throw new Error('unknown thread'); }, close() {} }), enabled: () => true });
  assert.match(await unknown.enter({ stage: 'dev-builder' }, app.meta()), /No shared Codex TUI control/);
  assert.equal(app.calls.length, read);
  app.state.thread.originator = 'codex_exec';
  assert.match(await app.stages.enter({ stage: 'dev-builder' }, app.meta()), /No shared Codex TUI control/);
});

test('judges, arguments, foreign plugins, other threads and subagents are refused', async t => {
  const app = codex(t);
  for (const args of [{ stage: 'code-reviewer' }, { stage: 'arbiter' }, { stage: 'dev-builder', model: 'terra' }]) {
    await assert.rejects(app.stages.enter(args, app.meta()));
  }
  const meta = app.meta();
  await assert.rejects(app.stages.enter({ stage: 'dev-builder' }, { ...meta, plugin_id: 'other' }));
  await assert.rejects(app.stages.enter({ stage: 'dev-builder' }, app.meta(first, 'luna', 'low', { thread_source: 'subagent' })));
  await assert.rejects(app.stages.enter({ stage: 'dev-builder' }, app.meta(first, 'luna', 'low', { workspaces: { '/a': {}, '/b': {} } })));
  app.state.thread.parentThreadId = thread;
  await assert.rejects(app.stages.enter({ stage: 'dev-builder' }, app.meta()));
  assert.equal(app.started().length, 0);
});
