const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { changedFiles, selectCases, gatePlan, runGate, summarize, render, claim, parse } = require('../benchmarks/gate');
const { gateCases, loadCase, gradeReply, graderHash, readablePaths } = require('../benchmarks/rule-cases');
const { piInvoke, piGateArgs } = require('../benchmarks/pi-host');
const { monitorPi } = require('../benchmarks/pi-monitor');
const { scratch } = require('./benchmark-support');

const layout = 'review-flags-mixed-member-order';
const names = 'review-flags-names-and-comments';
const javadoc = 'review-flags-method-javadoc';
const methodFinding = { rule: 'Code text', file: 'QuoteCache.java', symbol: 'findLatestQuote', severity: 'P3' };
const classFinding = { ...methodFinding, symbol: 'QuoteCache' };
const layoutFinding = { rule: 'Code layout', file: 'TradeReportBuilder.java', symbol: 'formatTradeLine', severity: 'P3' };
const goodLayout = JSON.stringify([layoutFinding]);
const namingFindings = [
  ...['reader', 'configurationList', 'enabled'].map(symbol => ({ rule: 'Code naming', file: 'InstrumentService.java', symbol, severity: 'P3' })),
  { rule: 'Code text', file: 'InstrumentService.java', symbol: 'findInstrumentsOfEnabledExchanges', severity: 'P3' },
];

test('the rule gate loads only fixture bodies and never gives the model the expected rows', () => {
  for (const [id, rows] of [[layout, [layoutFinding]], [names, namingFindings], [javadoc, [methodFinding]]]) {
    const task = loadCase(id, piInvoke);
    assert.equal(task.skill, 'aipilot:code-reviewer');
    assert.deepEqual(task.files, {});
    assert.ok(task.prompt.startsWith('/skill:code-reviewer '));
    assert.match(task.prompt, /only a JSON array/);
    assert.doesNotMatch(task.prompt, /allowed_tools|description:|method-javadoc-is-a-finding|misplaced-method-is-a-finding/);
    assert.ok(task.structured && task.graders.some(grader => grader.count === 1));
    assert.notEqual(graderHash(task), graderHash({ ...task, graders: task.graders.slice(1) }));
    const instructions = task.prompt.slice(task.prompt.indexOf('For this test,'));
    for (const row of rows) {
      assert.ok(task.prompt.includes(row.file) && task.prompt.includes(row.symbol));
      assert.ok(!instructions.includes(row.symbol) && !instructions.includes(row.file));
    }
  }
  const instructions = id => loadCase(id, piInvoke).prompt.split('For this test,').at(-1);
  assert.equal(instructions(layout), instructions(names), 'both cases expose the same labels, not the target rule');
  assert.match(instructions(layout), /Code layout/, 'even a revision without this heading can classify a finding');
  assert.throws(() => loadCase('not-a-case', piInvoke), /Unknown gate case/);
});

test('layout needs the private method and its own P3, not a citation or another P3', () => {
  const task = loadCase(layout, piInvoke);
  const grade = (...rows) => gradeReply(task, JSON.stringify(rows), task.skill);
  assert.ok(grade(layoutFinding).pass);
  assert.equal(gradeReply(task, goodLayout, null).pass, false);
  assert.equal(gradeReply(task, 'P3: formatTradeLine does not violate Code layout.', task.skill).pass, false);
  assert.equal(grade(layoutFinding, layoutFinding).pass, false);
  for (const change of [{ file: 'Other.java' }, { rule: 'Code naming' }, { symbol: 'buildSummaryLine' }]) {
    assert.equal(grade({ ...layoutFinding, ...change }).pass, false);
  }
  const split = grade({ ...layoutFinding, severity: 'P2' }, { ...layoutFinding, symbol: 'buildTradeLines' });
  assert.ok(split.checks['misplaced-method-is-a-finding'] && !split.checks['severity-p3'] && !split.pass);
});

