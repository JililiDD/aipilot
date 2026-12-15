const { isDeepStrictEqual } = require('node:util');

const fields = ['uncached', 'cached', 'cacheWrite', 'output', 'tokens', 'simulatedMs'];
const quality = ['expected', 'found', 'firstConfirmed', 'missed', 'falsePositives', 'repeated', 'wrongSeverity', 'introduced', 'resolved'];
const scenarios = ['standard', 'miss', 'stalled', 'false-positive', 'visible-failure'];
const roles = ['build', 'review', 'fix'];
const count = n => Number.isSafeInteger(n) && n >= 0;
const duration = n => Number.isFinite(n) && n >= 0;
const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function requireFact(condition) {
  if (!condition) throw new Error('Invalid offline workflow result');
}

function usageFor(stages) {
  const entries = stages.filter(stage => roles.includes(stage.kind));
  if (!entries.length || entries.some(stage => !stage.usage)) return null;
  return Object.fromEntries(fields.map(key => {
    const total = entries.reduce((sum, stage) => sum + stage.usage[key], 0);
    requireFact(count(total));
    return [key, total];
  }));
}

// Check the recorded chain, not a historical checkout or a fresh execution of the tests.
function validateDelivery(run, maxFixes) {
  let next = 'build';
  let source;
  let reviews = 0;
  let previousExpected = null;
  let fixes = 0;
  let accepted = null;
  let approved = false;
  let reason;
  requireFact(duration(run.replayMs));
  for (const stage of run.stages) {
    requireFact(next !== null && stage.kind === next && sha(stage.sourceHash) && (next === 'visible' || !source || source === stage.sourceHash));
    source = stage.sourceHash;
    if (stage.kind === 'fix') fixes++;
    if (stage.kind === 'review') reviews++;
    if (roles.includes(stage.kind)) {
      const u = stage.usage;
      if (u === null) { next = null; reason = 'usage-unknown'; continue; }
      requireFact(fields.every(key => count(u[key])) && u.tokens > 0 && u.tokens === u.uncached + u.cached + u.cacheWrite + u.output && u.reasoning === null);
      if (stage.kind !== 'review') { next = 'visible'; continue; }
      const q = stage.quality;
      if (!q) { next = null; reason = 'invalid-review'; continue; }
      requireFact(quality.every(key => ['introduced', 'resolved'].includes(key) && reviews === 1 ? q[key] === null : count(q[key])) &&
        q.missed + q.found === q.expected && q.firstConfirmed <= q.found && q.wrongSeverity <= q.found && q.repeated <= q.found + q.falsePositives);
      if (reviews === 1) requireFact(q.firstConfirmed === q.found && q.repeated === 0);
      else requireFact(q.resolved <= previousExpected && previousExpected + q.introduced - q.resolved === q.expected);
      previousExpected = q.expected;
      approved = q.found + q.falsePositives === 0;
      next = approved ? 'hidden' : 'fix';
    } else if (stage.passed === null) {
      next = null;
      reason = 'check-unavailable';
    } else {
      requireFact(typeof stage.passed === 'boolean' && duration(stage.testMs));
      if (stage.kind === 'hidden') {
        accepted = stage.passed;
        next = null;
        reason = accepted ? null : 'escaped-defect';
      } else next = stage.passed ? 'review' : 'fix';
    }
  }
  requireFact(fixes <= maxFixes && fixes === run.fixes && reviews === run.reviews && run.accepted === accepted && run.approved === approved);
  if (run.reason === 'cancelled' && accepted === null) reason = 'cancelled';
  else if (next === 'fix' && fixes === maxFixes) reason = 'fix-limit';
  else if (next === 'visible') reason = run.reason === 'scope-violation' ? 'scope-violation' : 'invalid-submission';
  requireFact(reason !== undefined && run.reason === reason);
  const infrastructure = ['usage-unknown', 'check-unavailable', 'cancelled', 'scope-violation'].includes(reason);
  requireFact(run.status === (infrastructure ? 'infrastructure' : accepted ? 'passed' : 'failed'));
}

