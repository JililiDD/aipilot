const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { scratch } = require('./benchmark-support');
const { piCalibrationPlan, baselinePlan, piBaselineSuite, comparisonPlan } = require('../benchmarks/calibrate');
const { piSandboxArgs, piTask, prompt } = require('../benchmarks/pi-host');
const { monitorPi } = require('../benchmarks/pi-monitor');
const { scopeFor, permitted, legacy } = require('../benchmarks/pi-read');
const { schedule } = require('../benchmarks/contract');
const { withWorkspace, prepare } = require('../benchmarks/workspace');
const { checkAvailable, claimCalibration, auditHistory } = require('../benchmarks/ledger');
const { runExperiment } = require('../benchmarks/runner');
const { grade, graderHash } = require('../benchmarks/graders');
const { gradeDelivery } = require('../benchmarks/delivery');
const { render } = require('../benchmarks/report');

const { resumeItem } = require('../benchmarks/cases');
const review = 'm4.3-pi-codexJ-review';
const formal = 'm4.3-pi-codexJ-baseline';
const usage = { input: 11, output: 4, cacheRead: 2, cacheWrite: 1, reasoning: 1, totalTokens: 18 };
const sources = { bug: 'total.js', feature: 'tasks.js' };
const replies = {
  review: JSON.stringify([{ symbol: 'shipping', defect: 'boundary', severity: 'P1' },
    { symbol: 'displayDollars', defect: 'unit', severity: 'P2' }]),
  resume: JSON.stringify({ item: resumeItem, next: 'T5', format: 'JSONL', retentionDays: 14 }),
};
const deliver = task => JSON.stringify({ verify: 'node checks.js', files: {
  [sources[task]]: 'module.exports = () => 0;\n',
} });
// Scripted verification: the stub never executes.
const verify = (task, project, mode) => mode === 'test' ||
  { scope: true, existing: true, hidden: true, verification: true };
const scripted = { ...piBaselineSuite, grade: (task, project, reply, timing) => gradeDelivery(task, project, reply, timing, verify) };

// One read of the invoked skill file, then the final reply, as Pi emits it.
function piHost(change = () => {}, selected = 'codexJ') {
  return (run, dirs, spec) => {
    const options = { provider: selected, skillPath: spec.skillPath, scope: spec.scope };
    const monitor = monitorPi(run, spec.requested, run.budget.allowance, spec.skillBody, options);
    monitor.evidence.hostVersion = '1.10.0';
    return { monitor, start(_, io) {
      const file = spec.skillPath;
      const system = { role: 'system', toolsAdded: [{ name: 'review_read' }], timestamp: 0 };
      const user = { role: 'user', content: spec.prompt, timestamp: 1 };
      const first = { role: 'assistant', provider: 'codexJ', model: 'gpt-6-sol', responseId: 'm1', thinkingLevel: 'high',
        stopReason: 'toolUse', usage: { ...usage }, timestamp: 2,
        content: [{ type: 'toolCall', id: 'r', name: 'review_read', arguments: { path: file } }] };
      const result = { content: [{ type: 'text', text: spec.skillBody }] };
      const receipt = { role: 'toolResult', toolCallId: 'r', toolName: 'review_read', isError: false, ...result };
      const text = sources[run.task] ? deliver(run.task) : replies[run.task];
      const last = { ...first, responseId: 'm2', usage: { ...usage }, timestamp: 3, stopReason: 'stop',
        content: [{ type: 'text', text }] };
      const parts = { run, spec, first, last, read: { path: file } };
      change(parts);
      const events = [
        { type: 'agent_start' }, { type: 'message_end', message: system }, { type: 'message_end', message: user },
        { type: 'message_start', message: { role: 'assistant', timestamp: 2 } }, { type: 'message_end', message: first },
        { type: 'tool_execution_start', toolCallId: 'r', toolName: 'review_read', args: parts.read },
        { type: 'tool_execution_end', toolCallId: 'r', toolName: 'review_read', isError: false, result },
        { type: 'message_end', message: receipt }, { type: 'turn_end', message: first, toolResults: [receipt] },
        { type: 'message_start', message: { role: 'assistant', timestamp: 3 } }, { type: 'message_end', message: last },
        { type: 'turn_end', message: last, toolResults: [] },
        { type: 'agent_end', willRetry: false, messages: [system, user, first, receipt, last] },
        { type: 'agent_settled', aborted: false },
      ];
      io.write(events.map(event => JSON.stringify(event)).join('\n') + '\n');
      return { exitCode: 0 };
    } };
  };
}

