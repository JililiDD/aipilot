const { measuredTotal, legacyPi } = require('./usage');

const fields = ['uncached', 'cached', 'cacheWrite', 'output', 'reasoning', 'total'];

function sumKnown(values) {
  if (!values.length || !values.every(value => Number.isFinite(value) && value >= 0)) return null;
  return values.reduce((sum, value) => sum + value, 0);
}

function median(values) {
  if (!values.length || !values.every(Number.isFinite)) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function summarize(attempts) {
  const successes = attempts.filter(run => run.status === 'passed').length;
  const issues = new Set(attempts.flatMap(run => run.issues));
  const times = attempts.map(run => run.timing.hostMs);
  const total = sumKnown(attempts.map(measuredTotal));
  const known = Number.isSafeInteger(total);
  const tokens = Object.fromEntries(fields.map(key => [key, known ? sumKnown(attempts.map(run => run.usage[key])) : null]));
  const hostMs = sumKnown(times);
  if (!known) issues.add('incomplete-usage');
  if (attempts.some(run => legacyPi(run) && run.usage.total !== null)) issues.add('legacy-pi-usage');
  if (hostMs === null) issues.add('incomplete-time');
  if (!successes) issues.add('no-success');
  return {
    attempts: attempts.length, successes, passRate: attempts.length ? successes / attempts.length : null,
    taskFailures: attempts.filter(run => run.status === 'task-failed').length,
    infrastructure: attempts.filter(run => run.status === 'infrastructure').length,
    timeouts: attempts.filter(run => run.issues.includes('timeout')).length,
    retries: sumKnown(attempts.map(run => run.timing.retries)),
    medianMs: median(times), tokens, hostMs, issues: [...issues],
    tokensPerSuccess: issues.size ? null : tokens.total / successes,
    msPerSuccess: issues.size ? null : hostMs / successes,
  };
}

module.exports = { median, summarize };
