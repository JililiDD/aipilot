const assert = require('node:assert/strict');
const { test } = require('node:test');
const { command, parseComparison } = require('../benchmarks/cli');
const { experiment, replay } = require('../benchmarks/runner');
const { summarize } = require('../benchmarks/accounting');
const { observeHost } = require('../benchmarks/timing');
const { digest } = require('../benchmarks/revisions');

const refs = ['--baseline', 'HEAD', '--candidate', 'HEAD'];
const task = { id: 'mock', files: { 'file.txt': 'one' }, prompt: 'private prompt', tools: ['read'], answers: {} };
function fakeSuite() {
  return {
    tasks: [task], graderHash: digest('grader'),
    replay(run) {
      let time = 0;
      return {
        now: () => time,
        start(spec, io) {
          time = run.repetition * 10;
          io.observe('retry', 1);
          const usage = { input_tokens: 8, cached_input_tokens: 2, output_tokens: 4, reasoning_output_tokens: 0 };
          io.write(JSON.stringify({ type: 'turn.completed', usage, private: 'private response' }));
          return { exitCode: 0, evidence: { model: run.requestedModel, hostVersion: '1.0.0',
            loaded: spec.requested, invoked: spec.requested, childUsage: 'none' } };
        },
      };
    },
    grade: (fixture, project, reply, timing) => ({ pass: timing.hostMs === 10 }),
  };
}

function prepared(suite, ...args) {
  return experiment(suite, parseComparison([...refs, '--host', 'codex', ...args], false));
}

test('dry-run resolves plans and budget status without even creating a double', async () => {
  const suite = fakeSuite();
  suite.replay = () => assert.fail('dry-run started');
  const plan = await command(['compare', '--dry-run', ...refs, '--max-sessions', '1', '--max-tokens', '20'], suite);
  assert.equal(plan.sessions, 12);
  assert.equal(plan.comparison, 'A/A');
  assert.deepEqual(plan.budgetStatus, { sessions: 'truncated', tokensPerHost: 'unknown-until-replay' });
  assert.equal((await command(['doctor'])).live, false);
  assert.deepEqual((await command(['list'], suite)).cases, ['mock']);
  for (const args of [[], ['live'], ['compare', ...refs], ['replay'], ['compare', '--dry-run'],
    ['replay', ...refs, '--live'], ['replay', ...refs, '--repetitions', '0'], ['list', '--foo'],
    ['replay', ...refs, '--timeout-ms', 'Infinity'], ['replay', ...refs, '--host', 'unknown'],
    ['replay', ...refs, '--case', 'unknown'], ['replay', ...refs, '--baseline', 'HEAD'], ['report', '--run', '../x']]) {
    await assert.rejects(command(args, suite));
  }
});

test('resource ratios charge failed attempts, and omit zero-success or incomplete measurements', async () => {
  const suite = fakeSuite();
  const data = await replay(suite, prepared(suite));
  assert.equal(data.stopReason, null);
  assert.doesNotMatch(JSON.stringify(data), /private/);
  const totals = summarize(data.attempts);
  assert.equal(totals.attempts, 6);
  assert.equal(totals.successes, 2);
  assert.equal(totals.taskFailures, 4);
  assert.equal(totals.retries, 6);
  assert.equal(totals.passRate, 1 / 3);
  assert.equal(totals.tokensPerSuccess, 36);
  assert.equal(totals.msPerSuccess, 60);
  assert.equal(totals.medianMs, 20);
  assert.equal(summarize(data.attempts.slice(2)).msPerSuccess, null);
  data.attempts[0].usage.total = null;
  assert.equal(summarize(data.attempts).tokensPerSuccess, null);
  assert.equal(summarize(data.attempts).msPerSuccess, null);
});

test('soft limits stop after an in-flight overrun; missing usage stops a budgeted replay', async () => {
  const suite = fakeSuite();
  for (const [flag, amount, reason, attempts] of [
    ['--max-sessions', '1', 'session-limit', 1], ['--max-tokens', '12', 'token-limit', 1], ['--max-tokens', '13', 'token-limit', 2],
  ]) {
    const data = await replay(suite, prepared(suite, flag, amount));
    assert.equal(data.stopReason, reason);
    assert.equal(data.attempts.length, attempts);
  }
  const synchronous = await replay(suite, prepared(suite, '--timeout-ms', '5', '--max-sessions', '1'));
  assert.equal(synchronous.attempts[0].status, 'infrastructure');
  assert.ok(synchronous.attempts[0].issues.includes('timeout'));
  suite.replay = () => ({ start: () => new Promise(() => {}) });
  const stopped = await replay(suite, prepared(suite, '--max-tokens', '12', '--timeout-ms', '10'));
  assert.equal(stopped.stopReason, 'budget-unknown');
  assert.equal(stopped.attempts.length, 1);
  assert.equal(stopped.attempts[0].status, 'infrastructure');
  assert.equal(summarize(stopped.attempts).timeouts, 1);
  const cancelled = await replay(suite, prepared(suite), AbortSignal.abort());
  assert.equal(cancelled.stopReason, 'cancelled');
  assert.equal(cancelled.attempts.length, 0);
});

test('a setup failure retains earlier attempts; unexpected approval requests stop the schedule', async () => {
  const suite = fakeSuite();
  const original = suite.replay;
  suite.replay = run => {
    if (run.order === 2) throw new Error('private setup detail');
    return original(run);
  };
  const failed = await replay(suite, prepared(suite));
  assert.equal(failed.stopReason, 'setup-error');
  assert.equal(failed.attempts.length, 2);
  assert.equal(failed.attempts[1].timing.hostMs, null);
  assert.equal(failed.attempts[1].status, 'infrastructure');
  assert.equal(summarize(failed.attempts).tokensPerSuccess, null);
  assert.doesNotMatch(JSON.stringify(failed), /private/);
  suite.replay = () => ({ start: (_, io) => io.ask('new-permission') });
  const blocked = await replay(suite, prepared(suite));
  assert.equal(blocked.stopReason, 'unscripted-question');
  assert.equal(blocked.attempts.length, 1);
});

test('overlapping tools are counted once, with independent test and wait intervals and no invented observations', () => {
  let time = 100;
  const { observe, finish } = observeHost(() => time);
  observe('tool-start', 'a');
  time = 110;
  observe('tool-start', 'b');
  observe('response');
  observe('test-start', 'test');
  time = 120;
  observe('tool-end', 'a');
  observe('test-end', 'test');
  observe('verified');
  observe('edit');
  observe('wait-start', 1);
  observe('review', 1);
  observe('review', 1);
  time = 140;
  observe('wait-end', 1);
  observe('tool-end', 'b');
  assert.deepEqual(finish(), { hostMs: 40, firstResponseMs: 10, firstEditMs: 20, toolMs: 40, testMs: 10,
    userWaitMs: 20, retries: null, reviewRounds: 1, verified: false, stage: 'shared/unknown' });
});