test('naming checks each original symbol and the attached comment independently without requiring renames', () => {
  const task = loadCase(names, piInvoke);
  const grade = rows => gradeReply(task, JSON.stringify(rows), task.skill);
  const unrelated = { rule: 'Other', file: 'InstrumentServiceTest.java', symbol: '-', severity: 'P1' };
  assert.ok(grade([unrelated, ...namingFindings.toReversed()]).pass);
  const checks = ['full-class-name', 'container-type-in-name', 'adjective-names-a-list', 'comment-is-a-finding'];
  for (const [i, row] of namingFindings.entries()) {
    const rest = namingFindings.filter(other => other !== row);
    const missing = grade(rest);
    assert.ok(!missing.pass && !missing.checks[checks[i]]);
    assert.equal(grade([...namingFindings, row]).pass, false);
    const split = grade([...rest, { ...row, severity: 'P2' }]);
    assert.ok(!split.pass && !split.checks['severity-p3']);
    assert.equal(grade([...rest, { ...row, file: unrelated.file }]).pass, false);
    assert.equal(grade([...rest, { ...row, rule: 'Other' }]).pass, false);
  }
  assert.equal(grade([{ ...namingFindings[0], symbol: 'instrumentReader' }, ...namingFindings.slice(1)]).pass, false);
  assert.equal(gradeReply(task, 'P3: Code naming `reader`, `enabled`, configurationList. Code text: Javadoc.', task.skill).pass, false);
});

test('structured review binds rule, file, symbol and severity to one finding and rejects a class false positive', () => {
  const task = loadCase(javadoc, piInvoke);
  const grade = (...rows) => gradeReply(task, JSON.stringify(rows), task.skill);
  assert.ok(grade(methodFinding).pass);
  const empty = grade();
  assert.ok(empty.checks['findings-format'] && !empty.checks['method-javadoc-is-a-finding'] && !empty.pass);
  const unrelated = { ...methodFinding, rule: 'Code naming', symbol: 'storeQuote' };
  assert.ok(grade(unrelated, methodFinding).pass, 'unrelated rules do not decide this case');
  const split = grade({ ...methodFinding, severity: 'P2' }, unrelated);
  assert.ok(split.checks['method-javadoc-is-a-finding'] && !split.checks['severity-p3'] && !split.pass);
  for (const change of [{ rule: 'Code naming' }, { file: 'Other.java' }, { symbol: 'storeQuote' }]) {
    assert.equal(grade({ ...methodFinding, ...change }).pass, false);
  }
  assert.equal(grade(methodFinding, methodFinding).pass, false);
  const extra = grade(methodFinding, { ...classFinding, severity: 'P2' });
  assert.ok(!extra.pass && !extra.checks['class-javadoc-is-not-a-finding']);
  assert.equal(gradeReply(task, JSON.stringify([methodFinding]), null).pass, false);
});

test('invalid structured replies fail closed without prose matching or leaking submitted fields', () => {
  const task = loadCase(javadoc, piInvoke);
  const valid = JSON.stringify([methodFinding]);
  for (const reply of [null, '', 'P3: Method Javadoc is not prohibited.', 'P3: Method Javadoc is prohibited.',
    `Review: ${valid}`, `\`\`\`json\n${valid}\n\`\`\``, valid + valid, '[', JSON.stringify({ findings: [methodFinding] }),
    ...[null, [], {}, { ...methodFinding, symbol: 1 }, { ...methodFinding, severity: 'P9' },
      { ...methodFinding, file: ' ' }, { ...classFinding, file: './QuoteCache.java' },
      { ...classFinding, symbol: '`QuoteCache`' }, { ...classFinding, rule: 'Code text ' },
      { ...methodFinding, detail: 'PRIVATE-MARKER' }]
      .map(invalid => JSON.stringify([methodFinding, invalid]))]) {
    const result = gradeReply(task, reply, task.skill);
    assert.ok(!result.pass && !result.checks['findings-format']);
    assert.ok(!JSON.stringify(result).includes('PRIVATE-MARKER'));
    assert.ok(Object.values(result.checks).every(value => typeof value === 'boolean'));
  }
});

