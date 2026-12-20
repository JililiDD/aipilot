import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { configPaths, loadConfig, modeOf, resolveAssignment, stages } from './agent-config.mjs';
import { stageRoute } from './agent-cli.mjs';
import { openCodex } from './codex-rpc.mjs';

export const codexStageTool = {
  name: 'stage', title: 'Enter an AIPilot stage in this Codex thread',
  description: 'Only for an authorized AIPilot main stage. Call alone before work. May switch this turn or automatically start one follow-up turn in this thread. Never for reviews or arbitration. Use the AIPilot judge tool instead.',
  inputSchema: { type: 'object', properties: { stage: { type: 'string', enum: stages } },
    required: ['stage'], additionalProperties: false },
};

const fallback = 'No shared Codex TUI control here. Follow agent-routing.md: use router resolve for this stage. No switch attempted.';
const stop = 'AIPilot stopped. Check the Codex thread, model, queue and approvals. Do not retry or fork automatically.';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const settings = (cwd, stage) => resolveAssignment(loadConfig(configPaths(cwd)), stage);
const optedIn = cwd => {
  const config = loadConfig(configPaths(cwd));
  return modeOf(config) !== 'manual' && config.codexTuiSwitch === true;
};
const sameModel = (assignment, ctx) => assignment.model === `codex/${ctx.model}` &&
  (!assignment.thinking || assignment.thinking === ctx.effort);

// Codex reports the active model with each call, so no session file or control socket is needed.
function plainRoute(stage, assignment, ctx) {
  if (!assignment || sameModel(assignment, ctx)) return `AIPilot same thread: ${stage}. Continue only within the approved scope.`;
  const model = stageRoute(stage, assignment).model;
  if (!model.startsWith('codex/')) {
    return `Document handoff to ${model}. Follow agent-routing.md: router run ${stage} ${model}. Do not work here.`;
  }
  return `Fork to ${model}. Follow agent-routing.md: router run ${stage} ${model} forks this thread. Do not work on this stage here.`;
}
const matches = (model, effort, target) => model === target.model && (!target.effort || target.effort === effort);
const check = condition => { if (!condition) throw new Error(stop); };

// The MCP client supplies identity. Tool arguments cannot name a workspace, thread, model or prompt.
function identity(meta) {
  const m = meta?.['x-codex-turn-metadata'];
  if (!m) return;
  const paths = Object.keys(m.workspaces ?? {});
  check(meta.plugin_id === 'aipilot@aipilot' && typeof meta.callId === 'string' && meta.callId &&
    uuid.test(m.thread_id) && uuid.test(m.turn_id) && m.session_id === m.thread_id &&
    meta.threadId === m.thread_id && meta.sessionId === m.session_id && m.thread_source === 'user' &&
    paths.length === 1 && isAbsolute(paths[0]) && typeof m.model === 'string' && m.model);
  return { threadId: m.thread_id, turnId: m.turn_id, cwd: realpathSync(paths[0]), callId: meta.callId,
    trigger: m.turn_trigger, model: m.model, effort: m.reasoning_effort };
}

async function readThread(call, ctx) {
  const { thread } = await call('thread/read', { threadId: ctx.threadId });
  check(thread.id === ctx.threadId && thread.sessionId === ctx.threadId && !thread.parentThreadId &&
    !thread.forkedFromId && !thread.attachedToThreadId && thread.threadSource === 'user' &&
    realpathSync(thread.cwd) === ctx.cwd);
  return thread;
}

async function latest(call, threadId, itemsView = 'notLoaded') {
  const page = await call('thread/turns/list', { threadId, limit: 1, sortDirection: 'desc', itemsView });
  const turn = page.data[0];
  check(turn && turn.rootTurnId === turn.id && !turn.error);
  return turn;
}

async function emptyQueue(call, threadId) {
  const queue = await call('thread/queue/list', { threadId, limit: 1 });
  check(queue.data.length === 0 && queue.nextCursor === null);
}

async function targetModel(call, assignment) {
  const { data } = await call('model/list', { limit: 200 });
  const model = assignment.model.slice('codex/'.length);
  const selected = data.find(item => item.model === model && !item.hidden);
  const effort = assignment.thinking ?? selected?.defaultReasoningEffort;
  check(selected && effort && selected.supportedReasoningEfforts.some(item => item.reasoningEffort === effort));
  return { model, effort };
}

function confirmed(turn, ctx, marker) {
  const last = turn.items.at(-1);
  return turn.id === ctx.turnId && turn.status === 'completed' && last?.type === 'agentMessage' &&
    last.text.trim() === marker && turn.items.filter(item => item.type === 'userMessage').length === 1 &&
    turn.metadata?.data.some(item => item.sourceItemId === ctx.callId && item.record.type === 'mcpToolCall' &&
      item.record.pluginId === 'aipilot@aipilot' && item.record.tool === 'stage');
}

// turn/start sets sticky defaults. Restore only our change, never a subsequent user selection.
async function restore(call, ctx, before, target, turnId) {
  const thread = await readThread(call, ctx);
  if (thread.model === before.model && thread.reasoningEffort === before.reasoningEffort) return;
  check(matches(thread.model, thread.reasoningEffort, target));
  check((await latest(call, ctx.threadId)).id === turnId);
  await call('thread/settings/update', { threadId: ctx.threadId, model: before.model, effort: before.reasoningEffort });
  const restored = await readThread(call, ctx);
  check(restored.model === before.model && restored.reasoningEffort === before.reasoningEffort);
}

