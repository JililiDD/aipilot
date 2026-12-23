#!/usr/bin/env node

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const checker = path.join(root, 'skills/workflow-orchestrator/scripts/check-ids.js');

function check(files) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aipilot-ids-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      const file = path.join(directory, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    }
    return spawnSync(process.execPath, [checker, directory], { encoding: 'utf8' });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

test('a removed highest ID stays used through the merged work-item or the changelog', () => {
  const result = check({
    'product-spec.md': '- **AC-7 (Save):** When the user saves, the system shall store the note.\n',
    'design-spec.md': '- **D-3 (Color):** The system shall show errors in red.\n',
    'CHANGELOG.md': '2026-01-02T10:00:00 Removed the export (D-12). 2026-01-01-1000-remove-export.md\n',
    'work-items/merged/2026-01-01-1000-remove-export.md': '- `Remove AC-9 from Export: the user can export notes`\n',
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /next unused: AC-10, D-13$/m);
});

test('active work-items reserve their IDs, and an older spec continues its own prefix', () => {
  const result = check({
    'product-spec.md': '- **R-169 (Tags):** The system shall show tags.\n',
    'work-items/2026-01-01-1000-first.md': '- **R-170 (Sort):** The system shall sort tags.\n- **D-40 (Chip):** The system shall show chips.\n',
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /D-41\b/);
  assert.match(result.stdout, /R-171\b/);
});

test('an ID that one spec defines twice is reported, and a citation is not a definition', () => {
  const result = check({
    'design-spec.md': '- **D-40 (Chip):** The system shall show chips.\n- The chip follows D-40.\n- **D-40 (Menu):** The system shall show a menu.\n',
    'work-items/2026-01-01-1000-first.md': '- **D-40 (Chip):** The system shall show chips.\n',
  });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /design-spec\.md:3: D-40 is already defined at line 1\./);
  assert.match(result.stdout, /next unused: AC-1, D-41$/m);
  assert.match(result.stdout, /1 duplicate ID\(s\)/);
});

test('the end of an ID range counts as used, however the range is written', () => {
  for (const range of ['R-221–224', 'R-221—224', 'R-221-224', 'R-221-R-224', 'R-221–R-224', 'R-221 through R-224', '`R-221`–`R-224`', 'R-221, R-224']) {
    const result = check({ 'CHANGELOG.md': `2026-01-02T10:00:00 Removed the reminder (${range}). 2026-01-01-1000-remove-reminder.md\n` });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /\bR-225$/m, range);
  }
});

test('dates, sizes, and longer codes are not criterion IDs', () => {
  const result = check({ 'product-spec.md': 'See D-2026-01-02, D-2026-01, card-D-88, card-D-88-99, and AC-5x.\n' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /next unused: AC-1, D-1$/m);
});

test('a number after an ID is a range end only when it is joined to the ID and higher', () => {
  const result = check({ 'product-spec.md': 'D-4 — 44 px. D-4–44px. D-4 to 50 games. D-4–2. AC-3–D-90x.\n' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /next unused: AC-4, D-5$/m);
});

test('a missing directory and a missing argument fail', () => {
  const missing = spawnSync(process.execPath, [checker, path.join(os.tmpdir(), 'aipilot-missing-documents-root')], { encoding: 'utf8' });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /check-ids: cannot read/);
  const empty = spawnSync(process.execPath, [checker], { encoding: 'utf8' });
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /check-ids: usage:/);
});