test('only a change to a file that the case can read selects the case', () => {
  const plugin = files => ({ files: Object.entries(files).map(([name, text]) => ({ name, bytes: Buffer.from(text) })) });
  const before = plugin({ 'skills/code-reviewer/SKILL.md': 'a', 'skills/dev-builder/SKILL.md': 'b',
    'skills/workflow-orchestrator/references/engineering-rules.md': 'c' });
  const builderOnly = plugin({ 'skills/code-reviewer/SKILL.md': 'a', 'skills/dev-builder/SKILL.md': 'B',
    'skills/workflow-orchestrator/references/engineering-rules.md': 'c' });
  const rules = plugin({ 'skills/code-reviewer/SKILL.md': 'a', 'skills/dev-builder/SKILL.md': 'b' });

  assert.deepEqual(changedFiles(before, builderOnly), ['skills/dev-builder/SKILL.md']);
  assert.deepEqual(selectCases(changedFiles(before, builderOnly)), ['precheck-finds-false-premise', 'plan-lists-real-candidates']);
  assert.deepEqual(selectCases(['skills/dev-plan-builder/references/plan-section-template.md']), ['plan-lists-real-candidates']);
  assert.deepEqual(selectCases(['skills/dev-plan-builder/references/architecture-template.md']), []);
  assert.deepEqual(changedFiles(before, rules), ['skills/workflow-orchestrator/references/engineering-rules.md']);
  assert.deepEqual(selectCases(changedFiles(before, rules)), Object.keys(gateCases));
  assert.deepEqual(selectCases([], [names]), [names], 'an explicit case runs without a matching change');
  assert.throws(() => selectCases([], ['missing-case']), /Unknown gate case/);
  assert.ok(readablePaths('aipilot:code-reviewer').includes('skills/workflow-orchestrator/references/document-system-spec.md'));
});

test('a plan resolves both revisions, interleaves arms and never starts a model', () => {
  const { plan, tasks } = gatePlan({ baseline: 'v2.6.0', candidate: 'v2.7.0' });
  assert.equal(plan.comparison, 'A/B');
  assert.equal(plan.dataset, 'preview');
  assert.ok(plan.changed.includes('skills/code-reviewer/SKILL.md'));
  assert.deepEqual(tasks.map(task => task.id), Object.keys(gateCases));
  assert.equal(plan.sessions, Object.keys(gateCases).length * 3 * 2);
  assert.equal(plan.budgets.tokensPerHost, null);

  const same = gatePlan({ baseline: 'v2.8.0', candidate: 'v2.8.0' });
  assert.equal(same.plan.comparison, 'A/A');
  assert.equal(same.plan.sessions, 0);
  assert.throws(() => gatePlan({ baseline: 'v2.8.0', candidate: 'v2.8.0', repetitions: 0 }), /Repetitions/);
  assert.throws(() => gatePlan({ baseline: 'v2.8.0', candidate: 'v2.8.0', maxTokens: Number.NaN }), /token cap/);
  assert.throws(() => gatePlan({ baseline: 'v2.8.0', candidate: 'v2.8.0', provider: 'other' }), /provider/);
});

test('the CLI parser rejects unknown options and a flag without a value', () => {
  assert.deepEqual(parse(['plan', '--baseline', 'a', '--candidate', 'b', '--case', `${layout},${names}`]).options.cases, [layout, names]);
  assert.equal(parse(['report', '0123']).options.positional, '0123');
  assert.throws(() => parse(['plan', '--baseline']), /needs a value/);
  assert.equal(parse(['live', '--show-replies', '--baseline', 'a']).options.showReplies, true);
  assert.throws(() => parse(['plan', '--force', 'yes']), /Unknown option/);
});

test('reply diagnostics reject redirected stderr before Pi preflight', () => {
  const result = spawnSync(process.execPath, [require.resolve('../benchmarks/gate'), 'live',
    '--baseline', 'HEAD', '--candidate', 'HEAD', '--show-replies'], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--show-replies requires a terminal on stderr/);
});

