const test = require('node:test');
const assert = require('node:assert/strict');
const { scratch } = require('./benchmark-support');
const { projects } = require('../benchmarks/workflow-cases');
const { checkExamples } = require('../benchmarks/workflow-oracle');
const { inputs, decode } = require('../benchmarks/workflow-pi');
const { prepare, batch, claim, render } = require('../benchmarks/workflow-live');
const { normalizeUsage } = require('../benchmarks/usage');

const options = { provider: 'codexM', label: 'fixture', 'max-tokens': '1000000' };
const note = 'do-not-persist-raw-detail';
function mock(run, answer) {
  const usage = normalizeUsage('pi', { usage: { input: 11, cacheRead: 7, cacheWrite: 2, output: 10, totalTokens: 30 } });
  return { answer, result: { ...run, usage, messages: 1, childUsage: 'none', issues: [], timing: { hostMs: 10 },
    calibration: { provider: 'codexM', agree: true, agentEndTokens: 30, observedMessageTokens: 30, reads: [] } } };
}
const check = (project, body, tier) => tier === 'visible' || body === project.variants.correct;

test('one live allowance covers both providers, limited to the authorized cases, tokens and sessions', t => {
  const root = scratch(t);
  const { plan } = prepare(options);
  assert.equal(plan.budgets.sessions, 18);
  assert.equal(plan.budgets.tokensPerAttempt, 200000);
  assert.equal(plan.maxFixes, 2);
  assert.deepEqual(plan.cases.map(row => row.id), ['L0', 'L1', 'L2']);
  claim(plan, root);
  assert.throws(() => claim({ ...plan, provider: 'codexJ' }, root), { code: 'EEXIST' });
  for (const bad of [{ provider: 'unknown' }, { label: '../x' }, { 'max-tokens': '0' }, { 'max-tokens': '1000001' }]) {
    assert.throws(() => prepare({ ...options, ...bad }));
  }
});

test('live schemas reject scope, malformed reviews and unknown severities; snapshots never include the hidden suite', () => {
  const project = projects[0];
  for (const role of ['build', 'fix', 'review']) {
    const files = inputs(project, role);
    assert.equal(files[project.file], '');
    assert.ok(!Object.values(files).includes(project.acceptance));
    assert.equal(Object.hasOwn(files, 'feedback.json'), role === 'fix');
  }
  assert.equal(decode(project, 'build', '{"../file":"text"}').error, 'scope-violation');
  assert.equal(decode(project, 'fix', JSON.stringify({ [project.file]: 'x'.repeat(8193) })).error, 'invalid-submission');
  const finding = { code: 'behavior', detail: note, file: project.file, severity: 'P1', symbol: project.symbol };
  for (const rows of [[finding, finding], [{ ...finding, code: 'other-code' }], [{ ...finding, severity: 'P9' }], [{ ...finding, symbol: 'x' }]]) {
    assert.equal(decode(project, 'review', JSON.stringify(rows)).error, 'invalid-review');
  }
  assert.deepEqual(decode(project, 'review', JSON.stringify([finding])), { findings: [finding] });
});

test('sandbox receives inputs only, no source in argv and no oracle results, credentials or network', () => {
  const p = projects[1];
  const source = p.variants.correct;
  const launch = (command, args, options) => {
    assert.equal(command, '/usr/bin/bwrap');
    assert.ok(args.includes('--unshare-all') && args.includes('--disable-userns') && !args.includes('--share-net'));
    assert.ok(!args.join(' ').includes(source));
    assert.deepEqual(options.env, {});
    assert.deepEqual(JSON.parse(options.input), { source, inputs: p.examples.hidden.map(([input]) => input) });
    return { status: 0, stdout: JSON.stringify(p.examples.hidden) };
  };
  assert.equal(checkExamples(p, source, 'hidden', launch), true);
  assert.throws(() => checkExamples(p, source, 'hidden', () => ({ status: 1 })));
  assert.throws(() => checkExamples(p, source, 'hidden', () => ({ status: 0, stdout: '[]' })));
});

test('independent role receipts, bounded repairs and private feedback: no code, raw findings or duplicate charging', async () => {
  const records = [];
  const data = await batch(prepare(options), event => records.push(event), (_, run, project, body, feedback) => {
    if (run.kind === 'review') {
      assert.equal(feedback, null);
      return mock(run, { findings: body === project.variants.correct ? [] : [{ code: 'behavior', severity: 'P1', detail: note }] });
    }
    if (run.kind === 'fix') assert.equal(feedback.findings[0].detail, note);
    return mock(run, { source: run.kind === 'build' ? project.variants.initial : project.variants.correct });
  }, check);
  assert.equal(data.stopReason, null);
  assert.equal(data.sessions.length, 12);
  assert.equal(records.length, 24);
  assert.equal(data.sessions.at(-1).budget.remaining, 1000000 - 360);
  assert.ok(data.deliveries.every(row => row.status === 'passed' && row.fixes === 1 && row.reviews === 2));
  assert.match(render(data), /360 tokens/);
  assert.doesNotMatch(JSON.stringify(data), /do-not-persist-raw-detail|module.exports/);
});

test('early approvals cannot bypass hidden acceptance, rejections cannot spend a third fix', async () => {
  const data = await batch(prepare(options), () => {}, (_, run, project) => mock(run, run.kind === 'review' ?
    { findings: project.id === 'L0' ? [] : [{ code: 'other', severity: 'P3', detail: note }] } : { source: project.variants.initial }), check);
  assert.deepEqual(data.deliveries.map(d => d.reason), ['escaped-defect', 'fix-limit', 'fix-limit']);
  assert.equal(data.sessions.length, 14);
  assert.match(render(data), /Per success: unavailable/);
});

test('usage disagreement, scope breach, unavailable checks and low balance stop before a second call', async () => {
  for (const stop of ['budget-unknown', 'scope-violation', 'check-unavailable', 'token-reserve']) {
    const data = await batch(prepare({ ...options, 'max-tokens': stop === 'token-reserve' ? '50' : '1000' }), () => {}, (_, run, project) => {
      const out = mock(run, stop === 'scope-violation' ? { error: stop } : { source: project.variants.correct });
      if (stop === 'budget-unknown') out.result.calibration.agree = false;
      return out;
    }, (...args) => {
      if (stop === 'check-unavailable') throw new Error(note);
      return check(...args);
    });
    assert.equal(data.stopReason, stop);
    assert.equal(data.sessions.length, 1);
    assert.equal(data.deliveries[0].status, 'infrastructure');
    assert.match(render(data), /No graded deliveries/);
    assert.doesNotMatch(JSON.stringify(data), /do-not-persist/);
  }
});
