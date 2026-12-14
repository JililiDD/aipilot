const fs = require('node:fs');
const path = require('node:path');
const { ensureResults, load, resultId, results } = require('./storage');
const { measuredTotal, legacyPi } = require('./usage');
const { isDeepStrictEqual } = require('node:util');
const { digest } = require('./revisions');
const { calibrationBaseline, baselineWorkflow, resumePilot, resumeRetry, resumePilots, baselineBatch, baselineRerun, baselineBatches,
  piProviders, piReviewBatches, piBaselineBatches, piProviderOf, revisedCases, claudeRevised, piRevisedBatches,
  revisedBatches, m7Batches, isM7, m7Arms, m7Cases, m7Versions } = require('./contract');

const hosts = ['claude', 'pi'];
const sessionCap = 200000;
const limits = Object.freeze({ sessions: 2, tokensPerHost: 2 * sessionCap, tokensPerAttempt: sessionCap });
// The formal baseline is a separately authorized grant: four cases, three repetitions.
const baselineLimits = Object.freeze({ sessions: 12, tokensPerHost: 12 * sessionCap, tokensPerAttempt: sessionCap });
const comparisonLimits = Object.freeze({ sessions: 24, tokensPerHost: 24 * sessionCap, tokensPerAttempt: sessionCap });
const baselineCases = Object.freeze({ bug: 'aipilot:dev-builder', feature: 'aipilot:dev-builder',
  review: 'aipilot:code-reviewer', resume: 'aipilot:workflow-orchestrator' });
const reservations = new WeakMap();
const solBatch = 'm4.2-pi-sol';
const fieldsBatch = 'm4.2-pi-sol-fields';
const opusBatch = 'm4.2-claude-opus';
const batches = Object.freeze({ [solBatch]: 'pi', [fieldsBatch]: 'pi', [opusBatch]: 'claude', [resumePilot]: 'claude', [resumeRetry]: 'claude', [baselineBatch]: 'claude', [baselineRerun]: 'claude',
  ...Object.fromEntries([...Object.keys(piReviewBatches), ...Object.keys(piBaselineBatches), ...Object.keys(piRevisedBatches)]
    .map(batch => [batch, 'pi'])), [claudeRevised]: 'claude', ...m7Batches });
const formalSessions = batch => revisedBatches.includes(batch) ? revisedCases.length * 3 : 12;
const formalBatch = batch => baselineBatches.includes(batch) || isM7(batch);

function verifiedSample(plan, run, i) {
  const task = plan.cases[i % plan.cases.length];
  const pin = { commit: calibrationBaseline, hash: 'f21bfa0fc96d8675f54b74268f62308f902dd2a1e6c750f632ad5c55e8dfffbb', version: '2.8.0' };
  return run.order === i + 1 && run.repetition === 1 + Math.floor(i / plan.cases.length) && run.task === task.id &&
    run.arm === 'baseline' && plan.arms.baseline.hash === pin.hash && isDeepStrictEqual(run.requestedPlugin, pin) &&
    isDeepStrictEqual(run.loaded, pin) && isDeepStrictEqual(run.invoked, pin) && run.hostVersion === m7Versions[run.host] &&
    run.observedModel === plan.models[run.host] && run.calibration.provider === plan.provider &&
    run.skill === task.skill && run.calibration.invokedSkill === task.skill && !contractFailure(run.grade) &&
    run.grade?.pass === (run.status === 'passed') && run.grade.checks.scope !== false;
}