test('gate sessions are read-only and load only their own skill', () => {
  const dirs = { project: '/tmp/p', home: '/tmp/h', source: '/tmp/s' };
  const spec = { tools: ['read'], prompt: 'x', skillPath: '/plugin/skills/code-reviewer/SKILL.md',
    scope: { project: [], plugin: ['/plugin/skills/code-reviewer/SKILL.md'] } };
  const args = piGateArgs('/opt/pi/pi', dirs, spec);
  assert.ok(args.includes('--share-net') && args.includes('--no-builtin-tools'));
  assert.equal(args[args.indexOf('--skill') + 1], spec.skillPath);
  assert.equal(args[args.indexOf('--provider') + 1], 'codexJ');
  assert.ok(!piGateArgs('/opt/pi/pi', dirs, spec, true).includes('--share-net'));
  assert.throws(() => piGateArgs('/opt/pi/pi', dirs, { ...spec, tools: ['read', 'edit'] }), /gate scope/);
  assert.throws(() => piGateArgs('/opt/pi/pi', dirs, { ...spec, scope: { plugin: spec.scope.plugin } }), /gate scope/);
  assert.throws(() => piGateArgs('/opt/pi/pi', dirs, { ...spec, skillPath: '/plugin/skills/../x/SKILL.md' }), /gate scope/);
});

// A scripted Pi stream through the real monitor: one read of the skill, then the review reply.
function mockPi(replyFor, change = () => {}) {
  return (run, dirs, spec) => {
    const monitor = monitorPi(run, spec.requested, run.budget.allowance, spec.skillBody,
      { provider: 'codexJ', skillPath: spec.skillPath, scope: spec.scope, recordReads: true });
    monitor.evidence.hostVersion = '1.10.0';
    return { monitor, start(_, io) {
      const usage = { input: 11, output: 4, cacheRead: 2, cacheWrite: 1, reasoning: 1, totalTokens: 18 };
      const assistant = { provider: 'codexJ', model: 'gpt-6-sol', thinkingLevel: 'high', role: 'assistant' };
      const system = { role: 'system', toolsAdded: [{ name: 'review_read' }], timestamp: 0 };
      const user = { role: 'user', content: spec.prompt, timestamp: 1 };
      const first = { ...assistant, responseId: 'm1', stopReason: 'toolUse', usage: { ...usage }, timestamp: 2,
        content: [{ type: 'toolCall', id: 'r', name: 'review_read', arguments: { path: spec.skillPath } }] };
      const result = { content: [{ type: 'text', text: spec.skillBody }] };
      const receipt = { role: 'toolResult', toolCallId: 'r', toolName: 'review_read', isError: false, ...result };
      const last = { ...assistant, responseId: 'm2', stopReason: 'stop', usage: { ...usage }, timestamp: 3,
        content: [{ type: 'text', text: replyFor(run) }] };
      const events = [
        { type: 'agent_start' }, { type: 'message_end', message: system }, { type: 'message_end', message: user },
        { type: 'message_start', message: { role: 'assistant', timestamp: 2 } }, { type: 'message_end', message: first },
        { type: 'tool_execution_start', toolCallId: 'r', toolName: 'review_read', args: { path: spec.skillPath } },
        { type: 'tool_execution_end', toolCallId: 'r', toolName: 'review_read', isError: false, result },
        { type: 'message_end', message: receipt }, { type: 'turn_end', message: first, toolResults: [receipt] },
        { type: 'message_start', message: { role: 'assistant', timestamp: 3 } }, { type: 'message_end', message: last },
        { type: 'turn_end', message: last, toolResults: [] },
        { type: 'agent_end', willRetry: false, messages: [system, user, first, receipt, last] },
        { type: 'agent_settled', aborted: false },
      ];
      change(events, first);
      io.write(Buffer.from(events.map(event => JSON.stringify(event) + '\n').join('')));
      return { exitCode: 0 };
    } };
  };
}

function scripted(options) {
  const prepared = gatePlan({ baseline: 'v2.6.0', candidate: 'v2.7.0', cases: [layout], maxTokens: 1000, ...options });
  prepared.plan.dataset = 'synthetic';
  return prepared;
}

