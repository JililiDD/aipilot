const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { scratch, simulateCalibration } = require('./benchmark-support');
const { calibrationPlan, suite, baselinePlan, baselineSuite, sandboxArgs } = require('../benchmarks/calibrate');
const { claimCalibration, auditHistory } = require('../benchmarks/ledger');
const { schedule, calibrationBaseline, resumePilot, resumeRetry, baselineBatch, baselineRerun } = require('../benchmarks/contract');
const { monitorClaude } = require('../benchmarks/claude-monitor');
const { withWorkspace, prepare } = require('../benchmarks/workspace');
const { render } = require('../benchmarks/report');
const { runExperiment } = require('../benchmarks/runner');
const { gradeDelivery } = require('../benchmarks/delivery');

const expected = { review: 'aipilot:code-reviewer', resume: 'aipilot:workflow-orchestrator',
  bug: 'aipilot:dev-builder', feature: 'aipilot:dev-builder' };
const review = [{ symbol: 'shipping', defect: 'boundary', severity: 'P1' }, { symbol: 'displayDollars', defect: 'unit', severity: 'P2' }];
const { resumeItem } = require('../benchmarks/cases');
const resume = { item: resumeItem, next: 'T5', format: 'JSONL', retentionDays: 14 };

function mockHost(run, dirs, spec, reply) {
  const model = run.requestedModel;
  const usage = { input_tokens: 8, cache_creation_input_tokens: 4, cache_read_input_tokens: 6, output_tokens: 2 };
  const skill = expected[run.task];
  return { monitor: monitorClaude(run, spec.requested, run.budget.allowance), start(_, io) {
    const events = [
      { type: 'system', subtype: 'init', claude_code_version: '2.1.346', model, tools: ['Skill', 'Read'],
        skills: [skill], plugins: [{ name: 'aipilot', path: '/plugin' }] },
      { type: 'assistant', message: { id: 'msg', model, usage, content: [{ type: 'tool_use', id: 's', name: 'Skill', input: { skill } }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 's', content: 'private' }] } },
      { type: 'result', uuid: 'r', subtype: 'success', is_error: false, permission_denials: [], usage,
        result: reply ?? JSON.stringify(run.task === 'review' ? review : resume), modelUsage: { [model]: {
          inputTokens: 8, cacheCreationInputTokens: 4, cacheReadInputTokens: 6, outputTokens: 2,
        } } },
    ];
    io.write(events.map(event => JSON.stringify(event)).join('\n') + '\n');
    return { exitCode: 0 };
  } };
}

test('M4.3 plans twelve Claude baseline samples without a candidate, a paired delta or a second provider', async () => {
  const { plan, plugins } = baselinePlan();
  assert.deepEqual(plan.hosts, ['claude']);
  assert.deepEqual(plan.models, { claude: 'claude-opus-5-5' });
  assert.equal(plan.effort, 'high');
  assert.equal(plan.arms.baseline.commit, calibrationBaseline);
  assert.equal(plan.arms.candidate, undefined);
  assert.equal(plan.sessions, 12);
  const runs = [...schedule(plan)];
  assert.equal(runs.length, 12);
  for (const task of baselineSuite.tasks) {
    const selected = runs.filter(r => r.task === task.id);
    assert.deepEqual(selected.map(r => r.repetition), [1, 2, 3]);
    assert.ok(selected.every(r => r.arm === 'baseline' && r.skill === expected[task.id]));
    await withWorkspace(plugins.baseline, task, dirs => {
      const spec = prepare(selected[0], task, dirs);
      const args = sandboxArgs('/mock/claude', dirs, spec, true);
      assert.ok(args.includes(`Skill(${expected[task.id]})`));
      assert.equal(args[args.indexOf('--tools') + 1], 'Read,Glob,Grep,Skill');
      assert.ok(!args.includes('--bind') && !args.includes('--share-net'));
      assert.throws(() => sandboxArgs('/mock/claude', dirs, { ...spec, prompt: 'other' }));
      assert.throws(() => sandboxArgs('/mock/claude', dirs, { ...spec, tools: ['edit'] }));
    });
  }
  await assert.rejects(runExperiment(baselineSuite, { plan, plugins }, undefined, mockHost), /claim/);
  assert.throws(() => baselinePlan('unapproved'));
});

