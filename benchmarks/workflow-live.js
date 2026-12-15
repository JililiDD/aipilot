#!/usr/bin/env node

const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { randomUUID } = require('node:crypto');
const { setImmediate } = require('node:timers/promises');
const { projects } = require('./workflow-cases');
const { request, session, descriptor, skills } = require('./workflow-pi');
const { checkExamples } = require('./workflow-oracle');
const { probePi } = require('./pi-probe');
const { model } = require('./pi-monitor');
const { piProviders } = require('./contract');
const { tokenBudget } = require('./budget');
const { measuredTotal } = require('./usage');
const { runnerIdentity, snapshot, resolveCommit, digest } = require('./revisions');
const { elapsed } = require('./timing');
const { results, ensureResults, load } = require('./storage');

const root = path.join(results, 'workflow-live');
const now = () => performance.now();
const maxFixes = 2;
function prepare({ provider, label, 'max-tokens': cap }) {
  if (!piProviders.includes(provider) || !/^[a-z0-9-]{1,48}$/.test(label ?? '') || !/^[1-9]\d*$/.test(cap) || Number(cap) > 1000000) {
    throw new Error('Expected --provider codexM|codexJ --label NAME --max-tokens 1..1000000');
  }
  const plugin = snapshot(resolveCommit('HEAD'));
  const plan = { schema: 1, dataset: 'live', workflow: 'pi-delivery-loop', label, benchmark: runnerIdentity(), plugin: plugin.identity,
    host: 'pi', provider, model, effort: 'high', cases: projects.map(descriptor), maxFixes,
    budgets: { sessions: 18, tokensPerHost: Number(cap), tokensPerAttempt: Math.min(200000, Number(cap)), timeoutMs: 300000 } };
  return { plan, plugin };
}

function claim(plan, dir) {
  const file = path.join(dir, `.${plan.label}.claim`);
  fs.writeFileSync(file, JSON.stringify(plan) + '\n', { flag: 'wx', mode: 0o600 });
  return (event, run) => fs.appendFileSync(file, JSON.stringify({ event, order: run.order, id: run.id,
    task: run.task, kind: run.kind, total: event === 'finished' ? measuredTotal(run) : null }) + '\n');
}

// The transport uses explicit-skill gate receipts. A receipt is not a delivery verdict.
async function batch(context, record, invoke = session, oracle = checkExamples) {
  const { plan, plugin, signal } = context;
  const budget = tokenBudget(plan);
  const sessions = [];
  const deliveries = [];
  let stopReason = null;
  const began = now();
  for (const project of projects) {
    const start = now();
    const row = { id: project.id, fixes: 0, reviews: 0, stages: [], status: null, reason: null };
    deliveries.push(row);
    let source = project.files[project.file];
    let handoff = null;
    let kind = 'build';
    function test(tier) {
      const before = now();
      const passed = oracle(project, source, tier);
      if (typeof passed !== 'boolean') throw new Error('Missing test outcome');
      row.stages.push({ kind: tier, sourceHash: digest(source), passed, testMs: elapsed(before, now()) });
      return passed;
    }
    while (!row.status && !stopReason) {
      await setImmediate();
      if (signal?.aborted) { stopReason = 'cancelled'; break; }
      if (kind === 'fix' && row.fixes >= plan.maxFixes) { row.reason = 'fix-limit'; break; }
      if (sessions.length >= plan.budgets.sessions) { stopReason = 'session-limit'; break; }
      if (kind === 'fix') row.fixes++;
      if (kind === 'review') row.reviews++;
      const run = request(project, kind, plugin, budget.allocate('pi'), sessions.length + 1);
      record('started', run);
      let result, answer;
      try { ({ result, answer } = await invoke(context, run, project, source, handoff)); }
      catch { stopReason = 'session-unsettled'; break; }
      sessions.push(result);
      const stage = { kind, order: run.order, sourceHash: digest(source) };
      row.stages.push(stage);
      const limit = budget.settle(result, false);
      record('finished', result);
      if (result.issues.length || limit || measuredTotal(result) === null) { stopReason = limit ?? 'infrastructure'; break; }
      if (answer?.error === 'scope-violation') { stopReason = answer.error; break; }
      if (!answer || answer.error) { row.reason = answer?.error ?? 'invalid-result'; break; }
      try {
        if (kind === 'review') {
          stage.reports = answer.findings.map(({ code, severity }) => ({ code, severity }));
          if (!answer.findings.length) {
            if (test('hidden')) row.status = 'passed';
            else row.reason = 'escaped-defect';
            break;
          }
          handoff = { visiblePassed: true, findings: answer.findings };
          kind = 'fix';
        } else {
          source = answer.source;
          const passed = test('visible');
          handoff = passed ? null : { visiblePassed: false, findings: [] };
          kind = passed ? 'review' : 'fix';
        }
      } catch { stopReason = 'check-unavailable'; break; }
      if (kind === 'fix' && row.fixes >= plan.maxFixes) { row.reason = 'fix-limit'; break; }
      if (result.budget.remaining < result.usage.total) stopReason = 'token-reserve';
    }
    row.wallMs = elapsed(start, now());
    row.status ??= stopReason ? 'infrastructure' : 'failed';
    if (stopReason) break;
    const last = sessions.at(-1);
    if (project !== projects.at(-1) && last.budget.remaining < last.usage.total) { stopReason = 'token-reserve'; break; }
  }
  return { plan, sessions, deliveries, stopReason, wallMs: elapsed(began, now()), humanWaitMs: null };
}

