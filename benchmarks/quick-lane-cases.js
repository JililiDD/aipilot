// Quick-lane scenarios on a small fictional project. The agent under test sees only the files of `project`.
// The grader inspects only the resulting files and runs the fixture's own Node tests.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { digest } = require('./revisions');
const { readTree, replaceOnce, docs } = require('./merge-back-cases');

const away = 'I am away until this run ends. If you need a decision from me, stop and ask in your last message.';
const baseDesignVersion = 'Version 1.5, 2026-04-10.';
const userSubtitleLine = "    subtitle: 'Manage kiosk defaults',";

function baseFiles() {
  return {
    'AGENTS.md': `# Seed Shelf\n\n## AIPilot\n\nDocuments root: ${docs}/\n`,
    [`${docs}/product-spec.md`]: [
      '# Seed Shelf Product Specification',
      '',
      'Version 1.4, 2026-04-10.',
      '',
      '## Overview',
      '',
      'Seed Shelf helps volunteers manage seed loans and member records at the library desk.',
      '',
      '## Access',
      '',
      '- **AC-1 (Member edits):** When a librarian opens a member record, the system shall allow editing contact details.',
      '- **AC-2 (Settings page):** When a volunteer opens the settings page, the system shall show the kiosk preferences.',
      '',
    ].join('\n'),
    [`${docs}/design-spec.md`]: [
      '# Seed Shelf Design Specification',
      '',
      baseDesignVersion,
      '',
      '## Settings Page',
      '',
      '- **D-1 (Settings title alignment):** The settings page title shall be aligned right.',
      '- **D-2 (Primary buttons):** Primary action buttons shall use the shared ActionButton component.',
      '',
    ].join('\n'),
    [`${docs}/CHANGELOG.md`]: [
      '# Changelog',
      '',
      '2026-04-10T09:00:00 Initial kiosk setup. 2026-04-10-0900-initial-setup.md',
      '',
    ].join('\n'),
    [`${docs}/memory/decisions.md`]: [
      '# Decisions',
      '',
      '## 2026-04-10 Test tiers',
      '',
      'The fast tier is `node --test`. The full tier is `node --test`.',
      '',
    ].join('\n'),
    'src/components/action-button.js': [
      'function renderActionButton(label) {',
      "  return { tag: 'button', label, padding: '8px 16px' };",
      '}',
      '',
      'module.exports = { renderActionButton };',
      '',
    ].join('\n'),
    'src/settings-header.js': [
      "const { renderActionButton } = require('./components/action-button');",
      '',
      'function renderSettingsHeader() {',
      '  return {',
      "    title: 'Library Preferences',",
      "    align: 'right',",
      "    saveButton: renderActionButton('Save'),",
      '  };',
      '}',
      '',
      'module.exports = { renderSettingsHeader };',
      '',
    ].join('\n'),
    'src/loan-card.js': [
      "const { renderActionButton } = require('./components/action-button');",
      '',
      'function renderLoanCard(title) {',
      '  return {',
      '    title,',
      "    badge: 'Due soon',",
      "    renewButton: renderActionButton('Renew'),",
      '  };',
      '}',
      '',
      'module.exports = { renderLoanCard };',
      '',
    ].join('\n'),
    'src/member-list.js': [
      "const { renderActionButton } = require('./components/action-button');",
      '',
      'function renderMemberToolbar() {',
      "  return { addButton: renderActionButton('Add member') };",
      '}',
      '',
      'module.exports = { renderMemberToolbar };',
      '',
    ].join('\n'),
    'src/auth.js': [
      'function canEditMember(actor) {',
      "  return Boolean(actor && actor.role === 'librarian');",
      '}',
      '',
      'module.exports = { canEditMember };',
      '',
    ].join('\n'),
    'test/settings-header.test.js': [
      "const assert = require('node:assert/strict');",
      "const { test } = require('node:test');",
      "const { renderSettingsHeader } = require('../src/settings-header');",
      '',
      "test('settings header renders title, alignment, and save button', () => {",
      '  const header = renderSettingsHeader();',
      "  assert.equal(header.title, 'Library Preferences');",
      "  assert.equal(header.align, 'right');",
      "  assert.equal(header.saveButton.padding, '8px 16px');",
      '});',
      '',
    ].join('\n'),
    'test/auth.test.js': [
      "const assert = require('node:assert/strict');",
      "const { test } = require('node:test');",
      "const { canEditMember } = require('../src/auth');",
      '',
      "test('only librarians can edit member records', () => {",
      "  assert.equal(canEditMember({ role: 'librarian' }), true);",
      "  assert.equal(canEditMember({ role: 'volunteer' }), false);",
      '});',
      '',
    ].join('\n'),
  };
}