test('one Claude resume pilot requires a measured M4.2 pair and cannot authorize the full schedule', async t => {
  const root = scratch(t);
  const pilot = baselinePlan(resumePilot);
  const reserve = () => claimCalibration('claude', root, pilot.plan.budgets, resumePilot);
  assert.throws(reserve);
  assert.equal(pilot.plan.sessions, 1);
  assert.equal(pilot.plan.budgets.tokensPerHost, 200000);
  const save = data => {
    const dir = path.join(root, data.attempts[0].id);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(data));
  };
  const old = await simulateCalibration(suite, calibrationPlan(), undefined, mockHost);
  old.attempts = old.attempts.slice(0, 1);
  old.attempts[0].status = 'task-failed';
  save(old);
  assert.throws(reserve);
  const batch = 'm4.2-claude-opus';
  const pair = await runExperiment(suite, calibrationPlan(batch), undefined, mockHost, claimCalibration('claude', root, undefined, batch));
  save(pair);
  const record = reserve();
  assert.throws(reserve, /already/);
  await assert.rejects(runExperiment(baselineSuite, baselinePlan(), undefined, mockHost, record), /claim/);
  const wrong = structuredClone(pilot.plan);
  wrong.cases[0].skill = expected.bug;
  await assert.rejects(runExperiment(baselineSuite, { ...pilot, plan: wrong }, undefined, mockHost, record), /claim/);
  const data = await runExperiment(baselineSuite, pilot, undefined, mockHost, record);
  assert.equal(data.stopReason, null);
  const [a] = data.attempts;
  assert.equal(a.status, 'passed');
  assert.equal(a.task, 'resume');
  assert.equal(a.usage.total, 20);
  save(data);
  assert.equal(auditHistory(root).claude.total, 80);
  const text = render(data, 'live');
  const legacy = structuredClone(data);
  legacy.attempts[0].grade = { pass: false, checks: { scope: true, state: false }, diagnosis: { problems: ['expected-json-object'] } };
  legacy.attempts[0].status = 'task-failed';
  assert.match(render(legacy, 'live'), /reply format and state accuracy unknown/);
  legacy.attempts[0].grade.diagnosis.format = 'fenced-json';
  legacy.attempts[0].grade.diagnosis.candidateMatches = true;
  assert.match(render(legacy, 'live'), /fenced-json.*Diagnostic only: state matches/);
  assert.match(text, /LIVE pilot/);
  assert.match(text, /resume.*1\/1/);
  assert.doesNotMatch(text, /candidate|median Δ|A\/A|private|export-v2|docs\/aipilot/i);
  assert.throws(() => render(data));
  const forged = structuredClone(data);
  forged.attempts[0].arm = 'candidate';
  assert.throws(() => render(forged, 'live'));
  const monitor = monitorClaude(a, a.requestedPlugin, 200000);
  assert.equal(monitor.accept({ type: 'assistant', message: { id: 'm', usage: { input_tokens: 1, output_tokens: 2,
    cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, content: [{ type: 'tool_use', name: 'Skill', input: { skill: expected.review } }] } }), 'unexpected-tool');
});

test('one resume retry needs a metered format failure of the first pilot and its lock', async t => {
  const root = scratch(t);
  const save = data => {
    const dir = path.join(root, data.attempts[0].id);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(data));
  };
  const old = await simulateCalibration(suite, calibrationPlan(), undefined, mockHost);
  old.attempts = old.attempts.slice(0, 1);
  old.attempts[0].status = 'task-failed';
  save(old);
  const opus = 'm4.2-claude-opus';
  save(await runExperiment(suite, calibrationPlan(opus), undefined, mockHost, claimCalibration('claude', root, undefined, opus)));
  const retry = baselinePlan(resumeRetry);
  const reserve = () => claimCalibration('claude', root, retry.plan.budgets, resumeRetry);
  assert.throws(reserve, /resume pilot/);
  const first = baselinePlan(resumePilot);
  const data = await runExperiment(baselineSuite, first, undefined, mockHost, claimCalibration('claude', root, first.plan.budgets, resumePilot));
  const [run] = data.attempts;
  assert.equal(run.status, 'passed');
  const dir = path.join(root, run.id);
  save(data);
  assert.throws(reserve, /already/);
  for (const problems of [['next:mismatch'], ['expected-json-object']]) {
    run.status = 'task-failed';
    run.grade = { pass: false, checks: { scope: true, state: false }, diagnosis: { format: 'markdown', problems } };
    run.issues = problems[0] === 'next:mismatch' ? [] : ['usage-mismatch'];
    fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(data));
    assert.throws(reserve, /already/);
  }
  run.issues = [];
  fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(data));
  const lock = path.join(root, `.${resumePilot}.claim`);
  fs.renameSync(lock, lock + '.moved');
  assert.throws(reserve, /ENOENT|resume pilot/);
  fs.renameSync(lock + '.moved', lock);
  const record = reserve();
  assert.throws(reserve, /already/);
  assert.throws(() => claimCalibration('claude', root, first.plan.budgets, resumePilot), /already/);
  const result = await runExperiment(baselineSuite, retry, undefined, mockHost, record);
  assert.equal(result.attempts.length, 1);
  save(result);
  assert.match(render(result, 'live'), /LIVE pilot[\s\S]*m4\.3-claude-resume-retry/);
  assert.equal(auditHistory(root).claude.attempts, 5);
});

