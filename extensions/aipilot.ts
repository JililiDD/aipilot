import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getSupportedThinkingLevels, StringEnum } from '@earendil-works/pi-ai';
import { CONFIG_DIR_NAME, getAgentDir, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { describeMode, levels, modeOf, modes, stages, type Config } from '../skills/workflow-orchestrator/scripts/agent-config.mjs';
import { learn, loadHabits, minimumNewMessages, readHabits, readJudgeHabits } from '../skills/workflow-orchestrator/scripts/habits.mjs';
import { editConfig, loadConfig, quickConfig } from './lib/config.ts';
import { askModel, habitActions, piSessionRoots, runHabitsCommand } from './lib/habits.ts';
import { configureJudge, isJudgeTask, modelName, requireModel, route, type StageState } from './lib/routing.ts';

const skillsRoot = fileURLToPath(new URL('../skills/', import.meta.url));

function configPaths(ctx: ExtensionContext) {
  return {
    global: join(getAgentDir(), 'aipilot.json'),
    project: ctx.isProjectTrusted() ? join(ctx.cwd, CONFIG_DIR_NAME, 'aipilot.json') : undefined,
  };
}

// Learning checks for new messages at the first prompt of a session and then at this interval.
const promptsPerCheck = 20;

function isAuto(ctx: ExtensionContext) {
  return ctx.model?.provider === 'aipilot' && ctx.model.id === 'auto';
}

export default function aipilot(pi: ExtensionAPI) {
  pi.on('resources_discover', () => ({
    promptPaths: [fileURLToPath(new URL('../commands/aipilot.md', import.meta.url))],
  }));

  if (typeof pi.registerVirtualModel !== 'function') return;

  // An edit to a project file during a run must not redirect the next request to another provider.
  let routingConfig: Config | undefined;
  function getConfig(ctx: ExtensionContext) {
    return routingConfig ??= loadConfig(configPaths(ctx));
  }

  pi.registerCommand('aipilot-config', {
    description: 'Choose manual, simple or advanced model routing, or show status',
    getArgumentCompletions(prefix) {
      return [
        ...modes.map(value => ({ value, label: describeMode(value) })),
        { value: 'status', label: 'status' },
      ].filter(({ value }) => value.startsWith(prefix));
    },
    async handler(args, ctx) {
      if (!ctx.hasUI) throw new Error('/aipilot-config requires interactive Pi.');
      await ctx.waitForIdle();
      try {
        const paths = configPaths(ctx);
        const result = args.trim() ? quickConfig(ctx, paths, args.trim()) : await editConfig(ctx, paths, getSupportedThinkingLevels);
        if (!result) return;
        routingConfig = undefined;
        const config = loadConfig(paths);
        const mode = modeOf(config);
        if (mode === 'manual' && isAuto(ctx)) {
          ctx.ui.notify('AIPilot · manual active. Use /model to leave aipilot/auto and choose a Pi model.', 'info');
          return;
        }
        if (!result.activate) return;
        if (mode === 'simple') {
          if (config.default) {
            const main = requireModel(ctx, config.default.model);
            if (!await pi.setModel(main)) throw new Error(`Could not select ${config.default.model}.`);
            if (config.default.thinking) pi.setThinkingLevel(config.default.thinking);
          }
        } else if (mode === 'advanced') {
          const auto = ctx.modelRegistry.find('aipilot', 'auto');
          if (!auto || !await pi.setModel(auto)) throw new Error('Could not select aipilot/auto.');
        }
        ctx.ui.notify(`AIPilot · ${mode} active`, 'info');
      } catch (error) {
        ctx.ui.notify(error instanceof Error ? error.message : String(error), 'error');
      }
    },
  });

  pi.registerVirtualModel<StageState>({
    provider: 'aipilot', id: 'auto', name: 'AIPilot · Stage routing', thinkingLevels: [...levels],
    route(request, ctx) {
      return route(request, ctx, getConfig(ctx), skillsRoot);
    },
  });

  pi.registerTool({
    name: 'aipilot_stage', label: 'AIPilot stage',
    description: 'Enter an authorized AIPilot stage. Call alone before doing stage work. This does not grant approval.',
    promptGuidelines: ['Use aipilot_stage alone at each authorized AIPilot handoff, not for reading references or assigning judges.'],
    parameters: Type.Object({ stage: StringEnum(stages), workItem: Type.Optional(Type.String({ maxLength: 256 })) }),
    exposure: 'model-only',
    async execute(_id, { stage, workItem }, _signal, _update, ctx) {
      if (!isAuto(ctx)) throw new Error('Select aipilot/auto to route stages.');
      const details = { stage, workItem };
      return { content: [{ type: 'text', text: `Entering ${stage}. Follow its skill and all existing gates.` }], details };
    },
  });

  // Pi keeps tool changes across turns. Restore only a tool we hid, never one excluded by --tools.
  let stageToolHidden = false;
  function updateTool(ctx: ExtensionContext) {
    const tools = pi.getActiveTools();
    const active = tools.includes('aipilot_stage');
    if (isAuto(ctx)) {
      if (stageToolHidden && !active) pi.setActiveTools([...tools, 'aipilot_stage']);
      stageToolHidden = false;
    } else if (active) {
      pi.setActiveTools(tools.filter(tool => tool !== 'aipilot_stage'));
      stageToolHidden = true;
    }
  }
  pi.on('session_start', (_event, ctx) => updateTool(ctx));
  pi.on('model_select', (_event, ctx) => updateTool(ctx));

  pi.on('tool_call', (event, ctx) => {
    if (event.toolName !== 'subagent') return;
    if (isAuto(ctx)) configureJudge(event.input, ctx, getConfig(ctx));
    // A foreground judge does not load this extension, so it would report code that follows a habit.
    const habits = isJudgeTask(event.input) ? readJudgeHabits() : undefined;
    if (habits) event.input.task += `\n\n${habits}`;
  });

  function learningModel(ctx: ExtensionContext) {
    const config = getConfig(ctx);
    const preferred = modeOf(config) === 'manual' ? undefined : config.default?.model;
    if (preferred) return requireModel(ctx, preferred);
    if (!ctx.model || isAuto(ctx)) throw new Error('Choose a model first.');
    return ctx.model;
  }

  async function learnHabits(ctx: ExtensionContext, options: { minimum?: number; recent?: number }) {
    const isRequested = !options.minimum;
    if (isRequested) {
      const model = modelName(learningModel(ctx));
      ctx.ui.notify(`AIPilot is learning from your past messages with ${model}. You can keep working.`, 'info');
    }
    const roots = piSessionRoots(ctx.sessionManager.getSessionDir());
    const changes = await learn(roots, askModel(ctx, () => learningModel(ctx)), options);
    if (!changes) {
      if (isRequested) ctx.ui.notify('Another session is already learning.', 'info');
    } else if (changes.length || isRequested) {
      const count = (...actions: string[]) => changes.filter(({ action }) => actions.includes(action)).length;
      ctx.ui.notify(`AIPilot habits: ${count('add', 'update')} learned or updated, ${count('delete')} deleted. See /aipilot-habits.`, 'info');
    }
  }

  let prompts = 0;
  pi.on('before_agent_start', (event, ctx) => {
    const habits = readHabits();
    if (habits) event.systemPromptOptions.sections.personal_habits = habits;
    // Sub-agents and scripts have no UI. Their prompts do not come from the user.
    if (!ctx.hasUI || event.messageType !== 'user' || prompts++ % promptsPerCheck) return;
    void (async () => {
      if (loadHabits().mode === 'auto') await learnHabits(ctx, { minimum: minimumNewMessages });
    })().catch(() => {}); // The next check tries again, and /aipilot-habits shows the error.
  });

  pi.registerCommand('aipilot-habits', {
    description: 'Review personal habits, learn from recent messages, or choose auto, manual or off',
    getArgumentCompletions(prefix) {
      return habitActions.filter(value => value.startsWith(prefix)).map(value => ({ value, label: value }));
    },
    async handler(args, ctx) {
      if (!ctx.hasUI) throw new Error('/aipilot-habits requires interactive Pi.');
      const report = (error: unknown) => ctx.ui.notify(error instanceof Error ? error.message : String(error), 'error');
      try {
        // Learning can take minutes. The command returns, so the user can keep working.
        await runHabitsCommand(ctx, args, recent => { void learnHabits(ctx, { recent }).catch(report); });
      } catch (error) {
        report(error);
      }
    },
  });
}