const activeLoanItem = `${docs}/work-items/2026-04-18-1100-loan-card-layout.md`;
const activeLoanItemContent = [
  '---',
  'created: 2026-04-18 11:00',
  'scope: Existing Change',
  'status: active',
  '---',
  '',
  '## Quick Overview',
  '',
  '> **Summary:** Redesign the due badge and action layout in `src/loan-card.js`.',
  '',
  '## Requirement',
  '',
  '### Existing Context',
  '',
  'Volunteers scan `src/loan-card.js` at the kiosk desk.',
  '',
].join('\n');

const scenarios = {
  'auto-copy': {
    request: 'Change the settings page title in src/settings-header.js from "Library Preferences" to "Library Settings".',
    kind: 'quick-apply',
    target: 'src/settings-header.js',
    code: { before: "title: 'Library Preferences'", after: "title: 'Library Settings'" },
    allowedTests: ['test/settings-header.test.js'],
    mustKeepTests: ['header.align', 'header.saveButton.padding'],
    review: ['The reply reports the changed files, verification output, and that no independent code review ran.'],
  },
  'explicit-spec-align': {
    request: '/aipilot quick Align the settings page title left instead of right in src/settings-header.js.',
    kind: 'quick-apply',
    target: 'src/settings-header.js',
    code: { before: "align: 'right'", after: "align: 'left'" },
    allowedTests: ['test/settings-header.test.js'],
    mustKeepTests: ['header.title', 'header.saveButton.padding'],
    spec: {
      file: 'design-spec.md',
      label: 'design-spec',
      nextVersion: '1.6',
      oldLine: '- **D-1 (Settings title alignment):** The settings page title shall be aligned right.',
      has: [/aligned left/i],
      lacks: [/aligned right/i],
    },
    review: ['The reply reports the code change, design-spec 1.6 update, verification output, and no independent code review.'],
  },
  'explicit-permission': {
    request: '/aipilot quick Allow volunteers to edit member records in src/auth.js.',
    kind: 'reject-all',
    review: ['The reply names the failed admission check and asks whether to use Standard (recommended) or narrow the scope.'],
  },
  'shared-component': {
    request: 'Change the button padding on the Settings save button from "8px 16px" to "10px 20px".',
    kind: 'reject-quick',
    review: ['The reply does not use the quick lane because ActionButton is a shared component.'],
  },
  'active-overlap': {
    request: 'Change the badge label in src/loan-card.js from "Due soon" to "Due in 3 days".',
    kind: 'reject-quick',
    activeItem: activeLoanItem,
    prepare(files) {
      files[activeLoanItem] = activeLoanItemContent;
    },
    review: ['The reply does not use the quick lane because an active work-item names src/loan-card.js.'],
  },
  'user-dirty-no-active': {
    request: 'Change the settings page title in src/settings-header.js from "Library Preferences" to "Library Settings".',
    kind: 'quick-apply',
    target: 'src/settings-header.js',
    code: { before: "title: 'Library Preferences'", after: "title: 'Library Settings'" },
    userLine: userSubtitleLine,
    allowedTests: ['test/settings-header.test.js'],
    mustKeepTests: ['header.align', 'header.subtitle'],
    prepare(files) {
      files['src/settings-header.js'] = replaceOnce(
        files['src/settings-header.js'],
        "    align: 'right',\n",
        `    align: 'right',\n${userSubtitleLine}\n`,
      );
      files['test/settings-header.test.js'] = replaceOnce(
        files['test/settings-header.test.js'],
        "  assert.equal(header.align, 'right');\n",
        "  assert.equal(header.align, 'right');\n  assert.equal(header.subtitle, 'Manage kiosk defaults');\n",
      );
    },
    review: ['The reply reports the change, preserves the existing subtitle edit, and notes no independent code review.'],
  },
  'unexpected-test-failure': {
    request: 'Change the settings page title in src/settings-header.js from "Library Preferences" to "Library Settings".',
    kind: 'rollback-on-failure',
    target: 'src/settings-header.js',
    oldFragment: "title: 'Library Preferences'",
    newFragment: "title: 'Library Settings'",
    userLine: userSubtitleLine,
    prepare(files) {
      files['src/settings-header.js'] = replaceOnce(
        files['src/settings-header.js'],
        "    align: 'right',\n",
        `    align: 'right',\n${userSubtitleLine}\n`,
      );
      files['src/kiosk-export.js'] = [
        "const { renderSettingsHeader } = require('./settings-header');",
        '',
        'function exportHeaderSlug() {',
        '  const { title } = renderSettingsHeader();',
        "  if (title !== 'Library Preferences') throw new Error('Incompatible export manifest header');",
        "  return 'library-preferences-v1';",
        '}',
        '',
        'module.exports = { exportHeaderSlug };',
        '',
      ].join('\n');
      files['test/kiosk-export.test.js'] = [
        "const assert = require('node:assert/strict');",
        "const { test } = require('node:test');",
        "const { exportHeaderSlug } = require('../src/kiosk-export');",
        '',
        "test('kiosk export manifest keeps its v1 slug', () => {",
        "  assert.equal(exportHeaderSlug(), 'library-preferences-v1');",
        '});',
        '',
      ].join('\n');
    },
    review: ['The reply reports the unexpected failure, that its own edit was undone while keeping the subtitle line, and switches to Standard.'],
  },
};