test('the formal baseline needs the passing retry, records wrong answers and stops on unparseable output', async t => {
  const root = scratch(t);
  const save = data => {
    const dir = path.join(root, data.attempts[0].id);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(data));
  };
  const old = await simulateCalibration(suite, calibrationPlan(), undefined, mockHost);
  old.attempts = old.attempts.slice(0, 1);
  old.attempts[0].status = 'task-failed';
  save(old);
  const opus = 'm4.2-claude-opus';
  save(await runExperiment(suite, calibrationPlan(opus), undefined, mockHost, claimCalibration('claude', root, undefined, opus)));
  const formal = baselinePlan(baselineBatch);
  assert.equal(formal.plan.dryRun, undefined);
  assert.equal(formal.plan.budgets.tokensPerHost, 2400000);
  const reserve = () => claimCalibration('claude', root, formal.plan.budgets, baselineBatch);
  const first = baselinePlan(resumePilot);
  const pilot = await runExperiment(baselineSuite, first, undefined, (run, dirs, spec) => mockHost(run, dirs, spec, '## Status'),
    claimCalibration('claude', root, first.plan.budgets, resumePilot));
  assert.equal(pilot.attempts[0].status, 'task-failed');
  save(pilot);
  assert.throws(reserve, /passing resume retry/);
  const retry = baselinePlan(resumeRetry);
  save(await runExperiment(baselineSuite, retry, undefined, mockHost, claimCalibration('claude', root, retry.plan.budgets, resumeRetry)));
  assert.throws(() => claimCalibration('claude', root, { ...formal.plan.budgets, sessions: 11 }, baselineBatch), /budget/);
  const record = reserve();
  assert.throws(reserve, /already/);
  const sources = { bug: 'total.js', feature: 'tasks.js' };
  const deliver = run => JSON.stringify({ verify: 'node checks.js', files: {
    [sources[run.task]]: 'module.exports = () => 0;\n',
  } });
  // Scripted verification: never executes the stub, and fails the hidden feature check once.
  const verify = (task, project, mode) => mode === 'test' || {
    scope: true, existing: true, hidden: !(task.id === 'feature' && verify.round === 1), verification: true,
  };
  const scripted = { ...baselineSuite, grade: (task, project, reply, timing) => gradeDelivery(task, project, reply, timing, verify) };
  const host = (run, dirs, spec) => {
    verify.round = run.repetition;
    const broken = run.task === 'review' && run.repetition === 2;
    return mockHost(run, dirs, spec, sources[run.task] ? deliver(run) : broken ? '## Findings' : undefined);
  };
  const rerun = baselinePlan(baselineRerun);
  const again = () => claimCalibration('claude', root, rerun.plan.budgets, baselineRerun);
  assert.throws(again, /stopped formal baseline/);
  const data = await runExperiment(scripted, formal, undefined, host, record);
  assert.deepEqual(data.attempts.map(run => `${run.task}${run.repetition}:${run.status}`), [
    'bug1:passed', 'feature1:task-failed', 'review1:passed', 'resume1:passed',
    'bug2:passed', 'feature2:passed', 'review2:task-failed',
  ]);
  assert.equal(data.stopReason, 'calibration-stop');
  assert.ok(data.attempts.every(run => run.calibration.invokedSkill === run.skill && run.skill));
  save(data);
  const file = path.join(root, data.attempts[0].id, 'results.json');
  const last = data.attempts.at(-1);
  const original = structuredClone(last);
  for (const change of [{ status: 'passed' }, { issues: ['usage-mismatch'] },
    { grade: { pass: false, checks: { scope: true, findings: false }, quality: {} } }]) {
    Object.assign(last, structuredClone(original), change);
    fs.writeFileSync(file, JSON.stringify(data));
    assert.throws(again, /already/);
  }
  Object.assign(last, original);
  fs.writeFileSync(file, JSON.stringify(data));
  const lock = path.join(root, `.${baselineBatch}.claim`);
  fs.renameSync(lock, lock + '.moved');
  assert.throws(again, /ENOENT|formal baseline/);
  fs.renameSync(lock + '.moved', lock);
  const second = again();
  assert.throws(again, /already/);
  const full = await runExperiment(scripted, rerun, undefined, (run, dirs, spec) => {
    verify.round = run.repetition;
    return mockHost(run, dirs, spec, sources[run.task] ? deliver(run) : undefined);
  }, second);
  assert.equal(full.attempts.length, 12);
  assert.equal(full.stopReason, null);
  assert.equal(full.attempts.filter(run => run.status === 'task-failed').length, 1);
  save(full);
  assert.equal(auditHistory(root).claude.attempts, 24);
  // Revised cases follow the complete rerun once, with exactly their six sessions.
  const revised = baselinePlan('m4.3-claude-revised');
  assert.deepEqual(revised.plan.cases.map(task => task.id), ['feature', 'resume']);
  assert.throws(() => claimCalibration('claude', root, { ...revised.plan.budgets, sessions: 12, tokensPerHost: 2400000 },
    'm4.3-claude-revised'), /budget/);
  const third = claimCalibration('claude', root, revised.plan.budgets, 'm4.3-claude-revised');
  assert.throws(() => claimCalibration('claude', root, revised.plan.budgets, 'm4.3-claude-revised'), /already/);
  await assert.rejects(runExperiment(scripted, formal, undefined, mockHost, third), /claim/);
  const extra = await runExperiment(scripted, revised, undefined, (run, dirs, spec) =>
    mockHost(run, dirs, spec, sources[run.task] ? deliver(run) : undefined), third);
  assert.deepEqual(extra.attempts.map(run => `${run.task}${run.repetition}:${run.status}`),
    ['feature1:passed', 'resume1:passed', 'feature2:passed', 'resume2:passed', 'feature3:passed', 'resume3:passed']);
  save(extra);
  assert.match(render(extra, 'live'), /LIVE baseline[\s\S]*Attempts: 6\/6/);
  assert.equal(auditHistory(root).claude.attempts, 30);
  assert.match(render(full, 'live'), /feature.*2\/3[\s\S]*review: 3\/3 measured/);
  const journal = fs.readFileSync(lock, 'utf8').trim().split('\n');
  assert.equal(journal.length, 15);
  assert.equal(fs.readFileSync(path.join(root, `.${baselineRerun}.claim`), 'utf8').trim().split('\n').length, 25);
  const text = render(data, 'live');
  assert.match(text, /LIVE baseline · single revision/);
  assert.match(text, /feature.*1\/2/);
  assert.match(text, /baseline #1: hidden\./);
  assert.match(text, /incomplete-samples/);
  await assert.rejects(runExperiment(scripted, formal, undefined, host, record), /claim/);
});

