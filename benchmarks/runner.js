const { setImmediate } = require('node:timers/promises');
const { planExperiment, schedule, baselineWorkflow, isM7, m7Versions, pinnedPlugin, arms } = require('./contract');
const { resolveCommit, snapshot } = require('./revisions');
const { withWorkspace, prepare } = require('./workspace');
const { execute } = require('./adapter');
const { elapsed, observeHost } = require('./timing');
const { normalizeUsage } = require('./usage');
const { tokenBudget } = require('./budget');
const { consumeClaim, contractFailure, formalBatch } = require('./ledger');

function experiment(suite, options) {
  const first = resolveCommit(options.baseline);
  const second = resolveCommit(options.candidate);
  const baseline = snapshot(first);
  const plugins = { baseline, candidate: first === second ? baseline : snapshot(second) };
  const tasks = suite.tasks.filter(task => !options.task || task.id === options.task);
  if (!tasks.length) throw new Error('Unknown case');
  const plan = planExperiment({ ...options, tasks, plugins, graderHash: suite.graderHash });
  return { plan, plugins };
}

async function attempt(suite, run, plugin, timeoutMs, signal, createHost, expectedVersion) {
  const task = suite.tasks.find(task => task.id === run.task);
  const setupStart = performance.now();
  return withWorkspace(plugin, task, async dirs => {
    let spec;
    let host;
    try {
      spec = prepare(run, task, dirs);
      host = createHost(run, dirs, spec);
    } catch {
      return {
        ...run, requestedPlugin: spec?.requested ?? { ...run.requestedPlugin, version: null },
        hostVersion: null, observedModel: null, loaded: null, invoked: null, childUsage: null, messages: null,
        usage: normalizeUsage(run.host, null, run.requestedModel, {}), estimatedCost: null,
        timing: { setupMs: elapsed(setupStart, performance.now()), hostMs: null, gradingMs: null },
        issues: ['setup-error'], grade: null, status: 'infrastructure',
      };
    }
    const { start, now = () => performance.now() } = host;
    const setupMs = elapsed(setupStart, performance.now());
    const observer = observeHost(now);
    const { metrics, reply } = await execute(run, spec, {
      start, now, monitor: host.monitor, observe: observer.observe, answers: task.answers, timeoutMs, signal,
    });
    const timing = { ...observer.finish(), setupMs, gradingMs: null };
    if (expectedVersion && metrics.hostVersion !== expectedVersion) metrics.issues.push('host-version-changed');
    let grade = null;
    // A broken or unverified transport cannot produce a passing delivery.
    if (!metrics.issues.length) {
      const gradingStart = performance.now();
      try {
        grade = suite.grade(task, dirs.project, reply, timing);
      } catch {
        metrics.issues.push('grader-error');
      }
      timing.gradingMs = elapsed(gradingStart, performance.now());
    }
    const status = !grade ? 'infrastructure' : grade.pass ? 'passed' : 'task-failed';
    return { ...run, ...metrics, timing, grade, status };
  });
}

async function runExperiment(suite, { plan, plugins }, signal, createHost, record) {
  const attempts = [];
  const budget = tokenBudget(plan);
  const paired = isM7(plan.batch);
  if (paired && arms.some(arm => !pinnedPlugin(plugins[arm].identity, arm))) throw new Error('Mismatched plugin snapshot');
  if (plan.dataset === 'live') consumeClaim(plan, record);
  else if (plan.dataset !== 'synthetic' || record) throw new Error('Invalid experiment dataset');
  const { sessions, timeoutMs } = plan.budgets;
  let stopReason = null;
  for (const run of schedule(plan)) {
    // Synchronous doubles must still yield to cancellation between attempts.
    await setImmediate();
    if (signal?.aborted) { stopReason = 'cancelled'; break; }
    if (sessions !== null && attempts.length >= sessions) { stopReason = 'session-limit'; break; }
    run.budget = budget.allocate(run.host);
    record?.('started', run);
    const result = await attempt(suite, run, plugins[run.arm], timeoutMs, signal, createHost, paired ? m7Versions[run.host] : undefined);
    if (paired && result.grade) {
      if (contractFailure(result.grade)) result.issues.push('invalid-delivery');
      if (result.grade.checks.scope === false) result.issues.push('scope-violation');
    }
    attempts.push(result);
    const budgetStop = budget.settle(result, attempts.length < plan.sessions);
    record?.('finished', result);
    const blocker = result.issues.find(issue => ['cancelled', 'unscripted-question', 'setup-error'].includes(issue));
    // Formal measurements retain wrong answers. A broken contract or a permission violation stops M7.
    const quality = plan.workflow === baselineWorkflow && formalBatch(plan.batch) && !result.issues.length &&
      result.status === 'task-failed' && !contractFailure(result.grade);
    const failed = !quality && (result.issues.length || result.status !== 'passed');
    stopReason = blocker ?? budgetStop ?? (plan.dataset === 'live' && failed ? 'calibration-stop' : null);
    if (stopReason) break;
  }
  return { plan, attempts, stopReason };
}

function replay(suite, prepared, signal) {
  if (prepared.plan.dataset !== 'synthetic') throw new Error('Expected a synthetic plan');
  return runExperiment(suite, prepared, signal, suite.replay);
}

module.exports = { experiment, replay, runExperiment };
