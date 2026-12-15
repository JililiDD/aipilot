// Pure configuration rules shared by every host. Callers own file access, so a host without Node can reuse them.

export const stages = [
  'workflow-orchestrator', 'product-spec-builder', 'design-spec-builder',
  'dev-plan-builder', 'dev-builder', 'release-builder',
] as const;
export const judges = ['code-reviewer', 'arbiter'] as const;
export const roles = ['default', ...stages, ...judges] as const;
export const levels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Stage = typeof stages[number];
export type Role = typeof roles[number];
export type Level = typeof levels[number];
export type Mode = 'simple' | 'advanced';
export type Assignment = { model: string; thinking?: Level };
export type Config = {
  mode?: Mode | 'inherit';
  default?: Assignment;
  stages?: Partial<Record<Stage, Assignment>>;
  judges?: Partial<Record<typeof judges[number], Assignment>>;
};
export type Paths = { global: string; project?: string };

export function modeOf(config: Config): Mode {
  if (config.mode === 'inherit') return 'simple';
  // Configurations saved before the mode switch used per-role routing.
  const hasOverrides = Object.keys(config.stages ?? {}).length || Object.keys(config.judges ?? {}).length;
  return config.mode ?? (hasOverrides ? 'advanced' : 'simple');
}

export function getAssignment(config: Config, role: Role) {
  return { ...config.stages, ...config.judges, default: config.default }[role];
}

export function resolveAssignment(config: Config, role: Role) {
  return modeOf(config) === 'advanced' ? getAssignment(config, role) ?? config.default : config.default;
}

export function setAssignment(config: Config, role: Role, assignment?: Assignment) {
  if (role === 'default') config.default = assignment;
  else {
    const group = judges.some(name => name === role) ? 'judges' : 'stages';
    const assignments: Partial<Record<Role, Assignment>> = config[group] ??= {};
    if (assignment) assignments[role] = assignment;
    else delete assignments[role];
  }
}

function checkKeys(value: unknown, keys: readonly string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a JSON object');
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new Error(`Unknown key: ${key}`);
  }
}

function checkAssignment(value: unknown): asserts value is Assignment {
  checkKeys(value, ['model', 'thinking']);
  if (typeof value.model !== 'string' || !/^[^\s/]+\/\S+$/.test(value.model)) {
    throw new Error('Expected a provider/model ID');
  }
  if (value.thinking !== undefined && !levels.some(level => level === value.thinking)) {
    throw new Error(`Unknown thinking level: ${value.thinking}`);
  }
}

export function parseConfig(config: unknown): Config {
  checkKeys(config, ['mode', 'default', 'stages', 'judges']);
  if (config.mode !== undefined && config.mode !== 'simple' && config.mode !== 'advanced' && config.mode !== 'inherit') {
    throw new Error('Expected simple, advanced or inherit');
  }
  if (config.default !== undefined) checkAssignment(config.default);
  for (const group of ['stages', 'judges'] as const) {
    const assignments = config[group];
    if (assignments === undefined) continue;
    checkKeys(assignments, group === 'stages' ? stages : judges);
    for (const assignment of Object.values(assignments)) checkAssignment(assignment);
  }
  return config as Config;
}

export function merge(global: Config, project: Config): Config {
  return {
    ...global, ...project,
    ...(project.mode === 'inherit' ? { mode: modeOf(global) } : {}),
    default: project.default ?? global.default,
    stages: { ...global.stages, ...project.stages },
    judges: { ...global.judges, ...project.judges },
  };
}

export function describe(assignment?: Assignment) {
  return assignment ? [assignment.model, assignment.thinking].filter(Boolean).join(' · ') : 'Current host';
}

export function status(config: Config) {
  const mode = modeOf(config);
  const lines = [`AIPilot · ${mode}`, `Main agent: ${describe(config.default)}`];
  if (mode === 'advanced') {
    for (const role of [...stages, ...judges]) {
      const assignment = getAssignment(config, role);
      lines.push(`${role}: ${assignment ? describe(assignment) : 'Inherit main'}`);
    }
  } else {
    lines.push('Stage overrides are inactive. Reviews still use fresh context.');
  }
  return lines.join('\n');
}