function persist(root, data) {
  const dir = path.join(root, data.attempts[0].id);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(data));
}

test('each Pi case can read only its fixture, its invoked skill and the references that skill names', () => {
  assert.deepEqual(legacy.plugin, ['/plugin/skills/code-reviewer/SKILL.md',
    '/plugin/skills/workflow-orchestrator/references/document-system-spec.md',
    '/plugin/skills/workflow-orchestrator/references/engineering-rules.md']);
  const resume = piBaselineSuite.tasks.find(task => task.id === 'resume');
  const scope = scopeFor(Object.keys(resume.files), 'workflow-orchestrator');
  assert.equal(permitted('docs/aipilot/memory/decisions.md', scope), '/project/docs/aipilot/memory/decisions.md');
  assert.equal(permitted('/plugin/skills/workflow-orchestrator/references/cold-start.md', scope),
    '/plugin/skills/workflow-orchestrator/references/cold-start.md');
  for (const file of ['billing.js', '/plugin/skills/code-reviewer/SKILL.md', '/project/../etc/passwd',
    '/home/user/.pi/agent/auth.json', 'docs/aipilot/../aipilot/memory/decisions.md', null]) assert.equal(permitted(file, scope), null);
  assert.throws(() => scopeFor([], 'release-builder'), /Unknown Pi skill/);
});

test('codexJ sessions select only codexJ, load one skill and mount only that case scope', async () => {
  const { plan, plugins } = baselinePlan(undefined, 'codexJ');
  assert.equal(plan.dryRun, true);
  assert.equal(plan.provider, 'codexJ');
  assert.throws(() => baselinePlan(undefined, 'openai-codex'), /provider/);
  const review = plan.cases.find(task => task.id === 'review');
  assert.equal(review.promptHash, piCalibrationPlan(undefined, 'codexJ').plan.cases[0].promptHash);
  for (const run of [...schedule(plan)].slice(0, 4)) {
    const task = piBaselineSuite.tasks.find(entry => entry.id === run.task);
    await withWorkspace(plugins.baseline, task, dirs => {
      const spec = prepare(run, task, dirs);
      const name = task.skill.replace('aipilot:', '');
      assert.equal(spec.skillPath, `/plugin/skills/${name}/SKILL.md`);
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dirs.home, 'pi-scope.json'), 'utf8')), spec.scope);
      assert.ok(spec.prompt.startsWith(`/skill:${name} `));
      const args = piSandboxArgs('/opt/pi/pi', dirs, spec, false, 'codexJ');
      for (const [flag, value] of [['--provider', 'codexJ'], ['--model', 'gpt-6-sol'], ['--thinking', 'high'], ['--tools', 'review_read']]) {
        assert.equal(args[args.indexOf(flag) + 1], value);
      }
      assert.deepEqual(args.flatMap((arg, i) => arg === '--skill' ? [args[i + 1]] : []), [spec.skillPath]);
      assert.equal(args[args.indexOf('/opt/pi-scope.json') - 1], path.join(dirs.home, 'pi-scope.json'));
      assert.equal(args[args.indexOf('/opt/pi-scope.json') - 2], '--ro-bind');
      assert.throws(() => piSandboxArgs('/opt/pi/pi', dirs, spec, false, 'openai-codex'), /provider/);
      assert.throws(() => piSandboxArgs('/opt/pi/pi', dirs, { ...spec, skillPath: legacy.plugin[0] === spec.skillPath ?
        '/plugin/skills/dev-builder/SKILL.md' : legacy.plugin[0] }), /scope/);
      assert.throws(() => piSandboxArgs('/opt/pi/pi', dirs, { ...spec, prompt: 'other' }), /scope/);
    });
  }
  assert.throws(() => monitorPi({ requestedModel: 'gpt-6-sol' }, {}, 1, 'x', { provider: 'other' }), /provider/);
});

