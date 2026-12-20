const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { resolveCommit, snapshot } = require('../benchmarks/revisions');
const { withWorkspace, prepare } = require('../benchmarks/workspace');
const { execute } = require('../benchmarks/adapter');

const plugin = snapshot(resolveCommit('HEAD'));
const task = { files: { 'src/fixture.js': 'original' }, prompt: 'neutral task', answers: { commit: 'manual' } };
const run = (host, tools = ['read']) => ({ host, tools, requestedPlugin: plugin.identity, requestedModel: 'fixture', effort: 'medium' });
const requested = { ...plugin.identity, version: '1.0.0' };
const totals = { inputTokens: 10, cacheCreationInputTokens: 3, cacheReadInputTokens: 5, outputTokens: 7 };
const claude = { type: 'result', uuid: 'b', subtype: 'success', is_error: false, modelUsage: { fixture: totals }, usage: { input_tokens: 777 } };
const codex = { type: 'turn.completed', usage: { input_tokens: 20, cached_input_tokens: 8, output_tokens: 9, reasoning_output_tokens: 4 } };
const evidence = { loaded: requested, invoked: requested, childUsage: 'none', resumed: false, model: 'fixture', hostVersion: '0.1.0' };
const options = { observe() {}, answers: task.answers, timeoutMs: 500 };
function collect(host, events, proof = {}, exitCode = 0) {
  return execute(run(host), { requested }, {
    ...options, start(spec, io) {
      const bytes = Buffer.from(events.map(event => JSON.stringify(event)).join('\r\n'));
      for (let i = 0; i < bytes.length; i += 7) io.write(bytes.subarray(i, i + 7));
      return { exitCode, evidence: { ...evidence, ...proof } };
    },
  });
}

test('fresh hosts see only fixture files in the project and use isolated state and pinned local metadata', async () => {
  const homes = new Set();
  for (const host of ['claude', 'codex']) {
    for (const tools of [['read'], ['read', 'edit', 'verify']]) {
      await withWorkspace(plugin, task, dirs => {
        const spec = prepare(run(host, tools), task, dirs);
        assert.deepEqual(fs.readdirSync(spec.cwd), ['src']);
        assert.equal(fs.readFileSync(path.join(spec.cwd, 'src/fixture.js'), 'utf8'), 'original');
        fs.writeFileSync(path.join(spec.cwd, 'src/fixture.js'), 'dirty');
        assert.ok(!dirs.source.startsWith(spec.cwd));
        assert.ok(!dirs.home.startsWith(spec.cwd));
        assert.deepEqual(fs.readdirSync(dirs.home), []);
        assert.equal(Object.keys(spec.env).length, 2);
        assert.equal(spec.requested.hash, plugin.identity.hash);
        homes.add(dirs.home);
        if (host === 'claude') {
          assert.deepEqual(spec.args.slice(0, 6), ['--plugin-dir', dirs.source, '--print', '--verbose', '--output-format', 'stream-json']);
          assert.equal(spec.args.at(-1).includes('Edit'), tools.includes('edit'));
          assert.ok(spec.env.CLAUDE_CONFIG_DIR.startsWith(dirs.home));
        } else {
          assert.deepEqual(spec.args.slice(0, 2), ['exec', '--json']);
          assert.ok(!spec.args.includes('--plugin-dir'));
          assert.equal(spec.args.at(-2), tools.includes('edit') ? 'workspace-write' : 'read-only');
          assert.equal(spec.marketplace.root, dirs.source);
          assert.ok(spec.env.CODEX_HOME.startsWith(dirs.home));
          fs.writeFileSync(path.join(dirs.source, '.agents/plugins/marketplace.json'), '{}');
          assert.throws(() => prepare(run(host), task, dirs), /local Codex/);
        }
      });
    }
  }
  assert.equal(homes.size, 4);
  for (const home of homes) assert.ok(!fs.existsSync(home));
  await assert.rejects(withWorkspace(plugin, { files: { '../escape': 'x' } }, () => {}), /Unsafe/);
  await assert.rejects(execute(run('codex'), {}, options), /disabled/);
});

test('Claude deduplicates messages and repeated cumulative results, with cache and resume deltas', async () => {
  const assistant = { type: 'assistant', message: { model: 'fixture', id: '1', content: [{ text: 'private 你好' }] } };
  const earlier = { ...claude, uuid: 'a', modelUsage: { fixture: { ...totals, inputTokens: 5 } } };
  const { metrics } = await collect('claude', [assistant, assistant, earlier, claude, claude, earlier]);
  assert.deepEqual(metrics.issues, []);
  assert.equal(metrics.messages, 1);
  assert.equal(metrics.usage.total, 25);
  assert.deepEqual(metrics.usage.raw, totals);
  // The fallback counter must not appear as a number; commit IDs can contain the same digits.
  assert.doesNotMatch(JSON.stringify(metrics), /private|:777(?=[,}])/);
  const resumed = await collect('claude', [claude], { resumed: true, priorModelUsage: { fixture: { ...totals, inputTokens: 4 } } });
  assert.equal(resumed.metrics.usage.total, 6);
  for (const prior of [undefined, { ...totals, inputTokens: 11 }]) {
    const result = await collect('claude', [claude], { resumed: true, priorModelUsage: { fixture: prior } });
    assert.equal(result.metrics.usage.total, null);
  }
});

