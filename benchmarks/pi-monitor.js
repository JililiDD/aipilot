const { isDeepStrictEqual } = require('node:util');
const { messageBudget } = require('./budget');
const { normalizeUsage, piKeys, piTotals, gateWorkflow } = require('./usage');
const { permitted, legacy } = require('./pi-read');
const { piProviders } = require('./contract');

const provider = 'codexM';
const model = 'gpt-6-sol';
const skillPath = '/plugin/skills/code-reviewer/SKILL.md';
const nested = result => result?.usage != null || result?.nestedCalls != null;

function textOf(message) {
  if (typeof message.content === 'string') return message.content;
  return message.content.filter(part => part.type === 'text').map(part => part.text).join('\n');
}

function messageId(message) {
  if (typeof message.responseId === 'string' && message.responseId) return `id:${message.responseId}`;
  return Number.isSafeInteger(message.timestamp) ? `time:${message.timestamp}` : null;
}

function checkModel(message, final, selected = provider) {
  if ((final || message.provider != null) && message.provider !== selected) return 'unexpected-model';
  if ((final || message.model != null) && message.model !== model) return 'unexpected-model';
  if (message.responseModel != null && message.responseModel !== model) return 'unexpected-model';
  for (const level of [message.thinkingLevel, message.providerThinkingLevel]) {
    if (level != null && level !== 'high') return 'unexpected-effort';
  }
  if (final && message.thinkingLevel !== 'high') return 'effort-unproven';
}

// A successful execution is not enough: match the assistant's request, invocation and returned message.
function reviewTools(skillBody, onSkill, skillFile, scope) {
  const calls = new Map();
  const pending = new Set();
  function expect(message) {
    const tools = message.content.filter(part => part.type === 'toolCall');
    if ((message.stopReason === 'toolUse') !== !!tools.length) return 'unexpected-tool';
    for (const call of tools) {
      const file = permitted(call.arguments?.path, scope);
      if (call.name !== 'review_read' || !file || !call.id || calls.has(call.id)) return 'unexpected-tool';
      calls.set(call.id, { file, state: 'requested' });
      pending.add(call.id);
    }
  }
  function accept(event, observe) {
    const { type, toolName, toolCallId: id } = event;
    if (nested(event) || nested(event.result) || nested(event.partialResult)) return 'unexpected-child';
    const call = calls.get(id);
    if (toolName !== 'review_read' || !call) return 'unexpected-tool';
    if (type === 'tool_execution_start') {
      if (call.state !== 'requested' || permitted(event.args?.path, scope) !== call.file) return 'unexpected-tool';
      call.state = 'running';
      observe('tool-start', id);
    } else if (type === 'tool_execution_end') {
      if (call.state !== 'running') return 'unexpected-tool';
      observe('tool-end', id);
      if (event.isError !== false) return 'host-error';
      call.state = 'returned';
      call.content = event.result.content;
    } else if (event.role === 'toolResult') {
      if (event.isError !== false) return 'host-error';
      if (call.state !== 'returned' || !isDeepStrictEqual(call.content, event.content)) return 'conflicting-result';
      if (call.file === skillFile) {
        if (!skillBody || !textOf(event).includes(skillBody)) return 'invocation-unproven';
        onSkill();
      }
      call.state = 'complete';
      pending.delete(id);
    } else if (type !== 'tool_execution_update' || call.state !== 'running') return 'unexpected-tool';
  }
  const reads = () => [...calls.values()].filter(call => call.state === 'complete').map(call => call.file);
  return { expect, accept, pending, reads };
}

