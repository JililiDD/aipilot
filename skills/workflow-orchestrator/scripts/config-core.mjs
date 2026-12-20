// Pure configuration rules shared by every host. Callers own file access, so a host without Node can reuse them.

export const stages = /** @type {const} */ ([
  'workflow-orchestrator', 'product-spec-builder', 'design-spec-builder',
  'dev-plan-builder', 'dev-builder', 'release-builder',
]);
export const judges = /** @type {const} */ (['code-reviewer', 'arbiter']);
export const roles = /** @type {const} */ (['default', ...stages, ...judges]);
export const levels = /** @type {const} */ (['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
export const modes = /** @type {const} */ (['manual', 'simple', 'advanced']);
export const modeLabels = {
  manual: 'Manual', simple: 'Simple', advanced: 'Advanced',
};
const modeDescriptions = {
  manual: 'Switch models yourself using your host’s controls.',
  simple: 'Use one main model for the entire workflow.',
  advanced: 'Set a different model for each stage.',
};
/** @typedef {typeof stages[number]} Stage */
/** @typedef {typeof roles[number]} Role */
/** @typedef {typeof levels[number]} Level */
/** @typedef {typeof modes[number]} Mode */
/** @typedef {{ model: string; thinking?: Level }} Assignment */
/**
 * @typedef {object} Config
 * @property {Mode | 'inherit'} [mode]
 * @property {Assignment} [default]
 * @property {Partial<Record<Stage, Assignment>>} [stages]
 * @property {Partial<Record<typeof judges[number], Assignment>>} [judges]
 * @property {boolean} [codexTuiSwitch] Experimental same-thread switching in the Codex TUI.
 */
/** @typedef {{ global: string; project?: string }} Paths */

/** @param {unknown} value @returns {value is Mode} */
export function isMode(value) {
  return modes.some(mode => mode === value);
}

/** @param {Mode} mode */
export function describeMode(mode) {
  return `${modeLabels[mode]}: ${modeDescriptions[mode]}`;
}

/**
 * @param {Config} config
 * @returns {Mode}
 */
export function modeOf(config) {
  if (config.mode === 'inherit') return 'simple';
  // Configurations saved before the mode switch used per-role routing.
  const hasOverrides = Object.keys(config.stages ?? {}).length || Object.keys(config.judges ?? {}).length;
  return config.mode ?? (hasOverrides ? 'advanced' : 'simple');
}

/**
 * @param {Config} config
 * @param {Role} role
 */
export function getAssignment(config, role) {
  return { ...config.stages, ...config.judges, default: config.default }[role];
}

/**
 * @param {Config} config
 * @param {Role} role
 */
export function resolveAssignment(config, role) {
  const mode = modeOf(config);
  if (mode === 'manual') return undefined;
  return mode === 'advanced' ? getAssignment(config, role) ?? config.default : config.default;
}

/**
 * @param {Config} config
 * @param {Role} role
 * @param {Assignment} [assignment]
 */
export function setAssignment(config, role, assignment) {
  if (role === 'default') config.default = assignment;
  else {
    const group = judges.some(name => name === role) ? 'judges' : 'stages';
    const assignments = config[group] ??= {};
    if (assignment) assignments[role] = assignment;
    else delete assignments[role];
  }
}

/**
 * @param {unknown} value
 * @param {readonly string[]} keys
 * @returns {asserts value is Record<string, unknown>}
 */
function checkKeys(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a JSON object');
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new Error(`Unknown key: ${key}`);
  }
}

/**
 * @param {unknown} value
 * @returns {asserts value is Assignment}
 */
function checkAssignment(value) {
  checkKeys(value, ['model', 'thinking']);
  if (typeof value.model !== 'string' || !/^[^\s/]+\/\S+$/.test(value.model)) {
    throw new Error('Expected a provider/model ID');
  }
  if (value.thinking !== undefined && !levels.some(level => level === value.thinking)) {
    throw new Error(`Unknown thinking level: ${value.thinking}`);
  }
}

/**
 * @param {unknown} config
 * @returns {Config}
 */
export function parseConfig(config) {
  checkKeys(config, ['mode', 'default', 'stages', 'judges', 'codexTuiSwitch']);
  if (config.codexTuiSwitch !== undefined && typeof config.codexTuiSwitch !== 'boolean') {
    throw new Error('Expected codexTuiSwitch to be true or false');
  }
  if (config.mode !== undefined && config.mode !== 'inherit' && !isMode(config.mode)) {
    throw new Error('Expected manual, simple, advanced or inherit');
  }
  if (config.default !== undefined) checkAssignment(config.default);
  for (const group of ['stages', 'judges']) {
    const assignments = config[group];
    if (assignments === undefined) continue;
    checkKeys(assignments, group === 'stages' ? stages : judges);
    for (const assignment of Object.values(assignments)) checkAssignment(assignment);
  }
  return config;
}

/**
 * @param {Config} global
 * @param {Config} project
 * @returns {Config}
 */
export function merge(global, project) {
  return {
    ...global, ...project,
    ...(project.mode === 'inherit' ? { mode: modeOf(global) } : {}),
    default: project.default ?? global.default,
    stages: { ...global.stages, ...project.stages },
    judges: { ...global.judges, ...project.judges },
  };
}

/** @param {Assignment} [assignment] */
export function describe(assignment) {
  return assignment ? [assignment.model, assignment.thinking].filter(Boolean).join(' · ') : 'Current host';
}

/** @param {Config} config */
export function status(config) {
  const mode = modeOf(config);
  if (mode === 'manual') {
    return `AIPilot · manual\n${describeMode(mode)}\nSaved model assignments are inactive. Reviews still use fresh context.`;
  }
  const lines = [`AIPilot · ${mode}`, `Main agent: ${describe(config.default)}`];
  if (mode === 'advanced') {
    for (const role of [...stages, ...judges]) {
      const assignment = getAssignment(config, role);
      lines.push(`${role}: ${assignment ? describe(assignment) : 'Inherit main'}`);
    }
  } else {
    lines.push('Stage overrides are inactive. Reviews still use fresh context.');
  }
  if (config.codexTuiSwitch) lines.push('Codex TUI same-thread switching: on (experimental)');
  return lines.join('\n');
}
