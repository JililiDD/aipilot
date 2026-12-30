import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getSupportedThinkingLevels, StringEnum } from '@earendil-works/pi-ai';
import { CONFIG_DIR_NAME, getAgentDir, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { describeMode, levels, modeOf, modes, stages, type Config } from '../skills/workflow-orchestrator/scripts/agent-config.mjs';
import { describeDifference, describeSkipped, learn, loadHabits, readHabits, readJudgeHabits, settingsOf, type Ask } from '../skills/workflow-orchestrator/scripts/habits.mjs';
import { editConfig, loadConfig, quickConfig } from './lib/config.ts';
import { askModel, openHabitsMenu, piSessionRoots } from './lib/habits.ts';
import { configureJudge, isJudgeTask, modelName, requireModel, route, type StageState } from './lib/routing.ts';

const skillsRoot = fileURLToPath(new URL('../skills/', import.meta.url));

function configPaths(ctx: ExtensionContext) {
  return {
    global: join(getAgentDir(), 'aipilot.json'),
    project: ctx.isProjectTrusted() ? join(ctx.cwd, CONFIG_DIR_NAME, 'aipilot.json') : undefined,
  };
}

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

  /**
   * The user can replace the session while learning runs. Pi then aborts the model call, and the batch stays unread.
   * `ctx` throws after that, so read everything from it first.
   */
  async function learnHabits(ctx: ExtensionContext, options: { minimum?: number; recent?: number }) {
    const { ui } = ctx;
    const notify = (message: string, type: 'info' | 'error' = 'info') => {
      try {
        ui.notify(message, type);
      } catch {
        // The session is gone. /aipilot-habits shows the result.
      }
    };
    const isRequested = !options.minimum;
    try {
      let ask: Ask;
      try {
        const model = learningModel(ctx);
        ask = askModel(ctx, model);
        if (isRequested) notify(`AIPilot is learning from your past messages with ${modelName(model)}. Keep working in this session. If you replace or close it, learning stops, and the next run continues.`);
      } catch (error) {
        ask = () => Promise.reject(error); // `learn` records it only if there is something to learn.
      }
      const roots = piSessionRoots(ctx.sessionManager.getSessionDir());
      const before = loadHabits();
      const changes = await learn(roots, ask, options);
      if (!changes) {
        if (isRequested) notify('Another session is already learning.');
      } else if (changes.length || isRequested) {
        const after = loadHabits();
        const skipped = describeSkipped(after);
        notify([`AIPilot habits:\n${describeDifference(before, after)}`, skipped && `Note: ${skipped}.`].filter(Boolean).join('\n'));
      }
    } catch (error) {
      // A failed check stays quiet. The next one tries again, and /aipilot-habits shows the error.
      if (isRequested) notify(error instanceof Error ? error.message : String(error), 'error');
    }
  }

  /** The number of new messages that automatic learning waits for, or nothing when it is not on. */
  function automaticMinimum() {
    try {
      const store = loadHabits();
      return store.mode === 'auto' ? settingsOf(store).minimumNew : undefined;
    } catch {
      return undefined; // /aipilot-habits reports an unreadable file.
    }
  }

  let prompts = 0;
  pi.on('before_agent_start', (event, ctx) => {
    const habits = readHabits();
    if (habits) event.systemPromptOptions.sections.personal_habits = habits;
    // Sub-agents and scripts have no UI. Their prompts do not come from the user.
    if (!ctx.hasUI || event.messageType !== 'user') return;
    // Learning checks for new messages at the first prompt of a session and then at this interval.
    const minimum = automaticMinimum();
    if (prompts++ % (minimum ?? 1) === 0 && minimum) void learnHabits(ctx, { minimum });
  });

  pi.registerCommand('aipilot-habits', {
    description: 'View, delete or restore personal habits, learn from recent messages, or change the settings',
    async handler(_args, ctx) {
      if (!ctx.hasUI) throw new Error('/aipilot-habits requires interactive Pi.');
      try {
        // Learning can take minutes. The command returns, so the user can keep working.
        await openHabitsMenu(ctx, recent => { void learnHabits(ctx, { recent }); });
      } catch (error) {
        ctx.ui.notify(error instanceof Error ? error.message : String(error), 'error');
      }
    },
  });
}