// Classify only explicit error fields. Never return host text, codes, URLs, reply content or tool output.
function errorCategory(error) {
  const text = [error, error?.code, error?.errorMessage, error?.message]
    .filter(value => typeof value === 'string').map(value => value.slice(0, 2048)).join(' ');
  const status = error?.status ?? error?.statusCode ?? /(?:^|\bHTTP(?: error)? |\bstatus[: ]+)([45]\d\d)\b/i.exec(text)?.[1];
  const http = typeof status === 'number' || typeof status === 'string' ? Number(status) : null;
  if (/insufficient_quota|usage[ _]limit|quota[ _]exceeded|billing limit/i.test(text)) return 'quota';
  if (http === 401 || /unauthorized|authentication failed|invalid_api_key|token[ _](?:has )?expired|refresh token/i.test(text)) {
    return 'authentication';
  }
  if (http === 403 || /forbidden|access denied/i.test(text)) return 'access-denied';
  if (http === 429 || /rate[ _-]?limit|too many requests/i.test(text)) return 'rate-limit';
  if (http === 408 || http === 504 || /timed? ?out|ETIMEDOUT/i.test(text)) return 'timeout';
  if ((http >= 500 && http < 600) || /server_error|overloaded/i.test(text)) return 'server';
  if (/fetch failed|network error|ECONN(?:RESET|REFUSED)|ENOTFOUND|EAI_AGAIN|socket hang up/i.test(text)) return 'network';
  if ((http >= 400 && http < 500) || /invalid_request/i.test(text)) return 'request';
  return 'unknown';
}

