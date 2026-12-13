const assert = require('node:assert/strict');
const { test } = require('node:test');
const { piCalibrationPlan } = require('../benchmarks/calibrate');
const { piSandboxArgs, piTask, prompt } = require('../benchmarks/pi-host');
const { monitorPi, skillPath } = require('../benchmarks/pi-monitor');
const { scratch, simulateCalibration } = require('./benchmark-support');
const fs = require('node:fs');
const path = require('node:path');
const { checkAvailable, claimCalibration, auditHistory } = require('../benchmarks/ledger');
const { grade, graderHash } = require('../benchmarks/graders');
const { render } = require('../benchmarks/report');
const { summarize } = require('../benchmarks/accounting');
const { normalizeUsage, fromCounters } = require('../benchmarks/usage');

const suite = { tasks: [piTask], grade, graderHash };
const usage = { input: 11, output: 4, cacheRead: 2, cacheWrite: 1, reasoning: 1, totalTokens: 18 };
const answer = JSON.stringify([
  { symbol: 'shipping', defect: 'boundary', severity: 'P1' },
  { symbol: 'displayDollars', defect: 'unit', severity: 'P2' },
]);
const prepared = piCalibrationPlan();

function mockHost(change = () => {}) {
  return (run, dirs, spec) => {
    const monitor = monitorPi(run, spec.requested, run.budget.allowance, spec.skillBody);
    monitor.evidence.hostVersion = '1.10.0';
    return { monitor, start(_, io) {
      const system = { role: 'system', toolsAdded: [{ name: 'review_read' }], timestamp: 0 };
      const user = { type: 'message_end', message: { role: 'user', content: prompt, timestamp: 1 } };
      const first = { role: 'assistant', provider: 'codexM', model: 'gpt-6-sol', responseId: 'm1', thinkingLevel: 'high',
        stopReason: 'toolUse', usage: { ...usage }, content: [{ type: 'toolCall', id: 'r', name: 'review_read', arguments: { path: skillPath } }], timestamp: 2 };
      const read = { type: 'tool_execution_start', toolCallId: 'r', toolName: 'review_read', args: { path: skillPath } };
      const result = { content: [{ type: 'text', text: spec.skillBody }] };
      const done = { type: 'tool_execution_end', toolCallId: 'r', toolName: 'review_read', isError: false, result };
      const receipt = { role: 'toolResult', toolCallId: 'r', toolName: 'review_read', isError: false, ...result };
      const last = { ...first, responseId: 'm2', usage: { ...usage }, timestamp: 3, stopReason: 'stop',
        content: [{ type: 'thinking', thinking: 'private' }, { type: 'text', text: answer }] };
      const end = { type: 'agent_end', willRetry: false, messages: [system, user.message, first, receipt, last] };
      const settled = { type: 'agent_settled', aborted: false };
      const start = { type: 'message_start', message: { role: 'assistant', timestamp: 2, usage: { ...usage } } };
      const events = [
        { type: 'session', version: 3, id: 'private-session' }, { type: 'agent_start' }, { type: 'turn_start' },
        { type: 'message_end', message: system }, user, start,
        { type: 'message_update', usage: { ...usage }, assistantMessageEvent: { type: 'text_delta', delta: 'private' } },
        { type: 'message_end', message: first }, read, done, { type: 'message_end', message: receipt },
        { type: 'turn_end', message: first, toolResults: [receipt] }, { type: 'turn_start' },
        { type: 'message_start', message: { role: 'assistant', timestamp: 3, responseId: 'm2' } },
        { type: 'message_end', message: last }, { type: 'turn_end', message: last, toolResults: [] }, end, settled,
      ];
      change({ events, run, spec, system, user, start, first, last, read, done, receipt, end, settled });
      const bytes = Buffer.from(events.map(event => JSON.stringify(event) + '\n').join(''));
      for (let i = 0; i < bytes.length; i += 113) io.write(bytes.subarray(i, i + 113));
      return { exitCode: 0 };
    } };
  };
}
const simulate = (change, plan = prepared) => simulateCalibration(suite, plan, undefined, mockHost(change));

async function seedHistory(root) {
  const legacy = await simulate();
  for (const a of legacy.attempts) {
    delete a.calibration.agree;
    delete a.calibration.agentEndTokens;
    delete a.transport;
  }
  function persist(data) {
    const dir = path.join(root, data.attempts[0].id);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(data));
  }
  persist(legacy);
  const old = path.join(root, '.m4-pi.claim');
  fs.writeFileSync(old, 'Reserved before launch. Do not retry.\n');
  return { old, persist };
}

