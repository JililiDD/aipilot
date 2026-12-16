import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getSupportedThinkingLevels, StringEnum } from '@earendil-works/pi-ai';
import { CONFIG_DIR_NAME, getAgentDir, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { levels, modeOf, stages, type Config } from '../skills/workflow-orchestrator/scripts/agent-config.mjs';
import { editConfig, loadConfig, quickConfig } from './lib/config.ts';
import { configureJudge, requireModel, route, type StageState } from './lib/routing.ts';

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
    description: 'Choose a main agent or per-stage models (simple, advanced, status)',
    getArgumentCompletions(prefix) {
      return ['simple', 'advanced', 'status'].filter(value => value.startsWith(prefix)).map(value => ({ value, label: value }));
    },
    async handler(args, ctx) {
      if (!ctx.hasUI) throw new Error('/aipilot-config requires interactive Pi.');
      await ctx.waitForIdle();
      try {
        const paths = configPaths(ctx);
        const result = args.trim() ? quickConfig(ctx, paths, args.trim()) : await editConfig(ctx, paths, getSupportedThinkingLevels);
        if (!result) return;
        routingConfig = undefined;
        if (!result.activate) return;
        const config = getConfig(ctx);
        const mode = modeOf(config);
        if (mode === 'simple') {
          if (config.default) {
            const main = requireModel(ctx, config.default.model);
            if (!await pi.setModel(main)) throw new Error(`Could not select ${config.default.model}.`);
            if (config.default.thinking) pi.setThinkingLevel(config.default.thinking);
          }
        } else {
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
    if (isAuto(ctx) && event.toolName === 'subagent') {
      configureJudge(event.input, ctx, getConfig(ctx));
    }
  });
}
