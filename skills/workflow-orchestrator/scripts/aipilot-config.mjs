import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
/** @import { Assignment } from './agent-config.mjs' */
import { configPaths, isMode, levels, loadConfig, modeOf, readConfig, resolveAssignment, roles, saveConfig, setAssignment, status } from './agent-config.mjs';
import { codexTurns, discover, hostSession, runStage, stageRoute, validate } from './agent-cli.mjs';

const paths = configPaths(process.cwd());

/** @param {string} value */
function parseRole(value) {
  const role = roles.find(name => name === value);
  if (!role) throw new Error(`Choose a role: ${roles.join(', ')}`);
  return role;
}

/**
 * @param {string} value
 * @returns {Assignment | undefined}
 */
function parseModel(value) {
  if (value === 'inherit') return undefined;
  const [model, effort, ...extra] = value.split('@');
  const thinking = levels.find(level => level === effort);
  if (!model || (effort !== undefined && !thinking) || extra.length) throw new Error('Expected agent/model[@effort] or inherit.');
  return { model, thinking };
}

/** @param {string[]} args */
async function main(args) {
  const global = args[0] === '--global';
  if (global) args.shift();
  const [command, ...params] = args;
  const target = global ? paths.global : paths.project;
  const config = loadConfig(paths);
  if (!command || command === 'models') {
    return { mode: modeOf(config), settings: config, roles, models: await discover() };
  }
  if (command === 'status') return status(config);
  if (process.env.AIPILOT_ROUTED_STAGE) throw new Error('Return control to the parent AIPilot session.');
  if (command === 'codex-session') {
    if (global || params.length > 1 || (params.length && params[0] !== '--write')) throw new Error('Use codex-session [--write].');
    const lines = createInterface({ input: process.stdin });
    const turns = codexTurns(lines, stage => resolveAssignment(loadConfig(paths), stage), params[0] === '--write');
    try {
      for await (const turn of turns) console.log(JSON.stringify(turn));
    } finally {
      lines.close();
    }
    return;
  }
  if (command === 'resolve') {
    const [name, capability, id, ...extra] = params;
    const native = capability === '--claude-step';
    if (global || extra.length || (capability !== undefined && !native && capability !== '--session') ||
        (native && id !== undefined && !/^[a-f0-9]{64}$/.test(id)) ||
        (capability === '--session' && !id)) throw new Error('Invalid stage lookup.');
    const role = parseRole(name);
    const assignment = resolveAssignment(config, role);
    const route = stageRoute(role, assignment, native ? undefined : hostSession(id), native);
    if (route.context !== 'native step') return route;
    // Only a lookup hint for the mod. Never used to authorize a CLI execution or a write.
    const cacheKey = createHash('sha256').update(JSON.stringify([paths.project, config, role])).digest('hex');
    if (id === cacheKey) return { context: 'cached step', cacheKey };
    const { nativeModel } = await validate(assignment, true);
    return { ...route, cacheKey, nativeModel };
  }
  if (command === 'run') {
    const [name, expected, ...flags] = params;
    const role = parseRole(name);
    let write = false;
    let session;
    let anchor;
    const files = [];
    while (flags.length) {
      const flag = flags.shift();
      if (flag === '--write' && !write) write = true;
      else if (flag === '--session' && session === undefined && flags.length) session = flags.shift();
      else if (role === 'code-reviewer' && flag === '--anchor' && anchor === undefined && flags.length) anchor = flags.shift();
      else if (role === 'code-reviewer' && flag === '--file' && flags.length) files.push(flags.shift());
      else throw new Error('Invalid stage command.');
    }
    if (global || role === 'default') throw new Error('Invalid stage command.');
    const assignment = resolveAssignment(config, role);
    if (!assignment || assignment.model !== expected) throw new Error('Route changed or belongs to the host. Recheck status.');
    return runStage(role, assignment, readFileSync(0, 'utf8'), write, hostSession(session), { anchor, files: files.length ? files : undefined });
  }
  if (!isMode(command) && command !== 'inherit') {
    throw new Error('Use [--global] manual, [--global] simple|advanced [role=agent/model@effort ...], inherit, status or models.');
  }
  if (command === 'manual' && params.length) throw new Error('Manual mode takes no model assignments.');
  const draft = readConfig(target);
  if (command === 'inherit') {
    if (global || params.length) throw new Error('Only a project can inherit global mode.');
    draft.mode = 'inherit';
  } else {
    draft.mode = command;
    for (const param of params) {
      const [name, value, ...extra] = param.split('=');
      const role = parseRole(name);
      if (!value || extra.length || (command === 'simple' && role !== 'default')) {
        throw new Error('Use role=agent/model[@effort]. Simple mode only accepts default.');
      }
      const assignment = parseModel(value);
      if (assignment) await validate(assignment);
      setAssignment(draft, role, assignment);
    }
  }
  saveConfig(target, draft);
  return `Saved ${global ? 'global' : 'project'} settings. Effective settings:\n${status(loadConfig(paths))}`;
}

main(process.argv.slice(2)).then(result => {
  if (result !== undefined) console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
}).catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
