// Settings forms for hosts that can show a structured form but no plugin UI. Pure: the caller owns IO.
/** @import { Assignment, Config, Level, Mode, Role } from './config-core.mjs' */
import { describe, describeMode, getAssignment, isMode, judges, levels, merge, modeLabels, modeOf, modes, roles, setAssignment, stages } from './config-core.mjs';

/** @typedef {{ model: string; thinking: readonly string[] }} CatalogEntry */
/** @typedef {{ type: 'string'; title: string; enum: string[]; enumNames: string[]; default?: string }} Choice */
/** @typedef {{ type: 'string'; title: string }} TextField */
/** @typedef {{ message: string; requestedSchema: { type: 'object'; properties: Record<string, Choice | TextField>; required: string[] }; }} Form */
/** @typedef {'project' | 'global'} Scope */
/** @typedef {{ scope: Scope; mode: Mode | 'inherit'; main: string; codexTui?: string }} Basics */
const codexTuiChoices = ['keep', 'on', 'off', 'unset'];

const KEEP = 'keep';
const UNSET = 'unset';
const INHERIT = 'inherit';
const DEFAULT = 'default';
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
export function choice(title, options, fallback) {
  const values = options.map(([value]) => value);
  return {
    type: 'string', title, enum: values, enumNames: options.map(([, name]) => name),
    ...(fallback && values.includes(fallback) ? { default: fallback } : {}),
  };
}

/**
 * @param {string} message
 * @param {[string, Choice | TextField][]} fields
 * @returns {Form}
 */
