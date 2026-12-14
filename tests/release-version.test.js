#!/usr/bin/env node

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const { planBump, planMark, assertReleaseConsistency, READMES, MANIFESTS } = require('../scripts/release-version');

const root = path.resolve(__dirname, '..');
const UNRELATED = 'benchmarks/BASELINE.md';

function copyRelease() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aipilot-release-'));
  for (const file of [...MANIFESTS, ...READMES, 'CHANGELOG.md', UNRELATED]) {
    fs.mkdirSync(path.join(directory, path.dirname(file)), { recursive: true });
    fs.copyFileSync(path.join(root, file), path.join(directory, file));
  }
  return directory;
}

function withCopy(run) {
  const directory = copyRelease();
  try {
    run(directory);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

function write(directory, changes) {
  for (const [file, text] of changes) fs.writeFileSync(path.join(directory, file), text);
}

function read(directory, file) {
  return fs.readFileSync(path.join(directory, file), 'utf8');
}

const NOW = new Date(2030, 0, 2, 3, 4, 5);

test('bump moves every published version string and nothing else', () => {
  withCopy(directory => {
    const { previous, changes } = planBump(directory, '9.0.0', NOW);
    assert.deepEqual([...changes.keys()].sort(), [...MANIFESTS, ...READMES, 'CHANGELOG.md'].sort());
    write(directory, changes);

    for (const file of [...MANIFESTS, ...READMES]) {
      const text = read(directory, file);
      assert.ok(!text.includes(previous), `${file} still shows ${previous}`);
      assert.ok(text.includes('9.0.0'), `${file} lacks 9.0.0`);
    }
    assert.equal(read(directory, UNRELATED), read(root, UNRELATED), 'historical text keeps its versions');

    const changelog = read(directory, 'CHANGELOG.md');
    assert.ok(changelog.indexOf('## [9.0.0] - 2030-01-02') < changelog.indexOf(`## [${previous}]`));
    assert.ok(changelog.includes(`[9.0.0]: https://github.com/JililiDD/aipilot/compare/v${previous}...v9.0.0\n[${previous}]:`));
  });
});

test('a bumped tree fails release consistency until its CHANGELOG section lists a change', () => {
  withCopy(directory => {
    write(directory, planBump(directory, '9.0.0', NOW).changes);
    assert.throws(() => assertReleaseConsistency(directory, '9.0.0', []), /must list at least one change/);

    const changelog = read(directory, 'CHANGELOG.md').replace('### Added\n', '### Added\n\n- A change.\n');
    fs.writeFileSync(path.join(directory, 'CHANGELOG.md'), changelog);
    assertReleaseConsistency(directory, '9.0.0', []);
  });
});

test('bump stops when a README does not show the current version exactly once', () => {
  withCopy(directory => {
    const file = path.join(directory, READMES[2]);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/@v\d+\.\d+\.\d+/, '@v0.0.1'));
    assert.throws(() => planBump(directory, '9.0.0', NOW), /README_ja-JP\.md: expected 1 of "@v/);
  });
});

test('bump refuses a version that does not move forward', () => {
  withCopy(directory => {
    const { version } = JSON.parse(read(directory, '.claude-plugin/plugin.json'));
    assert.throws(() => planBump(directory, version, NOW), /must be greater than/);
    assert.throws(() => planBump(directory, '9.0', NOW), /MAJOR\.MINOR\.PATCH/);
  });
});

test('release consistency rejects a stale translated badge', () => {
  withCopy(directory => {
    const { version } = JSON.parse(read(directory, '.claude-plugin/plugin.json'));
    assertReleaseConsistency(directory, version, []);
    const file = path.join(directory, 'documents/README_es-ES.md');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(`release-${version}-`, 'release-1.0.0-'));
    assert.throws(() => assertReleaseConsistency(directory, version, []), /README_es-ES\.md shows release-1\.0\.0-/);
  });
});

test('every earlier tag from 2.0.0 needs a RELEASE marker, except the current version', () => {
  withCopy(directory => {
    const { version } = JSON.parse(read(directory, '.claude-plugin/plugin.json'));
    assertReleaseConsistency(directory, version, ['1.2.0', '2.4.0', '2.5.0', version]);
    const tags = execFileSync('git', ['tag', '--list', 'v*'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
    assertReleaseConsistency(directory, version, tags.map(tag => tag.slice(1)));
    assert.throws(
      () => assertReleaseConsistency(directory, version, ['2.4.0', '2.4.9']),
      /lacks RELEASE markers for tagged versions: 2\.4\.9/,
    );
  });
});

test('mark appends one local-time marker and is idempotent', () => {
  withCopy(directory => {
    write(directory, planBump(directory, '9.0.0', NOW).changes);
    const { changes } = planMark(directory, NOW);
    write(directory, changes);
    assert.ok(read(directory, 'CHANGELOG.md').endsWith('\nRELEASE 9.0.0 — 2030-01-02T03:04:05\n'));
    assert.equal(planMark(directory, NOW).changes.size, 0);
  });
});