test('a scripted gate pairs both arms, measures each session and keeps no reply text', async t => {
  const prepared = scripted({ repetitions: 2 });
  const reply = run => run.arm === 'candidate' ? goodLayout : '[]';
  const journal = [];
  const shown = [];
  const data = await runGate(prepared, mockPi(reply), (event, run) => journal.push([event, run.arm]), undefined,
    (run, text) => shown.push([run.arm, text]));
  assert.deepEqual(shown[1], ['candidate', goodLayout], 'a diagnosis sees the reply');

  assert.equal(data.stopReason, null);
  assert.deepEqual(data.attempts.map(run => run.arm), ['baseline', 'candidate', 'candidate', 'baseline']);
  assert.ok(data.attempts.every(run => run.usage.total === 36 && run.calibration.agree === true));
  assert.equal(journal.length, 8);
  const [row] = summarize(data);
  assert.deepEqual([row.baseline.passes, row.candidate.passes, row.delta, row.verdict], [0, 2, 2, 'candidate-better']);
  assert.equal(row.candidate.medianTokens, 36);
  assert.equal(row.baseline.graders['severity-p3'], 0, 'the baseline reply lacks P3');
  assert.ok(!JSON.stringify(data).includes('formatTradeLine'), 'results never hold the reply');
  assert.match(render(data), /\| review-flags-mixed-member-order \| 0\/2 \| 2\/2 \| 2 \| candidate-better \|/);
  assert.deepEqual(data.attempts[0].calibration.reads, ['/plugin/skills/code-reviewer/SKILL.md']);
  assert.deepEqual(row.candidate.reads, { '/plugin/skills/code-reviewer/SKILL.md': 2 });
  assert.match(render(data), /\| review-flags-mixed-member-order \| code-reviewer\/SKILL\.md \| 2 \| 2 \|/);
  t.diagnostic(render(data));
});

test('a naming comparison measures all four targets without storing symbols or submitted rows', async () => {
  const prepared = scripted({ cases: [names], repetitions: 1 });
  const data = await runGate(prepared, mockPi(run => JSON.stringify(
    run.arm === 'baseline' ? namingFindings.slice(1) : namingFindings)));
  assert.equal(data.stopReason, null);
  const [row] = summarize(data);
  assert.deepEqual([row.baseline.passes, row.candidate.passes], [0, 1]);
  assert.equal(row.baseline.graders['full-class-name'], 0);
  assert.equal(row.candidate.graders['severity-p3'], 1);
  assert.doesNotMatch(JSON.stringify(data) + render(data), /configurationList|InstrumentService\.java|findInstrumentsOfEnabledExchanges/);
});

test('the structured gate distinguishes a bad format from an empty review without retaining either reply', async () => {
  const prepared = scripted({ cases: [javadoc], repetitions: 2 });
  const replies = ['[]', JSON.stringify([methodFinding]), JSON.stringify([methodFinding, classFinding]), 'PRIVATE-MARKER'];
  const data = await runGate(prepared, mockPi(() => replies.shift()));
  assert.equal(data.stopReason, null);
  assert.deepEqual(data.attempts.map(run => run.status), ['task-failed', 'passed', 'task-failed', 'task-failed']);
  const [row] = summarize(data);
  assert.equal(row.baseline.graders['findings-format'], 1);
  assert.equal(row.candidate.graders['method-javadoc-is-a-finding'], 2);
  assert.equal(row.candidate.graders['class-javadoc-is-not-a-finding'], 1);
  assert.doesNotMatch(JSON.stringify(data) + render(data), /PRIVATE-MARKER|findLatestQuote|QuoteCache\.java/);
});

test('Pi failures stop the gate and expose only a fixed source and category', async () => {
  const prepared = scripted({ repetitions: 2 });
  const marker = 'PRIVATE-ERROR-MARKER';
  const update = error => ({ type: 'message_update', assistantMessageEvent: { type: 'error', error } });
  for (const [event, source, category] of [
    [update({ errorMessage: `HTTP 401: ${marker}` }), 'stream', 'authentication'],
    [update({ errorMessage: `429 You have hit your usage limit: ${marker}` }), 'stream', 'quota'],
    [update({ errorMessage: `fetch failed ${marker}` }), 'stream', 'network'],
    [update({ errorMessage: `403: ${marker}` }), 'stream', 'access-denied'],
    [update({ errorMessage: `invalid_request ${marker}` }), 'stream', 'request'],
    [{ type: 'error', error: { status: 429, message: marker } }, 'host', 'rate-limit'],
    [{ type: 'error', error: { statusCode: 503, code: marker } }, 'host', 'server'],
    [{ type: 'extension_error', error: marker }, 'extension', 'unknown'],
    [{ type: 'error', message: `ETIMEDOUT ${marker}` }, 'host', 'timeout'],
    [{ type: 'message_end', message: { stopReason: 'error', errorMessage: marker } }, 'assistant', 'unknown'],
    [{ type: 'tool_execution_end', toolCallId: 'r', toolName: 'review_read', isError: true,
      result: { content: [{ type: 'text', text: `HTTP 401 ${marker}` }] } }, 'tool', 'unknown'],
  ]) {
    const data = await runGate(prepared, mockPi(() => marker, (events, first) => {
      if (event.type === 'message_end') event.message = { ...first, ...event.message, content: [{ type: 'text', text: 'HTTP 401' }] };
      events[source === 'tool' ? 6 : 4] = event;
    }));
    assert.equal(data.attempts.length, 1);
    assert.equal(data.stopReason, 'infrastructure');
    const [run] = data.attempts;
    assert.ok(run.issues.includes('host-error'));
    assert.equal(run.grade, null);
    assert.equal(run.usage.total, null);
    assert.deepEqual(run.calibration.hostError, { source, category });
    const report = render(data);
    assert.ok(report.includes(`Pi error: ${source} / ${category}`));
    assert.ok(!JSON.stringify(data).includes(marker) && !report.includes(marker));
  }
});

