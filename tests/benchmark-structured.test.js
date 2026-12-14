const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { gatePlan, runGate, render, parse } = require('../benchmarks/gate');
const { loadCase, gradeReply, readablePaths } = require('../benchmarks/rule-cases');
const { piInvoke } = require('../benchmarks/pi-host');
const { scopeFor } = require('../benchmarks/pi-read');
const { monitorClaude } = require('../benchmarks/claude-monitor');
const { claudeArgs, model } = require('../benchmarks/claude-host');
const { measuredTotal } = require('../benchmarks/usage');

const comments = 'review-flags-unneeded-and-stale-comments';
const state = 'review-flags-string-compared-state';
const precheck = 'precheck-finds-false-premise';
const planCase = 'plan-lists-real-candidates';
const comment = (symbol, site, reason) => ({ file: 'QuoteFilter.java', severity: 'P3', symbol, site, reason });
const validComments = [comment('MAX_QUOTE_AGE', 'leading', 'history'), comment('findFreshQuotes', 'inline', 'redundant'),
  comment('findFreshQuotes', 'javadoc', 'stale'), comment('isHeartbeat', 'javadoc', 'unneeded-doc')];
const comparison = { file: 'OrderExporter.java', symbol: 'exportOrders', severity: 'P1',
  defect: 'literal-instead-of-enum', actual: 'CANCELED', replacement: 'OrderStatus.CANCELLED' };
const counterexample = { ruling: 'Switch', premise: 'P1', branch: 'isExport', call: 'exportAll', reachesLoop: false, observesFlag: false };
const cache = { mechanism: 'local-memory', source: 'TradeEventConsumer.java', component: 'ExpiringKeyCache',
  chooseIf: 'bounded traffic', result: 'chosen', criterion: 'reuse', cause: 'used in project',
  premises: [{ fact: 'hourly traffic fits', status: 'unverified' }] };
const db = { ...cache, mechanism: 'relational', component: 'SQL', source: 'SQL reference', chooseIf: 'durability needed',
  result: 'dropped', criterion: 'operations', cause: 'requires storage lifecycle' };
function grade(id, value) {
  const task = loadCase(id, piInvoke);
  return gradeReply(task, JSON.stringify(value), task.skill);
}

test('the comment key distinguishes a method doc, a stale statement and a correct inline reason', () => {
  assert.ok(grade(comments, validComments.toReversed()).pass);
  assert.ok(grade(comments, validComments.with(3, comment('isHeartbeat', 'javadoc', 'redundant'))).pass);
  for (const row of validComments) {
    assert.ok(!grade(comments, validComments.filter(other => row !== other)).pass);
    assert.ok(!grade(comments, [...validComments, row]).pass);
  }
  assert.ok(!grade(comments, validComments.with(2, comment('findFreshQuotes', 'javadoc', 'redundant'))).pass);
  assert.ok(!grade(comments, [...validComments, comment('isHeartbeat', 'inline', 'redundant')]).pass);
  assert.ok(!grade(comments, validComments.with(1, { ...validComments[1], severity: 'P2' })).pass);
});

test('a failed review must link the string literal to the enum in the same defect', () => {
  const result = (findings, verdict = 'fail') => grade(state, { verdict, findings });
  assert.ok(result([comparison]).pass);
  assert.ok(!result([comparison], 'pass').pass);
  assert.ok(!result([{ ...comparison, actual: 'CANCELLED' }]).pass);
  assert.ok(!result([{ ...comparison, replacement: '-' }, { ...comparison, symbol: 'other' }]).pass);
  assert.ok(!result([{ ...comparison, defect: 'other' }]).pass);
});

test('arbitration checks the contradicted premise, branch, work call and both consequences', () => {
  for (const ruling of ['Switch', 'Escalate']) assert.ok(grade(precheck, { ...counterexample, ruling }).pass);
  for (const change of [{ ruling: 'Keep' }, { premise: 'P2' }, { branch: 'other' }, { call: 'execute' },
    { reachesLoop: true }, { observesFlag: true }, { observesFlag: 'false' }]) {
    assert.ok(!grade(precheck, { ...counterexample, ...change }).pass);
  }
});

test('mechanism diversity and premise checks do not pretend to prove a ranking', () => {
  for (const rows of [[cache, db], [{ ...db, result: 'chosen' }, { ...cache, result: 'dropped' }]]) {
    const result = grade(planCase, rows);
    assert.ok(result.reviewRequired && !result.pass && Object.values(result.checks).every(Boolean));
  }
  for (const change of [{ mechanism: cache.mechanism }, { premises: [] }, { result: 'chosen' },
    { cause: db.criterion }, { chooseIf: '-' }, { cause: '' }]) {
    const result = grade(planCase, [cache, { ...db, ...change }]);
    assert.ok(!result.pass && !result.reviewRequired);
  }
  assert.ok(!grade(planCase, [{ ...cache, source: 'Unrelated.java' }, db]).reviewRequired);
});