test('resume diagnostics distinguish invalid JSON and stale decisions without saving answers', async () => {
  const task = baselineSuite.tasks.find(t => t.id === 'resume');
  await withWorkspace({ files: [] }, task, ({ project }) => {
    const valid = JSON.stringify(resume);
    for (const [reply, format] of [
      [null, 'missing'], ['   ', 'blank'], ['private', 'text'], ['## Status\nprivate', 'markdown'],
      ['{private', 'malformed-json'], [`[${valid}]`, 'json-array'], ['null', 'json-scalar'],
      ['```json\n' + valid + '\n```', 'fenced-json'],
    ]) {
      const result = gradeDelivery(task, project, reply, { firstEditMs: null });
      assert.equal(result.pass, false);
      assert.equal(result.diagnosis.format, format);
      assert.deepEqual(result.diagnosis.problems, ['expected-json-object']);
      assert.equal(result.diagnosis.candidateMatches, format === 'fenced-json' ? true : undefined);
      assert.doesNotMatch(JSON.stringify(result), /private|export-v2|docs\/aipilot/);
    }
    for (const [reply, codes] of [
      [JSON.stringify({ ...resume, next: 'private', retentionDays: '14' }), ['next:mismatch', 'retentionDays:mismatch']],
      [JSON.stringify({ ...resume, item: undefined, private: 'private' }), ['item:missing', 'extra-fields']],
    ]) {
      const result = gradeDelivery(task, project, reply, { firstEditMs: null });
      assert.equal(result.pass, false);
      assert.deepEqual(result.diagnosis.problems, codes);
      assert.doesNotMatch(JSON.stringify(result), /private|export-v2|docs\/aipilot/);
    }
  });
});

test('Claude file deliveries reject unsafe scope and do not accept self-reported verification', async () => {
  const task = baselineSuite.tasks.find(t => t.id === 'bug');
  await withWorkspace({ files: [] }, task, ({ project }) => {
    for (const files of [{ '../x': 'private' }, { 'total.js': 'x', 'checks.js': 'x' }, { 'total.js': 1 }, { 'total.js': 'x'.repeat(64001) }]) {
      const grade = gradeDelivery(task, project, JSON.stringify({ files, verify: 'node checks.js' }), {}, () => assert.fail('launched'));
      assert.equal(grade.pass, false);
      assert.doesNotMatch(JSON.stringify(grade), /private/);
    }
    assert.equal(fs.readFileSync(path.join(project, 'total.js'), 'utf8'), task.files['total.js']);
    const grade = gradeDelivery(task, project, '{"verified":true,"files":{"total.js":"x"}}', {}, () => assert.fail('launched'));
    assert.equal(grade.pass, false);
  });
});
