const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { command, plan, replay } = require('../benchmarks/workflow');
const { delivery } = require('../benchmarks/workflow-loop');
const { projects } = require('../benchmarks/workflow-cases');
const { summarize, render } = require('../benchmarks/workflow-report');
const { withWorkspace } = require('../benchmarks/workspace');

// CI need not support user namespaces. Run only the static, repository-owned fixture matrix here.
// The actual CLI never switches to this test double when its sandbox is unavailable.
test('every initial project fails visible checks; every seeded review defect passes visible and fails independent acceptance', async () => {
  for (const project of projects) {
    for (const [name, source] of Object.entries(project.variants)) {
      for (const tier of ['visible', 'hidden']) {
        const files = { [project.file]: source, 'checks.js': tier === 'visible' ? project.files['checks.js'] : project.acceptance };
        await withWorkspace({ files: [] }, { files }, ({ project: cwd }) => {
          const run = spawnSync(process.execPath, ['checks.js'], { cwd, env: {}, encoding: 'utf8', timeout: 4000 });
          const pass = tier === 'visible' ? name !== 'initial' : name === 'correct';
          assert.equal(run.status, pass ? 0 : 1, `${project.id} ${name} ${tier}`);
          if (!pass) assert.match(run.stderr, /ERR_ASSERTION/);
        });
      }
    }
  }
});

const check = (project, source, tier) => tier === 'visible' ? source !== project.variants.initial : source === project.variants.correct;
const simulate = options => replay(options, { check });
const usage = { uncached: 10, cached: 3, cacheWrite: 2, output: 4, simulatedMs: 100 };
const response = value => ({ reply: JSON.stringify(value), usage });
const [shipping, pages] = projects;

test('offline plan pins cases, rejects ambiguous switches and has no model or live entry point', async () => {
  const first = plan();
  assert.deepEqual(first, JSON.parse(await command(['plan'])));
  assert.equal(first.dataset, 'synthetic');
  assert.deepEqual(first.cases.map(row => row.id), ['L0', 'L1', 'L2']);
  assert.equal(new Set(first.cases.flatMap(row => [row.fixtureHash, row.acceptanceHash])).size, 6);
  for (const args of [['live'], ['plan', '--case', 'x'], ['plan', '--provider', 'x'], ['plan', '--max-fixes', '11'],
    ['plan', '--max-fixes', '-1'], ['plan', '--case', 'L0', '--case', 'L0'], ['report', '--run', '../x'],
    ['replay', '--scenario', 'unknown']]) await assert.rejects(command(args));
});

test('standard traces distinguish clean delivery, one fix and a fix-induced regression', async () => {
  const { deliveries, summary } = await simulate({});
  assert.deepEqual(deliveries.map(row => [row.reviews, row.fixes, row.accepted]), [[1, 0, true], [2, 1, true], [3, 2, true]]);
  assert.deepEqual(deliveries[1].stages.map(stage => stage.kind), ['build', 'visible', 'review', 'fix', 'visible', 'review', 'hidden']);
  const rounds = deliveries[2].stages.filter(stage => stage.kind === 'review');
  assert.deepEqual(rounds.map(stage => [stage.quality.introduced, stage.quality.resolved]), [[null, null], [1, 1], [0, 1]]);
  assert.equal(summary.successRate, 1);
  assert.equal(summary.roleCalls, 12);
  assert.equal(summary.hostMs, null);
  assert.equal(summary.humanWaitMs, null);
  assert.equal(summary.endToEndMs, null);
  assert.equal(summary.usage.tokens, 10200);
  assert.equal(summary.byRole.review.tokens, 4800);
  assert.equal(summary.tokensPerSuccess, 3400);
  assert.equal(summary.simulatedMsPerSuccess, 2500);
  assert.equal(summary.escapeRate, 0);
});

test('review approval cannot override hidden acceptance or start a fix after an escape', async () => {
  const data = await simulate({ scenario: 'miss' });
  assert.equal(data.summary.successes, 0);
  assert.equal(data.summary.tokensPerSuccess, null);
  assert.equal(data.summary.escapeRate, 1);
  assert.equal(data.summary.review.missed, 3);
  for (const row of data.deliveries) {
    assert.ok(row.approved && !row.accepted);
    assert.equal(row.reason, 'escaped-defect');
    assert.deepEqual(row.stages.map(stage => stage.kind), ['build', 'visible', 'review', 'hidden']);
  }
});

test('stalled and false-positive reviews exhaust the limit; failed deliveries still cost tokens and time', async () => {
  const data = await simulate({ scenario: 'stalled' });
  assert.deepEqual(data.deliveries.map(row => row.reason), [null, 'fix-limit', 'fix-limit']);
  assert.equal(data.summary.review.repeated, 4);
  assert.equal(data.summary.review.found, 6);
  assert.equal(data.summary.review.firstConfirmed, 2);
  assert.equal(data.summary.tokensPerSuccess, 11600);
  assert.equal(data.summary.simulatedMsPerSuccess, 8500);
  const clean = await simulate({ case: 'L0', scenario: 'false-positive', 'max-fixes': '0' });
  assert.equal(clean.summary.review.falsePositives, 1);
  assert.equal(clean.deliveries[0].accepted, null);
  assert.equal(clean.summary.escapeRate, null);
  assert.equal(clean.summary.simulatedMsPerSuccess, null);
});