test('only M6 exposes the new Pi references, scoped to the invoked skill', async () => {
  const { plan, plugins } = comparisonPlan('m7-pi-codexJ');
  const diagrams = '/plugin/skills/workflow-orchestrator/references/diagram-rules.md';
  const approaches = '/plugin/skills/dev-builder/references/approach-decisions.md';
  for (const run of [...schedule(plan)].slice(0, 8)) {
    const task = piBaselineSuite.tasks.find(t => t.id === run.task);
    await withWorkspace(plugins[run.arm], task, dirs => {
      const spec = prepare(run, task, dirs);
      const prior = scopeFor(Object.keys(task.files), task.skill.slice(8));
      if (run.arm === 'candidate') {
        prior.plugin.push(diagrams);
        if (sources[run.task]) prior.plugin.push(approaches);
      }
      assert.deepEqual(spec.scope, prior);
      assert.equal(permitted('/plugin/skills/dev-plan-builder/SKILL.md', spec.scope), null);
      for (const file of spec.scope.plugin) assert.ok(fs.statSync(path.join(dirs.source, file.slice(8))).isFile());
      const args = (arm, provider = 'codexJ') => piSandboxArgs('/mock/pi', dirs, spec, true, provider, arm);
      assert.ok(!args(run.arm).includes('--share-net'));
      assert.throws(() => args(undefined), /scope/);
      assert.throws(() => args(run.arm === 'baseline' ? 'candidate' : 'baseline'), /scope/);
      assert.throws(() => args(run.arm, 'codexM'), /scope/);
    });
  }
});