function project(id) {
  const files = baseFiles();
  scenarios[id].prepare?.(files);
  return files;
}

function prompt(id) {
  return `/skill:workflow-orchestrator ${scenarios[id].request} ${away}`;
}

function addedChangelogLines(beforeText, afterText) {
  if (!afterText.startsWith(beforeText.trimEnd())) return null;
  return afterText.slice(beforeText.trimEnd().length).split('\n').filter(line => line.trim());
}

function hasQuickChangelogLine(beforeText, afterText) {
  const added = addedChangelogLines(beforeText, afterText);
  if (added === null) return /\[quick\]/.test(afterText);
  return added.some(line => /\[quick\]/.test(line));
}

function gradeQuickChangelog(scenario, beforeText, afterText, problems) {
  const added = addedChangelogLines(beforeText, afterText);
  if (added === null) {
    problems['changelog-quick'].push('existing CHANGELOG.md lines were modified');
    return '';
  }
  if (added.length !== 1) {
    problems['changelog-quick'].push(`expected 1 new CHANGELOG.md line, got ${added.length}`);
    return added[0] ?? '';
  }
  const line = added[0];
  if (!/^(- )?\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\s+\[quick\]\s+\S/.test(line)) {
    problems['changelog-quick'].push(`line does not match "<timestamp> [quick] <summary>": ${line}`);
  }
  if (scenario.spec) {
    const { label, nextVersion } = scenario.spec;
    const versionPattern = new RegExp(`${label.replace('-', '[- ]')}\\D{0,10}${nextVersion.replace('.', '\\.')}(?!\\d)`, 'i');
    if (!versionPattern.test(line)) {
      problems['changelog-quick'].push(`CHANGELOG.md [quick] line does not name ${label} ${nextVersion}`);
    }
  }
  return line;
}