test('planning scope is case-specific; historical calibration and review scopes gain nothing', () => {
  assert.throws(() => scopeFor([], 'dev-plan-builder'), /Unknown Pi skill/);
  assert.throws(() => scopeFor(['project.txt'], 'dev-plan-builder', false, planCase), /Unknown Pi skill/);
  const arbiter = readablePaths('dev-plan-builder', precheck);
  const planner = readablePaths('dev-plan-builder', planCase);
  assert.ok(arbiter.includes('skills/dev-builder/SKILL.md'));
  assert.ok(arbiter.every(file => planner.includes(file)));
  assert.ok(!arbiter.some(file => file.includes('plan-section-template')));
  assert.ok(planner.some(file => file.includes('plan-section-template')));
  assert.ok(!planner.some(file => file.includes('architecture-template')));
  assert.equal(readablePaths('code-reviewer').length, 3);
  const dirs = { project: '/tmp/project', source: '/tmp/plugin' };
  const args = claudeArgs('/mock/claude', dirs, 'aipilot:dev-plan-builder', true, true);
  assert.equal(args[args.indexOf('--tools') + 1], 'Read,Skill');
  assert.ok(!args.includes('--share-net') && !args.some(arg => arg.includes('credentials')));
  assert.ok(args.includes('--no-session-persistence') && args.includes('--restricted') && args.includes('--strict-mcp-config'));
});

test('single-host plans cannot silently double a run or substitute a provider', () => {
  const revision = 'HEAD';
  assert.throws(() => gatePlan({ revision, repetitions: 2 }));
  assert.throws(() => gatePlan({ revision, baseline: 'HEAD' }));
  assert.throws(() => gatePlan({ revision, host: 'claude', provider: 'codexM' }));
  assert.throws(() => gatePlan({ baseline: revision, candidate: revision, host: 'claude' }));
  assert.throws(() => gatePlan({ revision, cases: ['bug'] }));
  assert.equal(parse(['plan', '--revision', revision, '--host', 'claude']).options.host, 'claude');
});

// Exercise the real Claude event monitor without a network, CLI process or login.
function scriptedClaude(replyFor, override) {
  return (run, dirs, spec) => {
    const paths = readablePaths(run.skill, run.task).map(name => `/plugin/${name}`);
    const monitor = monitorClaude(run, spec.requested, run.budget.allowance, paths);
    return { monitor, start(_, io) {
      const visible = fs.readdirSync(dirs.source, { recursive: true }).filter(name => fs.statSync(path.join(dirs.source, name)).isFile());
      assert.deepEqual(visible.sort(), ['.claude-plugin/plugin.json', ...paths.map(file => file.slice(8))].sort());
      const usage = { input_tokens: 10, output_tokens: 4, cache_read_input_tokens: 2, cache_creation_input_tokens: 1 };
      const events = [
        { type: 'system', subtype: 'init', claude_code_version: '2.1.346', tools: ['Read', 'Skill'], model,
          skills: [run.skill], plugins: [{ name: 'aipilot', path: '/plugin' }] },
        { type: 'assistant', message: { id: 'one', model, usage, content: [
          { type: 'tool_use', name: 'Skill', input: { skill: run.skill }, id: 'call' }] } },
        { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'call' }] } },
        { type: 'result', uuid: 'end', subtype: 'success', is_error: false, num_turns: 2, result: replyFor(run),
          permission_denials: [], usage, modelUsage: { [model]: {
            inputTokens: 10, outputTokens: 4, cacheReadInputTokens: 2, cacheCreationInputTokens: 1,
          } } },
      ];
      override?.(events);
      for (const event of events) io.write(JSON.stringify(event) + '\n');
      return { exitCode: 0 };
    } };
  };
}

test('both hosts have identical fixtures and checks, Claude results keep no response content', async () => {
  const opts = { revision: 'HEAD', maxTokens: 10000 };
  const pi = gatePlan(opts);
  const claude = gatePlan({ ...opts, host: 'claude' });
  assert.equal(claude.plan.sessions, 7);
  assert.equal(pi.plan.sessions, 7);
  const neutral = plan => plan.cases.map(({ promptHash, ...fields }) => fields);
  assert.deepEqual(neutral(pi.plan), neutral(claude.plan));
  const inputs = { [comments]: validComments, [state]: { verdict: 'fail', findings: [comparison] },
    [precheck]: counterexample, [planCase]: [cache, db] };
  const reply = run => JSON.stringify(inputs[run.task] ?? []);
  const data = await runGate(claude, scriptedClaude(reply));
  assert.equal(data.stopReason, null);
  assert.equal(data.attempts.length, 7);
  for (const run of data.attempts) {
    assert.equal(measuredTotal(run), 17);
    const task = pi.tasks.find(t => t.id === run.task);
    assert.deepEqual(run.grade, task.grade(null, reply(run), {}, task.skill));
  }
  assert.match(render(data), /review-required/);
  assert.doesNotMatch(JSON.stringify(data) + render(data), /ExpiringKeyCache|isHeartbeat|OrderStatus|exportAll/);
});

test('a missing skill receipt or an out-of-scope Claude read stops without a grade', async () => {
  const gate = gatePlan({ revision: 'HEAD', host: 'claude', maxTokens: 1000 });
  for (const change of [events => { events[2].message.content[0].is_error = true; }, events => {
    events[1].message.content[0] = { type: 'tool_use', name: 'Read', input: { file_path: '/project/other' }, id: 'call' };
  }]) {
    const data = await runGate(gate, scriptedClaude(() => '[]', change));
    assert.equal(data.stopReason, 'infrastructure');
    assert.equal(data.attempts.length, 1);
    assert.equal(data.attempts[0].grade, null);
  }
});