function render(data) {
  const { plan, sessions, deliveries, stopReason, wallMs } = data;
  if (plan.workflow !== 'pi-delivery-loop' || plan.dataset !== 'live' || !piProviders.includes(plan.provider) ||
      sessions.some((run, i) => run.order !== i + 1 || run.host !== 'pi' || (run.calibration && run.calibration.provider !== plan.provider))) {
    throw new Error('Invalid live workflow result');
  }
  const successes = deliveries.filter(row => row.status === 'passed').length;
  const graded = deliveries.filter(row => row.status === 'passed' || row.status === 'failed').length;
  const sum = (runs, value) => runs.length && runs.every(run => Number.isFinite(value(run))) ? runs.reduce((n, run) => n + value(run), 0) : null;
  const total = stopReason === 'session-unsettled' ? null : sum(sessions, measuredTotal);
  const seconds = ms => ms == null ? '?' : (ms / 1000).toFixed(2);
  const verdict = graded ? `Passed ${successes}/${graded} graded.` : 'No graded deliveries.';
  const lines = ['# Live Sol delivery loop', '', `${plan.provider} / ${plan.model} / high requested. ${sessions.length} session records. Stop: ${stopReason ?? 'none'}.`,
    `${verdict} ${deliveries.length}/${plan.cases.length} started. ${total ?? '?'} tokens including cache, ${seconds(sum(sessions, r => r.timing.hostMs))} host s, ${seconds(wallMs)} batch s.`,
    !stopReason && successes && total !== null ? `Per success including failures: ${(total / successes).toFixed(1)} tokens, ${seconds(wallMs / successes)} batch s.` : 'Per success: unavailable.', '',
    '| Case | Verdict | Reviews | Fixes | Tokens | Wall s |', '|---|---|---:|---:|---:|---:|'];
  for (const row of deliveries) {
    const runs = sessions.filter(run => run.task === row.id);
    lines.push(`| ${row.id} | ${row.reason ?? row.status} | ${row.reviews} | ${row.fixes} | ${sum(runs, measuredTotal) ?? '?'} | ${seconds(row.wallMs)} |`);
  }
  lines.push('', '| Role | Calls | Uncached | Cache read | Cache write | Output | Tokens | Reads | Host s |', '|---|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const role of ['build', 'review', 'fix']) {
    const runs = sessions.filter(run => run.kind === role);
    if (!runs.length) continue;
    const counters = ['uncached', 'cached', 'cacheWrite', 'output'].map(key => sum(runs, run => measuredTotal(run) === null ? null : run.usage[key]) ?? '?');
    lines.push(`| ${role} | ${runs.length} | ${counters.join(' | ')} | ${sum(runs, measuredTotal) ?? '?'} | ${sum(runs, r => r.calibration?.reads?.length) ?? '?'} | ${seconds(sum(runs, r => r.timing.hostMs))} |`);
  }
  for (const run of sessions) {
    if (run.issues.length) lines.push('', `Session ${run.order}: ${run.issues.join(', ')}; hint: ${run.calibration?.hostError?.category ?? 'none'}.`);
  }
  lines.push('', 'Fresh host per role. Timing includes verification in batch time, not in host time. No human wait measured.',
    'Acceptance covers fixture examples only. Finding validity and severity require separate review. No reply or submitted code saved.', '');
  return lines.join('\n');
}

async function main([action, ...args]) {
  if (!['plan', 'live', 'report'].includes(action)) throw new Error('Expected plan, live or report');
  const flags = action === 'report' ? ['run'] : ['provider', 'max-tokens', 'label', ...(action === 'live' ? ['pi'] : [])];
  const { values, tokens } = parseArgs({ args, tokens: true, options: Object.fromEntries(flags.map(key => [key, { type: 'string' }])) });
  if (new Set(tokens.map(token => token.name)).size !== tokens.length) throw new Error('Repeated option');
  if (action === 'report') return render(load(values.run, root));
  const context = prepare(values);
  const { plan } = context;
  if (action === 'plan') return JSON.stringify({ ...plan, dataset: 'preview' }, null, 2) + '\n';
  const binary = values.pi;
  if (!binary || !path.isAbsolute(binary) || path.basename(binary) !== 'pi' || !fs.lstatSync(binary).isFile()) throw new Error('Native Pi path required');
  const probe = await probePi(binary, context.plugin, undefined, { provider: plan.provider, skills });
  if (probe.status !== 'selection-confirmed') throw new Error('Pi preflight failed');
  plan.hostVersion = probe.hostVersion;
  const sample = projects[0];
  if (!checkExamples(sample, sample.variants.correct, 'visible') || checkExamples(sample, sample.variants['exact-only'], 'hidden')) {
    throw new Error('Oracle preflight failed');
  }
  ensureResults();
  ensureResults(root);
  const record = claim(plan, root);
  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());
  const data = await batch({ ...context, binary, signal: controller.signal }, (event, run) => {
    record(event, run);
    console.error(`${run.order}: ${run.task} ${run.kind} ${event}${event === 'finished' ? ` (${measuredTotal(run) ?? '?'} tokens)` : ''}`);
  });
  const id = randomUUID();
  const dir = path.join(root, id);
  fs.mkdirSync(dir, { mode: 0o700 });
  fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  const report = render(data);
  fs.writeFileSync(path.join(dir, 'summary.md'), report, { flag: 'wx' });
  if (data.stopReason) process.exitCode = 1;
  return `${report}\nRun: ${id}\n`;
}

module.exports = { prepare, batch, claim, render };
if (require.main === module) main(process.argv.slice(2)).then(text => process.stdout.write(text)).catch(error => {
  console.error('Live workflow failed:', error.code ?? 'preflight or runner failure');
  process.exitCode = 1;
});
