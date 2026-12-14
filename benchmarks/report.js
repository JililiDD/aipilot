const { isDeepStrictEqual } = require('node:util');
const { schema, dataset, arms, hosts, baselineWorkflow, resumePilots, isM7, m7Versions, schedule } = require('./contract');
const { resultId } = require('./storage');
const { batches, matchesScope } = require('./ledger');
const liveHosts = ['claude', 'pi'];
const { measuredTotal, legacyPi } = require('./usage');
const { summarize, median } = require('./accounting');
const { claudeError, retryStatus } = require('./claude-monitor');

const show = n => Number.isFinite(n) ? String(Number(n.toFixed(2))) : '—';
const percent = n => Number.isFinite(n) ? `${show(100 * n)}%` : '—';

function validate({ plan, attempts }, expected) {
  if (plan.schema !== schema || plan.dataset !== expected || ![dataset, 'live'].includes(expected) || !Array.isArray(attempts)) {
    throw new Error('Unexpected benchmark dataset or schema');
  }
  const single = plan.comparison === 'baseline';
  if (plan.dryRun) throw new Error('Cannot report a preview');
  if (isM7(plan.batch)) {
    if (expected !== 'live' || !matchesScope(plan, plan.hosts[0])) throw new Error('Invalid comparison');
  } else if (single) {
    if (expected !== 'live' || plan.workflow !== baselineWorkflow || plan.arms.candidate ||
        !['claude', 'pi'].includes(plan.hosts.join()) || (plan.hosts[0] === 'pi') !== (plan.provider !== undefined) ||
        plan.sessions !== plan.repetitions * plan.cases.length) {
      throw new Error('Invalid baseline');
    }
  } else if (expected === 'live' && (plan.comparison !== 'A/A' || plan.arms.baseline.hash !== plan.arms.candidate.hash ||
      plan.workflow !== 'explicit-skill-calibration')) throw new Error('Expected a live A/A calibration');
  const allowedHosts = expected === 'live' ? liveHosts : hosts;
  if (!plan.hosts.length || new Set(plan.hosts).size !== plan.hosts.length || !plan.hosts.every(host => allowedHosts.includes(host))) {
    throw new Error('Invalid host');
  }
  const { baseline, candidate } = plan.arms;
  if (!single && baseline.commit === candidate.commit && baseline.hash !== candidate.hash) throw new Error('Conflicting plugin hashes');
  const seen = new Set();
  const sequence = isM7(plan.batch) ? schedule(plan) : null;
  for (const run of attempts) {
    if (sequence) {
      const next = sequence.next().value;
      if (!next || ['order', 'arm', 'task', 'repetition'].some(key => run[key] !== next[key])) throw new Error('Invalid pairing order');
    }
    const key = JSON.stringify([run.host, run.task, run.repetition, run.arm]);
    if (!resultId.test(run.id) || seen.has(run.id) || seen.has(key) || !arms.includes(run.arm) || !plan.hosts.includes(run.host) ||
        (single && run.arm !== 'baseline') || (expected === 'live' && run.workflow !== plan.workflow) ||
        !plan.cases.some(task => task.id === run.task) || !Number.isInteger(run.repetition) || run.repetition < 1 ||
        run.repetition > plan.repetitions || !['passed', 'task-failed', 'infrastructure'].includes(run.status)) {
      throw new Error('Invalid pairing');
    }
    seen.add(key);
    seen.add(run.id);
  }
}

function ambiguousReview(grade) {
  return !grade.diagnosis && grade.quality?.recall === 0 && grade.quality.precision === null;
}

