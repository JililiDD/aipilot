const assert = require('node:assert/strict');
const { test } = require('node:test');
const { calibrationPlan, suite, sandboxArgs, env, claimCalibration } = require('../benchmarks/calibrate');
const fs = require('node:fs');
const path = require('node:path');
const { scratch, simulateCalibration: runExperiment } = require('./benchmark-support');
const { spawn } = require('node:child_process');
const { monitorClaude, skill } = require('../benchmarks/claude-monitor');
const { execute } = require('../benchmarks/adapter');
const { runExperiment: runDirect, replay } = require('../benchmarks/runner');
const { render } = require('../benchmarks/report');
const { auditHistory } = require('../benchmarks/ledger');

const model = 'claude-opus-5-5';
const usage = { input_tokens: 5, output_tokens: 4, cache_read_input_tokens: 7, cache_creation_input_tokens: 3 };
const answer = JSON.stringify([
  { symbol: 'shipping', defect: 'boundary', severity: 'P1' },
  { symbol: 'displayDollars', defect: 'unit', severity: 'P2' },
]);

function mockHost(change = () => {}) {
  return (run, dirs, spec) => {
    const monitor = monitorClaude(run, spec.requested, run.budget.allowance);
    return { monitor, start(_, io) {
      const init = { type: 'system', subtype: 'init', claude_code_version: '2.1.346', tools: ['Read', 'Skill'], model,
        skills: [skill], plugins: [{ name: 'aipilot', path: '/plugin' }] };
      const call = { type: 'assistant', message: { id: 'msg', model, usage: { ...usage }, content: [
        { type: 'tool_use', name: 'Skill', input: { skill }, id: 's' },
      ] } };
      const reply = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 's', content: 'private' }] } };
      const result = { type: 'result', uuid: 'end', subtype: 'success', is_error: false, num_turns: 2, result: answer,
        permission_denials: [], usage: { ...usage }, modelUsage: { [model]: {
          inputTokens: 5, outputTokens: 4, cacheReadInputTokens: 7, cacheCreationInputTokens: 3,
        } } };
      const extra = [];
      change({ init, call, reply, result, extra, run });
      for (const event of [init, call, reply, ...extra, result]) io.write(JSON.stringify(event) + '\n');
      return { exitCode: 0 };
    } };
  };
}

test('M4 plans only a pinned two-session read-only Claude A/A pair, separate from replay', async () => {
  const prepared = calibrationPlan();
  const { plan } = prepared;
  assert.deepEqual(plan.hosts, ['claude']);
  assert.equal(plan.models.claude, model);
  assert.equal(plan.effort, 'high');
  assert.equal(plan.sessions, 2);
  assert.equal(plan.budgets.tokensPerHost, 400000);
  assert.equal(plan.budgets.tokensPerAttempt, 200000);
  assert.deepEqual(plan.arms.baseline, plan.arms.candidate);
  assert.equal(plan.cases[0].id, 'review');
  assert.deepEqual(plan.cases[0].tools, ['read']);
  await assert.rejects(async () => replay(suite, prepared), /synthetic/);
  const data = await runExperiment(suite, prepared, undefined, mockHost());
  assert.equal(data.attempts.length, 2);
  assert.equal(data.stopReason, null);
  assert.deepEqual(data.attempts[0].issues, []);
  assert.ok(data.attempts.every(run => run.calibration.agree && run.invoked.hash === plan.arms.baseline.hash));
  assert.throws(() => render(data));
  assert.match(render(data, 'live'), /LIVE calibration/);
  assert.doesNotMatch(JSON.stringify(data), /private|shipping|displayDollars/);
});