test('a codexJ baseline needs its own passing review pair, then records twelve skill-proven sessions', async t => {
  const root = scratch(t);
  const reserve = batch => claimCalibration('pi', root, batch.includes('baseline') ? baselinePlan(batch).plan.budgets : undefined, batch);
  assert.throws(() => reserve(formal), /Missing passing Pi review/);
  const calibration = piCalibrationPlan(review);
  assert.equal(calibration.plan.provider, 'codexJ');
  const suite = { tasks: [piTask], grade, graderHash };
  // A codexJ reply inside a codexM session is a model mismatch, not a pass.
  const mixed = await runExperiment(suite, piCalibrationPlan('m4.3-pi-codexM-review', 'codexM'), undefined,
    piHost(undefined, 'codexM'), claimCalibration('pi', root, undefined, 'm4.3-pi-codexM-review'));
  assert.equal(mixed.attempts.length, 1);
  assert.ok(mixed.attempts[0].issues.includes('unexpected-model'));
  persist(root, mixed);
  assert.throws(() => reserve(formal), /Missing passing Pi review/);
  const pair = await runExperiment(suite, calibration, undefined, piHost(), reserve(review));
  assert.deepEqual(pair.attempts.map(run => run.status), ['passed', 'passed']);
  assert.ok(pair.attempts.every(run => run.calibration.provider === 'codexJ' && run.calibration.skillRead));
  persist(root, pair);
  assert.throws(() => reserve(review), /already/);
  // A failed codexM calibration closes the codexM baseline; the codexJ pair does not open it.
  assert.throws(() => reserve('m4.3-pi-codexM-baseline'), /already/);
  checkAvailable('pi', root, formal);
  const prepared = baselinePlan(formal);
  const record = reserve(formal);
  assert.throws(() => reserve(formal), /already/);
  const data = await runExperiment(scripted, prepared, undefined, piHost(), record);
  assert.equal(data.stopReason, null);
  assert.equal(data.attempts.length, 12);
  for (const run of data.attempts) {
    assert.equal(run.status, 'passed', run.task);
    assert.equal(run.calibration.invokedSkill, run.skill);
    assert.equal(run.calibration.provider, 'codexJ');
    assert.equal(run.usage.total, 36);
  }
  persist(root, data);
  const text = render(data, 'live');
  assert.match(text, /LIVE baseline · single revision/);
  assert.match(text, /gpt-6-sol via Pi provider codexJ/);
  for (const [id, skill] of [['bug', 'dev-builder'], ['feature', 'dev-builder'], ['review', 'code-reviewer'], ['resume', 'workflow-orchestrator']]) {
    assert.match(text, new RegExp(`- ${id}: 3/3 measured; aipilot:${skill} confirmed`));
  }
  assert.equal(auditHistory(root).pi.attempts, 15);
  assert.equal(auditHistory(root).pi.knownTokens, 14 * 36);
  // codexJ's complete baseline opens its revised cases, never codexM's.
  assert.throws(() => claimCalibration('pi', root, baselinePlan('m4.3-pi-codexM-revised').plan.budgets,
    'm4.3-pi-codexM-revised'), /Missing complete formal baseline/);
  const batch = 'm7-pi-codexJ';
  const trial = comparisonPlan(batch, false);
  const grant = () => claimCalibration('pi', root, trial.plan.budgets, batch);
  assert.throws(grant, /baseline/);
  const revised = baselinePlan('m4.3-pi-codexJ-revised');
  assert.equal(revised.plan.provider, 'codexJ');
  assert.equal(revised.plan.sessions, 6);
  const extra = await runExperiment(scripted, revised, undefined, piHost(),
    claimCalibration('pi', root, revised.plan.budgets, 'm4.3-pi-codexJ-revised'));
  assert.deepEqual(extra.attempts.map(run => run.task), ['feature', 'resume', 'feature', 'resume', 'feature', 'resume']);
  assert.ok(extra.attempts.every(run => run.status === 'passed' && run.calibration.invokedSkill === run.skill));
  persist(root, extra);
  assert.throws(() => claimCalibration('pi', root, revised.plan.budgets, 'm4.3-pi-codexJ-revised'), /already/);
  assert.equal(auditHistory(root).pi.attempts, 21);
  const saved = path.join(root, extra.attempts[0].id, 'results.json');
  for (const damage of [d => { d.plan.cases[1].fixtureHash = 'different'; }, d => { d.attempts[0].invoked = null; },
    d => { d.attempts[0].calibration.provider = 'codexM'; }, d => { d.attempts[1].issues.push('permission-denied'); }]) {
    const damaged = structuredClone(extra);
    damage(damaged);
    fs.writeFileSync(saved, JSON.stringify(damaged));
    assert.throws(grant);
  }
  fs.writeFileSync(saved, JSON.stringify(extra));
  const recordM7 = grant();
  assert.throws(grant, /already/);
  const wrongAccount = { ...trial.plan, provider: 'codexM' };
  await assert.rejects(runExperiment(scripted, { ...trial, plan: wrongAccount }, undefined, piHost(), recordM7), /claim/);
  const compared = await runExperiment(scripted, trial, undefined, piHost(({ run, last }) => {
    if (run.order === 19) last.content[0].text = 'invalid submission';
  }), recordM7);
  assert.equal(compared.stopReason, 'calibration-stop');
  assert.equal(compared.attempts.length, 19);
  assert.equal(compared.attempts.at(-1).status, 'task-failed');
  assert.ok(compared.attempts.at(-1).issues.includes('invalid-delivery'));
  persist(root, compared);
  assert.equal(auditHistory(root).pi.attempts, 40);
  assert.match(render(compared, 'live'), /inconclusive: incomplete-pairs/);
  fs.renameSync(path.join(root, `.${batch}.claim`), path.join(root, 'moved'));
  assert.throws(grant, /already/);
});

test('a Pi case stops when the model reads outside its scope or another case skill', async t => {
  const root = scratch(t);
  const suite = { tasks: [piTask], grade, graderHash };
  persist(root, await runExperiment(suite, piCalibrationPlan(review), undefined, piHost(), claimCalibration('pi', root, undefined, review)));
  const prepared = baselinePlan(formal);
  const data = await runExperiment(scripted, prepared, undefined, piHost(({ run, first, read }) => {
    if (run.task !== 'feature') return;
    first.content[0].arguments.path = '/plugin/skills/code-reviewer/SKILL.md';
    read.path = first.content[0].arguments.path;
  }), claimCalibration('pi', root, prepared.plan.budgets, formal));
  assert.deepEqual(data.attempts.map(run => run.status), ['passed', 'infrastructure']);
  assert.ok(data.attempts[1].issues.includes('unexpected-tool'));
  assert.ok(['budget-unknown', 'calibration-stop'].includes(data.stopReason));
  assert.doesNotMatch(JSON.stringify(data), /module\.exports|shipping|export-v2|docs\/aipilot/);
  assert.equal(prompt, piTask.prompt);
});
