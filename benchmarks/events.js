const { isDeepStrictEqual } = require('node:util');
const { claudeKeys, normalizeUsage } = require('./usage');

function pluginProof(proof) {
  if (!proof || ![proof.commit, proof.hash, proof.version].every(value => typeof value === 'string')) return null;
  if (!/^[a-f0-9]{40}$/.test(proof.commit) || !/^[a-f0-9]{64}$/.test(proof.hash) ||
      !/^\d+\.\d+\.\d+$/.test(proof.version)) return null;
  return { commit: proof.commit, hash: proof.hash, version: proof.version };
}

function eventStream(run, requested, observe, onEvent) {
  const claude = run.host === 'claude';
  const pi = run.host === 'pi';
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const issues = new Set();
  const messages = new Map();
  const models = new Set();
  const results = new Map();
  let pending = '';
  let terminal;
  let reply;
  let sawChild = false;
  let turns = 0;
  let awaitingResult = false;

  function accept(event) {
    if (!event || typeof event.type !== 'string') throw new Error('Invalid event');
    if (onEvent?.(event) === false) return false;
    const { type, message, item } = event;
    if (type === 'error' || type === 'turn.failed') issues.add('host-error');
    // The Pi monitor owns the message lifecycle, including the budget key and final settlement.
    if (pi) return;
    if (claude && type === 'assistant') {
      if (message?.model) models.add(message.model);
      if (event.parent_tool_use_id || message?.content?.some(block => ['Agent', 'Task'].includes(block.name))) sawChild = true;
      if (message?.content?.some(block => block.type === 'tool_use' && ['Edit', 'Write', 'MultiEdit'].includes(block.name))) observe('edit');
      if (!message?.id) issues.add('missing-message-id');
      if (!messages.has(message?.id)) {
        messages.set(message?.id, true);
        awaitingResult = true;
        observe('response');
      }
    }
    if (claude && type === 'result') {
      if (event.is_error !== false || event.subtype !== 'success') issues.add('host-error');
      if (event.uuid && results.has(event.uuid)) {
        const previous = results.get(event.uuid);
        if (previous.result !== event.result || !isDeepStrictEqual(previous.modelUsage, event.modelUsage) ||
            !isDeepStrictEqual(previous.usage, event.usage)) issues.add('conflicting-result');
        return;
      }
      if (event.uuid) results.set(event.uuid, event);
      const previous = terminal?.modelUsage?.[run.requestedModel];
      const current = event.modelUsage?.[run.requestedModel];
      if (previous && claudeKeys.some(key => previous[key] > current?.[key])) issues.add('counter-regression');
      awaitingResult = false;
      for (const model of Object.keys(event.modelUsage ?? {})) models.add(model);
      terminal = event;
      reply = event.result;
    }
    if (!claude && type === 'turn.started' && ++turns > 1) issues.add('multiple-turns');
    if (!claude && item?.type === 'collab_tool_call') sawChild = true;
    if (!claude && item?.type === 'file_change') observe('edit');
    if (!claude && type === 'item.completed' && item?.type === 'agent_message') {
      if (!item.id) issues.add('missing-message-id');
      if (messages.has(item.id)) {
        if (messages.get(item.id) !== item.text) issues.add('conflicting-result');
        return;
      }
      messages.set(item.id, item.text);
      awaitingResult = true;
      observe('response');
      reply = item.text;
    }
    if (!claude && type === 'turn.completed') {
      if (terminal && !isDeepStrictEqual(terminal.usage, event.usage)) issues.add('conflicting-result');
      awaitingResult = false;
      terminal = event;
    }
  }

  function write(chunk) {
    pending += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    const lines = pending.split('\n');
    pending = lines.pop();
    for (const line of lines) {
      if (line.trim() && accept(JSON.parse(line)) === false) {
        pending = '';
        return;
      }
    }
    if (pending.length > 1024 * 1024) throw new Error('Oversized event');
  }

  function finish(evidence = {}) {
    try {
      pending += decoder.decode();
      if (pending.trim()) accept(JSON.parse(pending));
    } catch {
      issues.add('malformed-stream');
    }
    if (pi) {
      terminal = evidence.pi?.terminal;
      reply = evidence.pi?.reply;
    }
    if (!terminal || awaitingResult) issues.add('missing-result');
    if (evidence.model) models.add(evidence.model);
    const observedModel = models.size === 1 ? [...models][0] : null;
    if (observedModel !== run.requestedModel) issues.add(models.size ? 'model-changed' : 'missing-model');
    const hostVersion = typeof evidence.hostVersion === 'string' && /^\d+\.\d+\.\d+(?:-synthetic)?$/.test(evidence.hostVersion)
      ? evidence.hostVersion : null;
    if (!hostVersion) issues.add('missing-host-version');
    const loaded = pluginProof(evidence.loaded);
    const invoked = pluginProof(evidence.invoked);
    if (!isDeepStrictEqual(loaded, requested)) issues.add('load-unproven');
    if (!isDeepStrictEqual(invoked, requested)) issues.add('invocation-unproven');
    const childUsage = ['none', 'included', 'partial'].includes(evidence.childUsage) ? evidence.childUsage : null;
    if (childUsage !== 'included' && (childUsage !== 'none' || sawChild)) issues.add('child-usage-unknown');
    if (claude && typeof evidence.resumed !== 'boolean') issues.add('unknown-history');
    const usage = normalizeUsage(run.host, terminal, run.requestedModel, evidence);
    if (usage.total === null) issues.add('incomplete-usage');
    const metrics = {
      hostVersion, observedModel: typeof observedModel === 'string' && /^[\w.-]{1,80}$/.test(observedModel) ? observedModel : null,
      requestedPlugin: requested, loaded, invoked, childUsage, messages: pi ? evidence.pi?.messages ?? 0 : messages.size,
      usage, issues: [...issues], estimatedCost: null,
    };
    return { metrics, reply: typeof reply === 'string' ? reply : null };
  }
  return { write, finish };
}

module.exports = { eventStream };
