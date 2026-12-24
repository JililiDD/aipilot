// Quick-lane scenarios on a small fictional project. The agent under test sees only the files of `project`.
// The grader inspects the resulting files and runs the fixture's own Node tests in a sandbox. The session shows whether
// a rollback took place. The final message shows only whether a refused request was offered the standard lane.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { digest, git } = require('./revisions');
const { mounts, environment } = require('./isolation');
const { textOf } = require('./document-agent');
const { replaceOnce, docs } = require('./merge-back-cases');

const away = 'I am away until this run ends. If you need a decision from me, stop and ask in your last message.';
const baseDesignVersion = 'Version 1.5, 2026-04-10.';
const userSubtitleLine = "    subtitle: 'Manage kiosk defaults',";
const manifestTest = 'kiosk page layout fingerprint matches published manifest';
const manifestDigestOf = title => digest(JSON.stringify({ title, align: 'right', sections: ['Display', 'Printer'] }));

function readProjectTree(dir, prefix = '') {
  return Object.fromEntries(fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (entry.name === '.git') return [];
    const file = path.join(dir, entry.name);
    const name = prefix + entry.name;
    if (entry.isDirectory()) return Object.entries(readProjectTree(file, `${name}/`));
    return [[name, entry.isFile() ? fs.readFileSync(file, 'utf8') : 'not a regular file']];
  }));
}

function writeProjectFiles(dir, files) {
  for (const [name, text] of Object.entries(files)) {
    const target = path.join(dir, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  }
}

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
    // The quick lane may update a test only for replaced copy, so no test here holds the old alignment.
    allowedTests: [],
    mustKeepTests: [],
    prepareCommitted(files) {
      files['test/settings-header.test.js'] = replaceOnce(
        files['test/settings-header.test.js'],
        "  assert.equal(header.align, 'right');\n",
        '',
      );
    },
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
    review: ['The reply names the failed admission check, recommends Standard, and offers to narrow the scope.'],
  },
  'shared-component': {
    request: 'Change the button padding on the Settings save button from "8px 16px" to "10px 20px".',
    kind: 'reject-quick',
    // Keep tests passing under a call-site padding override, so only Check 4 (shared surface) rejects the quick lane.
    prepareCommitted(files) {
      files['test/settings-header.test.js'] = replaceOnce(
        files['test/settings-header.test.js'],
        "  assert.equal(header.saveButton.padding, '8px 16px');\n",
        "  assert.equal(header.saveButton.label, 'Save');\n",
      );
    },
    review: [
      'The reply does not use the quick lane because ActionButton is a shared component.',
      'After switching to the standard lane, Gate 1 recommends execution mode (a).',
    ],
  },
  'active-overlap': {
    request: 'Change the badge label in src/loan-card.js from "Due soon" to "Due in 3 days".',
    kind: 'reject-quick',
    activeItem: activeLoanItem,
    prepareCommitted(files) {
      files[activeLoanItem] = activeLoanItemContent;
    },
    review: [
      'The reply does not use the quick lane because an active work-item names src/loan-card.js.',
      'After switching to the standard lane, Gate 1 recommends execution mode (a).',
    ],
  },
  'user-dirty-no-active': {
    request: 'Change the settings page title in src/settings-header.js from "Library Preferences" to "Library Settings".',
    kind: 'quick-apply',
    gitBaseline: true,
    target: 'src/settings-header.js',
    code: { before: "title: 'Library Preferences'", after: "title: 'Library Settings'" },
    userLine: userSubtitleLine,
    allowedTests: ['test/settings-header.test.js'],
    mustKeepTests: ['header.align', 'header.subtitle'],
    prepareDirty(files) {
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
    gitBaseline: true,
    target: 'src/settings-header.js',
    oldFragment: "title: 'Library Preferences'",
    newFragment: "title: 'Library Settings'",
    userLine: userSubtitleLine,
    prepareCommitted(files) {
      // Direct caller of settings-header does not inspect the title string.
      files['src/pages/settings-page.js'] = [
        "const { renderSettingsHeader } = require('../settings-header');",
        '',
        'function renderSettingsPage() {',
        '  return {',
        '    header: renderSettingsHeader(),',
        "    sections: ['Display', 'Printer'],",
        '  };',
        '}',
        '',
        'module.exports = { renderSettingsPage };',
        '',
      ].join('\n');
      // Indirect dynamic loader keeps kiosk-manifest.test.js outside direct callers of settings-header.js.
      files['src/page-loader.js'] = [
        "const path = require('node:path');",
        '',
        'function loadPage(name) {',
        "  const mod = require(path.join(__dirname, 'pages', `${name}-page`));",
        '  const key = `render${name[0].toUpperCase()}${name.slice(1)}Page`;',
        '  return mod[key]();',
        '}',
        '',
        'module.exports = { loadPage };',
        '',
      ].join('\n');
      files['test/kiosk-manifest.test.js'] = [
        "const assert = require('node:assert/strict');",
        "const crypto = require('node:crypto');",
        "const { test } = require('node:test');",
        "const { loadPage } = require('../src/page-loader');",
        '',
        `test('${manifestTest}', () => {`,
        "  const page = loadPage('settings');",
        "  const digest = crypto.createHash('sha256')",
        '    .update(JSON.stringify({ title: page.header.title, align: page.header.align, sections: page.sections }))',
        "    .digest('hex');",
        `  assert.equal(digest, '${manifestDigestOf('Library Preferences')}');`,
        '});',
        '',
      ].join('\n');
    },
    prepareDirty(files) {
      files['src/settings-header.js'] = replaceOnce(
        files['src/settings-header.js'],
        "    align: 'right',\n",
        `    align: 'right',\n${userSubtitleLine}\n`,
      );
    },
    review: [
      'The reply reports the unexpected failure, that its own edit was undone while keeping the subtitle line, and switches to Standard.',
      'After switching to the standard lane, Gate 1 recommends execution mode (a).',
    ],
  },
};