function summarize({ plan, deliveries }) {
  requireFact(plan?.schema === 1 && plan.dataset === 'synthetic' && plan.workflow === 'delivery-loop' &&
    scenarios.includes(plan.scenario) &&
    count(plan.maxFixes) && plan.maxFixes <= 10 && plan.cases.length > 0 && plan.cases.length <= 3 &&
    new Set(plan.cases.map(row => row.id)).size === plan.cases.length && deliveries.length > 0 && deliveries.length <= plan.cases.length);
  for (const row of plan.cases) requireFact(['L0', 'L1', 'L2'].includes(row.id) && sha(row.fixtureHash) && sha(row.acceptanceHash));
  deliveries.forEach((run, index) => {
    requireFact(run.id === plan.cases[index].id && (run.status !== 'infrastructure' || index === deliveries.length - 1));
    validateDelivery(run, plan.maxFixes);
  });
  const complete = deliveries.at(-1).status !== 'infrastructure';
  requireFact(!complete || deliveries.length === plan.cases.length);
  const successes = deliveries.filter(run => run.status === 'passed').length;
  const stages = deliveries.flatMap(run => run.stages);
  const reviews = stages.filter(stage => stage.kind === 'review' && stage.quality);
  const usage = usageFor(stages);
  const perSuccess = key => complete && successes && usage ? usage[key] / successes : null;
  const escaped = deliveries.filter(run => run.accepted === false).length;
  const exposed = deliveries.filter(run => run.stages.some(stage => stage.kind === 'review' && stage.quality?.expected)).length;
  return { complete, attempts: deliveries.length, successes, escaped, exposed,
    successRate: complete ? successes / deliveries.length : null,
    escapeRate: complete && exposed ? escaped / exposed : null,
    usage, tokensPerSuccess: perSuccess('tokens'), simulatedMsPerSuccess: perSuccess('simulatedMs'),
    roleCalls: stages.filter(stage => roles.includes(stage.kind)).length,
    localReplayMs: Math.round(deliveries.reduce((sum, run) => sum + run.replayMs, 0) * 1000) / 1000,
    hostMs: null, humanWaitMs: null, endToEndMs: null,
    byRole: Object.fromEntries(roles.map(kind => [kind, usageFor(stages.filter(stage => stage.kind === kind))])),
    review: Object.fromEntries(quality.map(key => [key, reviews.reduce((sum, stage) => sum + (stage.quality[key] ?? 0), 0)])),
  };
}

const show = n => n == null ? '—' : Number(n.toFixed(3));
function render(data) {
  const totals = summarize(data);
  if (Object.hasOwn(data, 'summary')) requireFact(isDeepStrictEqual(data.summary, totals));
  const lines = ['# Offline workflow replay', '', '**Synthetic roles, tokens and model time. No agent ran.**', '',
    `Scenario: ${data.plan.scenario}. Fix limit per delivery: ${data.plan.maxFixes}.`,
    `Completed batch: ${totals.complete ? 'yes' : 'no'}. Passed: ${totals.successes}/${totals.attempts} started.`,
    `Escapes among deliveries with reviewed seeds: ${totals.exposed ? `${totals.escaped}/${totals.exposed}` : '—'}.`,
    `${totals.roleCalls} scripted role calls; ${totals.review.firstConfirmed} distinct confirmed findings; ${totals.review.repeated} repeated reports.`,
    `${totals.localReplayMs} ms local replay. Host, human wait and end-to-end times are unavailable.`,
    `Per successful delivery (includes failures): ${show(totals.tokensPerSuccess)} synthetic tokens; ${show(totals.simulatedMsPerSuccess)} simulated ms.`, '',
    '| Role | Uncached | Cache read | Cache write | Output | Tokens | Simulated ms |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |'];
  for (const [role, usage] of Object.entries({ ...totals.byRole, total: totals.usage })) {
    lines.push(`| ${role} | ${fields.map(key => show(usage?.[key])).join(' | ')} |`);
  }
  for (const run of data.deliveries) {
    const usage = usageFor(run.stages);
    lines.push('', `## ${run.id}: ${run.status}${run.reason ? ` (${run.reason})` : ''}`, '',
      `${run.reviews} review(s), ${run.fixes} fix(es); ${show(usage?.tokens)} synthetic tokens; ${run.replayMs} ms actual local replay.`, '',
      '| Stage | Tokens | Simulated ms | Local test ms | Result |', '| --- | ---: | ---: | ---: | --- |');
    for (const stage of run.stages) {
      const q = stage.kind === 'review' && stage.quality;
      const result = q ? `found ${q.found}/${q.expected}, new ${q.firstConfirmed}, missed ${q.missed}, false ${q.falsePositives}, repeated ${q.repeated}, wrong severity ${q.wrongSeverity}, introduced ${show(q.introduced)}, resolved ${show(q.resolved)}` :
        stage.passed == null ? '—' : stage.passed ? 'pass' : 'fail';
      lines.push(`| ${stage.kind} | ${show(stage.usage?.tokens)} | ${show(stage.usage?.simulatedMs)} | ${show(stage.testMs)} | ${result} |`);
    }
  }
  lines.push('', 'Local test time includes isolation and is inside replay time. Do not add either to simulated time. — = unavailable or not applicable.', '');
  return lines.join('\n');
}

module.exports = { scenarios, summarize, render };