test('only the pinned fixture and plugin are mounted read-only; the restricted host has no shell or agents', () => {
  const dirs = { project: '/mock/task', source: '/mock/plugin' };
  const spec = { tools: ['read'], requested: calibrationPlan().plan.arms.baseline, prompt: suite.tasks[0].prompt };
  const args = sandboxArgs('/mock/claude', dirs, spec);
  for (const file of [dirs.project, dirs.source]) assert.equal(args[args.indexOf(file) - 1], '--ro-bind');
  assert.ok(args.includes('--restricted') && args.includes('--strict-mcp-config') && args.includes('--no-session-persistence'));
  assert.equal(args[args.indexOf('--tools') + 1], 'Read,Glob,Grep,Skill');
  assert.equal(args[args.indexOf('--model') + 1], model);
  assert.equal(args[args.indexOf('--effort') + 1], 'high');
  assert.ok(args.includes('--include-partial-messages'));
  assert.equal(args[args.indexOf('--permission-prompts') + 1], 'none');
  assert.ok(!args.includes('--bind') && !args.includes('--fallback-model'));
  assert.ok(!Object.keys(env).some(key => /KEY|TOKEN|SECRET/.test(key)));
  const offline = sandboxArgs('/mock/claude', dirs, spec, true);
  assert.ok(!offline.includes('--share-net') && !offline.some(arg => arg.includes('.credentials')));
  assert.throws(() => sandboxArgs('/mock/claude', dirs, { ...spec, tools: ['edit'] }));
});

test('a new CLI process cannot reset a prior M4 allowance, including legacy attempts and interrupted runs', t => {
  const root = scratch(t);
  function record(id, dataset, host) {
    const dir = path.join(root, `00000000-0000-0000-0000-${id.repeat(12)}`);
    fs.mkdirSync(dir);
    const data = { plan: { dataset, hosts: [host] }, attempts: [{ host, usage: { total: 52025 } }] };
    fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(data));
  }
  record('a', 'live', 'claude');
  record('b', 'synthetic', 'pi');
  assert.throws(() => claimCalibration('claude', root), /already/);
  claimCalibration('pi', root);
  assert.throws(() => claimCalibration('pi', root), /already/);
  assert.throws(() => claimCalibration('../other', root));
  const broken = scratch(t);
  fs.mkdirSync(path.join(broken, '11111111-0000-0000-0000-111111111111'));
  assert.throws(() => claimCalibration('claude', broken));
});

test('M4.2 Claude uses its own one-time Opus high pair after the original measured failure', async t => {
  const root = scratch(t);
  const batch = 'm4.2-claude-opus';
  const prepared = calibrationPlan(batch);
  assert.equal(prepared.plan.batch, batch);
  const reserve = (host = 'claude', key = batch) => claimCalibration(host, root, prepared.plan.budgets, key);
  assert.throws(() => reserve());
  const prior = await runExperiment(suite, calibrationPlan(), undefined, mockHost(({ result }) => { result.result = '[]'; }));
  function persist(data) {
    const dir = path.join(root, data.attempts[0].id);
    fs.mkdirSync(dir);
    const file = path.join(dir, 'results.json');
    fs.writeFileSync(file, JSON.stringify(data));
    return file;
  }
  const original = persist(prior);
  const before = fs.readFileSync(original);
  assert.throws(() => reserve('pi'));
  assert.throws(() => reserve('claude', `${batch}-retry`));
  assert.throws(() => claimCalibration('claude', root), /already/);
  const record = reserve();
  assert.throws(() => reserve(), /already/);
  for (const patch of [{ models: { claude: 'other' } }, { effort: 'medium' }, { provider: 'codexM' },
    { batch: undefined }, { cases: [{ id: 'review', tools: ['edit'] }] }]) {
    await assert.rejects(runDirect(suite, { ...prepared, plan: { ...prepared.plan, ...patch } }, undefined, mockHost(), record), /claim/);
  }
  const pair = await runDirect(suite, prepared, undefined, mockHost(), record);
  assert.equal(pair.attempts.length, 2);
  assert.equal(pair.stopReason, null);
  assert.match(render(pair, 'live'), /Batch: m4\.2-claude-opus/);
  assert.equal(auditHistory(root).claude.knownTokens, 57);
  persist(pair);
  assert.equal(auditHistory(root).claude.knownTokens, 57);
  assert.equal(auditHistory(root).pi.attempts, 0);
  assert.deepEqual(fs.readFileSync(original), before);
  fs.unlinkSync(path.join(root, `.${batch}.claim`)); // Only this test's disposable reservation.
  assert.throws(() => reserve(), /already/);
});

