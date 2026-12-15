// Settings forms for hosts that can show a structured form but no plugin UI. Pure: the caller owns IO.
import {
  describe, getAssignment, judges, levels, merge, modeOf, setAssignment, stages,
  type Assignment, type Config, type Level, type Mode, type Role,
} from './config-core.ts';

export type CatalogEntry = { model: string; thinking: readonly string[] };
type Choice = { type: 'string'; title: string; enum: string[]; enumNames: string[]; default?: string };
export type Form = {
  message: string;
  requestedSchema: { type: 'object'; properties: Record<string, Choice>; required: string[] };
};
export type Scope = 'project' | 'global';
export type Basics = { scope: Scope; mode: Mode | 'inherit'; main: string };

const KEEP = 'keep';
const UNSET = 'unset';
const INHERIT = 'inherit';
const DEFAULT = 'default';
const editable = [...stages, ...judges] as const;
const labels: Record<Role, string> = {
  default: 'Main agent', 'workflow-orchestrator': 'Workflow', 'product-spec-builder': 'Product spec',
  'design-spec-builder': 'Design', 'dev-plan-builder': 'Development plan', 'dev-builder': 'Development',
  'release-builder': 'Release', 'code-reviewer': 'Code review', arbiter: 'Arbitration',
};
const agents: Record<string, string> = {
  claude: 'Claude Code', codex: 'Codex', grok: 'Grok', agy: 'Antigravity', gemini: 'Gemini CLI',
};

// Some hosts sort fields by key, so a numeric prefix keeps the intended order.
const key = (index: number, name: string) => `${String(index + 1).padStart(2, '0')}_${name}`;

function modelName(model: string) {
  const [agent, ...id] = model.split('/');
  return `${agents[agent] ?? agent} · ${id.join('/')}`;
}

function choice(title: string, options: [string, string][], fallback?: string): Choice {
  const values = options.map(([value]) => value);
  return {
    type: 'string', title, enum: values, enumNames: options.map(([, name]) => name),
    ...(fallback && values.includes(fallback) ? { default: fallback } : {}),
  };
}

function form(message: string, fields: [string, Choice][]): Form {
  return {
    message,
    requestedSchema: {
      type: 'object',
      properties: Object.fromEntries(fields.map(([name, field], index) => [key(index, name), field])),
      required: fields.map(([name], index) => key(index, name)),
    },
  };
}

// Strip the ordering prefix that `form` adds.
function answers(content: unknown): Record<string, string> {
  if (!content || typeof content !== 'object') return {};
  return Object.fromEntries(Object.entries(content).flatMap(([name, value]) =>
    typeof value === 'string' ? [[name.replace(/^\d+_/, ''), value]] : []));
}

const models = (catalog: readonly CatalogEntry[]) =>
  catalog.map(entry => [entry.model, modelName(entry.model)] as [string, string]);

export function basicsForm(input: {
  project?: string; global: Config; local?: Config; catalog: readonly CatalogEntry[]; error?: string;
}): Form {
  const effective = merge(input.global, input.local ?? {});
  const lines = [
    input.error ? `⚠ ${input.error}` : '',
    'AIPilot settings. You choose every value; nothing is saved until the last step.',
    input.project ? `Project: ${input.project}` : 'No project was detected, so only global settings are available.',
    `Effective now: ${modeOf(effective)}, main agent ${describe(effective.default)}.`,
    input.project ? `Project main agent: ${input.local?.default ? describe(input.local.default) : 'Not set'}. Global main agent: ${describe(input.global.default)}.` : '',
    input.catalog.length ? '' : 'No signed-in CLI models were found. Sign in to a CLI to choose its models.',
  ].filter(Boolean);
  const scopes: [string, string][] = input.project ? [['project', 'This project'], ['global', 'All projects']] : [['global', 'All projects']];
  return form(lines.join('\n'), [
    ['scope', choice('Save settings for', scopes, scopes[0][0])],
    ['mode', choice('Mode', [
      ['simple', 'Simple: one main agent'],
      ['advanced', 'Advanced: models per stage'],
      [INHERIT, 'Follow the global mode (project only)'],
    ], modeOf(effective))],
    ['main', choice('Main agent', [
      [KEEP, 'Keep the current setting'],
      [UNSET, 'Not set: use the global setting or the current host'],
      ...models(input.catalog),
    ], KEEP)],
  ]);
}