function compare(plan, task, runs) {
  const issues = new Set(runs.flatMap(run => run.issues));
  const single = plan.comparison === 'baseline';
  if (runs.length !== plan.repetitions * (single ? 1 : 2)) issues.add(single ? 'incomplete-samples' : 'incomplete-pairs');
  if (new Set(runs.map(run => run.hostVersion)).size > 1) issues.add('host-version-changed');
  for (const run of runs) {
    const identity = plan.arms[run.arm];
    if (!run.requestedPlugin?.version || run.requestedPlugin.hash !== identity.hash || run.requestedPlugin.commit !== identity.commit ||
        !isDeepStrictEqual(run.loaded, run.requestedPlugin) || !isDeepStrictEqual(run.invoked, run.requestedPlugin)) issues.add('plugin-unproven');
    if (!run.hostVersion || !run.observedModel || run.observedModel !== run.requestedModel ||
        run.requestedModel !== (plan.models?.[run.host] ?? `synthetic-${run.host}`) || run.effort !== plan.effort || run.workflow !== plan.workflow ||
        !isDeepStrictEqual(run.tools, task.tools)) issues.add('conditions-changed');
    if (!['none', 'included'].includes(run.childUsage)) issues.add('child-usage-unknown');
    if (run.status === 'infrastructure') issues.add('infrastructure');
    if (isM7(plan.batch) && run.hostVersion !== m7Versions[run.host]) issues.add('host-version-changed');
    if ((single || isM7(plan.batch)) && (!task.skill || run.skill !== task.skill || run.calibration?.invokedSkill !== task.skill)) issues.add('skill-unproven');
    if (run.host === 'pi' && (!plan.provider || run.calibration?.provider !== plan.provider ||
        run.calibration?.observedEffort !== plan.effort)) issues.add('conditions-changed');
    if (task.id === 'review' && run.grade && (!run.grade.quality || ambiguousReview(run.grade))) issues.add('review-unscorable');
  }
  const groups = (single ? ['baseline'] : arms).map(arm => {
    const group = runs.filter(run => run.arm === arm).sort((a, b) => a.repetition - b.repetition);
    const summary = summarize(group);
    // An unscheduled arm is an incomplete pair, not a loss of telemetry on the arm that ran.
    if (group.length) for (const issue of summary.issues) issues.add(issue);
    return { arm, group, summary };
  });
  let paired = `inconclusive: ${[...issues].join(', ')}`;
  if (!issues.size && single) paired = `${runs.length}/${plan.repetitions} measured; ${task.skill} confirmed`;
  else if (!issues.size) {
    const [baseline, candidate] = groups;
    const delta = select => median(candidate.group.map((run, index) => select(run) - select(baseline.group[index])));
    const passPoints = 100 * (candidate.summary.passRate - baseline.summary.passRate);
    paired = `${plan.repetitions} ${plan.repetitions === 1 ? 'pair' : 'pairs'}; pass ${show(passPoints)} pp; median Δ ${show(delta(run => run.timing.hostMs))} ms, ${show(delta(run => run.usage.total))} tokens`;
  }
  return { groups, paired };
}

function budgetLines(plan, runs) {
  const limit = plan.budgets.tokensPerHost;
  if (!limit) return [];
  const amounts = runs.map(measuredTotal);
  const total = amounts.reduce((sum, n) => sum + (n ?? 0), 0);
  const known = !amounts.includes(null) && Number.isSafeInteger(total);
  const lines = [known
    ? `Host tokens: ${total} / ${limit} (soft); remaining ${Math.max(0, limit - total)}; overrun ${Math.max(0, total - limit)}.`
    : `Host tokens: unknown / ${limit} (soft); no further scheduling.`];
  if (runs.some(run => run.host === 'pi')) {
    lines.push(runs.some(legacyPi)
      ? 'Historical Pi data: recorded totals only. No saved agent-end check or independent billing evidence.'
      : 'Pi checks use message and agent-end events from one stream, not independent billing evidence.');
  }
  for (const run of runs) {
    const details = [];
    if (run.budget) details.push(`allowance ${show(run.budget.allowance)}`);
    const final = measuredTotal(run);
    details.push(`final ${final ?? 'unknown'}`);
    if (run.budget && final !== null) details.push(`overrun ${show(run.budget.overrun)}`);
    if (run.calibration) {
      const { observedMessageTokens, nextTurnReserve, observedEffort } = run.calibration;
      details.push(`observed ${show(observedMessageTokens)}`);
      if (final === null) details.push(`next-turn reserve ${show(nextTurnReserve)}`);
      else if (Number.isSafeInteger(observedMessageTokens)) details.push(`final minus observed ${final - observedMessageTokens}`);
      details.push(observedEffort === 'high' ? 'high effort observed' : 'effort unconfirmed');
      if (run.host === 'claude') {
        const { retry, apiError } = run.calibration;
        if (retry) details.push(`retry signal: ${claudeError(retry.category)}, HTTP ${retryStatus(retry.status) ?? 'unknown'}`);
        if (apiError) details.push(`Claude API error: ${claudeError(apiError)}`);
      }
    }
    if (run.issues.includes('timeout')) {
      const t = run.transport;
      details.push(t ? `timeout after ${t.stdoutBytes} stdout bytes, ${t.events} events, first byte ${show(t.firstByteMs)} ms` :
        'timeout; stdout activity unknown');
    }
    lines.push(`- ${run.task} ${run.arm} #${run.repetition}: ${details.join('; ')}.`);
  }
  return [...lines, ''];
}

function reviewLines(arm, group) {
  const lines = [];
  const scores = [];
  for (const { grade, repetition } of group) {
    if (!grade) continue;
    const { diagnosis, quality } = grade;
    if (ambiguousReview(grade)) {
      lines.push(`  - ${arm} #${repetition}: legacy result; reply format and recall unknown.`);
      continue;
    }
    if (diagnosis?.problems.length) {
      const candidate = diagnosis.candidateQuality;
      const hint = candidate ? ` Diagnostic only: recall ${percent(candidate.recall)}, precision ${percent(candidate.precision)}, severity ${percent(candidate.severityAccuracy)}.` : '';
      lines.push(`  - ${arm} #${repetition}: format=${diagnosis.format}; claims=${show(diagnosis.claims)}; invalid=${show(diagnosis.invalidClaims)}; ${diagnosis.problems.join(', ')}.${hint}`);
      if (diagnosis.invalidClaims && !diagnosis.claimErrors?.length) lines.push('    - Legacy result: field-level reasons not recorded.');
      for (const { claim, codes } of diagnosis.claimErrors ?? []) {
        lines.push(`    - claim #${claim}: ${codes.join(', ')}.`);
      }
    }
    if (quality) scores.push(quality);
  }
  if (!group.length) return lines;
  if (scores.length !== group.length) {
    lines.push(`  - ${arm}: ${scores.length}/${group.length} scorable; quality means withheld.`);
  } else {
    const mean = key => scores.every(score => Number.isFinite(score[key])) ? scores.reduce((n, score) => n + score[key], 0) / scores.length : null;
    lines.push(`  - ${arm} mean recall ${percent(mean('recall'))}, precision ${percent(mean('precision'))}, severity accuracy ${percent(mean('severityAccuracy'))}`);
  }
  return lines;
}