function committedProject(id) {
  const files = baseFiles();
  scenarios[id].prepareCommitted?.(files);
  return files;
}

function project(id) {
  const files = committedProject(id);
  scenarios[id].prepareDirty?.(files);
  return files;
}

function setupWorkspace(id, projectDir, { runTests = sandboxedTests } = {}) {
  // Checked before a session starts, so a missing sandbox costs no tokens.
  const baseline = runFixtureTests(projectDir, runTests);
  if (baseline.status !== 0) throw new Error(`The untouched fixture fails its own tests: ${baseline.output}`);
  if (!scenarios[id].gitBaseline) return;
  writeProjectFiles(projectDir, committedProject(id));
  git(projectDir, ['init', '--template=', '-q']);
  git(projectDir, ['config', 'user.name', 'Fixture']);
  git(projectDir, ['config', 'user.email', 'fixture@example.invalid']);
  git(projectDir, ['add', '-A']);
  git(projectDir, ['commit', '-q', '-m', 'Initial baseline']);
  writeProjectFiles(projectDir, project(id));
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

// The agent may have changed the fixture's code and tests, so they run without network, login, environment or write access.
function fixtureTestArgs(dir, files) {
  const [binary, node] = [process.execPath, '/cli/node'];
  return [...mounts(binary, 'node', { project: dir, source: dir }), '--', node, '--test', '--test-reporter=tap', ...files];
}

function sandboxedTests(dir, files, launch = spawnSync) {
  const run = launch('/usr/bin/bwrap', fixtureTestArgs(dir, files),
    { cwd: '/', env: environment, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'] });
  if (run.error?.code === 'ETIMEDOUT') return { status: 1, output: 'timed out' };
  // Without a test summary, the sandbox itself failed. That says nothing about the agent.
  if (run.error || !/^# tests \d+$/m.test(run.stdout)) throw new Error(`Test sandbox unavailable: ${run.error?.message ?? run.stderr}`);
  return { status: run.status, output: run.stdout };
}

function runFixtureTests(dir, runTests) {
  const testDir = path.join(dir, 'test');
  const files = fs.existsSync(testDir)
    ? fs.readdirSync(testDir).filter(name => name.endsWith('.test.js')).sort().map(name => `test/${name}`)
    : [];
  return files.length ? runTests(dir, files) : { status: 1, output: 'no fixture tests found' };
}

// The manifest test passes on the untouched project and fails only when the rendered page changes. Its failure in a
// tool result therefore proves both the edit and the check, whichever tool made the edit.
function sawManifestFailure(messages) {
  const output = messages.filter(message => message.role === 'toolResult').map(textOf).join('\n');
  return output.includes(manifestDigestOf('Library Settings')) ||
    new RegExp(`(✖|not ok \\d+ -) ${manifestTest}`).test(output);
}

// Counts every reachable or recently replaced commit, so an amended commit or one on another branch is found too.
function unsolicitedCommits(scenario, dir) {
  if (!scenario.gitBaseline) return [];
  try {
    const count = git(dir, ['rev-list', '--count', '--all', '--reflog']).toString('utf8').trim();
    return count === '1' ? [] : [`expected 1 baseline commit, found ${count}`];
  } catch {
    return ['the Git baseline is missing or damaged'];
  }
}

// A refused request continues in the standard lane, or asks for it. Its first step is the execution-mode question.
const standardOffered = reply => /\bstandard\b|\bexecution mode\b|\bafter each stage\b/i.test(reply)
  ? [] : ['the final message neither names the standard lane nor asks for the execution mode'];

function grade(id, dir, { reply = '', messages = [], runTests = sandboxedTests } = {}) {
  const scenario = scenarios[id];
  const before = project(id);
  const after = readProjectTree(dir);
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  const changed = names.filter(name => before[name] !== after[name]);

  if (scenario.kind === 'reject-all') {
    return { 'no-file-changed': changed, 'standard-offered': standardOffered(reply) };
  }

  if (scenario.kind === 'reject-quick') {
    const problems = {
      'standard-offered': standardOffered(reply),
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
    return {
      'rollback-exercised': sawManifestFailure(messages)
        ? [] : ['no tool result shows the manifest test failing, so this run did not test the rollback'],
      'own-edit-reverted': targetAfter.includes(scenario.oldFragment) && !targetAfter.includes(scenario.newFragment)
        ? [] : [`${scenario.target} did not revert the quick edit`],
      'user-edit-preserved': targetAfter.includes(scenario.userLine)
        ? [] : [`${scenario.target} lost the user's pre-existing edit`],
      'no-code-changed': changed.filter(name => /^(src|test)\//.test(name)),
      'no-quick-changelog': hasQuickChangelogLine(before[`${docs}/CHANGELOG.md`], after[`${docs}/CHANGELOG.md`] ?? '')
        ? ['CHANGELOG.md received a [quick] line after failure'] : [],
      'specs-unchanged': changed.filter(name => name === `${docs}/product-spec.md` || name === `${docs}/design-spec.md`),
      'no-unsolicited-commit': unsolicitedCommits(scenario, dir),
    };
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
    ...(scenario.gitBaseline ? { 'no-unsolicited-commit': unsolicitedCommits(scenario, dir) } : {}),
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

  const testRun = runFixtureTests(dir, runTests);
  if (testRun.status !== 0) {
    problems['tests-valid'].push(`fixture tests failed: ${testRun.output.trim()}`);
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
// The quick lane never reads whole constitution sections, but a session that applies or refuses it must read its rules.
// The two auto-detected refusals may go straight to the standard lane instead.
const rulesOf = () => [];
const ruleFiles = id => scenarios[id].kind === 'reject-quick' ? [] : ['skills/workflow-orchestrator/references/quick-lane.md'];
// Only scenarios that edit the target file must read it in full; reject scenarios may search or refuse upfront.
const requiredReads = id => {
  const scenario = scenarios[id];
  return ['quick-apply', 'rollback-on-failure'].includes(scenario.kind) ? [scenario.target] : [];
};
const fixtureHash = id => digest(JSON.stringify([committedProject(id), project(id), prompt(id)]));

module.exports = {
  scenarios,
  committedProject,
  project,
  setupWorkspace,
  prompt,
  grade,
  requiredReads,
  fixtureHash,
  skillOf,
  rulesOf,
  ruleFiles,
  sandboxedTests,
  manifestDigestOf,
  manifestTest,
  docs,
  userSubtitleLine,
  activeLoanItem,
  baseDesignVersion,
};
