import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from '../hooks/register.mjs';
import { stages } from '../skills/workflow-orchestrator/scripts/config-core.mjs';

const native = { context: 'native step', model: 'claude/sonnet', thinking: 'low' };
const base = { turnId: 'one', model: 'haiku', effort: 'medium', messageCount: 5 };

async function host({ nested = false, lookup = () => native, connect = async () => ({ isConnected: true, server: 'plugin:aipilot:aipilot' }), callResult } = {}) {
  const hooks = {};
  const commandHooks = {};
  const catchHandlers = {};
  const commandCatches = {};
  const status = [];
  const tools = [];
  const calls = [];
  const mcpCalls = [];
  const $ = {
    mcp: {
      connect,
      call: async (...args) => {
        mcpCalls.push(args);
        return callResult ? callResult() : { content: [{ type: 'text', text: 'Saved project AIPilot settings.' }], isError: false };
      },
    },
    session: { cwd: async () => '/project with spaces' },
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
    if (name === 'command.run') {
      assert.ok(['aipilot:aipilot-config', 'aipilot:aipilot-habits'].includes(args[0].command), args[0].command);
      commandHooks[args[0].command] = args.at(-1);
      return { catch(handler) { commandCatches[args[0].command] = handler; } };
    }
    hooks[name] = args.at(-1);
    return { catch(handler) { catchHandlers[name] = handler; } };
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
  const skillResult = { text: 'skill ran' };
  // A failing hook gets the reply of its registered catch handler, as the mod runtime does.
  const runCommand = async (command, args = '') => {
    const e = { command, args };
    try {
      return await commandHooks[command]($, e, () => skillResult);
    } catch {
      return commandCatches[command]($, e, () => skillResult);
    }
  };
  const runSettings = (args = '') => runCommand('aipilot:aipilot-config', args);
  const runHabits = (args = '') => runCommand('aipilot:aipilot-habits', args);
  return { calls, mcpCalls, skillResult, status, tools, start, step, enter, finish, runSettings, runHabits };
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

test('a current-host route clears a previously configured Claude model and effort', async () => {
  const cacheKey = 'b'.repeat(64);
  let manual = false;
  const app = await host({ lookup: () => manual ? { context: 'current host' } : { ...native, cacheKey } });
  await app.step();
  await app.enter();
  assert.deepEqual(await app.step(), { ...base, model: 'sonnet', effort: 'low' });
  manual = true;
  assert.match((await app.enter()).result, /current host/);
  assert.equal(app.calls.at(-1)[5], cacheKey);
  const selected = { ...base, model: 'opus', effort: 'high' };
  assert.equal(await app.step(selected), selected);
  assert.equal(app.status.at(-1), undefined);
});

test('the settings command opens the form through the aipilot server without the skill', async () => {
  const app = await host();
  assert.deepEqual(await app.runSettings(), { text: 'Saved project AIPilot settings.' });
  assert.deepEqual(app.mcpCalls, [['plugin:aipilot:aipilot', 'configure', { projectDir: '/project with spaces', action: 'edit' }]]);
});

test('the settings command passes the same shortcuts as the skill', async () => {
  const app = await host();
  for (const args of ['manual', 'simple', ' advanced  --global ', '--global status', 'Simple']) await app.runSettings(args);
  assert.deepEqual(app.mcpCalls.map(call => call[2]), [
    { projectDir: '/project with spaces', action: 'manual' },
    { projectDir: '/project with spaces', action: 'simple' },
    { projectDir: '/project with spaces', action: 'advanced', scope: 'global' },
    { projectDir: '/project with spaces', action: 'status', scope: 'global' },
    { projectDir: '/project with spaces', action: 'simple' },
  ]);
});

test('the settings command shows the usage for unknown or repeated words', async () => {
  const app = await host();
  for (const args of ['simple advanced', 'everything', '--global --global', 'status; rm -rf /']) {
    assert.deepEqual(await app.runSettings(args), { text: 'Use /aipilot-config [manual|simple|advanced|status] [--global].' }, args);
  }
  assert.deepEqual(app.mcpCalls, []);
});

test('the settings command falls back to the skill when the aipilot server is unreachable', async () => {
  const failingConnects = [async () => ({ isConnected: false, reason: 'failed', message: 'down' }), async () => { throw new Error('gone'); }];
  for (const connect of failingConnects) {
    const app = await host({ connect });
    assert.equal(await app.runSettings(), app.skillResult);
    assert.deepEqual(app.mcpCalls, []);
  }
});

test('the settings command passes through to the skill inside a routed CLI', async () => {
  const routedApp = await host({ nested: true });
  assert.equal(await routedApp.runSettings(), routedApp.skillResult);
  assert.deepEqual(routedApp.mcpCalls, []);
});

test('the settings command falls back if MCP loses the tool before dispatch', async () => {
  const app = await host({ callResult: () => {
    const error = new Error('aipilot: $.mcp.call: no connected MCP tool "configure" on a server named "plugin:aipilot:aipilot"');
    error.name = 'HooksError';
    throw error;
  } });
  assert.equal(await app.runSettings(), app.skillResult);
  assert.equal(app.mcpCalls.length, 1);
});

test('a connection closed after dispatch does not repeat the settings command', async () => {
  const app = await host({ callResult: () => ({ content: [{ type: 'text', text: 'Connection closed' }], isError: true }) });
  assert.deepEqual(await app.runSettings('advanced'), { text: 'Connection closed' });
  assert.equal(app.mcpCalls.length, 1);
});

test('a failed settings call reports that the settings did not finish', async () => {
  const app = await host({ callResult: () => { throw new Error('private detail'); } });
  assert.deepEqual(await app.runSettings(), { text: 'AIPilot settings did not finish. Check /mcp, then run /aipilot-config again.' });
});

test('the habits command opens the menu without arguments and falls back like settings', async () => {
  const app = await host({ callResult: () => ({ content: [{ type: 'text', text: 'AIPilot habits unchanged.' }], isError: false }) });
  assert.deepEqual(await app.runHabits('auto extra'), { text: 'AIPilot habits unchanged.' });
  assert.deepEqual(app.mcpCalls, [['plugin:aipilot:aipilot', 'habits', {}]]);

  const routed = await host({ nested: true });
  assert.equal(await routed.runHabits(), routed.skillResult);
  assert.deepEqual(routed.mcpCalls, []);

  const offline = await host({ connect: async () => ({ isConnected: false }) });
  assert.equal(await offline.runHabits(), offline.skillResult);
  assert.deepEqual(offline.mcpCalls, []);

  const missing = await host({ callResult: () => {
    const error = new Error('$.mcp.call: no connected MCP tool "habits" on a server named "plugin:aipilot:aipilot"');
    error.name = 'HooksError';
    throw error;
  } });
  assert.equal(await missing.runHabits(), missing.skillResult);
  assert.equal(missing.mcpCalls.length, 1);

  const failed = await host({ callResult: () => { throw new Error('private detail'); } });
  assert.deepEqual(await failed.runHabits(), { text: 'AIPilot habits did not finish. Check /mcp, then run /aipilot-habits again.' });
});
