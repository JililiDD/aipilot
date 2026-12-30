import { resolve } from 'node:path';
import type { ExtensionContext, ModelRouteRequest } from '@earendil-works/pi-coding-agent';

import { judges, modeOf, resolveAssignment, stages, type Config, type Stage } from '../../skills/workflow-orchestrator/scripts/agent-config.mjs';
export type StageState = { stage: Stage; workItem?: string; explicit: boolean };

export function modelName(model: { provider: string; id: string }) {
  return `${model.provider}/${model.id}`;
}

export function availableModels(ctx: ExtensionContext) {
  const preferred = new Set(ctx.scopedModels.map(({ model }) => modelName(model)));
  return ctx.modelRegistry.getAvailable()
    .filter(model => model.api !== 'pi-virtual')
    .sort((a, b) => Number(preferred.has(modelName(b))) - Number(preferred.has(modelName(a))));
}

export function requireModel(ctx: ExtensionContext, name: string) {
  const model = ctx.modelRegistry.getAvailable().find(candidate => modelName(candidate) === name);
  if (!model || model.api === 'pi-virtual') {
    throw new Error(`AIPilot: ${name} is unavailable. Check /login or change /aipilot-config.`);
  }
  return model;
}

// Only consider successful calls in the latest batch. A prior turn may belong to another branch or model.
function detectHandoff(request: ModelRouteRequest<StageState>, cwd: string, skillsRoot: string) {
  const results = new Set<string>();
  const reads = new Set<Stage>();
  for (let i = request.messages.length - 1; i >= 0; i--) {
    const message = request.messages[i];
    if (message.role === 'toolResult' && !message.isError) results.add(message.toolCallId);
    if (message.role !== 'assistant') continue;
    for (const call of message.content) {
      if (call.type !== 'toolCall' || !results.has(call.id)) continue;
      const args = call.arguments;
      if (call.name === 'aipilot_stage') {
        const stage = stages.find(name => name === args.stage);
        if (stage) return { stage, explicit: true, workItem: typeof args.workItem === 'string' ? args.workItem : undefined };
      }
      if (call.name === 'read' && !request.state?.explicit && typeof args.path === 'string') {
        const path = resolve(cwd, args.path.replace(/^@/, ''));
        const stage = stages.find(name => path === resolve(skillsRoot, name, 'SKILL.md'));
        if (stage) reads.add(stage);
      }
    }
    break;
  }
  // A prefetch of several skills does not identify the next stage.
  if (reads.size === 1) return { stage: [...reads][0], explicit: false };
  return request.state;
}

export function route(request: ModelRouteRequest<StageState>, ctx: ExtensionContext, config: Config, skillsRoot: string) {
  if (modeOf(config) === 'manual') throw new Error('AIPilot is in Manual mode. Use /model to select a Pi model.');
  if (request.reason === 'retry' && request.failed) {
    return { model: request.failed.model, thinkingLevel: request.failed.thinkingLevel ?? request.thinkingLevel };
  }
  const state = request.reason === 'direct' ? undefined : detectHandoff(request, ctx.cwd, skillsRoot);
  const stage = state?.stage ?? 'workflow-orchestrator';
  const assignment = resolveAssignment(config, request.reason === 'direct' ? 'default' : stage);
  if (!assignment || !config.default) throw new Error('Set a default model in /aipilot-config before using aipilot/auto.');
  return {
    model: requireModel(ctx, assignment.model),
    thinkingLevel: assignment.thinking ?? request.thinkingLevel,
    state,
  };
}

export function isJudgeTask(input: Record<string, unknown>): input is { task: string } {
  const { task } = input;
  return typeof task === 'string' && judges.some(name => task.startsWith(`[aipilot:${name}]`));
}

export function configureJudge(input: Record<string, unknown>, ctx: ExtensionContext, config: Config) {
  if (input.agent !== 'reviewer' || input.action || input.workflow || typeof input.task !== 'string') return;
  const task = input.task;
  const judge = judges.find(name => task.startsWith(`[aipilot:${name}]`));
  if (!judge || modeOf(config) === 'manual') return;
  const assignment = resolveAssignment(config, judge);
  if (!assignment) throw new Error('Set a default model in /aipilot-config.');
  requireModel(ctx, assignment.model);
  input.model = assignment.thinking ? `${assignment.model}:${assignment.thinking}` : assignment.model;
  input.async = false;
  const options = input.options && typeof input.options === 'object' ? { ...input.options } : {};
  delete options.context;
  input.context = 'fresh';
  if (Object.keys(options).length > 0) input.options = options;
  else delete input.options;
}
