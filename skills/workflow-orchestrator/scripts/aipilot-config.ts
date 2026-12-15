import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  levels, loadConfig, modeOf, readConfig, resolveAssignment, roles, saveConfig,
  setAssignment, status, type Assignment,
} from './agent-config.ts';
import { discover, hostSession, runStage, validate } from './agent-cli.ts';

// Project settings stay outside the checkout. Cloning a repository cannot opt users into a different provider.
const root = join(homedir(), '.aipilot');
const projectId = createHash('sha256').update(realpathSync(process.cwd())).digest('hex');
const paths = { global: join(root, 'agents.json'), project: join(root, 'projects', `${projectId}.json`) };

function parseRole(value: string) {
  const role = roles.find(name => name === value);
  if (!role) throw new Error(`Choose a role: ${roles.join(', ')}`);
  return role;
}

function parseModel(value: string): Assignment | undefined {
  if (value === 'inherit') return undefined;
  const [model, effort, ...extra] = value.split('@');
  const thinking = levels.find(level => level === effort);
  if (!model || (effort !== undefined && !thinking) || extra.length) throw new Error('Expected agent/model[@effort] or inherit.');
  return { model, thinking };
}

async function main(args: string[]) {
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
  if (command === 'run') {
    const [name, expected, ...flags] = params;
    const role = parseRole(name);
    let write = false;
    let session: string | undefined;
    while (flags.length) {
      const flag = flags.shift();
      if (flag === '--write' && !write) write = true;
      else if (flag === '--session' && session === undefined && flags.length) session = flags.shift();
      else throw new Error('Invalid stage command.');
    }
    if (global || role === 'default') throw new Error('Invalid stage command.');
    const assignment = resolveAssignment(config, role);
    if (!assignment || assignment.model !== expected) throw new Error('Route changed or belongs to the host. Recheck status.');
    return runStage(role, assignment, readFileSync(0, 'utf8'), write, hostSession(session));
  }
  if (command !== 'simple' && command !== 'advanced' && command !== 'inherit') {
    throw new Error('Use [--global] simple|advanced [role=agent/model@effort ...], inherit, status or models.');
  }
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
  console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
}).catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
