import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import {
  describe, describeMode, getAssignment, isMode, levels, loadConfig, merge, modeOf, modes, readConfig, roles,
  saveConfig, setAssignment, status, type Config, type Paths, type Role,
} from '../../skills/workflow-orchestrator/scripts/agent-config.mjs';
import { availableModels, modelName, requireModel } from './routing.ts';

export { loadConfig };
type Model = ReturnType<typeof availableModels>[number];

function useCurrentMain(ctx: ExtensionContext, config: Config, draft: Config) {
  if (config.default) return;
  if (modeOf(config) === 'simple' && ctx.model?.api !== 'pi-virtual') return;
  if (!ctx.model || ctx.model.api === 'pi-virtual') throw new Error('Choose a main model in /aipilot-config first.');
  draft.default = { model: modelName(ctx.model), thinking: ctx.thinkingLevel };
}

function save(ctx: ExtensionContext, paths: Paths, project: boolean, draft: Config) {
  const path = project ? paths.project : paths.global;
  if (!path) throw new Error('Run /trust before editing project settings.');
  const inherited = project ? readConfig(paths.global) : {};
  const effective = merge(inherited, draft);
  if (modeOf(effective) !== 'manual') {
    useCurrentMain(ctx, effective, draft);
    const main = draft.default ?? inherited.default;
    if (main) requireModel(ctx, main.model);
  }
  saveConfig(path, draft);
  ctx.ui.notify(`Saved ${path}`, 'info');
}

export function quickConfig(ctx: ExtensionContext, paths: Paths, args: string) {
  if (args === 'status') {
    const selected = ctx.model ? modelName(ctx.model) : 'none';
    ctx.ui.notify(`${status(loadConfig(paths))}\nPi selection: ${selected}`, 'info');
    return;
  }
  const [mode, scope, ...extra] = args.split(/\s+/);
  if (!isMode(mode) || (scope && scope !== '--global') || extra.length) {
    throw new Error('Use /aipilot-config [manual|simple|advanced|status] [--global].');
  }
  const project = !!paths.project && !scope;
  if (!project && !scope) throw new Error('Use --global or trust the project first.');
  const draft = readConfig(project && paths.project ? paths.project : paths.global);
  draft.mode = mode;
  save(ctx, paths, project, draft);
  return { activate: true };
}

export async function editConfig(
  ctx: ExtensionContext, paths: Paths, supportedLevels: (model: Model) => readonly (typeof levels[number])[],
) {
  const scopes = paths.project ? ['Project', 'Global'] : ['Global'];
  const scope = await ctx.ui.select('AIPilot · Save settings for', scopes);
  if (!scope) return;
  const project = scope === 'Project';
  const path = project ? paths.project : paths.global;
  if (!path) throw new Error('Run /trust before editing project settings.');
  const inherited = project ? readConfig(paths.global) : {};
  const draft = readConfig(path);
  const modeChoices = modes.map(describeMode);
  const reset = 'Remove override';
  const activate = 'Save and use';
  while (true) {
    const effective = merge(inherited, draft);
    const mode = modeOf(effective);
    const visible: readonly Role[] = mode === 'advanced' ? roles : mode === 'simple' ? ['default'] : [];
    const labels = visible.map(role => {
      const assignment = getAssignment(effective, role);
      const fromGlobal = assignment && !getAssignment(draft, role);
      const name = role === 'default' ? 'Main agent' : role;
      const value = !assignment && role !== 'default' ? 'Inherit main' : describe(assignment);
      return `${name}  →  ${value}${fromGlobal ? ' (global)' : ''}`;
    });
    const actions = ['Change mode', 'Save', activate];
    if (project && draft.mode !== 'inherit' && draft.mode) actions.push('Inherit global mode');
    const selected = await ctx.ui.select(`AIPilot · ${scope} · ${mode} · Esc discards changes`, [...labels, ...actions]);
    if (!selected) return;
    if (selected === 'Change mode') {
      const choice = await ctx.ui.select('AIPilot · Mode', modeChoices);
      const next = choice && modes[modeChoices.indexOf(choice)];
      if (next) draft.mode = next;
      continue;
    }
    if (selected === 'Inherit global mode') {
      draft.mode = 'inherit';
      continue;
    }
    if (selected === 'Save' || selected === activate) {
      save(ctx, paths, project, draft);
      return { activate: selected === activate };
    }
    const role = visible[labels.indexOf(selected)];
    if (!role) continue;
    const models = availableModels(ctx);
    const choices = models.map(modelName);
    if (getAssignment(draft, role)) choices.unshift(reset);
    if (!choices.length) {
      ctx.ui.notify('No available models. Sign in with /login first.', 'warning');
      continue;
    }
    const choice = await ctx.ui.select(`${role} · Available Pi models`, choices);
    if (choice === reset) {
      setAssignment(draft, role);
      continue;
    }
    const model = models.find(candidate => modelName(candidate) === choice);
    if (!model) continue;
    const options = supportedLevels(model);
    const thinking = await ctx.ui.select(`${role} · Thinking`, ['Use Pi setting', ...options]);
    if (!thinking) continue;
    setAssignment(draft, role, { model: modelName(model), thinking: options.find(level => level === thinking) });
  }
}
