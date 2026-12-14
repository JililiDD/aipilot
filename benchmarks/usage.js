const { isDeepStrictEqual } = require('node:util');
const { baselineWorkflow } = require('./contract');

const gateWorkflow = 'rule-gate';
const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
const claudeKeys = ['inputTokens', 'cacheCreationInputTokens', 'cacheReadInputTokens', 'outputTokens'];
const codexKeys = ['input_tokens', 'cached_input_tokens', 'output_tokens', 'reasoning_output_tokens'];
const piKeys = ['input', 'cacheRead', 'cacheWrite', 'output'];
const piFields = [...piKeys, 'totalTokens', 'reasoning'];

// Never copy arbitrary provider fields into the dataset.
function counters(source, keys) {
  return Object.fromEntries(keys.map(key => [key, count(source?.[key])]));
}

function normalizeUsage(host, terminal, model, evidence) {
  const claude = host === 'claude';
  const keys = claude ? claudeKeys : host === 'pi' ? piFields : codexKeys;
  const source = claude ? terminal?.modelUsage?.[model] : terminal?.usage;
  const raw = counters(source, keys);
  if (host === 'pi' && source?.reasoning != null && raw.reasoning === null) raw.totalTokens = null;
  const prior = claude && evidence.resumed ? counters(evidence.priorModelUsage?.[model], keys) : null;
  return fromCounters(host, raw, prior);
}

function fromCounters(host, raw, prior) {
  const claude = host === 'claude';
  const pi = host === 'pi';
  const keys = claude ? claudeKeys : pi ? piKeys : codexKeys;
  const values = keys.map(key => {
    if (count(raw?.[key]) === null || (prior !== null && count(prior?.[key]) === null)) return null;
    return count(raw[key] - (prior?.[key] ?? 0));
  });
  const [input, cache, third, fourth] = values;
  const cached = claude ? third : cache;
  const cacheWrite = pi ? third : claude ? cache : null;
  const output = pi || claude ? fourth : third;
  const reasoning = claude ? null : pi ? count(raw?.reasoning) : fourth;
  const uncached = claude || pi ? input : input === null || cached === null ? null : count(input - cached);
  let total = values.includes(null) || uncached === null || (reasoning !== null && reasoning > output)
    ? null : count(uncached + cached + (cacheWrite ?? 0) + output);
  if (pi && (prior !== null || raw?.totalTokens !== total || (raw?.reasoning != null && reasoning === null))) total = null;
  return { raw, prior, uncached, cached, cacheWrite, output, reasoning, total };
}

// Sum the original per-response totals separately from their components. No synthetic zero for missing reasoning.
function piTotals(messages) {
  if (!messages.length) return null;
  const sum = Object.fromEntries(piFields.map(key => [key, 0]));
  for (const message of messages) {
    const { raw, total } = normalizeUsage('pi', message);
    if (total === null || total === 0) return null;
    for (const key of piFields) sum[key] = sum[key] === null || raw[key] === null ? null : count(sum[key] + raw[key]);
  }
  return sum.totalTokens === null ? null : sum;
}

function legacyPi(run) {
  const c = run.calibration;
  return run.host === 'pi' && c && !run.transport && !Object.hasOwn(c, 'agree') && !Object.hasOwn(c, 'agentEndTokens');
}

const unreliable = new Set(['budget-unknown', 'usage-crosscheck-failed', 'incomplete-usage', 'counter-regression',
  'conflicting-result', 'missing-result', 'multiple-turns', 'malformed-stream', 'missing-message-id', 'unexpected-child',
  'child-usage-unknown', 'provider-retry', 'compaction', 'token-limit', 'token-reserve', 'model-changed',
  'timeout', 'cancelled', 'api-error', 'host-error', 'abnormal-exit', 'process-error', 'unknown-history']);

// One settlement policy for scheduling, saved-result checks and reporting. An observation is not a receipt.
function measuredTotal(run) {
  const { host, usage, calibration: c } = run;
  if (count(usage?.total) === null || run.issues.some(issue => unreliable.has(issue)) ||
      !isDeepStrictEqual(usage, fromCounters(host, usage.raw, usage.prior))) return null;
  if (run.workflow === 'scripted-manual' && ['claude', 'codex'].includes(host)) return usage.total;
  // A rule gate runs the same explicit-skill protocol on Pi, so its receipts settle the same way.
  const baseline = ['claude', 'pi'].includes(host) && run.workflow === baselineWorkflow ||
    host === 'pi' && run.workflow === gateWorkflow;
  if ((!baseline && run.workflow !== 'explicit-skill-calibration') || run.childUsage !== 'none' || !c || !usage.total) return null;
  if (host === 'pi') {
    if (c.observedMessageTokens !== usage.total || !(run.messages > 0)) return null;
    if (legacyPi(run)) return run.status !== 'infrastructure' && !run.issues.length ? usage.total : null;
    return c.agree === true && c.agentEndTokens === usage.total ? usage.total : null;
  }
  return host === 'claude' && c.agree === true && isDeepStrictEqual(c.terminalUsage, usage.raw) &&
    !(c.observedMessageTokens > usage.total) ? usage.total : null;
}

module.exports = { claudeKeys, piKeys, normalizeUsage, fromCounters, piTotals, measuredTotal, legacyPi, gateWorkflow };
