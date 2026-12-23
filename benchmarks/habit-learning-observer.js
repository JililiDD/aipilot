// Pi extension that only the habit-learning evaluation loads. It leaves the learner unchanged and watches its model
// calls: it pins model and effort, turns client retries off, and writes one record per call for the runner.
// The record holds the request body without headers or metadata, so no login data reaches it.
const fs = require('node:fs');

const textOf = message => typeof message?.content === 'string' ? message.content
  : (message?.content ?? []).filter(part => part.type === 'text').map(part => part.text).join('\n');

// A model with mid-conversation effort takes it from a trailing system entry of `messages`, and Pi then sends a fixed
// `output_config.effort: low` at the top level. `effort` is the effective one.
function body(payload) {
  const last = payload.messages?.at(-1);
  const inline = last?.role === 'system' ? last.output_config?.effort : undefined;
  return { model: payload.model, maxTokens: payload.max_tokens, thinking: payload.thinking ?? null,
    effort: inline ?? payload.output_config?.effort ?? null, topLevelEffort: payload.output_config?.effort ?? null,
    system: payload.system ?? null, messages: payload.messages, tools: payload.tools?.length ?? 0 };
}

function watch(registry, { model: expected, effort, maxCalls }, write) {
  const original = registry.streamSimple.bind(registry);
  let count = 0;
  registry.streamSimple = (model, context, options = {}) => {
    const began = Date.now();
    const record = { call: ++count, requested: `${model.provider}/${model.id}`, productEffort: options.reasoning ?? null,
      prompt: context.messages.map(textOf).join('\n'), payload: null, wire: [], issue: null };
    const refuse = issue => {
      record.issue = issue;
      throw new Error(`habit evaluation: ${issue}`);
    };
    if (record.requested !== expected || count > maxCalls) {
      record.issue = record.requested === expected ? 'call-limit' : 'unexpected-model';
      write(record);
      throw new Error(`habit evaluation: ${record.issue}`);
    }
    const stream = original(model, context, {
      ...options, reasoning: effort, maxRetries: 0,
      async onPayload(payload, target) {
        const next = (await options.onPayload?.(payload, target)) ?? payload;
        record.payload = body(next);
        if (record.payload.model !== model.id) refuse('unexpected-model');
        if (record.payload.effort !== effort) refuse('unexpected-effort');
        return next;
      },
      async fetch(url, init) {
        const attempt = { request: typeof init?.body === 'string' ? body(JSON.parse(init.body)) : null, status: null };
        record.wire.push(attempt);
        const response = await (options.fetch ?? fetch)(url, init);
        attempt.status = response.status;
        return response;
      },
    });
    // Registered before the learner waits for the reply, so the record is on disk when the learner goes on.
    stream.result().then(reply => write({ ...record, provider: reply.provider, model: reply.model,
      responseModel: reply.responseModel ?? null, stopReason: reply.stopReason, errorMessage: reply.errorMessage ?? null,
      reply: textOf(reply), usage: reply.usage ?? null, ms: Date.now() - began }));
    return stream;
  };
}

module.exports = function habitLearningObserver(pi) {
  const { HABIT_EVAL_MODEL: model, HABIT_EVAL_EFFORT: effort, HABIT_EVAL_LOG: log, HABIT_EVAL_MAX_CALLS: maxCalls } = process.env;
  let watching = false;
  pi.on('session_start', (_event, ctx) => {
    if (watching) return;
    watching = true;
    watch(ctx.modelRegistry, { model, effort, maxCalls: Number(maxCalls) },
      record => fs.appendFileSync(log, `${JSON.stringify(record)}\n`));
  });
};
module.exports.watch = watch;
