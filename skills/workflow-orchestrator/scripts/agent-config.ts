import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { merge, parseConfig, type Config, type Paths } from './config-core.ts';

export * from './config-core.ts';

// Project settings stay outside the checkout. Cloning a repository cannot opt users into a different provider.
export function configPaths(project?: string): Paths {
  const root = join(homedir(), '.aipilot');
  const global = join(root, 'agents.json');
  if (!project) return { global };
  const projectId = createHash('sha256').update(realpathSync(project)).digest('hex');
  return { global, project: join(root, 'projects', `${projectId}.json`) };
}

export function readConfig(path: string): Config {
  try {
    return parseConfig(JSON.parse(readFileSync(path, 'utf8')));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return {};
    throw new Error(`${path}: ${error instanceof Error ? error.message : error}`);
  }
}

export function loadConfig(paths: Paths) {
  return merge(readConfig(paths.global), paths.project ? readConfig(paths.project) : {});
}

export function saveConfig(path: string, config: Config) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tempPath = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tempPath, JSON.stringify(config, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(tempPath, path);
  } finally {
    rmSync(tempPath, { force: true });
  }
}