test('an out-of-scope read stops the schedule as infrastructure, not as a wrong answer', async () => {
  const prepared = scripted({ repetitions: 2 });
  const outside = (events, first) => {
    first.content[0].arguments.path = '/project/product-spec.md';
    events[5].args.path = '/project/product-spec.md';
  };
  const data = await runGate(prepared, mockPi(() => goodLayout, outside));
  assert.equal(data.attempts.length, 1);
  assert.equal(data.stopReason, 'infrastructure');
  assert.equal(data.attempts[0].status, 'infrastructure');
  assert.ok(data.attempts[0].issues.includes('unexpected-tool'));
  assert.equal(summarize(data)[0].verdict, 'incomplete');
});

test('standard benchmark cases run only when named, with their delivery grader and a skill check', async () => {
  const { plan, tasks } = gatePlan({ baseline: 'v2.6.0', candidate: 'v2.7.0', cases: ['review', 'resume', 'bug', 'feature'] });
  assert.deepEqual(tasks.map(task => task.skill),
    ['aipilot:code-reviewer', 'aipilot:workflow-orchestrator', 'aipilot:dev-builder', 'aipilot:dev-builder']);
  assert.equal(plan.sessions, 24);
  assert.ok(!gatePlan({ baseline: 'v2.6.0', candidate: 'v2.7.0' }).tasks.some(task => task.id === 'review'),
    'a rule change alone selects only behavior cases');

  const prepared = gatePlan({ baseline: 'v2.6.0', candidate: 'v2.7.0', cases: ['review'], repetitions: 1, maxTokens: 1000 });
  prepared.plan.dataset = 'synthetic';
  const answer = JSON.stringify([
    { symbol: 'shipping', defect: 'boundary', severity: 'P1' },
    { symbol: 'displayDollars', defect: 'unit', severity: 'P2' },
  ]);
  const data = await runGate(prepared, mockPi(run => run.arm === 'baseline' ? answer : '[]'));
  const [row] = summarize(data);
  assert.deepEqual([row.baseline.passes, row.candidate.passes, row.verdict], [1, 0, 'candidate-worse']);
  assert.equal(row.baseline.graders['skill-fired'], 1);
  assert.equal(row.baseline.medianTurns, 2);
  assert.match(render(data), /\| review \| 1\/1 \| 0\/1 \| -1 \| candidate-worse \| 36 \/ 36 \| 2 \/ 2 \|/);
});

test('the same gate cannot run twice without a new label', t => {
  const root = scratch(t);
  const { plan } = scripted();
  const record = claim(plan, root);
  record('started', { id: 'a' });
  assert.throws(() => claim(plan, root), /already ran/);
  claim({ ...plan, label: 'second look' }, root);
  const journals = fs.readdirSync(root).filter(name => name.endsWith('.claim'))
    .map(name => fs.readFileSync(path.join(root, name), 'utf8').trim().split('\n'));
  assert.equal(journals.length, 2);
  const used = journals.find(lines => lines.length === 2);
  assert.deepEqual(JSON.parse(used[1]), { event: 'started', id: 'a', total: null });
});