test('stale counters, a truncated next turn and conflicting replies are not complete usage', async () => {
  const stale = { ...claude, uuid: 'new', modelUsage: { fixture: { ...totals, outputTokens: 1 } } };
  assert.ok((await collect('claude', [claude, stale])).metrics.issues.includes('counter-regression'));
  const assistant = { type: 'assistant', message: { id: 'new', model: 'fixture' } };
  assert.ok((await collect('claude', [claude, assistant])).metrics.issues.includes('missing-result'));
  const message = text => ({ type: 'item.completed', item: { type: 'agent_message', id: 'one', text } });
  const result = await collect('codex', [message('first'), message('changed'), codex]);
  assert.ok(result.metrics.issues.includes('conflicting-result'));
  assert.equal(result.metrics.messages, 1);
  assert.equal(result.reply, 'first');
});

test('the process boundary never stores arbitrary failure text or malformed proof fields', async () => {
  const start = () => ({ reason: 'private error', exitCode: 1, evidence: { ...evidence, hostVersion: ['1.0.0'] } });
  const { metrics } = await execute(run('codex'), { requested }, { ...options, start });
  assert.doesNotMatch(JSON.stringify(metrics), /private error/);
  assert.ok(metrics.issues.includes('abnormal-exit'));
  assert.equal(metrics.hostVersion, null);
});

test('Codex counts cache and reasoning as subsets, never as additional tokens', async () => {
  const { metrics } = await collect('codex', [codex, codex]);
  assert.deepEqual(metrics.issues, []);
  assert.deepEqual(metrics.usage, { raw: codex.usage, prior: null, uncached: 12, cached: 8, cacheWrite: null, output: 9, reasoning: 4, total: 29 });
  for (const invalid of [{ cached_input_tokens: -1 }, { input_tokens: null }, { cached_input_tokens: 21 }, { reasoning_output_tokens: 10 }, { output_tokens: '9' }]) {
    const result = await collect('codex', [{ ...codex, usage: { ...codex.usage, ...invalid } }]);
    assert.equal(result.metrics.usage.total, null);
    assert.ok(result.metrics.issues.includes('incomplete-usage'));
  }
});

test('a discovered skill, a different version, a model change or unknown child accounting cannot prove coverage', async () => {
  for (const [patch, issue] of [
    [{ invoked: null, discovered: true }, 'invocation-unproven'], [{ loaded: { ...requested, hash: 'f'.repeat(64) } }, 'load-unproven'],
    [{ model: 'different' }, 'model-changed'], [{ childUsage: 'partial' }, 'child-usage-unknown'], [{ hostVersion: null }, 'missing-host-version'],
  ]) {
    const { metrics } = await collect('codex', [codex], patch);
    assert.ok(metrics.issues.includes(issue));
  }
  const child = { type: 'assistant', parent_tool_use_id: 'sub', message: { id: '2', model: 'other' } };
  const { metrics } = await collect('claude', [child, claude]);
  assert.ok(metrics.issues.includes('child-usage-unknown'));
  assert.ok(metrics.issues.includes('model-changed'));
  const failed = await collect('codex', [], {}, 1);
  assert.ok(failed.metrics.issues.includes('abnormal-exit'));
  assert.ok(failed.metrics.issues.includes('missing-result'));
});

test('structured file changes are observed even if the file contents were restored', async () => {
  for (const [host, event] of [
    ['claude', { type: 'assistant', message: { id: 'edit', content: [{ type: 'tool_use', name: 'Edit' }] } }],
    ['codex', { type: 'item.completed', item: { type: 'file_change' } }],
  ]) {
    const observations = [];
    const start = (_, io) => { io.write(JSON.stringify(event)); return { exitCode: 0 }; };
    await execute(run(host), { requested }, { ...options, start, observe: type => observations.push(type) });
    assert.ok(observations.includes('edit'));
  }
});

test('timeouts, cancellation, private errors, broken JSONL and unknown questions fail closed', async () => {
  const controller = new AbortController();
  for (const [issue, start] of [
    ['malformed-stream', (_, io) => io.write('{broken\n')],
    ['malformed-stream', (_, io) => io.write('{"type":')],
    ['process-error', () => { throw new Error('private'); }],
    ['unscripted-question', (_, io) => { assert.equal(io.ask('commit'), 'manual'); assert.equal(io.ask('grant-write'), null); }],
    ['timeout', (_, io) => new Promise(resolve => io.signal.addEventListener('abort', resolve))],
    ['cancelled', () => controller.abort()],
  ]) {
    const { metrics } = await execute(run('codex'), { requested }, { ...options, start, timeoutMs: 15, signal: controller.signal });
    assert.ok(metrics.issues.includes(issue), issue);
    assert.doesNotMatch(JSON.stringify(metrics), /private|broken|grant-write/);
  }
});