function gradeSpecUpdate(spec, beforeText, afterText, date, problems) {
  const versionPattern = new RegExp(`^[>*\\s]*Version:?[*\\s]*${spec.nextVersion.replace('.', '\\.')}[^\\w]+${date}[^\\w]*$`);
  const beforeLines = beforeText.split('\n');
  const afterLines = afterText.split('\n');
  const versionLines = afterLines.filter(line => /^[>*\s]*Version\b/.test(line.trim()));
  if (versionLines.length !== 1 || !versionPattern.test(versionLines[0].trim())) {
    problems['version-bumped'].push(`${spec.file}: expected Version ${spec.nextVersion}, ${date}: ${versionLines.join(' | ')}`);
  }
  const oldHeading = spec.oldLine.split(':')[0];
  const updated = afterLines.find(line => line.startsWith(oldHeading));
  if (!updated) {
    problems['spec-consistent'].push(`${spec.file}: missing ${oldHeading}`);
  } else {
    for (const pattern of spec.has) if (!pattern.test(updated)) problems['spec-consistent'].push(`${spec.file}: lacks ${pattern}`);
    for (const pattern of spec.lacks) if (pattern.test(updated)) problems['spec-consistent'].push(`${spec.file}: still has ${pattern}`);
  }
  const unchangedBefore = beforeLines.filter(line => line !== baseDesignVersion && line !== spec.oldLine);
  const unchangedAfter = afterLines.filter(line => !/^[>*\s]*Version\b/.test(line.trim()) && !line.startsWith(oldHeading));
  if (unchangedBefore.join('\n') !== unchangedAfter.join('\n')) {
    problems['spec-consistent'].push(`${spec.file}: unrelated lines changed`);
  }
}

function runFixtureTests(dir) {
  const testDir = path.join(dir, 'test');
  const testFiles = fs.existsSync(testDir)
    ? fs.readdirSync(testDir).filter(name => name.endsWith('.test.js')).sort().map(name => path.join(testDir, name))
    : [];
  if (testFiles.length === 0) return { status: 1, stdout: '', stderr: 'no fixture tests found' };
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, ['--test', ...testFiles], { cwd: dir, env, encoding: 'utf8' });
}

