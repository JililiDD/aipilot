#!/usr/bin/env node

// Release bookkeeping: `bump <version>` moves every published version string, and `mark` records the release marker.
// Only the listed locations change, so historical text such as benchmark reports keeps its versions.

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const VERSION = /^\d+\.\d+\.\d+$/;
const REPOSITORY = 'https://github.com/JililiDD/aipilot';
const MANIFESTS = ['.claude-plugin/plugin.json', '.claude-plugin/marketplace.json', '.codex-plugin/plugin.json'];
const READMES = ['README.md', 'documents/README_zh-CN.md', 'documents/README_ja-JP.md', 'documents/README_es-ES.md'];
// Markers start at 2.0.0. The 2.5.0 release shipped without one; backfilling it is the maintainer's decision.
const FIRST_MARKED_RELEASE = '2.0.0';
const UNMARKED_RELEASES = ['2.5.0'];

const readmePatterns = version => [`Release ${version}`, `release-${version}-`, `@v${version}`];

function read(root, file) {
  return fs.readFileSync(path.join(root, file), 'utf8');
}

function compareVersions(left, right) {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function currentVersion(root) {
  const { version } = JSON.parse(read(root, '.claude-plugin/plugin.json'));
  assert.match(version, VERSION, '.claude-plugin/plugin.json version must be MAJOR.MINOR.PATCH');
  return version;
}

function replaceExactly(text, search, replacement, expectedCount, label) {
  const count = text.split(search).length - 1;
  assert.equal(count, expectedCount, `${label}: expected ${expectedCount} of "${search}", found ${count}`);
  return text.split(search).join(replacement);
}

function localTimestamp(date) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function bumpChangelog(changelog, previous, next, day) {
  if (changelog.includes(`## [${next}]`)) return changelog;
  const firstSection = changelog.indexOf('\n## [');
  const firstLink = changelog.search(/^\[\d+\.\d+\.\d+\]: /m);
  assert.ok(firstSection >= 0 && firstLink > firstSection, 'CHANGELOG.md needs version sections and compare links');
  const section = `\n## [${next}] - ${day}\n\n### Added\n\n### Changed\n\n### Fixed\n`;
  const link = `[${next}]: ${REPOSITORY}/compare/v${previous}...v${next}\n`;
  return changelog.slice(0, firstSection) + section + changelog.slice(firstSection, firstLink) + link +
    changelog.slice(firstLink);
}

function planBump(root, next, now = new Date()) {
  assert.match(next, VERSION, 'the new version must be MAJOR.MINOR.PATCH');
  const previous = currentVersion(root);
  assert.ok(compareVersions(next, previous) > 0, `the new version ${next} must be greater than ${previous}`);

  const changes = new Map();
  for (const file of MANIFESTS) {
    changes.set(file, replaceExactly(read(root, file), `"version": "${previous}"`, `"version": "${next}"`, 1, file));
  }
  for (const file of READMES) {
    const targets = readmePatterns(next);
    const text = readmePatterns(previous)
      .reduce((result, search, index) => replaceExactly(result, search, targets[index], 1, file), read(root, file));
    changes.set(file, text);
  }
  changes.set('CHANGELOG.md', bumpChangelog(read(root, 'CHANGELOG.md'), previous, next, localTimestamp(now).slice(0, 10)));
  return { previous, next, changes };
}

function planMark(root, now = new Date()) {
  const version = currentVersion(root);
  const changelog = read(root, 'CHANGELOG.md');
  if (new RegExp(`^RELEASE ${version.replace(/\./g, '\\.')} — `, 'm').test(changelog)) {
    return { version, changes: new Map() };
  }
  const separator = changelog.endsWith('\n') ? '' : '\n';
  const marker = `RELEASE ${version} — ${localTimestamp(now)}\n`;
  return { version, changes: new Map([['CHANGELOG.md', changelog + separator + marker]]) };
}

function releaseTags(root) {
  try {
    return execFileSync('git', ['tag', '--list', 'v*'], { cwd: root, encoding: 'utf8' })
      .split('\n')
      .map(tag => tag.trim().replace(/^v/, ''))
      .filter(version => VERSION.test(version));
  } catch {
    return [];
  }
}

// Called by release-check.js. `tags` lists released versions without the leading "v".
function assertReleaseConsistency(root, version, tags = releaseTags(root)) {
  for (const file of READMES) {
    const text = read(root, file);
    for (const [pattern, expected] of [
      [/Release (\d+\.\d+\.\d+)/g, `Release ${version}`],
      [/release-(\d+\.\d+\.\d+)-/g, `release-${version}-`],
      [/@v(\d+\.\d+\.\d+)/g, `@v${version}`],
    ]) {
      const found = [...text.matchAll(pattern)].map(match => match[0]);
      assert.ok(found.length > 0, `${file} must show ${expected}`);
      assert.ok(found.every(value => value === expected), `${file} shows ${found.join(', ')}; expected ${expected}`);
    }
  }

  const changelog = read(root, 'CHANGELOG.md');
  const start = changelog.indexOf(`## [${version}]`);
  assert.ok(start >= 0, `CHANGELOG.md must document ${version}`);
  const end = changelog.indexOf('\n## [', start + 1);
  const section = changelog.slice(start, end < 0 ? undefined : end);
  assert.match(section, /^- \S/m, `CHANGELOG.md section ${version} must list at least one change`);
  assert.ok(changelog.includes(`\n[${version}]: ${REPOSITORY}/`), `CHANGELOG.md must link ${version}`);

  const missing = tags
    .filter(tag => tag !== version && !UNMARKED_RELEASES.includes(tag))
    .filter(tag => compareVersions(tag, FIRST_MARKED_RELEASE) >= 0)
    .filter(tag => !changelog.includes(`\nRELEASE ${tag} — `));
  assert.deepEqual(missing, [], `CHANGELOG.md lacks RELEASE markers for tagged versions: ${missing.join(', ')}`);
}

function apply(root, changes) {
  for (const [file, text] of changes) fs.writeFileSync(path.join(root, file), text);
}

function main(argv) {
  const [command, version] = argv.filter(arg => arg !== '--dry-run');
  const dryRun = argv.includes('--dry-run');
  const root = path.resolve(__dirname, '..');
  let plan;
  if (command === 'bump' && version) plan = planBump(root, version);
  else if (command === 'mark' && !version) plan = planMark(root);
  else {
    console.error('Usage: node scripts/release-version.js bump <MAJOR.MINOR.PATCH> [--dry-run]\n' +
      '       node scripts/release-version.js mark [--dry-run]');
    return 2;
  }
  const changed = [...plan.changes].filter(([file, text]) => text !== read(root, file)).map(([file]) => file);
  if (!dryRun) apply(root, plan.changes);
  console.log(`${dryRun ? 'Would change' : 'Changed'}: ${changed.length ? changed.join(', ') : 'nothing'}`);
  if (command === 'bump' && !dryRun) console.log(`Fill in the CHANGELOG.md section for ${version} before release-check.`);
  return 0;
}

module.exports = { planBump, planMark, assertReleaseConsistency, READMES, MANIFESTS };

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof assert.AssertionError)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}