function render(data, expected = dataset) {
  validate(data, expected);
  const { plan, attempts, stopReason } = data;
  const { baseline, candidate } = plan.arms;
  const single = plan.comparison === 'baseline';
  const paired = isM7(plan.batch);
  const comparison = paired ? 'A/B — M5 vs M6' : single ? 'single revision' : baseline.hash === candidate.hash ? 'A/A — identical plugin inputs' : 'A/B — synthetic only';
  const title = paired ? 'LIVE comparison' : single ? (resumePilots.includes(plan.batch) ? 'LIVE pilot' : 'LIVE baseline') : expected === 'live' ? 'LIVE calibration' : 'SYNTHETIC replay';
  const lines = [
    `# ${title} · ${comparison}`, '',
    expected === 'live'
      ? `Requested: ${plan.hosts.map(host => plan.models[host]).join(', ')}${plan.provider ? ` via Pi provider ${plan.provider}` : ''}, ${plan.effort} effort. Explicit skill invocation. ` +
        (paired ? 'Only M5 and M6 are paired. Historical v2.8.0 is not part of these deltas.' : 'This is not an optimization trial.')
      : 'No models ran. Times and tokens are scripted, not performance data. Plugin activation evidence is simulated.',
    single ? 'No paired comparison or savings claim. A dash means unknown or not applicable.' :
      'Do not infer savings or rank hosts. Deltas are candidate minus baseline. A dash means unknown or not applicable.', '',
    ...(Object.hasOwn(batches, plan.batch) ? [`Batch: ${plan.batch}`] : []),
    `Baseline: ${baseline.commit}` + (single ? '' : ` · Candidate: ${candidate.commit}`),
    `Runner: ${plan.benchmark.hash} · Attempts: ${attempts.length}/${plan.sessions} · Stop: ${stopReason ?? 'complete'}`,
    'No price table or cost estimate. Token totals include failures. Reasoning is a subset of output.',
    ...(expected === 'live' ? ['Balances apply only to this experiment. They do not authorize further runs.'] : []), '',
  ];
  for (const host of plan.hosts) {
    lines.push(`## ${host}`, '', ...budgetLines(plan, attempts.filter(run => run.host === host)),
      '| Case | Arm | Pass/attempts | Rate | Task fail / infra / timeout / retries | Median ms | Uncached | Cache read | Cache write | Output | Reasoning | Total | Tokens/success | ms/success |',
      '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
    const pairs = [];
    for (const task of plan.cases) {
      const runs = attempts.filter(run => run.host === host && run.task === task.id);
      const { groups, paired } = compare(plan, task, runs);
      pairs.push(`- ${task.id}: ${paired}`);
      for (const { arm, group, summary: s } of groups) {
        const { tokens } = s;
        const resources = [s.medianMs, tokens.uncached, tokens.cached, tokens.cacheWrite, tokens.output,
          tokens.reasoning, tokens.total, s.tokensPerSuccess, s.msPerSuccess];
        lines.push(`| ${task.id} | ${arm} | ${s.successes}/${s.attempts} | ${percent(s.passRate)} | ${s.taskFailures} / ${s.infrastructure} / ${s.timeouts} / ${show(s.retries)} | ${resources.map(show).join(' | ')} |`);
        if (task.id === 'review') pairs.push(...reviewLines(arm, group));
        else if (single || paired) {
          for (const run of group) {
            if (!run.grade || run.grade.pass) continue;
            const failed = Object.keys(run.grade.checks).filter(key => !run.grade.checks[key]);
            const { format, problems = failed, candidateMatches } = run.grade.diagnosis ?? {};
            const details = format ? `format=${format}; ` : '';
            let hint = '';
            if (!format && problems.includes('expected-json-object')) hint = ' Legacy result: reply format and state accuracy unknown.';
            if (typeof candidateMatches === 'boolean') hint = ` Diagnostic only: state ${candidateMatches ? 'matches' : 'differs'}.`;
            pairs.push(`  - ${arm} #${run.repetition}: ${details}${problems.join(', ')}.${hint}`);
          }
        }
      }
    }
    lines.push('', ...pairs, '');
  }
  return lines.join('\n');
}

module.exports = { render };
