import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
/** @import { Config, Paths } from './config-core.mjs' */
import { merge, parseConfig } from './config-core.mjs';

export * from './config-core.mjs';

// Project settings stay outside the checkout. Cloning a repository cannot opt users into a different provider.
/**
 * @param {string} [project]
 * @returns {Paths}
 */
export function configPaths(project) {
  const root = join(homedir(), '.aipilot');
  const global = join(root, 'agents.json');
  if (!project) return { global };
  const projectId = createHash('sha256').update(realpathSync(project)).digest('hex');
  return { global, project: join(root, 'projects', `${projectId}.json`) };
}

/**
 * @param {string} path
 * @returns {Config}
 */
export function readConfig(path) {
  try {
    return parseConfig(JSON.parse(readFileSync(path, 'utf8')));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return {};
    throw new Error(`${path}: ${error instanceof Error ? error.message : error}`);
  }
}

/** @param {Paths} paths */
export function loadConfig(paths) {
  return merge(readConfig(paths.global), paths.project ? readConfig(paths.project) : {});
}

/**
 * @param {string} path
 * @param {Config} config
 */
export function saveConfig(path, config) {
  writePrivateJson(path, config);
}

/**
 * @param {string} path
 * @param {unknown} value
 */
export function writePrivateJson(path, value) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tempPath = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tempPath, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(tempPath, path);
  } finally {
    rmSync(tempPath, { force: true });
  }
}