// Only closed interruptions before the first Claude reply qualify for a separate grant.
function checkClaudeInterruption(root, prior) {
  const [run] = prior?.attempts ?? [];
  const issues = ['missing-result', 'invocation-unproven', 'incomplete-usage', 'usage-crosscheck-failed', 'provider-retry'];
  if (!run || prior.attempts.length !== 1 || !matchesScope(prior.plan, 'claude') || prior.stopReason !== 'budget-unknown' ||
      run.host !== 'claude' || run.order !== 1 || run.task !== 'bug' || run.arm !== 'baseline' || run.repetition !== 1 ||
      !resultId.test(run.id) || run.status !== 'infrastructure' || !isDeepStrictEqual(run.issues, issues) ||
      run.messages !== 0 || run.invoked !== null || run.grade !== null || run.usage.total !== null ||
      run.hostVersion !== m7Versions.claude || !isDeepStrictEqual(run.loaded, { ...m7Arms.baseline, version: '2.8.0' })) {
    throw new Error('Missing original Claude interruption');
  }
  if (prior.plan.batch === 'm7-claude-rerun' &&
      !isDeepStrictEqual(run.calibration?.retry, { status: 401, category: 'authentication_failed' })) {
    throw new Error('Missing Claude authentication failure');
  }
  const file = claimPath('claude', root, prior.plan.batch);
  if (!fs.lstatSync(file).isFile() || fs.realpathSync(file) !== file) throw new Error('Invalid Claude claim');
  const journal = fs.readFileSync(file, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
  if (!isDeepStrictEqual(journal, [
    { host: 'claude', batch: prior.plan.batch, ...comparisonLimits },
    { event: 'started', id: run.id, total: null }, { event: 'finished', id: run.id, total: null },
  ])) throw new Error('Mismatched Claude interruption journal');
}

// M7 needs both completed M4 batches on this host/account, not a balance left on either claim.
function checkBaselines(root, batch, host) {
  const prior = host === 'claude' ? baselineRerun : `m4.3-pi-${piProviderOf(batch)}-baseline`;
  const revised = host === 'claude' ? claudeRevised : `m4.3-pi-${piProviderOf(batch)}-revised`;
  const required = isM7(batch) ? [prior, revised] : [prior];
  const complete = new Map();
  const interrupted = batch === 'm7-claude-reauth' ? ['m7-claude', 'm7-claude-rerun'] :
    batch === 'm7-claude-rerun' ? ['m7-claude'] : [];
  const previousAttempts = new Set();
  for (const { plan, attempts, stopReason } of history(root)) {
    if (plan.batch === batch) throw claimed();
    if (interrupted.includes(plan.batch)) {
      checkClaudeInterruption(root, { plan, attempts, stopReason });
      if (complete.has(plan.batch) || previousAttempts.has(attempts[0].id)) throw claimed();
      previousAttempts.add(attempts[0].id);
      complete.set(plan.batch, plan.cases);
    }
    if (!required.includes(plan.batch)) continue;
    if (complete.has(plan.batch) || !matchesScope(plan, host) || stopReason || attempts.length !== plan.sessions ||
        !attempts.every((run, i) => run.host === host && !run.issues.length && measuredTotal(run) !== null &&
          ['passed', 'task-failed'].includes(run.status) && (!isM7(batch) || verifiedSample(plan, run, i)))) throw claimed();
    complete.set(plan.batch, plan.cases);
  }
  for (const key of required) {
    if (!complete.has(key) || !fs.lstatSync(claimPath(host, root, key)).isFile()) throw new Error('Missing complete formal baseline');
  }
  if (!isM7(batch)) return;
  if (previousAttempts.size !== interrupted.length) throw new Error('Missing Claude interruption');
  // Only bug and review carry over from the original grader (BASELINE.md). Never accept its old feature or resume.
  const oldGrader = 'd66e2231a537e82398d6dd5bd1e472c2b9f2b22c5ba83d3ce644089f230d2897';
  const updates = complete.get(revised);
  const cases = complete.get(prior).map(task => updates.find(update => update.id === task.id) ??
    (task.graderHash === oldGrader ? { ...task, graderHash: updates[0].graderHash } : task));
  if (digest(JSON.stringify(cases)) !== m7Cases[host]) throw new Error('Mismatched historical baseline');
}

// A provider's baseline requires that provider's own passing A/A review pair. Accounts are never pooled.
function checkPi(root, batch, provider) {
  const review = `m4.3-pi-${provider}-review`;
  const formal = Object.hasOwn(piBaselineBatches, batch);
  let paired = false;
  for (const { plan, attempts } of history(root)) {
    if (!plan.hosts.includes('pi') && !attempts.some(run => run.host === 'pi')) continue;
    if (plan.batch === batch) throw claimed();
    if (!formal || plan.batch !== review) continue;
    if (paired || !matchesScope(plan, 'pi') || attempts.length !== 2 || !attempts.every((run, i) =>
      run.host === 'pi' && run.arm === ['baseline', 'candidate'][i] && run.status === 'passed' &&
      run.grade?.pass === true && !run.issues.length && measuredTotal(run) !== null)) throw claimed();
    paired = true;
  }
  if (formal && (!paired || !fs.lstatSync(claimPath('pi', root, review)).isFile())) {
    throw new Error('Missing passing Pi review calibration');
  }
}

// Unparseable output or an invalid submission invalidates a measurement; a wrong answer does not.
function contractFailure(grade) {
  const problems = grade?.diagnosis?.problems ?? [];
  return grade?.checks?.format === false || problems.includes('expected-json-object') ||
    problems.includes('invalid-submission');
}
function claimPath(host, root, batch) {
  if (!hosts.includes(host)) throw new Error('Unknown calibration host');
  if (batch === undefined) return path.join(root, `.m4-${host}.claim`);
  if (typeof batch !== 'string' || batches[batch] !== host) throw new Error('Unknown calibration batch');
  return path.join(root, `.${batch}.claim`);
}
const claimed = () => Object.assign(new Error('M4 allowance already claimed'), { code: 'M4_CLAIMED' });

function* history(root) {
  if (!fs.existsSync(root)) return;
  if (!fs.lstatSync(root).isDirectory()) throw new Error('Invalid results folder');
  for (const id of fs.readdirSync(root)) {
    if (!resultId.test(id)) continue;
    const { plan, attempts, stopReason } = load(id, root);
    if (plan.dataset === 'synthetic') continue;
    if (plan.dataset !== 'live' || !Array.isArray(plan.hosts) || !Array.isArray(attempts)) throw new Error('Unknown budget history');
    yield { plan, attempts, stopReason };
  }
}

function checkAvailable(host, root = results, batch) {
  if (fs.existsSync(claimPath(host, root, batch))) throw claimed();
  if (revisedBatches.includes(batch) || isM7(batch)) return checkBaselines(root, batch, host);
  const piProvider = piProviderOf(batch);
  if (piProvider) return checkPi(root, batch, piProvider);
  let legacy = false;
  let fieldFailure = false;
  let opusPair = false;
  let pilotFailure = false;
  let retryPassed = false;
  let formalStopped = false;
  const formal = baselineBatches.includes(batch);
  const pilot = resumePilots.includes(batch) || formal;
  for (const { plan, attempts } of history(root)) {
    if (!plan.hosts.includes(host) && !attempts.some(run => run.host === host)) continue;
    if (batch === undefined || plan.batch === batch) throw claimed();
    if (batch === baselineRerun && plan.batch === baselineBatch) {
      // Only a cleanly metered schedule stopped by an output-contract failure justifies one full rerun.
      const last = attempts.at(-1);
      if (formalStopped || !matchesScope(plan, host) || !attempts.length || attempts.length >= plan.sessions ||
          !attempts.every(run => run.host === host && !run.issues.length && measuredTotal(run) !== null &&
            ['passed', 'task-failed'].includes(run.status)) ||
          last.status !== 'task-failed' || !contractFailure(last.grade) ||
          attempts.slice(0, -1).some(run => run.status !== 'passed' && contractFailure(run.grade))) throw claimed();
      formalStopped = true;
      continue;
    }
    if (formal && plan.batch === resumeRetry) {
      const [first] = attempts;
      if (retryPassed || !matchesScope(plan, host) || attempts.length !== 1 || first.host !== host ||
          first.task !== 'resume' || first.status !== 'passed' || first.grade?.pass !== true || first.issues.length ||
          measuredTotal(first) === null) throw claimed();
      retryPassed = true;
      continue;
    }
    if ((batch === resumeRetry || formal) && plan.batch === resumePilot) {
      // Only a metered, cleanly isolated format failure of the first pilot can justify one retry.
      const [first] = attempts;
      if (pilotFailure || !matchesScope(plan, host) || attempts.length !== 1 || first.host !== host ||
          first.task !== 'resume' || first.status !== 'task-failed' || first.issues.length ||
          first.calibration?.invokedSkill !== 'aipilot:workflow-orchestrator' || measuredTotal(first) === null ||
          !first.grade?.diagnosis?.problems?.includes('expected-json-object')) throw claimed();
      pilotFailure = true;
      continue;
    }
    if (pilot && plan.batch === opusBatch) {
      if (opusPair || !matchesScope(plan, host) || attempts.length !== 2 || !attempts.every((run, i) =>
        run.host === host && run.arm === ['baseline', 'candidate'][i] && run.status === 'passed' &&
        run.grade?.pass === true && !run.issues.length && measuredTotal(run) !== null)) throw claimed();
      opusPair = true;
      continue;
    }
    if (batch === opusBatch || pilot) {
      // The original Claude run predates reservation journals. Its saved result remains the lock.
      const [first] = attempts;
      if (legacy || plan.batch !== undefined || !matchesScope(plan, host) || attempts.length !== 1 ||
          first.host !== host || first.status !== 'task-failed' || measuredTotal(first) === null) throw claimed();
      legacy = true;
      continue;
    }
    if (plan.batch === undefined && attempts.length && attempts.every(legacyPi)) {
      legacy = true;
      continue;
    }
    // Only the separately approved field-contract check can follow the stopped Sol pair.
    const [first] = attempts;
    if (batch !== fieldsBatch || plan.batch !== solBatch || fieldFailure || !matchesScope(plan, host) || attempts.length !== 1 ||
        first.host !== 'pi' || first.status !== 'task-failed' || measuredTotal(first) === null ||
        !first.grade?.diagnosis?.problems?.includes('invalid-claim')) throw claimed();
    fieldFailure = true;
  }
  if (batch === undefined) return;
  if (!legacy) throw new Error('Missing original calibration');
  if (batch === opusBatch) return;
  if (pilot) {
    if (!opusPair || !fs.lstatSync(claimPath(host, root, opusBatch)).isFile()) throw new Error('Missing Opus pair');
    if ((batch === resumeRetry || formal) && (!pilotFailure || !fs.lstatSync(claimPath(host, root, resumePilot)).isFile())) {
      throw new Error('Missing prior resume pilot');
    }
    if (formal && (!retryPassed || !fs.lstatSync(claimPath(host, root, resumeRetry)).isFile())) {
      throw new Error('Missing passing resume retry');
    }
    if (batch === baselineRerun && (!formalStopped || !fs.lstatSync(claimPath(host, root, baselineBatch)).isFile())) {
      throw new Error('Missing stopped formal baseline');
    }
    return;
  }
  if (!fs.lstatSync(claimPath(host, root)).isFile()) throw new Error('Missing original Pi reservation');
  if (batch === fieldsBatch && (!fieldFailure || !fs.lstatSync(claimPath(host, root, solBatch)).isFile())) {
    throw new Error('Missing prior Sol field failure');
  }
}

function matchesScope(plan, host) {
  const selection = host === 'claude'
    ? plan.provider === undefined && plan.models?.claude === 'claude-opus-5-5' && plan.budgets.timeoutMs === 180000
    : piProviders.includes(plan.provider) && plan.provider === (piProviderOf(plan.batch) ?? 'codexM') &&
      plan.models?.pi === 'gpt-6-sol' && plan.budgets.timeoutMs === 300000;
  if (!selection || plan.hosts.length !== 1 || plan.hosts[0] !== host || plan.effort !== 'high' || plan.dryRun) return false;
  if (isM7(plan.batch)) {
    return m7Batches[plan.batch] === host && plan.comparison === 'A/B' && plan.workflow === baselineWorkflow &&
      plan.sessions === comparisonLimits.sessions && plan.repetitions === 3 && isDeepStrictEqual(plan.arms, m7Arms) &&
      digest(JSON.stringify(plan.cases)) === m7Cases[host] &&
      Object.entries(comparisonLimits).every(([key, value]) => plan.budgets[key] === value);
  }
  if (baselineBatches.includes(plan.batch)) {
    const ids = revisedBatches.includes(plan.batch) ? revisedCases : Object.keys(baselineCases);
    const pi = Object.hasOwn(piBaselineBatches, plan.batch) || Object.hasOwn(piRevisedBatches, plan.batch);
    return (host === 'pi') === pi && plan.comparison === 'baseline' && plan.workflow === baselineWorkflow &&
      plan.sessions === formalSessions(plan.batch) && plan.repetitions === 3 && plan.arms.baseline.commit === calibrationBaseline &&
      !plan.arms.candidate && plan.cases.length === ids.length &&
      plan.cases.every((task, i) => task.id === ids[i] && baselineCases[task.id] === task.skill && task.tools.join() === 'read');
  }
  if (resumePilots.includes(plan.batch)) {
    const [task] = plan.cases;
    return host === 'claude' && plan.comparison === 'baseline' && plan.workflow === baselineWorkflow &&
      plan.sessions === 1 && plan.repetitions === 1 && plan.arms.baseline.commit === calibrationBaseline &&
      !plan.arms.candidate && plan.cases.length === 1 && task.id === 'resume' && task.tools.join() === 'read' &&
      task.skill === 'aipilot:workflow-orchestrator';
  }
  if (Object.hasOwn(piReviewBatches, plan.batch) && host !== 'pi') return false;
  return plan.workflow === 'explicit-skill-calibration' && plan.comparison === 'A/A' && plan.repetitions === 1 &&
    plan.arms.baseline.commit === calibrationBaseline && plan.arms.candidate.commit === calibrationBaseline &&
    plan.cases.length === 1 && plan.cases[0].id === 'review' && plan.cases[0].tools.join() === 'read';
}

// Only an exclusive reservation can authorize a live schedule. A callback alone is not a claim.
function consumeClaim(plan, record) {
  const reservation = reservations.get(record);
  if (!reservation || plan.dryRun || (plan.workflow === baselineWorkflow && !resumePilots.includes(plan.batch) && !formalBatch(plan.batch)) ||
      plan.hosts.length !== 1 || reservation.host !== plan.hosts[0] ||
      reservation.batch !== plan.batch || (plan.batch !== undefined && !matchesScope(plan, reservation.host)) ||
      plan.sessions !== reservation.sessions || Object.keys(limits).some(key => plan.budgets[key] !== reservation[key])) {
    throw new Error('Missing or mismatched live budget claim');
  }
  reservations.delete(record);
}

// Never release on exit: an interrupted process may already have spent quota.
function claimCalibration(host, directory, budgets = limits, batch) {
  const { sessions, tokensPerHost, tokensPerAttempt } = budgets;
  const reservation = { host, batch, sessions, tokensPerHost, tokensPerAttempt };
  const max = isM7(batch) ? comparisonLimits : baselineBatches.includes(batch) ? baselineLimits : limits;
  if (isM7(batch) && Object.keys(max).some(key => reservation[key] !== max[key])) throw new Error('Invalid comparison budget');
  if (baselineBatches.includes(batch) && (sessions !== formalSessions(batch) || tokensPerHost !== sessions * sessionCap)) {
    throw new Error('Invalid baseline budget');
  }
  if (resumePilots.includes(batch) && (sessions !== 1 || tokensPerHost > sessionCap)) throw new Error('Invalid pilot budget');
  if (Object.entries(max).some(([key, cap]) => !Number.isSafeInteger(reservation[key]) ||
      reservation[key] < 1 || reservation[key] > cap)) throw new Error('Invalid live budget');
  const root = ensureResults(directory);
  checkAvailable(host, root, batch);
  const file = claimPath(host, root, batch);
  try {
    fs.writeFileSync(file, JSON.stringify(reservation) + '\n', { flag: 'wx', mode: 0o600, flush: true });
  } catch (error) {
    if (error.code === 'EEXIST') throw claimed();
    throw error;
  }
  let active = null;
  let order = 1;
  let remaining = tokensPerHost;
  function record(event, run) {
    const { id, budget } = run;
    if (!resultId.test(id) || host !== run.host || order !== run.order || order > sessions) throw claimed();
    let total = null;
    if (event === 'started' && !active && remaining > 0 && budget.allowance === Math.min(remaining, tokensPerAttempt) && budget.before === remaining) {
      active = id;
    } else if (event === 'finished' && active === id) {
      total = measuredTotal(run);
      const scored = run.status === 'passed' || (formalBatch(batch) && run.status === 'task-failed' && !contractFailure(run.grade));
      remaining = total !== null && total <= budget.allowance && !run.issues.length && scored ? remaining - total : 0;
      active = null;
      order++;
    } else throw claimed();
    const flag = fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW;
    fs.writeFileSync(file, JSON.stringify({ event, id, total }) + '\n', { flag, flush: true });
  }
  reservations.set(record, reservation);
  return record;
}

// Scope: local benchmark artifacts only. Result and journal entries for one attempt are not two charges.
function auditHistory(root = results) {
  const charges = { claude: new Map(), pi: new Map() };
  const prior = new Set();
  let legacyPiAttempts = 0;
  for (const { plan, attempts } of history(root)) {
    for (const host of plan.hosts) prior.add(host);
    for (const run of attempts) {
      const pilot = (resumePilots.includes(plan.batch) || formalBatch(plan.batch)) && run.workflow === baselineWorkflow;
      if (!hosts.includes(run.host) || !plan.hosts.includes(run.host) || (!pilot && run.workflow !== 'explicit-skill-calibration') ||
          !resultId.test(run.id) || charges[run.host].has(run.id)) throw new Error('Invalid attempt');
      charges[run.host].set(run.id, measuredTotal(run));
      if (legacyPi(run)) legacyPiAttempts++;
    }
  }
  const report = { scope: 'recorded-live-attempts-only' };
  for (const host of hosts) {
    const amounts = charges[host];
    const files = [claimPath(host, root)];
    for (const [batch, owner] of Object.entries(batches)) {
      if (owner === host) files.push(claimPath(host, root, batch));
    }
    const locks = files.filter(file => fs.existsSync(file));
    for (const file of locks) {
      if (fs.realpathSync(file) !== file || !fs.lstatSync(file).isFile()) throw new Error('Invalid claim');
      // The first line is a reservation. Older claims have no attempt records.
      const journal = new Map();
      const key = path.basename(file, '.claim').slice(1);
      const most = isM7(key) ? comparisonLimits.sessions : baselineBatches.includes(key) ? baselineLimits.sessions : limits.sessions;
      let active = null;
      for (const line of fs.readFileSync(file, 'utf8').trimEnd().split('\n').slice(1)) {
        const { event, id, total } = JSON.parse(line);
        if (!resultId.test(id)) throw new Error('Invalid journal');
        if (event === 'started' && total === null && !active && !journal.has(id) && journal.size < most) {
          active = id;
          journal.set(id, null);
        } else if (event === 'finished' && active === id && (total === null || (Number.isSafeInteger(total) && total > 0))) {
          active = null;
          journal.set(id, total);
        } else throw new Error('Invalid journal');
      }
      for (const [id, total] of journal) {
        amounts.set(id, amounts.has(id) && amounts.get(id) !== total ? null : total);
      }
    }
    const tokens = [...amounts.values()];
    const knownTokens = tokens.reduce((sum, n) => sum + (n ?? 0), 0);
    const unknownAttempts = tokens.filter(n => n === null).length;
    if (!Number.isSafeInteger(knownTokens)) throw new Error('Invalid total');
    report[host] = { blocked: locks.length > 0 || prior.has(host), attempts: amounts.size, unknownAttempts, knownTokens,
      total: unknownAttempts || !tokens.length ? null : knownTokens };
  }
  report.pi.legacyAttempts = legacyPiAttempts;
  return report;
}

module.exports = { limits, baselineLimits, comparisonLimits, batches, formalBatch, matchesScope, contractFailure, checkAvailable,
  claimCalibration, consumeClaim, auditHistory };