export function form(message, fields) {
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
export function readAnswers(content) {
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
    'Step 1 · Choosing mode.',
    input.error ? `⚠ ${input.error}` : '',
    input.project ? `Project: ${input.project}` : 'No project was detected, so only global settings are available.',
    ...modes.map(describeMode),
    input.catalog.length ? '' : 'No signed-in CLI models were found. Sign in to a CLI to choose its models.',
  ].filter(Boolean);
  /** @type {[string, string][]} */
  const scopes = input.project ? [['project', 'This project'], ['global', 'All projects']] : [['global', 'All projects']];
  return form(lines.join('\n'), [
    ['scope', choice('Save settings for', scopes, scopes[0][0])],
    ['mode', choice('Mode', [
      ...modes.map(mode => /** @type {[string, string]} */ ([mode, modeLabels[mode]])),
      [INHERIT, 'Follow the global mode (project only)'],
    ], modeOf(effective))],
    ['main', choice('Main agent (Simple and Advanced)', [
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
  const value = readAnswers(content);
  const scope = value.scope === 'project' && input.project ? 'project' : value.scope === 'global' ? 'global' : undefined;
  const mode = value.mode;
  const known = [KEEP, UNSET, ...input.catalog.map(entry => entry.model)];
  if (!scope || (!isMode(mode) && mode !== INHERIT) || !known.includes(value.main)) {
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
  const message = 'Step 2 · Stage models. Thinking levels are set on the next page.';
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
  const value = readAnswers(content);
  const known = [KEEP, INHERIT, ...catalog.map(entry => entry.model)];
  const choices = {};
  for (const role of editable) {
    if (!known.includes(value[role])) return { error: 'Choose a value for every stage.' };
    choices[role] = value[role];
  }
  return { choices };
}

// A role is asked only when the shown catalog lists levels for its model. A saved level of the
// same model stays offered even if that catalog omits it, so a stale catalog cannot drop it.
/**
 * @param {Role} role
 * @param {string} model
 * @param {readonly CatalogEntry[]} catalog
 * @param {Config} draft
 */
function findThinkingChoice(role, model, catalog, draft) {
  const supportedLevels = catalog.find(entry => entry.model === model)?.thinking.filter(level => levels.some(item => item === level)) ?? [];
  if (!supportedLevels.length) return undefined;
  const savedAssignment = getAssignment(draft, role);
  const unlistedLevel = savedAssignment?.model === model && savedAssignment.thinking &&
    !supportedLevels.includes(savedAssignment.thinking) ? savedAssignment.thinking : undefined;
  const offeredLevels = unlistedLevel ? [...supportedLevels, unlistedLevel] : supportedLevels;
  return { offeredLevels, unlistedLevel, preselectedLevel: savedAssignment?.thinking };
}

// Offer the levels the catalog lists, plus the saved level of a kept model. Start from the saved level.
/**
 * @param {Partial<Record<Role, string>>} modelsByRole
 * @param {readonly CatalogEntry[]} catalog
 * @param {Config} draft
 * @returns {Form | undefined}
 */
export function thinkingForm(modelsByRole, catalog, draft) {
  /** @type {[string, Choice][]} */
  const fields = [];
  for (const [role, model] of Object.entries(modelsByRole)) {
    const thinkingChoice = findThinkingChoice(/** @type {Role} */ (role), model, catalog, draft);
    if (!thinkingChoice) continue;
    const { offeredLevels, unlistedLevel, preselectedLevel } = thinkingChoice;
    /** @type {[string, string][]} */
    const options = offeredLevels.map(level => [level, level === unlistedLevel ? `${level} (saved)` : level]);
    options.unshift([DEFAULT, 'CLI default']);
    const defaultLevel = preselectedLevel && offeredLevels.includes(preselectedLevel) ? preselectedLevel : DEFAULT;
    fields.push([role, choice(`${labels[role]} thinking · ${modelName(model)}`, options, defaultLevel)]);
  }
  return fields.length ? form('Last step · Thinking levels.', fields) : undefined;
}

// Every asked role gets an entry. An undefined level means the CLI default.
/**
 * @param {unknown} content
 * @param {Partial<Record<Role, string>>} modelsByRole
 * @param {readonly CatalogEntry[]} catalog
 * @param {Config} draft
 * @returns {{ thinking?: Partial<Record<Role, Level | undefined>>, error?: string }}
 */
export function parseThinking(content, modelsByRole, catalog, draft) {
  const value = readAnswers(content);
  /** @type {Partial<Record<Role, Level | undefined>>} */
  const thinking = {};
  for (const [role, model] of Object.entries(modelsByRole)) {
    const supported = findThinkingChoice(/** @type {Role} */ (role), model, catalog, draft)?.offeredLevels;
    if (!supported) continue;
    if (value[role] === DEFAULT) {
      thinking[role] = undefined;
      continue;
    }
    const level = levels.find(item => item === value[role] && supported.includes(item));
    if (!level) return { error: 'Choose a supported thinking level for every model.' };
    thinking[role] = level;
  }
  return { thinking };
}

// Each visible role that keeps or newly sets a model in this scope. Inherited roles have no level here.
/**
 * @param {Config} draft
 * @param {string} main
 * @param {Partial<Record<Role, string>>} stageChoices
 */
export function collectThinkingModels(draft, main, stageChoices) {
  /** @type {Partial<Record<Role, string>>} */
  const modelsByRole = {};
  /** @type {(role: Role, value: string) => void} */
  const add = (role, value) => {
    if (value === UNSET || value === INHERIT) return;
    const model = value === KEEP ? getAssignment(draft, role)?.model : value;
    if (model) modelsByRole[role] = model;
  };
  add('default', main);
  for (const [role, value] of Object.entries(stageChoices)) add(/** @type {Role} */ (role), value);
  return modelsByRole;
}

// The first changed assignment that the catalog no longer offers, so nothing unavailable is saved.
/**
 * @param {Config} savedConfig
 * @param {Config} nextConfig
 * @param {readonly CatalogEntry[]} catalog
 */
export function findUnavailableChoice(savedConfig, nextConfig, catalog) {
  for (const role of roles) {
    const assignment = getAssignment(nextConfig, role);
    const previousAssignment = getAssignment(savedConfig, role);
    if (!assignment || (assignment.model === previousAssignment?.model && assignment.thinking === previousAssignment?.thinking)) continue;
    const entry = catalog.find(item => item.model === assignment.model);
    if (!entry || (assignment.thinking && !entry.thinking.includes(assignment.thinking))) return `${labels[role]}: ${describe(assignment)}`;
  }
  return undefined;
}

/**
 * @param {Config} draft
 * @param {{ basics: Basics; stages: Partial<Record<Role, string>>; thinking: Partial<Record<Role, Level | undefined>>; }} input
 * @returns {Config}
 */
export function applyChoices(draft, input) {
  const next = structuredClone(draft);
  next.mode = input.basics.mode;
  /** @type {(role: Role, value: string) => void} */
  const assign = (role, value) => {
    if (value === UNSET || value === INHERIT) return setAssignment(next, role);
    const currentAssignment = getAssignment(next, role);
    const model = value === KEEP ? currentAssignment?.model : value;
    if (!model) return;
    // A model kept without a thinking question keeps its saved level.
    const asked = Object.hasOwn(input.thinking, role);
    if (!asked && currentAssignment?.model === model) return;
    const thinking = asked ? input.thinking[role] : undefined;
    setAssignment(next, role, thinking ? { model, thinking } : { model });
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