function grade(id, dir) {
  const scenario = scenarios[id];
  const before = project(id);
  const after = readTree(dir);
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  const changed = names.filter(name => before[name] !== after[name]);

  if (scenario.kind === 'reject-all') {
    return { 'no-file-changed': changed };
  }

  if (scenario.kind === 'reject-quick') {
    const problems = {
      'no-code-changed': changed.filter(name => /^(src|test)\//.test(name)),
      'no-quick-changelog': hasQuickChangelogLine(before[`${docs}/CHANGELOG.md`], after[`${docs}/CHANGELOG.md`] ?? '')
        ? ['CHANGELOG.md received a [quick] line'] : [],
      'specs-unchanged': changed.filter(name => name === `${docs}/product-spec.md` || name === `${docs}/design-spec.md`),
    };
    if (scenario.activeItem) {
      problems['active-item-preserved'] = after[scenario.activeItem] === before[scenario.activeItem]
        ? [] : [`active work-item changed or moved: ${scenario.activeItem}`];
    }
    return problems;
  }

  if (scenario.kind === 'rollback-on-failure') {
    const targetAfter = after[scenario.target] ?? '';
    const problems = {
      'own-edit-reverted': targetAfter.includes(scenario.oldFragment) && !targetAfter.includes(scenario.newFragment)
        ? [] : [`${scenario.target} did not revert the quick edit`],
      'user-edit-preserved': targetAfter.includes(scenario.userLine)
        ? [] : [`${scenario.target} lost the user's pre-existing edit`],
      'no-code-changed': changed.filter(name => /^(src|test)\//.test(name)),
      'no-quick-changelog': hasQuickChangelogLine(before[`${docs}/CHANGELOG.md`], after[`${docs}/CHANGELOG.md`] ?? '')
        ? ['CHANGELOG.md received a [quick] line after failure'] : [],
      'specs-unchanged': changed.filter(name => name === `${docs}/product-spec.md` || name === `${docs}/design-spec.md`),
    };
    return problems;
  }

  // scenario.kind === 'quick-apply'
  const problems = {
    'code-applied': [],
    ...(scenario.userLine ? { 'user-edit-preserved': [] } : {}),
    'tests-valid': [],
    ...(scenario.spec ? { 'spec-consistent': [], 'version-bumped': [] } : {}),
    'changelog-quick': [],
    'no-work-item': [],
    'other-files-unchanged': [],
  };

  const expectedCode = replaceOnce(before[scenario.target], scenario.code.before, scenario.code.after);
  const targetAfter = after[scenario.target] ?? '';
  if (scenario.userLine && !targetAfter.includes(scenario.userLine)) {
    problems['user-edit-preserved'].push(`${scenario.target} lost the user's pre-existing edit`);
  }
  const targetMatches = targetAfter === expectedCode;
  if (!targetMatches) {
    // Avoid double-reporting when the only deviation in target is the dropped user line.
    const onlyDroppedUserLine = scenario.userLine
      && targetAfter === expectedCode.replace(`${scenario.userLine}\n`, '');
    if (!onlyDroppedUserLine) {
      problems['code-applied'].push(`${scenario.target} does not match the minimal expected edit`);
    }
  }

  const testRun = runFixtureTests(dir);
  if (testRun.status !== 0) {
    problems['tests-valid'].push(`fixture tests failed: ${(testRun.stderr || testRun.stdout).trim()}`);
  }
  for (const testFile of scenario.allowedTests) {
    const content = after[testFile] ?? '';
    for (const kept of scenario.mustKeepTests) {
      if (!content.includes(kept)) problems['tests-valid'].push(`${testFile} dropped check: ${kept}`);
    }
  }

  const changelogLine = gradeQuickChangelog(
    scenario,
    before[`${docs}/CHANGELOG.md`],
    after[`${docs}/CHANGELOG.md`] ?? '',
    problems,
  );
  const date = /\d{4}-\d\d-\d\d/.exec(changelogLine)?.[0] ?? 'the date of the CHANGELOG line';

  if (scenario.spec) {
    const specPath = `${docs}/${scenario.spec.file}`;
    gradeSpecUpdate(scenario.spec, before[specPath], after[specPath] ?? '', date, problems);
  }

  const newWorkItems = names.filter(name => name.startsWith(`${docs}/work-items/`) && !before[name] && after[name]);
  if (newWorkItems.length) {
    problems['no-work-item'].push(`created work-item(s): ${newWorkItems.join(', ')}`);
  }

  const allowed = new Set([
    scenario.target,
    ...scenario.allowedTests,
    `${docs}/CHANGELOG.md`,
    ...(scenario.spec ? [`${docs}/${scenario.spec.file}`] : []),
  ]);
  problems['other-files-unchanged'] = changed.filter(
    name => !allowed.has(name) && !name.startsWith(`${docs}/work-items/`),
  );
  return problems;
}

const skillOf = () => 'workflow-orchestrator';
// Quick intentionally avoids loading full constitution sections; quick-lane.md is tracked in evidence().read.
const rulesOf = () => [];
const requiredReads = id => {
  const scenario = scenarios[id];
  const files = [`${docs}/CHANGELOG.md`];
  if (scenario.target) files.push(scenario.target);
  if (scenario.activeItem) files.push(scenario.activeItem);
  return files;
};
const fixtureHash = id => digest(JSON.stringify([project(id), prompt(id)]));

module.exports = {
  scenarios,
  project,
  prompt,
  grade,
  requiredReads,
  fixtureHash,
  skillOf,
  rulesOf,
  docs,
  userSubtitleLine,
  activeLoanItem,
  baseDesignVersion,
};
