// The settings form shows the last discovered catalog at once. Saving still checks a fresh one.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { levels, writePrivateJson } from './agent-config.mjs';
import { agents, modelId } from './agent-cli.mjs';

/** @typedef {{ model: string; thinking: string[] }} CatalogEntry */

// A different search path can select different CLI executables under the same account directories.
export function resolveCatalogPath(home = homedir(), environment = process.env) {
  const { CODEX_HOME, CLAUDE_CONFIG_DIR, PATH, PATHEXT } = environment;
  const cliEnvironment = [CODEX_HOME, CLAUDE_CONFIG_DIR, PATH, PATHEXT];
  const environmentHash = createHash('sha256').update(JSON.stringify(cliEnvironment)).digest('hex').slice(0, 16);
  return join(home, '.aipilot', `catalog-v1-${environmentHash}.json`);
}

/** @param {unknown} entry */
function isEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
  const { model, thinking, ...extraFields } = /** @type {Record<string, unknown>} */ (entry);
  if (Object.keys(extraFields).length || typeof model !== 'string' || !Array.isArray(thinking)) return false;
  const agent = agents.find(name => model.startsWith(`${name}/`));
  return !!agent && modelId.test(model.slice(agent.length + 1)) &&
    thinking.every(level => levels.some(item => item === level)) && new Set(thinking).size === thinking.length;
}

/** @returns {CatalogEntry[] | undefined} */
export function readCatalog() {
  try {
    const cache = JSON.parse(readFileSync(resolveCatalogPath(), 'utf8'));
    if (!cache || Object.keys(cache).join() !== 'models' || !Array.isArray(cache.models)) return undefined;
    return cache.models.every(isEntry) ? cache.models : undefined;
  } catch {
    return undefined;
  }
}

/** @param {readonly CatalogEntry[]} models */
export function writeCatalog(models) {
  writePrivateJson(resolveCatalogPath(), { models: models.map(({ model, thinking }) => ({ model, thinking })) });
}
