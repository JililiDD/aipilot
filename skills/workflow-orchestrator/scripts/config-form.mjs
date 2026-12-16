// Settings forms for hosts that can show a structured form but no plugin UI. Pure: the caller owns IO.
/** @import { Assignment, Config, Level, Mode, Role } from './config-core.mjs' */
import { describe, getAssignment, judges, levels, merge, modeOf, setAssignment, stages } from './config-core.mjs';

/** @typedef {{ model: string; thinking: readonly string[] }} CatalogEntry */
/** @typedef {{ type: 'string'; title: string; enum: string[]; enumNames: string[]; default?: string }} Choice */
/** @typedef {{ message: string; requestedSchema: { type: 'object'; properties: Record<string, Choice>; required: string[] }; }} Form */
/** @typedef {'project' | 'global'} Scope */
/** @typedef {{ scope: Scope; mode: Mode | 'inherit'; main: string; codexTui?: string }} Basics */
const codexTuiChoices = ['keep', 'on', 'off', 'unset'];

const KEEP = 'keep';
const UNSET = 'unset';
const INHERIT = 'inherit';
const DEFAULT = 'default';
const thinkingHint = 'Select a model again to change its thinking level, if supported.';
const editable = /** @type {const} */ ([...stages, ...judges]);
/** @type {Record<Role, string>} */
const labels = {
  default: 'Main agent', 'workflow-orchestrator': 'Workflow', 'product-spec-builder': 'Product spec',
  'design-spec-builder': 'Design', 'dev-plan-builder': 'Development plan', 'dev-builder': 'Development',
  'release-builder': 'Release', 'code-reviewer': 'Code review', arbiter: 'Arbitration',
};
/** @type {Record<string, string>} */
const agents = {
  claude: 'Claude Code', codex: 'Codex', grok: 'Grok', agy: 'Antigravity', gemini: 'Gemini CLI',
};

// Some hosts sort fields by key, so a numeric prefix keeps the intended order.
const key = (index, name) => `${String(index + 1).padStart(2, '0')}_${name}`;

/** @param {string} model */
function modelName(model) {
  const [agent, ...id] = model.split('/');
  return `${agents[agent] ?? agent} · ${id.join('/')}`;
}

/**
 * @param {string} title
 * @param {[string, string][]} options
 * @param {string} [fallback]
 * @returns {Choice}
 */
function choice(title, options, fallback) {
  const values = options.map(([value]) => value);
  return {
    type: 'string', title, enum: values, enumNames: options.map(([, name]) => name),
    ...(fallback && values.includes(fallback) ? { default: fallback } : {}),
  };
}

/**
 * @param {string} message
 * @param {[string, Choice][]} fields
 * @returns {Form}
 */
function form(message, fields) {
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
/**
 * @param {unknown} content
 * @returns {Record<string, string>}
 */
function answers(content) {
  if (!content || typeof content !== 'object') return {};
  return Object.fromEntries(Object.entries(content).flatMap(([name, value]) =>
    typeof value === 'string' ? [[name.replace(/^\d+_/, ''), value]] : []));
}

/** @type {(catalog: readonly CatalogEntry[]) => [string, string][]} */
const models = catalog =>
  catalog.map(entry => [entry.model, modelName(entry.model)]);

/**
 * @param {{ project?: string; global: Config; local?: Config; catalog: readonly CatalogEntry[]; error?: string; codex?: boolean }} input
 * @returns {Form}
 */
export function basicsForm(input) {
  const effective = merge(input.global, input.local ?? {});
  const lines = [
    input.error ? `⚠ ${input.error}` : '',
    'AIPilot settings. Nothing is saved until the last step.',
    input.project ? `Project: ${input.project}` : 'No project was detected, so only global settings are available.',
    input.catalog.length ? thinkingHint : 'No signed-in CLI models were found. Sign in to a CLI to choose its models.',
    `Effective now: ${modeOf(effective)}, main agent ${describe(effective.default)}.`,
    input.project ? `Project main agent: ${input.local?.default ? describe(input.local.default) : 'Not set'}. Global main agent: ${describe(input.global.default)}.` : '',
  ].filter(Boolean);
  /** @type {[string, string][]} */
  const scopes = input.project ? [['project', 'This project'], ['global', 'All projects']] : [['global', 'All projects']];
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
    // Only Codex can use it, so other hosts never show it.
    ...(input.codex ? [['codexTui', choice('Codex TUI model switch (experimental)', [
      [KEEP, `Keep: ${effective.codexTuiSwitch ? 'on' : 'off'}`],
      ['on', 'On: switch models in the same session'],
      ['off', 'Off: fork the session when the model changes'],
      [UNSET, 'Not set: use the global setting (default off)'],
    ], KEEP)]] : []),
  ]);
}