test('the live runner refuses absent, forged, mismatched or reused reservations before setup', async t => {
  const prepared = calibrationPlan();
  let starts = 0;
  const attempt = record => runDirect(suite, prepared, undefined, () => { starts++; throw Error('test only'); }, record);
  for (const record of [undefined, () => {}, claimCalibration('pi', scratch(t))]) {
    await assert.rejects(attempt(record), /claim/i);
  }
  const reserved = claimCalibration('claude', scratch(t));
  prepared.plan.budgets.tokensPerHost++;
  await assert.rejects(attempt(reserved), /budget|claim/i);
  prepared.plan.budgets.tokensPerHost--;
  const used = claimCalibration('claude', scratch(t));
  await runDirect(suite, prepared, undefined, mockHost(), used);
  await assert.rejects(attempt(used), /claim/i);
  assert.equal(starts, 0);
});

test('only one of two processes may reserve a host in the same checkout', async t => {
  const root = scratch(t);
  const script = `const { claimCalibration } = require('./benchmarks/ledger');
    try { claimCalibration('pi', process.argv[1]); }
    catch (e) { process.exitCode = e.code === 'M4_CLAIMED' ? 2 : 1; }`;
  const compete = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', script, root], { cwd: path.dirname(__dirname), stdio: 'ignore' });
    child.on('error', reject).on('close', resolve);
  });
  assert.deepEqual((await Promise.all([compete(), compete()])).sort(), [0, 2]);
  assert.equal(auditHistory(root).pi.blocked, true);
});

