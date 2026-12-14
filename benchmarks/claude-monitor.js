const { isDeepStrictEqual } = require('node:util');
const { messageBudget } = require('./budget');

const skill = 'aipilot:code-reviewer';
const allowed = ['Read', 'Glob', 'Grep', 'Skill'];
const integer = n => Number.isSafeInteger(n) && n >= 0 ? n : null;

// Never persist or render a provider's free-form error text.
function claudeError(value) {
  return ['authentication_failed', 'rate_limit', 'invalid_request', 'billing_error', 'server_error', 'overloaded', 'unknown', 'other']
    .includes(value) ? value : 'unknown';
}

function retryStatus(value) {
  return Number.isInteger(value) && value >= 400 && value <= 599 ? value : null;
}

function counters(usage) {
  return {
    inputTokens: integer(usage?.input_tokens), outputTokens: integer(usage?.output_tokens),
    cacheReadInputTokens: integer(usage?.cache_read_input_tokens),
    cacheCreationInputTokens: integer(usage?.cache_creation_input_tokens),
  };
}

// Trust host events, not model text. Only the pinned snapshot is mounted at /plugin.
function monitorClaude(run, requested, cap, scope) {
  const tools = scope ? ['Read', 'Skill'] : allowed;
  const expectedSkill = run.skill ?? skill;
  const evidence = { resumed: false };
  const calls = new Map();
  const budget = messageBudget(cap, ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens']);
  let streamingId = null;
  let terminalUsage = null;
  let terminal = null;
  let turns = null;
  let denied = null;
  let pluginListed = false;
  let skillListed = false;
  let skillReturned = false;
  let apiError = null;
  let retry = null;
  let observedEffort = null;

  function accept(event, observe) {
    if (event.parent_tool_use_id) return 'unexpected-child';
    if (terminal && event.type === 'result') return isDeepStrictEqual(terminal, event) ? undefined : 'conflicting-result';
    if (terminal && ['assistant', 'user', 'stream_event'].includes(event.type)) return 'multiple-turns';
    if (event.type === 'system' && event.subtype === 'init') {
      evidence.hostVersion = event.claude_code_version;
      evidence.model = event.model;
      if (event.model && event.model !== run.requestedModel) return 'unexpected-model';
      if (event.effort != null && event.effort !== 'high') return 'unexpected-effort';
      if (event.effort === 'high') observedEffort = 'high';
      const plugins = event.plugins?.filter(plugin => plugin.name === 'aipilot') ?? [];
      pluginListed = plugins.length === 1;
      skillListed = event.skills?.includes(expectedSkill) === true;
      if (pluginListed && plugins[0].path === '/plugin' && (!plugins[0].version || plugins[0].version === requested.version)) {
        evidence.loaded = requested;
      }
      if (Array.isArray(event.tools)) {
        if (event.tools.some(name => !tools.includes(name))) return 'unexpected-tool';
        evidence.childUsage = 'none';
      }
    }
    if (event.type === 'system' && ['api_retry', 'retry'].includes(event.subtype)) {
      retry = { status: retryStatus(event.error_status), category: claudeError(event.error) };
      observe('retry', event.attempt);
      return 'provider-retry';
    }
    if (event.type === 'stream_event') {
      const part = event.event;
      if (part.type === 'message_start') {
        streamingId = part.message?.id;
        if (part.message?.model && part.message.model !== run.requestedModel) return 'unexpected-model';
        return budget.update(streamingId, part.message?.usage);
      }
      if (part.type === 'message_delta') {
        const limit = budget.update(streamingId, part.usage, true);
        if (limit) return limit;
        if (part.delta?.stop_reason === 'tool_use') return budget.beforeTool();
      }
      if (part.type === 'content_block_start' && part.content_block?.type === 'tool_use') {
        if (!tools.includes(part.content_block.name)) return 'unexpected-tool';
        return budget.beforeTool();
      }
      if (part.type === 'message_stop') streamingId = null;
    }
    if (event.type === 'assistant') {
      const { message } = event;
      if (event.error) {
        apiError = claudeError(event.error);
        return 'api-error';
      }
      if (message.model && message.model !== run.requestedModel) return 'unexpected-model';
      const limit = budget.update(message.id, message.usage);
      if (limit) return limit;
      for (const block of message.content ?? []) {
        if (block.type !== 'tool_use') continue;
        if (!tools.includes(block.name) || (block.name === 'Skill' && block.input?.skill !== expectedSkill)) return 'unexpected-tool';
        if (scope && block.name === 'Read' && !scope.includes(block.input?.file_path)) return 'unexpected-tool';
        const reserve = budget.beforeTool();
        if (reserve) return reserve;
        if (!block.id || calls.has(block.id)) continue;
        calls.set(block.id, block.name);
        observe('tool-start', block.id);
      }
    }
    if (event.type === 'user' && Array.isArray(event.message?.content)) {
      for (const block of event.message.content) {
        if (block.type !== 'tool_result' || !calls.has(block.tool_use_id)) continue;
        const name = calls.get(block.tool_use_id);
        calls.delete(block.tool_use_id);
        observe('tool-end', block.tool_use_id);
        if (name === 'Skill' && !block.is_error) {
          skillReturned = true;
          if (evidence.loaded) evidence.invoked = requested;
        }
      }
    }
    if (event.type === 'result') {
      terminal = event;
      turns = integer(event.num_turns);
      denied = Array.isArray(event.permission_denials) ? event.permission_denials.length : null;
      terminalUsage = counters(event.usage);
    }
  }

  function finish(metrics) {
    const agree = metrics.usage.total !== null && isDeepStrictEqual(terminalUsage, metrics.usage.raw);
    if (!agree) metrics.issues.push('usage-crosscheck-failed');
    if (agree && budget.observed() > metrics.usage.total) metrics.issues.push('budget-unknown');
    if (denied) metrics.issues.push('permission-denied');
    if (terminal && denied === null) metrics.issues.push('permissions-unknown');
    if (terminal && calls.size) metrics.issues.push('missing-result');
    metrics.calibration = {
      pluginListed, skillListed, skillReturned, observedEffort, turns, denied, apiError, ...(retry ? { retry } : {}),
      ...(run.skill ? { invokedSkill: skillReturned ? expectedSkill : null } : {}),
      terminalUsage, agree, observedMessageTokens: budget.observed(), nextTurnReserve: budget.reserve(),
    };
  }
  return { evidence, accept, finish };
}

module.exports = { allowed, skill, monitorClaude, claudeError, retryStatus };