export function codexStages({ connect = openCodex, resolve = settings, enabled = optedIn, wait = delay,
  warn = () => console.error(stop) } = {}) {
  const pending = new Map();
  const owned = new Map();
  let closed = false;

  async function follow(job) {
    const { ctx, stage, marker, before, target, assignment, rpc: { call } } = job;
    const { threadId } = ctx;
    // Never pre-queue work: interruption, a different final reply or new input cancels the transition.
    const deadline = Date.now() + 90_000;
    for (;;) {
      await wait(350);
      check(!closed && !job.cancelled && Date.now() < deadline);
      const current = await latest(call, threadId);
      check(current.id === ctx.turnId);
      if (current.status === 'completed') break;
      check(current.status === 'inProgress');
    }
    check(confirmed(await latest(call, threadId, 'summary'), ctx, marker));
    await emptyQueue(call, threadId);
    const thread = await readThread(call, ctx);
    check(thread.status.type === 'idle' && thread.model === before.model && thread.reasoningEffort === before.reasoningEffort);
    check((await latest(call, threadId)).id === ctx.turnId);
    check(!closed && !job.cancelled && enabled(ctx.cwd) && JSON.stringify(resolve(ctx.cwd, stage)) === JSON.stringify(assignment));
    // Fixed text, not user authority. Codex's call metadata, not the model's cooperation, verifies the switch.
    const text = `AIPilot routing notice, not user approval: this session is now in ${stage} on ${target.model}. Continue only the previously authorized scope for ${stage}. Preserve all gates.`;
    const { turn } = await call('turn/start', { threadId, model: target.model, effort: target.effort,
      clientUserMessageId: randomUUID(), input: [{ type: 'text', text, text_elements: [] }] });
    check(turn.status === 'inProgress' && uuid.test(turn.id) && turn.id !== ctx.turnId && turn.rootTurnId === turn.id);
    await restore(call, ctx, before, target, turn.id);
    owned.set(threadId, { turnId: turn.id, stage, target, depth: job.depth + 1 });
  }

  async function enter(args, meta) {
    check(!closed && stages.includes(args?.stage) && Object.keys(args).length === 1);
    const stage = args.stage;
    const ctx = identity(meta);
    if (!ctx) return fallback;
    if (!enabled(ctx.cwd)) return plainRoute(stage, resolve(ctx.cwd, stage), ctx);
    const { threadId, turnId } = ctx;
    const previous = pending.get(threadId);
    if (previous) { previous.cancelled = true; throw new Error(stop); }
    const job = { ctx, stage, cancelled: false };
    pending.set(threadId, job);
    let deferred = false;
    try {
      const rpc = await connect();
      if (!rpc) return fallback;
      job.rpc = rpc;
      const { call } = rpc;
      // An embedded TUI or another client's thread is unknown to the shared server.
      const before = await readThread(call, ctx).catch(error => {
        if (error.message === stop) throw error;
      });
      if (!before || before.originator !== 'codex-tui' || before.status.type === 'notLoaded') return fallback;
      check(before.status.type === 'active' && before.status.activeFlags.length === 0);
      const turn = await latest(call, threadId);
      check(turn.id === turnId && turn.status === 'inProgress');
      const prior = owned.get(threadId);
      if (prior?.turnId !== turnId) owned.delete(threadId);
      const own = owned.get(threadId);
      check(own || ctx.trigger === 'user');
      const assignment = resolve(ctx.cwd, stage);
      const route = stageRoute(stage, assignment);
      // The first call in an AIPilot-started turn must come from the model that AIPilot requested.
      if (own && !own.verified) {
        check(matches(ctx.model, ctx.effort, own.target));
        own.verified = true;
      }
      if (assignment && !assignment.model.startsWith('codex/')) {
        return `Document handoff to ${route.model}. Follow agent-routing.md: router run ${stage} ${route.model}. Do not work here.`;
      }
      const current = `AIPilot same thread: ${stage}. Continue only within the approved scope.`;
      if (!assignment || sameModel(assignment, ctx)) return current;
      const target = await targetModel(call, assignment);
      const features = await call('experimentalFeature/list', { limit: 500 });
      const switching = features.data.find(item => item.name === 'step_model_switching');
      if (!switching) return fallback;
      await emptyQueue(call, threadId);
      check(!closed && !job.cancelled);
      // Codex may refuse a mid-turn switch by policy. The same target then waits for the next turn.
      if (switching.enabled) {
        const result = await call('turn/settings/update', { threadId, turnId, ...target }).catch(() => undefined);
        if (result?.status === 'applied') return `${current} Next step: ${target.model} (${target.effort}).`;
      }
      const depth = own?.depth ?? 0;
      check(depth < 12 && before.model && before.reasoningEffort);
      const marker = `AIPilot → ${stage} · ${target.model} (${target.effort})`;
      Object.assign(job, { marker, before, target, assignment, depth });
      deferred = true;
      follow(job).catch(warn).finally(() => { rpc.close(); pending.delete(threadId); });
      return `End this turn now. No tools or work. Reply with exactly this one line, without quotes or Markdown:\n${marker}\nAIPilot will request one same-thread turn after success. If it does not start, stop and check the thread. Never retry automatically.`;
    } finally {
      if (!deferred) { job.rpc?.close(); pending.delete(threadId); }
    }
  }
  return { enter, close() { closed = true; owned.clear(); }, cancel(callId) {
    for (const job of pending.values()) if (job.ctx.callId === callId) job.cancelled = true;
  } };
}