test('visible failures consume the same bounded repair budget and never enter review prematurely', async () => {
  const data = await simulate({ scenario: 'visible-failure' });
  for (const row of data.deliveries) {
    assert.deepEqual(row.stages.map(stage => stage.kind), ['build', 'visible', 'fix', 'visible', 'review', 'hidden']);
    assert.equal(row.stages[1].passed, false);
  }
  const limited = await simulate({ scenario: 'visible-failure', 'max-fixes': '0' });
  assert.ok(limited.deliveries.every(row => row.reviews === 0 && row.reason === 'fix-limit'));
});

test('role projections keep the oracle private; edits never affect the reviewed snapshot or the next reviewer', async () => {
  let reads = 0;
  const finding = { severity: 'P2', defect: 'empty-page', file: pages.file, symbol: pages.symbol };
  const run = await delivery(pages, {
    build(input) {
      assert.deepEqual(input.files, pages.files);
      assert.equal(Object.hasOwn(input, 'acceptance'), false);
      input.files['checks.js'] = 'changed';
      return response({ [pages.file]: pages.variants['empty-page'] });
    },
    review(input) {
      assert.deepEqual(Object.keys(input).sort(), ['file', 'files', 'kind', 'original', 'visiblePassed']);
      assert.equal(input.files['checks.js'], pages.files['checks.js']);
      assert.equal(input.files[pages.file], reads ? pages.variants.correct : pages.variants['empty-page']);
      input.files[pages.file] = 'changed';
      return response(reads++ ? [] : [finding]);
    },
    fix(input) {
      assert.deepEqual(input.handoff, { visiblePassed: true, findings: [finding] });
      assert.equal(input.files[pages.file], pages.variants['empty-page']);
      return response({ [pages.file]: pages.variants.correct });
    },
  }, { check });
  assert.equal(run.status, 'passed');
  assert.equal(reads, 2);
  assert.equal(run.stages[2].quality.wrongSeverity, 1);
  assert.doesNotMatch(JSON.stringify(run), /changed|empty-page|module.exports|P2/);
});

test('reject out-of-scope writes, arbitrary source, malformed or duplicate review rows without persisting replies', async () => {
  const file = shipping.file;
  const body = shipping.variants.correct;
  const finding = { file, symbol: shipping.symbol, defect: 'private-marker', severity: 'P1' };
  for (const [files, review, reason] of [
    [{ [file]: body, '../secret': 'private-marker' }, [], 'scope-violation'],
    [{ [file]: 'private-marker' }, [], 'invalid-submission'],
    [{ [file]: body }, [finding, finding], 'invalid-review'],
    [{ [file]: body }, [{ ...finding, file: 'wrong' }], 'invalid-review'],
    [{ [file]: body }, [{ ...finding, severity: 'P8' }], 'invalid-review'],
    [{ [file]: body }, { findings: [] }, 'invalid-review'],
  ]) {
    const row = await delivery(shipping, { build: () => response(files), review: () => response(review) }, { check });
    assert.equal(row.reason, reason);
    assert.equal(row.status, reason === 'scope-violation' ? 'infrastructure' : 'failed');
    assert.doesNotMatch(JSON.stringify(row), /private-marker|secret|module.exports/);
    assert.equal(summarize({ plan: plan({ case: 'L0' }), deliveries: [row] }).successes, 0);
  }
});

test('unknown usage, isolation failure and cancellation stop without a fake denominator or leaked error', async () => {
  for (const invalid of [null, { ...usage, output: -1 }, { ...usage, cached: undefined }, { ...usage, uncached: Number.MAX_SAFE_INTEGER }]) {
    const row = await delivery(shipping, { build: () => ({ reply: 'private-marker', usage: invalid }) }, { check });
    assert.equal(row.reason, 'usage-unknown');
    assert.equal(row.stages.length, 1);
    assert.equal(summarize({ plan: plan(), deliveries: [row] }).usage, null);
    assert.doesNotMatch(JSON.stringify(row), /private-marker/);
  }
  const broken = await replay({}, { check(project, source, tier) {
    if (project.id === 'L1') throw new Error('private-marker');
    return check(project, source, tier);
  } });
  assert.equal(broken.deliveries.length, 2);
  assert.equal(broken.deliveries[1].reason, 'check-unavailable');
  assert.equal(broken.summary.successes, 1);
  assert.equal(broken.summary.successRate, null);
  assert.equal(broken.summary.tokensPerSuccess, null);
  assert.doesNotMatch(JSON.stringify(broken), /private-marker/);
  const cancelled = await replay({}, { check, signal: AbortSignal.abort() });
  assert.equal(cancelled.deliveries.length, 1);
  assert.equal(cancelled.deliveries[0].reason, 'cancelled');
  const controller = new AbortController();
  const interrupted = await replay({}, { signal: controller.signal, check() {
    setImmediate(() => controller.abort());
    return true;
  } });
  assert.equal(interrupted.deliveries[0].reason, 'cancelled');
  assert.equal(interrupted.deliveries[0].reviews, 0);
});

test('reports rederive totals and reject altered stage order, cost, acceptance, source identity and verdicts', async () => {
  const data = await simulate({ case: 'L0' });
  assert.equal(render(JSON.parse(JSON.stringify(data))), render(data));
  assert.match(render(data), /Synthetic roles/);
  for (const alter of [
    copy => { copy.summary.successes++; }, copy => { copy.plan.dataset = 'live'; },
    (_, row) => { row.stages.splice(2, 1); }, (_, row) => { row.stages[0].usage.tokens++; },
    (_, row) => { row.stages[3].sourceHash = '0'.repeat(64); }, (_, row) => { row.stages[3].passed = false; },
    (_, row) => { row.approved = false; }, (_, row) => { row.status = 'failed'; },
  ]) {
    const copy = structuredClone(data);
    alter(copy, copy.deliveries[0]);
    assert.throws(() => render(copy));
  }
});