test('an exclusive claim logs attempts before launch, survives interruption and never counts an observation as final', async t => {
  const root = scratch(t);
  const record = claimCalibration('claude', root);
  const prepared = calibrationPlan();
  let starts = 0;
  const data = await runExperiment(suite, prepared, undefined, (run, ...args) => {
    const before = auditHistory(root).claude;
    assert.equal(before.attempts, ++starts);
    assert.equal(before.unknownAttempts, 1);
    return mockHost(({ run, call }) => {
      if (run.order === 2) call.message.usage.input_tokens = 120000;
    })(run, ...args);
  }, record);
  assert.equal(starts, 2);
  assert.equal(data.stopReason, 'token-limit');
  const dir = path.join(root, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(data));
  const audit = auditHistory(root);
  assert.equal(audit.claude.attempts, 2);
  assert.equal(audit.claude.knownTokens, 19);
  assert.equal(audit.claude.unknownAttempts, 1);
  assert.equal(audit.claude.total, null);
  assert.equal(audit.pi.attempts, 0);
  assert.doesNotMatch(fs.readFileSync(path.join(root, '.m4-claude.claim'), 'utf8'), /private|shipping|prompt|result"/);
  assert.throws(() => record('started', data.attempts[0]));
  assert.throws(() => claimCalibration('claude', root), /already/);
  const interrupted = scratch(t);
  const start = claimCalibration('claude', interrupted);
  start('started', data.attempts[0]);
  assert.equal(auditHistory(interrupted).claude.unknownAttempts, 1);
  assert.throws(() => start('started', data.attempts[1]));
  assert.throws(() => claimCalibration('claude', interrupted), /already/);
  const claim = path.join(root, '.m4-claude.claim');
  const records = fs.readFileSync(claim, 'utf8').trimEnd().split('\n');
  fs.appendFileSync(claim, records.at(-1) + '\n');
  assert.throws(() => auditHistory(root), /journal/);
});

test('timeouts distinguish silent pipes, partial bytes and parsed events without retaining their contents', async () => {
  const prepared = calibrationPlan();
  prepared.plan.budgets.timeoutMs = 10;
  for (const [chunk, events] of [['', 0], ['{"private":', 0], ['{"type":"system","secret":"private"}\n', 1]]) {
    const data = await runExperiment(suite, prepared, undefined, (run, dirs, spec) => {
      let now = 0;
      return { now: () => now, monitor: monitorClaude(run, spec.requested, run.budget.allowance), start(_, io) {
        if (chunk) io.write(chunk);
        now = 11;
      } };
    });
    const [a] = data.attempts;
    assert.ok(a.issues.includes('timeout'));
    assert.equal(a.transport.stdoutBytes, Buffer.byteLength(chunk));
    assert.equal(a.transport.events, events);
    assert.equal(a.transport.firstByteMs, chunk ? 0 : null);
    assert.doesNotMatch(JSON.stringify(data), /private/);
    assert.match(render(data, 'live'), /timeout after .*stdout bytes/);
  }
});

test('first anomaly stops M4: no discovery-only pass, mismatched counters, model substitution, children or overrun', async () => {
  const prepared = calibrationPlan();
  for (const [change, issue] of [
    [({ init }) => { init.plugins[0].path = '/other'; }, 'load-unproven'],
    [({ reply }) => { reply.message.content[0].is_error = true; }, 'invocation-unproven'],
    [({ result }) => { result.usage.input_tokens = 4; }, 'usage-crosscheck-failed'],
    [({ init }) => { init.model = 'other'; }, 'unexpected-model'],
    [({ init }) => { init.effort = 'medium'; }, 'unexpected-effort'],
    [({ init }) => { init.tools.push('Agent'); }, 'unexpected-tool'],
    [({ init }) => { init.tools.push('mcp__unknown'); }, 'unexpected-tool'],
    [({ extra }) => extra.push({ type: 'stream_event', event: {
      type: 'content_block_start', content_block: { type: 'tool_use', name: 'Bash' },
    } }), 'unexpected-tool'],
    [({ call }) => { call.parent_tool_use_id = 'child'; }, 'unexpected-child'],
    [({ call }) => { call.message.usage.input_tokens = 200000; }, 'token-limit'],
    [({ result }) => { result.permission_denials = [{}]; }, 'permission-denied'],
    [({ result }) => { delete result.permission_denials; }, 'permissions-unknown'],
    [({ extra }) => extra.push({ type: 'system', subtype: 'api_retry', attempt: 1 }), 'provider-retry'],
    [({ result, extra }) => extra.push({ ...result, uuid: 'other', result: 'private' }), 'conflicting-result'],
    [({ extra }) => extra.push({ type: 'assistant', error: 'rate_limit', message: { id: 'other', model, usage } }), 'api-error'],
  ]) {
    const data = await runExperiment(suite, prepared, undefined, mockHost(change));
    assert.equal(data.attempts.length, 1);
    assert.ok(data.attempts[0].issues.includes(issue), issue);
    assert.equal(data.attempts[0].status, 'infrastructure', issue);
    assert.match(render(data, 'live'), /inconclusive/);
    if (issue === 'api-error') assert.match(render(data, 'live'), /Claude API error: rate_limit/);
  }
  const data = await runExperiment(suite, prepared, undefined, mockHost(({ result }) => {
    result.usage.input_tokens = result.modelUsage[model].inputTokens = 200000;
  }));
  assert.equal(data.attempts.length, 1);
  assert.equal(data.stopReason, 'token-limit');
});

test('Claude stops at the first retry signal and keeps only its bounded diagnostics', async () => {
  const prepared = calibrationPlan();
  for (const [subtype, error_status, error, status, category] of [
    ['api_retry', 429, 'rate_limit', 429, 'rate_limit'], ['api_retry', 503, 'server_error', 503, 'server_error'],
    ['api_retry', 529, 'overloaded', 529, 'overloaded'], ['api_retry', null, 'unknown', null, 'unknown'],
    ['retry', 600, 'private', null, 'unknown'], ['retry', '429', { message: 'private' }, null, 'unknown'],
  ]) {
    const data = await runExperiment(suite, prepared, undefined, mockHost(({ call }) => {
      Object.assign(call, { type: 'system', subtype, attempt: 1, error_status, error, session_id: 'private', uuid: 'private' });
    }));
    assert.equal(data.stopReason, 'budget-unknown');
    assert.equal(data.attempts.length, 1);
    const [run] = data.attempts;
    assert.equal(run.messages, 0);
    assert.equal(run.timing.retries, 1);
    assert.equal(run.usage.total, null);
    assert.equal(run.invoked, null);
    assert.deepEqual(run.calibration.retry, { status, category });
    const report = render(data, 'live');
    assert.ok(report.includes(`retry signal: ${category}, HTTP ${status ?? 'unknown'}`));
    assert.doesNotMatch(JSON.stringify(data) + report, /private|session_id|shipping/);
  }
});

test('live host sees only the remaining allowance, not the original cap, on the second arm', async () => {
  const prepared = calibrationPlan();
  prepared.plan.budgets.tokensPerHost = 35;
  const data = await runExperiment(suite, prepared, undefined, mockHost());
  assert.equal(data.attempts.length, 1);
  assert.equal(data.stopReason, 'token-limit');
  prepared.plan.budgets.tokensPerHost = 40;
  const second = await runExperiment(suite, prepared, undefined, mockHost());
  assert.deepEqual(second.attempts.map(a => a.budget.allowance), [40, 21]);
  assert.ok(second.attempts[1].issues.includes('token-reserve'));
  assert.equal(second.stopReason, 'token-limit');
  assert.equal(second.attempts[1].usage.total, null);
  assert.equal(second.attempts[1].calibration.observedMessageTokens, 19);
});

test('stop before an unaffordable next tool round, including missing counters and non-tool messages', async () => {
  const prepared = calibrationPlan();
  for (const [change, reason] of [
    [({ call }) => { call.message.usage.input_tokens = 100000; }, 'token-reserve'],
    [({ call }) => { delete call.message.usage.cache_creation_input_tokens; }, 'budget-unknown'],
    [({ call }) => { call.message.usage.output_tokens = -1; }, 'budget-unknown'],
    [({ call }) => { delete call.message.id; }, 'budget-unknown'],
    [({ extra }) => extra.push({ type: 'assistant', message: { model, id: 'plain', content: [], usage: { ...usage, input_tokens: 200000 } } }), 'token-limit'],
  ]) {
    const data = await runExperiment(suite, prepared, undefined, mockHost(change));
    assert.equal(data.attempts.length, 1);
    assert.ok(data.attempts[0].issues.includes(reason), reason);
    assert.equal(data.attempts[0].usage.total, null);
    assert.equal(data.attempts[0].status, 'infrastructure');
    assert.equal(data.stopReason, reason === 'budget-unknown' ? reason : 'token-limit');
  }
});

test('partial messages, overlapping snapshots and repeated deltas debit each token only once', () => {
  const monitor = monitorClaude({ requestedModel: model }, {}, 50);
  const streamed = event => monitor.accept({ type: 'stream_event', event });
  const message = { model, id: 'first', content: [], usage };
  assert.equal(streamed({ type: 'message_start', message }), undefined);
  for (const output_tokens of [6, 6, 5]) assert.equal(streamed({ type: 'message_delta', usage: { output_tokens } }), undefined);
  assert.equal(monitor.accept({ type: 'assistant', message }), undefined);
  streamed({ type: 'message_stop' });
  assert.equal(streamed({ type: 'message_start', message: { ...message, id: 'second' } }), undefined);
  assert.equal(streamed({ type: 'content_block_start', content_block: { type: 'tool_use', name: 'Read' } }), 'token-reserve');
  const metrics = { issues: [], usage: { total: null } };
  monitor.finish(metrics);
  assert.equal(metrics.calibration.observedMessageTokens, 40);
  assert.equal(metrics.calibration.nextTurnReserve, 21);
});

test('a partial delta at the cap cancels the transport and ignores later events in the same chunk', async () => {
  const run = { host: 'claude', requestedModel: model };
  const spec = { requested: {} };
  let aborted = false;
  const { metrics, reply } = await execute(run, spec, {
    timeoutMs: 500, observe() {}, monitor: monitorClaude(run, spec.requested, 20),
    start(_, io) {
      io.signal.addEventListener('abort', () => { aborted = true; });
      const events = [
        { type: 'stream_event', event: { type: 'message_start', message: { id: 'one', model, usage } } },
        { type: 'stream_event', event: { type: 'message_delta', usage: { output_tokens: 5 } } },
        { type: 'result', subtype: 'success', is_error: false, result: 'private ignored', num_turns: 2 },
      ];
      io.write(events.map(event => JSON.stringify(event)).join('\n') + '\n');
      assert.ok(aborted);
      return { exitCode: 0 };
    },
  });
  assert.ok(metrics.issues.includes('token-limit'));
  assert.equal(metrics.calibration.turns, null);
  assert.equal(metrics.calibration.observedMessageTokens, 20);
  assert.equal(metrics.usage.total, null);
  assert.equal(reply, null);
});

test('live attempts cannot start with a missing or invalid budget', async () => {
  const prepared = calibrationPlan();
  let starts = 0;
  for (const amount of [null, undefined, Infinity, 0, -1, 1.5]) {
    prepared.plan.budgets.tokensPerHost = amount;
    await assert.rejects(runDirect(suite, prepared, undefined, () => { starts++; }), /budget/);
  }
  assert.equal(starts, 0);
});

test('terminal overrun is visible even on a grading failure, including the last attempt and legacy reports', async () => {
  const prepared = calibrationPlan();
  prepared.plan.budgets.tokensPerHost = 40000;
  prepared.plan.budgets.tokensPerAttempt = 20000;
  const data = await runExperiment(suite, prepared, undefined, mockHost(({ result }) => {
    result.usage.input_tokens = result.modelUsage[model].inputTokens = 52011;
    result.result = 'private prose';
  }));
  const [run] = data.attempts;
  assert.equal(run.usage.total, 52025);
  assert.equal(run.status, 'task-failed');
  assert.equal(data.stopReason, 'token-limit');
  assert.equal(run.budget.overrun, 32025);
  assert.equal(run.budget.hostOverrun, 12025);
  const report = render(data, 'live');
  assert.match(report, /52025 \/ 40000.*overrun 12025/);
  assert.match(report, /observed 19; final minus observed 52006/);
  assert.match(report, /format=text/);
  assert.doesNotMatch(report, /private|mean recall 0%/);
  delete run.grade.diagnosis;
  delete run.budget;
  run.calibration.observedMessageTokens = 50919;
  assert.match(render(data, 'live'), /observed 50919; final minus observed 1106/);
  run.grade.quality = { recall: 0, falsePositives: 0, precision: null, severityAccuracy: null };
  assert.match(render(data, 'live'), /legacy.*unknown/);
  assert.doesNotMatch(render(data, 'live'), /mean recall 0%/);
  const last = await runExperiment(suite, prepared, undefined, mockHost(({ run, result }) => {
    if (run.order === 2) result.usage.input_tokens = result.modelUsage[model].inputTokens = 42000;
  }));
  assert.equal(last.attempts.length, 2);
  assert.equal(last.stopReason, 'token-limit');
  assert.equal(last.attempts[1].budget.hostOverrun, 2033);
  assert.match(render(last, 'live'), /inconclusive: token-overrun/);
});