test('M4.2 binds one new claim to Pi Sol high and retains the original lock and charges', async t => {
  const batch = 'm4.2-pi-sol';
  const root = scratch(t);
  const scoped = piCalibrationPlan(batch);
  assert.equal(scoped.plan.batch, batch);
  const reserve = (host = 'pi', key = batch) => claimCalibration(host, root, scoped.plan.budgets, key);
  assert.throws(() => reserve('claude'));
  assert.throws(() => reserve('pi', batch + '-retry'));
  assert.throws(() => reserve());
  const { old, persist } = await seedHistory(root);
  const before = fs.readFileSync(old);
  const record = reserve();
  assert.throws(() => reserve(), /already/);
  assert.throws(() => checkAvailable('pi', root), /already/);
  const run = plan => simulateCalibration(suite, plan, undefined, mockHost(), record);
  for (const patch of [{ batch: undefined }, { models: { pi: 'gpt-6.1-sol' } }, { provider: 'codexJ' }, { effort: 'medium' }]) {
    await assert.rejects(run({ ...scoped, plan: { ...scoped.plan, ...patch } }), /claim/);
  }
  const measured = await run(scoped);
  assert.equal(measured.attempts.length, 2);
  assert.match(render(measured, 'live'), /m4\.2-pi-sol/);
  const ledger = path.join(root, `.${batch}.claim`);
  assert.equal(fs.readFileSync(ledger, 'utf8').trim().split('\n').length, 5);
  assert.equal(auditHistory(root).pi.knownTokens, 144);
  persist(measured);
  assert.equal(auditHistory(root).pi.knownTokens, 144);
  assert.deepEqual(fs.readFileSync(old), before);
  fs.unlinkSync(ledger); // Disposable fixture: saved results must also prevent a repeat.
  assert.throws(() => reserve(), /already/);
});

test('the revised Sol pair requires a recorded field failure and has a separate single-use reservation', async t => {
  const root = scratch(t);
  const previous = 'm4.2-pi-sol';
  const batch = 'm4.2-pi-sol-fields';
  const reserve = key => claimCalibration('pi', root, prepared.plan.budgets, key);
  const { persist } = await seedHistory(root);
  assert.throws(() => reserve(batch));
  const failed = await simulateCalibration(suite, piCalibrationPlan(previous), undefined, mockHost(({ last }) => {
    last.content = [{ type: 'text', text: '[{},{}]' }];
  }), reserve(previous));
  assert.equal(failed.stopReason, 'calibration-stop');
  assert.throws(() => reserve(batch)); // An interrupted journal cannot authorize a later batch.
  persist(failed);
  const pathBefore = path.join(root, `.${previous}.claim`);
  const before = fs.readFileSync(pathBefore);
  assert.throws(() => claimCalibration('claude', root, prepared.plan.budgets, batch));
  assert.throws(() => reserve(`${batch}-retry`));
  const record = reserve(batch);
  assert.throws(() => reserve(batch), /already/);
  const plan = piCalibrationPlan(batch);
  plan.plan.provider = 'other';
  await assert.rejects(simulateCalibration(suite, plan, undefined, mockHost(), record), /claim/);
  const pair = await simulateCalibration(suite, piCalibrationPlan(batch), undefined, mockHost(), record);
  assert.equal(pair.attempts.length, 2);
  assert.match(render(pair, 'live'), /Batch: m4\.2-pi-sol-fields/);
  assert.equal(auditHistory(root).pi.knownTokens, 180);
  persist(pair);
  assert.equal(auditHistory(root).pi.knownTokens, 180);
  assert.deepEqual(fs.readFileSync(pathBefore), before);
  assert.throws(() => reserve(previous), /already/);
  assert.throws(() => reserve(batch), /already/);
});