// Pi's message_end and agent_end are two views of one stream, not two billing sources.
function monitorPi(run, requested, cap, skillBody, options = {}) {
  const { provider: selected = provider, skillPath: skillFile = skillPath, scope = legacy, recordReads = false } = options;
  if (run.requestedModel !== model) throw new Error('Unexpected Pi model');
  if (!piProviders.includes(selected)) throw new Error('Unexpected Pi provider');
  const pi = { messages: 0 };
  const evidence = { pi };
  const budget = messageBudget(cap, piKeys);
  const completed = new Map();
  const messages = [];
  let active = null;
  let started = false;
  let skillExpanded = false;
  let skillRead = false;
  let toolsConfirmed = false;
  let userSeen = false;
  let completedTokens = 0;
  let agentEndTokens = null;
  let settled = false;
  let last;
  let hostError;

  function failHost(source, error) {
    if (run.workflow === gateWorkflow) hostError = { source, category: errorCategory(error) };
    return 'host-error';
  }

  function proveSkill() {
    evidence.loaded = requested;
    evidence.invoked = requested;
  }
  const tools = reviewTools(skillBody, () => { skillRead = true; proveSkill(); }, skillFile, scope);

  function snapshot(usage) {
    // Pi may publish a complete set of zero counters until the response ends.
    if (normalizeUsage('pi', { usage }).total === null) return 'usage-crosscheck-failed';
    return budget.update(active.key, usage);
  }

  function complete(message, observe) {
    const id = messageId(message);
    if (!id) return 'missing-message-id';
    if (completed.has(id)) return isDeepStrictEqual(completed.get(id), message) && !active ? undefined : 'conflicting-result';
    if (!active || (active.responseId && active.responseId !== message.responseId)) return 'conflicting-result';
    const mismatch = checkModel(message, true, selected);
    if (mismatch) return mismatch;
    if (!['stop', 'toolUse'].includes(message.stopReason) || message.errorMessage) return failHost('assistant', message.errorMessage);
    const invalid = tools.expect(message);
    if (invalid) return invalid;
    if (!piTotals([message])) return 'usage-crosscheck-failed';
    evidence.model = model;
    observe('response');
    completed.set(id, message);
    messages.push(message);
    pi.messages = completed.size;
    last = message;
    const limit = budget.update(active.key, message.usage);
    active = null;
    if (limit) return limit;
    completedTokens += message.usage.totalTokens;
    // A final snapshot below the observed high-water mark must not fund another tool round.
    if (completedTokens !== budget.observed()) return 'counter-regression';
    if (message.stopReason === 'toolUse') return budget.beforeTool();
  }

  function accept(event, observe) {
    const { type, message } = event;
    if (type === 'auto_retry_start' || type === 'auto_retry_end' || event.willRetry) {
      observe('retry', event.attempt);
      return 'provider-retry';
    }
    if (type.startsWith('compaction_') || type.startsWith('summarization_retry')) return 'compaction';
    if (type === 'thinking_level_changed' && event.level !== 'high') return 'unexpected-effort';
    if (type === 'extension_error') return failHost('extension', event.error);
    if (type === 'error') return failHost('host', event.error ?? event);
    if (type === 'bash_execution_update' || message?.role === 'bashExecution') return 'unexpected-tool';
    if (settled || (agentEndTokens !== null && type !== 'agent_settled')) return 'multiple-turns';
    if (type === 'agent_start') {
      if (started) return 'multiple-turns';
      started = true;
    }
    if (type === 'message_start' && message.role === 'assistant') {
      if (!started || active || last?.stopReason === 'stop') return 'multiple-turns';
      if (tools.pending.size || !userSeen) return 'missing-result';
      if (!toolsConfirmed) return 'unexpected-tool';
      const mismatch = checkModel(message, false, selected);
      if (mismatch) return mismatch;
      // A responseId can appear only at completion. Keep one budget key throughout the response.
      active = { key: `turn:${completed.size}`, responseId: message.responseId };
      if (message.usage != null) return snapshot(message.usage);
    }
    if (type === 'message_update') {
      if (!active) return 'missing-message-id';
      const part = event.assistantMessageEvent;
      if (part?.type === 'error') return failHost('stream', part.error ?? part);
      if (part?.type === 'toolcall_start' && part.toolName !== 'review_read') return 'unexpected-tool';
      observe('response');
      return snapshot(event.usage);
    }
    if (type === 'message_end') {
      if (message.role === 'assistant') return complete(message, observe);
      messages.push(message);
      if (message.role === 'toolResult') return acceptTool(message, observe);
      if (!started || active || completed.size || userSeen) return 'multiple-turns';
      if (message.role === 'system') {
        if (toolsConfirmed || message.toolsAdded?.length !== 1 || message.toolsAdded[0].name !== 'review_read') return 'unexpected-tool';
        toolsConfirmed = true;
        evidence.childUsage = 'none';
      } else if (message.role === 'user') {
        userSeen = true;
        const text = textOf(message);
        if (skillBody && text.includes(skillFile) && text.includes(skillBody)) {
          skillExpanded = true;
          proveSkill();
        }
      } else return 'unexpected-child';
    }
    if (type.startsWith('tool_execution_')) return acceptTool(event, observe);
    if (type === 'turn_end') {
      if (event.toolResults.some(nested)) return 'unexpected-child';
      if (tools.pending.size || active || !last) return 'missing-result';
      if (!isDeepStrictEqual(last, message) || !isDeepStrictEqual(event.toolResults, messages.slice(messages.lastIndexOf(last) + 1))) {
        return 'conflicting-result';
      }
    }
    if (type === 'agent_end') {
      if (event.willRetry !== false || active || tools.pending.size || last?.stopReason !== 'stop') return 'missing-result';
      if (event.messages.some(m => m.role === 'toolResult' && nested(m))) return 'unexpected-child';
      const totals = piTotals(event.messages.filter(m => m.role === 'assistant'));
      if (!totals || !isDeepStrictEqual(event.messages, messages) || totals.totalTokens !== budget.observed()) {
        return 'usage-crosscheck-failed';
      }
      agentEndTokens = totals.totalTokens;
    }
    if (type === 'agent_settled') {
      if (event.aborted !== false) return failHost('settlement');
      if (agentEndTokens === null) return 'missing-result';
      pi.terminal = { usage: piTotals([...completed.values()]) };
      pi.reply = textOf(last) || null;
      settled = true;
    }
  }

  function acceptTool(event, observe) {
    const issue = tools.accept(event, observe);
    return issue === 'host-error' ? failHost('tool') : issue;
  }

  function finish(metrics) {
    if (!pi.messages && !metrics.issues.includes('effort-unproven')) metrics.issues.push('effort-unproven');
    metrics.calibration = {
      provider: selected, skillExpanded, skillRead,
      ...(run.skill ? { invokedSkill: skillExpanded || skillRead ? run.skill : null } : {}), observedEffort: pi.messages ? 'high' : null, agentEndTokens,
      agree: settled && agentEndTokens === metrics.usage.total && agentEndTokens === budget.observed(),
      observedMessageTokens: budget.observed(), nextTurnReserve: budget.reserve(),
      // Paths only, in request order. Calibration records keep their original shape.
      ...(recordReads ? { reads: tools.reads() } : {}),
      ...(hostError ? { hostError } : {}),
    };
  }
  return { evidence, accept, finish };
}

module.exports = { errorCategory, model, monitorPi, provider, skillPath };
