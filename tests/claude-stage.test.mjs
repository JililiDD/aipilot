import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from '../hooks/register.mjs';
import { stages } from '../skills/workflow-orchestrator/scripts/config-core.mjs';

const native = { context: 'native step', model: 'claude/sonnet', thinking: 'low' };
const base = { turnId: 'one', model: 'haiku', effort: 'medium', messageCount: 5 };

async function host({ nested = false, lookup = () => native } = {}) {
  const hooks = {};
  const status = [];
  const tools = [];
  const calls = [];
  const $ = {
    plugin: { root: '/plugin with spaces' },
    env: { get: key => nested && key === 'AIPILOT_ROUTED_STAGE' ? '1' : undefined },
    ui: { status: line => status.push(line) },
    tool: { register: tool => tools.push(tool) },
    process: { run: async args => {
      calls.push(args);
      const result = await lookup(args[3], args[5]);
      return { exitCode: result ? 0 : 1, stdout: JSON.stringify(result) };
    } },
  };
  register((name, ...args) => {
    if (name === 'tool.call') assert.deepEqual(args[0], { tool: 'mcp__aipilot__stage' });
    hooks[name] = args.at(-1);
    return { catch() {} };
  });
  const start = () => hooks['session.start']($, {}, e => e);
  await start();
  const step = async (input = base) => {
    const stream = hooks['turn.step']($, input, async function* (event) { yield 'chunk'; return event; });
    assert.deepEqual(await stream.next(), { done: false, value: 'chunk' });
    return (await stream.next()).value;
  };
  const enter = (stage = 'dev-builder', agentId) => hooks['tool.call']($, { stage, agentId });
  const finish = event => hooks['turn.complete']($, { turnId: base.turnId, ...event }, e => e);
  return { calls, status, tools, start, step, enter, finish };
}

test('Claude rewrites the next and later steps in place until the next declaration', async () => {
  const app = await host({ lookup: stage => stage === 'dev-builder' ? native : { context: 'native step', model: 'claude/haiku' } });
  assert.deepEqual(app.tools[0].inputSchema.properties.stage.enum, stages);
  assert.deepEqual(Object.keys(app.tools[0].inputSchema.properties), ['stage']);
  assert.equal(await app.step(), base);
  assert.match((await app.enter()).result, /same session/);
  assert.deepEqual(app.calls, [['node', '/plugin with spaces/skills/workflow-orchestrator/scripts/aipilot-config.mjs', 'resolve', 'dev-builder', '--claude-step']]);
  assert.deepEqual(await app.step(), { ...base, model: 'sonnet', effort: 'low' });
  const compacted = { ...base, messageCount: 1 };
  assert.equal((await app.step(compacted)).model, 'sonnet');
  await app.enter('workflow-orchestrator');
  assert.equal(await app.step(), base);
  app.finish({ reason: 'answer' });
  assert.equal(app.status.at(-1), undefined);
});

test('Claude reuses only recent session validations, never a literal default model', async t => {
  const key = 'a'.repeat(64);
  let now = 100;
  t.mock.method(Date, 'now', () => now);
  const app = await host({ lookup: (_, cached) => cached ? { context: 'cached step', cacheKey: cached }
    : { context: 'native step', model: 'claude/default', nativeModel: 'concrete', cacheKey: key } });
  await app.step();
  await app.enter();
  assert.equal((await app.step()).model, 'concrete');
  app.finish();
  await app.step();
  now += 59_000;
  await app.enter();
  assert.equal(app.calls.at(-1)[5], key);
  assert.equal((await app.step()).model, 'concrete');
  now += 1_000;
  await app.enter();
  assert.equal(app.calls.at(-1)[5], undefined);
  await app.start();
  await app.step();
  await app.enter();
  assert.equal(app.calls.at(-1)[5], undefined);
  const invalid = await host({ lookup: () => ({ context: 'native step', model: 'claude/default' }) });
  await invalid.step();
  assert.ok((await invalid.enter()).deny);
  assert.equal(await invalid.step(), base);
});

test('subagents, routed children and judges cannot set or inherit a Claude override', async () => {
  const app = await host();
  await app.step();
  await app.enter();
  const child = { ...base, turnId: 'child', agentId: 'judge' };
  assert.equal(await app.step(child), child);
  assert.ok((await app.enter('dev-builder', 'judge')).deny);
  for (const role of ['code-reviewer', 'arbiter', 'default', '../dev-builder']) assert.ok((await app.enter(role)).deny);
  app.finish(child);
  assert.equal((await app.step()).model, 'sonnet');
  assert.equal(app.calls.length, 1);
  const nested = await host({ nested: true });
  assert.equal(nested.tools.length, 0);
  await nested.step();
  assert.ok((await nested.enter()).deny);
});

test('a new turn, session or cancellation never inherits the prior stage', async () => {
  const app = await host();
  await app.step();
  await app.enter();
  app.finish({ reason: 'aborted' });
  assert.equal(await app.step(), base);
  await app.enter();
  await app.start();
  assert.equal(await app.step(), base);
  await app.enter();
  const another = { ...base, turnId: 'other' };
  assert.equal(await app.step(another), another);
});

test('a late stage lookup cannot change a newer turn', async () => {
  let done;
  const app = await host({ lookup: () => new Promise(resolve => { done = resolve; }) });
  await app.step();
  const pending = app.enter();
  assert.ok((await app.enter()).deny);
  app.finish({ reason: 'aborted' });
  const another = { ...base, turnId: 'other' };
  await app.step(another);
  done(native);
  assert.ok((await pending).deny);
  assert.equal(await app.step(another), another);
});

test('cross-provider and host routes drop the native override; errors never launch a fallback', async () => {
  const app = await host({ lookup: stage => ({
    'dev-builder': native, 'workflow-orchestrator': { context: 'current host' },
    'product-spec-builder': { context: 'document handoff', model: 'codex/coder' },
  })[stage] });
  await app.step();
  await app.enter();
  assert.match((await app.enter('product-spec-builder')).result, /router run product-spec-builder codex\/coder/);
  assert.equal(await app.step(), base);
  await app.enter();
  assert.match((await app.enter('workflow-orchestrator')).result, /current host/);
  assert.equal(await app.step(), base);
  assert.match((await app.enter('release-builder')).deny, /Stop/);
  assert.ok(app.calls.every(args => args[2] === 'resolve'));
});