export function parseBasics(content: unknown, input: { project?: string; catalog: readonly CatalogEntry[] }) {
  const value = answers(content);
  const scope = value.scope === 'project' && input.project ? 'project' : value.scope === 'global' ? 'global' : undefined;
  const mode = ['simple', 'advanced', INHERIT].find(item => item === value.mode) as Basics['mode'] | undefined;
  const known = [KEEP, UNSET, ...input.catalog.map(entry => entry.model)];
  if (!scope || !mode || !known.includes(value.main)) return { error: 'Choose a value for every field.' };
  if (scope === 'global' && mode === INHERIT) return { error: 'Only a project can follow the global mode.' };
  return { basics: { scope, mode, main: value.main } satisfies Basics };
}

export function effectiveMode(basics: Basics, global: Config): Mode {
  return basics.mode === INHERIT ? modeOf(global) : basics.mode;
}

export function stagesForm(draft: Config, catalog: readonly CatalogEntry[], inherited: Config): Form {
  return form('Choose a model for each stage. Inherit removes the override for this scope.', editable.map(role => {
    const current = getAssignment(draft, role);
    const fallback = getAssignment(inherited, role);
    const inherit = fallback ? `Inherit global: ${describe(fallback)}` : 'Inherit the main agent';
    return [role, choice(labels[role], [
      [KEEP, `Keep: ${current ? describe(current) : inherit}`],
      [INHERIT, inherit],
      ...models(catalog),
    ], KEEP)];
  }));
}

export function parseStages(content: unknown, catalog: readonly CatalogEntry[]) {
  const value = answers(content);
  const known = [KEEP, INHERIT, ...catalog.map(entry => entry.model)];
  const choices: Partial<Record<Role, string>> = {};
  for (const role of editable) {
    if (!known.includes(value[role])) return { error: 'Choose a value for every stage.' };
    choices[role] = value[role];
  }
  return { choices };
}

// Ask for thinking only for newly chosen models, and only offer the levels each model supports.
export function thinkingForm(choices: Partial<Record<Role, string>>, catalog: readonly CatalogEntry[]): Form | undefined {
  const fields = Object.entries(choices).flatMap(([role, model]) => {
    const supported = catalog.find(entry => entry.model === model)?.thinking.filter(level => levels.some(item => item === level));
    if (!supported?.length) return [];
    return [[role, choice(`${labels[role as Role]} thinking · ${modelName(model!)}`, [
      [DEFAULT, 'CLI default'], ...supported.map(level => [level, level] as [string, string]),
    ], DEFAULT)] as [string, Choice]];
  });
  return fields.length ? form('Choose a thinking level for each newly selected model.', fields) : undefined;
}

export function parseThinking(content: unknown, choices: Partial<Record<Role, string>>, catalog: readonly CatalogEntry[]) {
  const value = answers(content);
  const thinking: Partial<Record<Role, Level>> = {};
  for (const [role, model] of Object.entries(choices) as [Role, string][]) {
    const supported = catalog.find(entry => entry.model === model)?.thinking ?? [];
    if (!supported.length) continue;
    if (value[role] === DEFAULT) continue;
    const level = levels.find(item => item === value[role] && supported.includes(item));
    if (!level) return { error: 'Choose a supported thinking level for every model.' };
    thinking[role] = level;
  }
  return { thinking };
}

// Newly chosen models: the main agent and stages that picked a model rather than keep or inherit.
export function selectedModels(main: string, stageChoices: Partial<Record<Role, string>>) {
  const selected: Partial<Record<Role, string>> = {};
  if (main !== KEEP && main !== UNSET) selected.default = main;
  for (const [role, value] of Object.entries(stageChoices) as [Role, string][]) {
    if (value !== KEEP && value !== INHERIT) selected[role] = value;
  }
  return selected;
}

export function applyChoices(draft: Config, input: {
  basics: Basics; stages: Partial<Record<Role, string>>; thinking: Partial<Record<Role, Level>>;
}): Config {
  const next: Config = structuredClone(draft);
  next.mode = input.basics.mode;
  const assign = (role: Role, value: string) => {
    if (value === KEEP) return;
    if (value === UNSET || value === INHERIT) return setAssignment(next, role);
    const assignment: Assignment = { model: value };
    if (input.thinking[role]) assignment.thinking = input.thinking[role];
    setAssignment(next, role, assignment);
  };
  assign('default', input.basics.main);
  for (const [role, value] of Object.entries(input.stages) as [Role, string][]) assign(role, value);
  for (const group of ['stages', 'judges'] as const) {
    if (next[group] && !Object.keys(next[group]).length) delete next[group];
  }
  return next;
}