/**
 * @param {unknown} content
 * @param {{ project?: string; catalog: readonly CatalogEntry[]; codex?: boolean }} input
 * @returns {{basics?: Basics, error?: string}}
 */
export function parseBasics(content, input) {
  const value = answers(content);
  const scope = value.scope === 'project' && input.project ? 'project' : value.scope === 'global' ? 'global' : undefined;
  const mode = value.mode;
  const known = [KEEP, UNSET, ...input.catalog.map(entry => entry.model)];
  if (!scope || (mode !== 'simple' && mode !== 'advanced' && mode !== INHERIT) || !known.includes(value.main)) {
    return { error: 'Choose a value for every field.' };
  }
  if (scope === 'global' && mode === INHERIT) return { error: 'Only a project can follow the global mode.' };
  if (input.codex && !codexTuiChoices.includes(value.codexTui)) return { error: 'Choose a value for every field.' };
  return { basics: { scope, mode, main: value.main, ...(input.codex ? { codexTui: value.codexTui } : {}) } };
}

/**
 * @param {Basics} basics
 * @param {Config} global
 * @returns {Mode}
 */
export function effectiveMode(basics, global) {
  return basics.mode === INHERIT ? modeOf(global) : basics.mode;
}

/**
 * @param {Config} draft
 * @param {readonly CatalogEntry[]} catalog
 * @param {Config} inherited
 * @returns {Form}
 */
export function stagesForm(draft, catalog, inherited) {
  const message = `Choose a model for each stage. Inherit removes the override for this scope.\n${thinkingHint}`;
  return form(message, editable.map(role => {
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

/**
 * @param {unknown} content
 * @param {readonly CatalogEntry[]} catalog
 */
export function parseStages(content, catalog) {
  const value = answers(content);
  const known = [KEEP, INHERIT, ...catalog.map(entry => entry.model)];
  const choices = {};
  for (const role of editable) {
    if (!known.includes(value[role])) return { error: 'Choose a value for every stage.' };
    choices[role] = value[role];
  }
  return { choices };
}

// Ask for thinking only for newly chosen models, and only offer the levels each model supports.
/**
 * @param {Partial<Record<Role, string>>} choices
 * @param {readonly CatalogEntry[]} catalog
 * @returns {Form | undefined}
 */
export function thinkingForm(choices, catalog) {
  /** @type {[string, Choice][]} */
  const fields = [];
  for (const [role, model] of Object.entries(choices)) {
    const supported = catalog.find(entry => entry.model === model)?.thinking.filter(level => levels.some(item => item === level));
    if (!supported?.length) continue;
    /** @type {[string, string][]} */
    const options = supported.map(level => [level, level]);
    options.unshift([DEFAULT, 'CLI default']);
    fields.push([role, choice(`${labels[role]} thinking · ${modelName(model)}`, options, DEFAULT)]);
  }
  return fields.length ? form('Choose a thinking level for each newly selected model.', fields) : undefined;
}

/**
 * @param {unknown} content
 * @param {Partial<Record<Role, string>>} choices
 * @param {readonly CatalogEntry[]} catalog
 */
export function parseThinking(content, choices, catalog) {
  const value = answers(content);
  const thinking = {};
  for (const [role, model] of Object.entries(choices)) {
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
/**
 * @param {string} main
 * @param {Partial<Record<Role, string>>} stageChoices
 */
export function selectedModels(main, stageChoices) {
  const selected = {};
  if (main !== KEEP && main !== UNSET) selected.default = main;
  for (const [role, value] of Object.entries(stageChoices)) {
    if (value !== KEEP && value !== INHERIT) selected[role] = value;
  }
  return selected;
}

/**
 * @param {Config} draft
 * @param {{ basics: Basics; stages: Partial<Record<Role, string>>; thinking: Partial<Record<Role, Level>>; }} input
 * @returns {Config}
 */
export function applyChoices(draft, input) {
  const next = structuredClone(draft);
  next.mode = input.basics.mode;
  const assign = (role, value) => {
    if (value === KEEP) return;
    if (value === UNSET || value === INHERIT) return setAssignment(next, role);
    const assignment = { model: value };
    if (input.thinking[role]) assignment.thinking = input.thinking[role];
    setAssignment(next, role, assignment);
  };
  assign('default', input.basics.main);
  const tui = input.basics.codexTui;
  if (tui === 'on' || tui === 'off') next.codexTuiSwitch = tui === 'on';
  if (tui === UNSET) delete next.codexTuiSwitch;
  for (const [role, value] of Object.entries(input.stages)) assign(role, value);
  for (const group of ['stages', 'judges']) {
    if (next[group] && !Object.keys(next[group]).length) delete next[group];
  }
  return next;
}
