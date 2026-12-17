import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readCatalog, resolveCatalogPath, writeCatalog } from '../skills/workflow-orchestrator/scripts/catalog-cache.mjs';

const models = [{ model: 'claude/opus', thinking: ['low', 'high'] }, { model: 'agy/quick-high', thinking: [] }];

// The cache follows HOME and the CLI account directories, so each test gets its own.
function useTempHome(t) {
  const saved = { HOME: process.env.HOME, CODEX_HOME: process.env.CODEX_HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
  const dir = mkdtempSync(join(tmpdir(), 'aipilot-catalog-'));
  process.env.HOME = dir;
  delete process.env.CODEX_HOME;
  delete process.env.CLAUDE_CONFIG_DIR;
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function writeRaw(value) {
  mkdirSync(join(process.env.HOME, '.aipilot'), { recursive: true });
  writeFileSync(resolveCatalogPath(), typeof value === 'string' ? value : JSON.stringify(value));
}

test('a written catalog holds only model IDs and levels in an owner-only file', t => {
  useTempHome(t);
  writeCatalog([{ ...models[0], nativeModel: 'private' }, models[1]]);
  assert.deepEqual(readCatalog(), models);
  assert.equal(statSync(resolveCatalogPath()).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(readFileSync(resolveCatalogPath(), 'utf8')), { models });
});

test('a catalog written under other CLI account directories is not read', t => {
  useTempHome(t);
  process.env.CODEX_HOME = '/elsewhere';
  writeCatalog(models);
  assert.deepEqual(readCatalog(), models);
  delete process.env.CODEX_HOME;
  assert.equal(readCatalog(), undefined);
});

test('a missing, unreadable or malformed catalog is ignored', t => {
  useTempHome(t);
  assert.equal(readCatalog(), undefined);
  for (const value of [
    'not json',
    null,
    { models: 'all' },
    { models, version: 1 },
    { models: [{ model: 'evil/opus', thinking: [] }] },
    { models: [{ model: 'claude/../opus', thinking: [] }] },
    { models: [{ model: 'claude/opus', thinking: ['huge'] }] },
    { models: [{ model: 'claude/opus', thinking: ['low', 'low'] }] },
    { models: [{ model: 'claude/opus', thinking: [], extra: true }] },
  ]) {
    writeRaw(value);
    assert.equal(readCatalog(), undefined, JSON.stringify(value));
  }
});
