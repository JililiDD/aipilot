const { measuredTotal } = require('./usage');
const positive = n => Number.isSafeInteger(n) && n > 0;

// An interrupted attempt has observations, not a final charge. Never spend its unknown balance.
function tokenBudget(plan) {
  const live = plan.dataset === 'live';
  const { tokensPerHost: limit, tokensPerAttempt = live ? null : limit } = plan.budgets;
  if ((live || limit !== null) && (!positive(limit) || !positive(tokensPerAttempt))) {
    throw new Error('A finite positive token budget is required');
  }
  const spent = new Map();
  function allocate(host) {
    if (limit === null) return null;
    const before = limit - (spent.get(host) ?? 0);
    return { before, allowance: Math.min(before, tokensPerAttempt), remaining: null, overrun: null, hostOverrun: null };
  }
  function settle(run, hasNext) {
    if (limit === null) return null;
    const { budget, usage, issues } = run;
    if (issues.includes('token-limit') || issues.includes('token-reserve')) return 'token-limit';
    if (measuredTotal(run) === null) return 'budget-unknown';
    budget.remaining = Math.max(0, budget.before - usage.total);
    budget.overrun = Math.max(0, usage.total - budget.allowance);
    budget.hostOverrun = Math.max(0, usage.total - budget.before);
    spent.set(run.host, limit - budget.remaining);
    if (budget.overrun) {
      issues.push('token-overrun');
      return 'token-limit';
    }
    if (!live && issues.length) return 'budget-unknown';
    if (hasNext && (!budget.remaining || (live && budget.remaining < usage.total))) return 'token-limit';
    return null;
  }
  return { allocate, settle };
}

// Provider snapshots may repeat, omit earlier fields in deltas or arrive out of order.
// Use the high-water mark of each disjoint counter, never a sum of cumulative snapshots.
function messageBudget(allowance, keys) {
  if (!positive(allowance)) throw new Error('Invalid attempt allowance');
  const messages = new Map();
  let total = 0;
  let largest = 0;
  let incomplete = false;

  function update(id, usage, delta = false) {
    const previous = messages.get(id);
    if (typeof id !== 'string' || !id || !usage || (delta && !previous)) incomplete = true;
    const next = {};
    for (const key of keys) {
      const value = delta && !Object.hasOwn(usage ?? {}, key) ? previous?.[key] : usage?.[key];
      if (!Number.isSafeInteger(value) || value < 0) { incomplete = true; break; }
      next[key] = Math.max(previous?.[key] ?? 0, value);
    }
    if (incomplete) return 'budget-unknown';
    for (const key of keys) total += next[key] - (previous?.[key] ?? 0);
    messages.set(id, next);
    largest = Math.max(largest, Object.values(next).reduce((sum, n) => sum + n, 0));
    if (!Number.isSafeInteger(total)) { incomplete = true; return 'budget-unknown'; }
    if (total >= allowance) return 'token-limit';
  }

  function beforeTool() {
    if (incomplete || !largest) return 'budget-unknown';
    if (total + largest >= allowance) return 'token-reserve';
  }

  return {
    update, beforeTool,
    observed: () => !incomplete && messages.size ? total : null,
    reserve: () => !incomplete && messages.size ? largest : null,
  };
}

module.exports = { tokenBudget, messageBudget };