test('Pi accounts for completed messages once, including a late response ID, and verifies the agent summary', async () => {
  assert.deepEqual(prepared.plan.hosts, ['pi']);
  assert.equal(prepared.plan.models.pi, 'gpt-6-sol');
  assert.equal(prepared.plan.provider, 'codexM');
  assert.deepEqual(prepared.plan.budgets, { sessions: 2, tokensPerHost: 400000, tokensPerAttempt: 200000, timeoutMs: 300000 });
  const data = await simulate(({ events, last }) => events.splice(-2, 0, { type: 'message_end', message: last }));
  assert.equal(data.stopReason, null, data.attempts[0].issues.join());
  assert.equal(data.attempts.length, 2);
  for (const a of data.attempts) {
    assert.equal(a.status, 'passed');
    assert.equal(a.host, 'pi');
    assert.equal(a.invoked.version, '2.8.0');
    assert.equal(a.calibration.skillRead, true);
    assert.equal(a.usage.total, 36);
    assert.equal(a.usage.reasoning, 2);
    assert.equal(a.calibration.observedMessageTokens, 36);
    assert.equal(a.calibration.agree, true);
    assert.equal(a.calibration.agentEndTokens, 36);
    assert.equal(a.messages, 2);
    assert.ok(a.transport.events > 0 && a.transport.stdoutBytes > 0 && a.transport.firstByteMs !== null);
  }
  const report = render(data, 'live');
  assert.match(report, /gpt-6-sol via Pi provider codexM/);
  assert.match(report, /Host tokens: 72 \/ 400000 .*remaining 399928/);
  assert.match(report, /1 pair; pass 0 pp/);
  assert.doesNotMatch(report + JSON.stringify(data), /## codex|private|shipping|clean-context reviewer/);
  data.attempts[1].id = data.attempts[0].id;
  assert.throws(() => render(data, 'live'), /Invalid pairing/);
});

test('both calibration prompts specify literal field names and choices without revealing the answers', () => {
  const claude = require('../benchmarks/calibrate').suite.tasks[0];
  assert.equal(claude.prompt.slice(claude.prompt.indexOf('\n')), prompt.slice(prompt.indexOf('\n')));
  for (const literal of ['symbol', 'defect', 'severity', 'boundary', 'sign', 'unit', 'rounding', 'P1', 'P2']) {
    assert.ok(prompt.includes(`"${literal}"`), literal);
  }
  assert.match(prompt, /instead of the skill's .*severity/i);
  assert.doesNotMatch(prompt, /shipping|displayDollars|two defects/i);
});

test('the report distinguishes a failed output contract from missing measurements and legacy field evidence', async () => {
  const data = await simulate(({ last }) => {
    last.content = [{ type: 'text', text: JSON.stringify([
      { privateName: 'private', defect: 'unit', severity: 'P2' },
      { symbol: 'private', defect: 'private', severity: 3 },
    ]) }];
  });
  const [run] = data.attempts;
  assert.equal(data.stopReason, 'calibration-stop');
  assert.equal(data.attempts.length, 1);
  assert.equal(run.status, 'task-failed');
  assert.equal(run.grade.quality, null);
  assert.equal(run.usage.total, 36);
  const report = render(JSON.parse(JSON.stringify(data)), 'live');
  assert.match(report, /incomplete-pairs, review-unscorable/);
  assert.match(report, /claim #1: symbol:missing/);
  assert.match(report, /claim #2: defect:unsupported, severity:not-string/);
  assert.doesNotMatch(report + JSON.stringify(data), /private|incomplete-usage|incomplete-time|mean recall/);
  delete run.grade.diagnosis.claimErrors;
  const legacy = render(data, 'live');
  assert.match(legacy, /invalid=2; invalid-claim/);
  assert.match(legacy, /field-level reasons not recorded/);
  assert.doesNotMatch(legacy, /symbol:missing|severity:not-string/);
});

test('Pi compares the reported total, not the sum with itself, and preserves unknown reasoning', async () => {
  for (const patch of [{ totalTokens: 42 }, { totalTokens: null }, { reasoning: -1 }, { reasoning: 5 },
    { reasoning: '1' }, { input: Number.MAX_SAFE_INTEGER }, { cacheWrite: -1 }]) {
    const raw = { ...usage, ...patch };
    assert.equal(fromCounters('pi', raw, null).total, null, JSON.stringify(patch));
    assert.equal(normalizeUsage('pi', { usage: raw }, '', {}).total, null);
  }
  const data = await simulate(({ first }) => { delete first.usage.reasoning; });
  assert.equal(data.attempts[0].usage.total, 36);
  assert.equal(data.attempts[0].usage.reasoning, null);
  for (const change of [a => a.usage.raw.totalTokens++, a => a.usage.output++, a => a.calibration.agentEndTokens++,
    a => a.calibration.observedMessageTokens++, a => a.calibration.agree = false, a => a.childUsage = 'partial',
    a => a.issues.push('timeout'), a => a.issues.push('cancelled'), a => a.issues.push('host-error')]) {
    const copy = structuredClone(data);
    change(copy.attempts[0]);
    assert.equal(summarize(copy.attempts).tokensPerSuccess, null);
    assert.match(render(copy, 'live'), /Host tokens: unknown[\s\S]*inconclusive/);
  }
});

test('historical Pi reports recover only internally consistent recorded totals without inventing new evidence', async () => {
  const data = await simulate();
  for (const run of data.attempts) {
    delete run.calibration.agree;
    delete run.calibration.agentEndTokens;
    delete run.transport;
  }
  const report = render(data, 'live');
  assert.match(report, /Host tokens: 72 \/ 400000/);
  assert.match(report, /legacy-pi-usage/);
  assert.doesNotMatch(report, /median Δ/);
  data.attempts[0].calibration.observedMessageTokens++;
  assert.match(render(data, 'live'), /Host tokens: unknown/);
});

test('Pi requires completed, nonconflicting output, exact identity and matching end-of-run evidence', async () => {
  for (const [change, issue] of [
    [({ first }) => { first.provider = 'openai-codex'; }, 'unexpected-model'],
    [({ last }) => { last.responseModel = 'fallback'; }, 'unexpected-model'],
    [({ last }) => { last.thinkingLevel = 'medium'; }, 'unexpected-effort'],
    [({ first }) => { first.usage.totalTokens = 99; }, 'usage-crosscheck-failed'],
    [({ first }) => { first.usage.reasoning = -1; }, 'usage-crosscheck-failed'],
    [({ last }) => { last.stopReason = 'error'; }, 'host-error'],
    [({ last }) => { last.stopReason = 'length'; }, 'host-error'],
    [({ settled }) => { settled.aborted = true; }, 'host-error'],
    [({ events }) => { events.pop(); }, 'missing-result'],
    [({ end }) => { end.messages.pop(); }, 'usage-crosscheck-failed'],
    [({ end, first }) => { end.messages[2] = { ...first, usage: { ...usage, input: 10, cacheRead: 3 } }; }, 'usage-crosscheck-failed'],
    [({ last }) => { last.providerThinkingLevel = 'low'; }, 'unexpected-effort'],
    [({ last }) => { delete last.thinkingLevel; }, 'effort-unproven'],
    [({ events }) => { events.find(e => e.type === 'message_update').assistantMessageEvent.type = 'error'; }, 'host-error'],
    [({ events }) => { events.find(e => e.type === 'message_update').usage.totalTokens++; }, 'usage-crosscheck-failed'],
    [({ system }) => { system.toolsAdded.push({ name: 'bash' }); }, 'unexpected-tool'],
    [({ first }) => { first.content[0].id = 'mismatch'; }, 'unexpected-tool'],
    [({ first }) => { first.content[0].arguments.path = 'policy.md'; }, 'unexpected-tool'],
    [({ read, done }) => { read.toolCallId = done.toolCallId = 'unrequested'; }, 'unexpected-tool'],
    [({ done }) => { done.result.content[0].text = 'private, not the skill'; }, 'invocation-unproven'],
    [({ done }) => { done.result.usage = usage; }, 'unexpected-child'],
    [({ receipt }) => { receipt.isError = true; }, 'host-error'],
    [({ receipt }) => { receipt.nestedCalls = { complete: false }; }, 'unexpected-child'],
    [({ end }) => end.messages.push({ role: 'toolResult', usage }), 'unexpected-child'],
    [({ events }) => { events.find(e => e.type === 'turn_end').toolResults = [{ usage }]; }, 'unexpected-child'],
    [({ events }) => { events.splice(events.findIndex(e => e.message?.role === 'toolResult'), 1); }, 'missing-result'],
    [({ events, last }) => events.splice(-2, 0, { type: 'message_end', message: { ...last, content: [] } }), 'conflicting-result'],
    [({ events }) => events.push({ type: 'turn_start' }), 'multiple-turns'],
    [({ end }) => { end.willRetry = true; }, 'provider-retry'],
    [({ events }) => events.splice(3, 0, { type: 'compaction_start' }), 'compaction'],
    [({ events }) => events.splice(3, 0, { type: 'message_end', message: { role: 'toolResult', usage } }), 'unexpected-child'],
    [({ read }) => { read.toolName = 'bash'; }, 'unexpected-tool'],
    [({ read }) => { read.args.path = '/home/user/.pi/agent/auth.json'; }, 'unexpected-tool'],
    [({ done }) => { done.toolCallId = 'other'; }, 'unexpected-tool'],
    [({ done }) => { done.isError = true; }, 'invocation-unproven'],
    [({ user, read, first }) => { user.message.content = 'fresh, clean-context reviewer'; first.content[0].arguments.path = read.args.path = 'billing.js'; }, 'invocation-unproven'],
  ]) {
    const data = await simulate(change);
    assert.equal(data.attempts.length, 1, issue);
    const [a] = data.attempts;
    assert.ok(a.issues.includes(issue), `${issue}: ${a.issues}`);
    assert.equal(a.status, 'infrastructure', issue);
    assert.equal(a.grade, null);
    if (issue === 'unexpected-child') assert.equal(a.childUsage, 'partial');
    assert.notEqual(data.stopReason, null);
    assert.match(render(data, 'live'), /inconclusive/);
  }
});

test('only the final Pi reply is graded, and a full pinned skill expansion also qualifies', async () => {
  const data = await simulate(({ first, last, user, read, spec }) => {
    first.content.unshift({ type: 'text', text: answer });
    last.content = [];
    user.message.content = `<skill name="code-reviewer" location="${skillPath}">\n${spec.skillBody}\n</skill>\n${prompt}`;
    first.content[1].arguments.path = read.args.path = 'policy.md';
  });
  const [run] = data.attempts;
  assert.equal(run.status, 'task-failed');
  assert.equal(run.calibration.skillExpanded, true);
  assert.equal(run.calibration.skillRead, false);
  assert.equal(run.grade.diagnosis.format, 'missing');
  assert.equal(run.usage.total, 36);
  assert.equal(data.stopReason, 'calibration-stop');
});

test('Pi stops at a regressed final message before accepting a tool or another model request', async () => {
  const data = await simulate(({ start }) => {
    start.message.usage.input++;
    start.message.usage.totalTokens++;
  });
  const [run] = data.attempts;
  assert.ok(run.issues.includes('counter-regression'));
  assert.equal(run.messages, 1);
  assert.equal(run.timing.toolMs, null);
  assert.equal(run.calibration.observedMessageTokens, 19);
  assert.equal(run.usage.total, null);
  assert.equal(data.stopReason, 'budget-unknown');
});

test('Pi reserves the next tool round and never settles provisional tokens', async () => {
  const data = await simulate(undefined, { ...prepared, plan: { ...prepared.plan,
    budgets: { ...prepared.plan.budgets, tokensPerAttempt: 35 } } });
  assert.equal(data.stopReason, 'token-limit');
  assert.ok(data.attempts[0].issues.includes('token-reserve'));
  assert.equal(data.attempts[0].usage.total, null);
  assert.equal(data.attempts[0].calibration.observedMessageTokens, 18);
  assert.match(render(data, 'live'), /final unknown; observed 18/);
});

test('the only Pi tool denies access outside the fixed review files before attempting a read', async () => {
  const register = require('../benchmarks/pi-read');
  let tool;
  register({ registerTool(definition) { tool = definition; } });
  assert.equal(tool.name, 'review_read');
  assert.equal(register.permitted('policy.md'), '/project/policy.md');
  assert.equal(register.permitted(skillPath), skillPath);
  for (const path of ['/mock/auth.json', '/proc/self/environ', '/project/../home/user/auth.json',
    '/plugin/README.md', 'billing.js\0', ['billing.js'], '/project/billing.js/../policy.md']) {
    assert.equal(register.permitted(path), null);
    await assert.rejects(tool.execute('r', { path }), /Outside the review scope/);
  }
});

test('the isolated Pi host never copies credentials or offers unrestricted filesystem tools', () => {
  const dirs = { project: '/mock/task', source: '/mock/plugin', home: '/mock/state' };
  const spec = { tools: ['read'], prompt, requested: prepared.plan.arms.baseline };
  const args = piSandboxArgs('/opt/pi/pi', dirs, spec);
  assert.ok(args.includes('--share-net') && args.includes('--no-extensions') && args.includes('--extension'));
  for (const [flag, expected] of [['--provider', 'codexM'], ['--model', 'gpt-6-sol'], ['--thinking', 'high'], ['--tools', 'review_read']]) {
    assert.equal(args[args.indexOf(flag) + 1], expected);
  }
  assert.ok(args.includes('--no-builtin-tools') && args.includes('--no-mcp') && args.includes('--no-session'));
  assert.equal(args[args.indexOf('/home/user/.pi/agent/auth.json') - 2], '--ro-bind');
  assert.ok(!args.includes('--bind') && !args.some(arg => arg.includes('/.pi/agent/sessions') || arg.includes('models.json')));
  const offline = piSandboxArgs('/opt/pi/pi', dirs, spec, true);
  assert.ok(offline.includes('--unshare-all') && offline.includes('/mock/state/fixture.js'));
  assert.ok(!offline.some(arg => /--share-net|auth\.json|codex-accounts/.test(arg)));
  assert.throws(() => piSandboxArgs('/opt/pi/pi', dirs, { ...spec, requested: { commit: 'other' } }));
  assert.equal(require('../benchmarks/pi-host').piHost, undefined);
  assert.equal(require('../benchmarks/pi-host').piLaunchArgs, undefined);
});
