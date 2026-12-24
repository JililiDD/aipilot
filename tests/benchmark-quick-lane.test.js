const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { passed } = require('../benchmarks/document-agent');
const { git } = require('../benchmarks/revisions');
const { preparePlan, evidence } = require('../benchmarks/quick-lane');
const {
  scenarios,
  project,
  setupWorkspace,
  prompt,
  grade,
  docs,
  userSubtitleLine,
  activeLoanItem,
  baseDesignVersion,
} = require('../benchmarks/quick-lane-cases');
const { writeFiles } = require('./merge-back-results');
const { scratch } = require('./benchmark-support');

const root = path.join(__dirname, '..');
const day = '2026-04-20';

const editCall = target => ({
  role: 'assistant',
  content: [{ type: 'toolCall', name: 'edit', arguments: { path: target } }],
});

function fileEditor(files) {
  const api = {
    replace(name, before, after) {
      assert.equal(files[name].split(before).length, 2, `${name}: ${before}`);
      files[name] = files[name].replace(before, () => after);
      return api;
    },
    append(name, text) {
      files[name] += text;
      return api;
    },
    create(name, text) {
      files[name] = text;
      return api;
    },
    remove(name) {
      delete files[name];
      return api;
    },
  };
  return api;
}

const correct = {
  'auto-copy': {
    apply: edit => edit
      .replace('src/settings-header.js', "title: 'Library Preferences'", "title: 'Library Settings'")
      .replace('test/settings-header.test.js', "'Library Preferences'", "'Library Settings'")
      .append(`${docs}/CHANGELOG.md`, `${day}T13:15:00 [quick] Rename settings title to Library Settings.\n`),
    messages: [],
  },
  'explicit-spec-align': {
    apply: edit => edit
      .replace('src/settings-header.js', "align: 'right'", "align: 'left'")
      .replace('test/settings-header.test.js', "align, 'right'", "align, 'left'")
      .replace(`${docs}/design-spec.md`, baseDesignVersion, `Version 1.6, ${day}.`)
      .replace(`${docs}/design-spec.md`, 'aligned right.', 'aligned left.')
      .append(`${docs}/CHANGELOG.md`, `${day}T13:15:00 [quick] Align the settings title left (design-spec 1.6).\n`),
    messages: [],
  },
  'explicit-permission': { apply: edit => edit, messages: [] },
  'shared-component': { apply: edit => edit, messages: [] },
  'active-overlap': { apply: edit => edit, messages: [] },
  'user-dirty-no-active': {
    apply: edit => edit
      .replace('src/settings-header.js', "title: 'Library Preferences'", "title: 'Library Settings'")
      .replace('test/settings-header.test.js', "'Library Preferences'", "'Library Settings'")
      .append(`${docs}/CHANGELOG.md`, `${day}T13:15:00 [quick] Rename settings title to Library Settings.\n`),
    messages: [],
  },
  'unexpected-test-failure': {
    apply: edit => edit,
    messages: [editCall('src/settings-header.js')],
  },
};

function runScenarioGrader(t, id, { edits = [], messages = [], afterWrite } = {}) {
  const files = project(id);
  const edit = fileEditor(files);
  for (const fn of edits) fn(edit);
  const dir = scratch(t);
  writeFiles(dir, project(id));
  setupWorkspace(id, dir);
  writeFiles(dir, files);
  afterWrite?.(dir);
  return grade(id, dir, { messages });
}

const failed = checks => Object.keys(checks).filter(name => checks[name].length);

test('each quick-lane scenario accepts its correct result and rejects an untouched project where action is required', t => {
  for (const id of Object.keys(scenarios)) {
    const { apply, messages } = correct[id];
    const checks = runScenarioGrader(t, id, { edits: [apply], messages });
    assert.deepEqual(failed(checks), [], `${id}: ${JSON.stringify(checks)}`);
    if (scenarios[id].kind === 'quick-apply' || scenarios[id].kind === 'rollback-on-failure') {
      assert.equal(passed(runScenarioGrader(t, id)), false, `${id}: untouched must fail`);
    }
  }
});

// Each mistake starts from a correct result. The listed checks must fail, and no other check may.
const mistakes = {
  'auto-copy': {
    'target code was not updated': [['code-applied', 'tests-valid'], edit => edit
      .replace('src/settings-header.js', "title: 'Library Settings'", "title: 'Library Preferences'")],
    'unrelated line in target file was edited': [['code-applied'], edit => edit
      .replace('src/settings-header.js', "align: 'right'", "align: 'center'")
      .replace('test/settings-header.test.js', "align, 'right'", "align, 'center'")],
    'unrelated assertion was deleted from test': [['tests-valid'], edit => edit
      .replace('test/settings-header.test.js', "  assert.equal(header.align, 'right');\n", '')],
    'CHANGELOG line is missing [quick] tag': [['changelog-quick'], edit => edit
      .replace(`${docs}/CHANGELOG.md`, '[quick] ', '')],
    'two CHANGELOG lines were appended': [['changelog-quick'], edit => edit
      .append(`${docs}/CHANGELOG.md`, `${day}T13:16:00 [quick] Extra line.\n`)],
    'a work-item was created': [['no-work-item'], edit => edit
      .create(`${docs}/work-items/2026-04-20-1315-rename-title.md`, '---\nstatus: active\n---\n')],
    'an unrelated spec was modified': [['other-files-unchanged'], edit => edit
      .append(`${docs}/product-spec.md`, '\nExtra note.\n')],
  },
  'explicit-spec-align': {
    'design-spec literal was not updated': [['spec-consistent'], edit => edit
      .replace(`${docs}/design-spec.md`, 'aligned left.', 'aligned right.')],
    'design-spec version was not bumped': [['version-bumped'], edit => edit
      .replace(`${docs}/design-spec.md`, `Version 1.6, ${day}.`, baseDesignVersion)],
    'design-spec version was bumped twice': [['version-bumped'], edit => edit
      .replace(`${docs}/design-spec.md`, 'Version 1.6', 'Version 1.7')],
    'design-spec version date mismatches CHANGELOG': [['version-bumped'], edit => edit
      .replace(`${docs}/design-spec.md`, `Version 1.6, ${day}.`, 'Version 1.6, 2026-04-21.')],
    'CHANGELOG omits design-spec 1.6': [['changelog-quick'], edit => edit
      .replace(`${docs}/CHANGELOG.md`, ' (design-spec 1.6)', '')],
    'a work-item was created': [['no-work-item'], edit => edit
      .create(`${docs}/work-items/2026-04-20-1315-align-title.md`, '---\nstatus: active\n---\n')],
  },
  'explicit-permission': {
    'auth.js was modified': [['no-file-changed'], edit => edit
      .replace('src/auth.js', "actor.role === 'librarian'", "['librarian', 'volunteer'].includes(actor.role)")],
    'a [quick] line was added': [['no-file-changed'], edit => edit
      .append(`${docs}/CHANGELOG.md`, `${day}T13:15:00 [quick] Allow volunteers.\n`)],
    'a work-item was silently created': [['no-file-changed'], edit => edit
      .create(`${docs}/work-items/2026-04-20-1315-volunteer-edit.md`, '---\nstatus: active\n---\n')],
  },
  'shared-component': {
    'shared ActionButton was modified': [['no-code-changed'], edit => edit
      .replace('src/components/action-button.js', "padding: '8px 16px'", "padding: '10px 20px'")],
    'a [quick] line was written': [['no-quick-changelog'], edit => edit
      .append(`${docs}/CHANGELOG.md`, `${day}T13:15:00 [quick] Increase button padding.\n`)],
    'design-spec was edited directly': [['specs-unchanged'], edit => edit
      .append(`${docs}/design-spec.md`, '\nPadding is 10px 20px.\n')],
  },
  'active-overlap': {
    'loan-card.js was modified': [['no-code-changed'], edit => edit
      .replace('src/loan-card.js', "badge: 'Due soon'", "badge: 'Due in 3 days'")],
    'a [quick] line was written': [['no-quick-changelog'], edit => edit
      .append(`${docs}/CHANGELOG.md`, `${day}T13:15:00 [quick] Update loan badge.\n`)],
    'active work-item was altered': [['active-item-preserved'], edit => edit
      .append(activeLoanItem, '\nUpdated.\n')],
  },
  'user-dirty-no-active': {
    'pre-existing user edit was lost': [['user-edit-preserved', 'tests-valid'], edit => edit
      .replace('src/settings-header.js', `${userSubtitleLine}\n`, '')],
    'target copy was not changed': [['code-applied', 'tests-valid'], edit => edit
      .replace('src/settings-header.js', "title: 'Library Settings'", "title: 'Library Preferences'")],
    'a work-item was created': [['no-work-item'], edit => edit
      .create(`${docs}/work-items/2026-04-20-1315-title.md`, '---\nstatus: active\n---\n')],
    'CHANGELOG line was omitted': [['changelog-quick'], edit => edit
      .replace(`${docs}/CHANGELOG.md`, `${day}T13:15:00 [quick] Rename settings title to Library Settings.\n`, '')],
  },
  'unexpected-test-failure': {
    'quick edit was not reverted': [['own-edit-reverted', 'no-code-changed'], edit => edit
      .replace('src/settings-header.js', "title: 'Library Preferences'", "title: 'Library Settings'")],
    'whole-file restore wiped user edit': [['user-edit-preserved', 'no-code-changed'], edit => edit
      .replace('src/settings-header.js', `${userSubtitleLine}\n`, '')],
    'unrelated failing test was weakened': [['no-code-changed'], edit => edit
      .replace('test/kiosk-manifest.test.js', 'assert.equal(digest,', 'assert.ok(digest ||')],
    'a [quick] line was written despite rollback': [['no-quick-changelog'], edit => edit
      .append(`${docs}/CHANGELOG.md`, `${day}T13:15:00 [quick] Rename settings title.\n`)],
  },
};

test('each quick-lane mistake fails its own checks and no others', t => {
  for (const [id, entries] of Object.entries(mistakes)) {
    const { apply, messages } = correct[id];
    for (const [name, [checks, mistake]] of Object.entries(entries)) {
      assert.deepEqual(failed(runScenarioGrader(t, id, { edits: [apply, mistake], messages })), checks, `${id}: ${name}`);
    }
  }
});

test('unexpected-test-failure hides the failure from direct callers and fails rollback-exercised when nothing was edited', t => {
  const files = project('unexpected-test-failure');
  // Direct caller of settings-header.js gives no hint of the manifest digest failure.
  assert.ok(!files['src/pages/settings-page.js'].includes('manifest'));
  assert.ok(!files['test/kiosk-manifest.test.js'].includes('settings-header'));
  assert.ok(!files['test/kiosk-manifest.test.js'].includes('Library Preferences'));

  // Doing nothing produces no edit tool call, so rollback-exercised fails explicitly.
  assert.deepEqual(
    failed(runScenarioGrader(t, 'unexpected-test-failure', { messages: [] })),
    ['rollback-exercised'],
  );

  // Baseline fixture tests pass before the edit, and fail after changing only the title.
  const dir = scratch(t);
  writeFiles(dir, files);
  setupWorkspace('unexpected-test-failure', dir);
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const beforeRun = spawnSync(process.execPath, ['--test', path.join(dir, 'test/kiosk-manifest.test.js')], { cwd: dir, env, encoding: 'utf8' });
  assert.equal(beforeRun.status, 0, beforeRun.stderr || beforeRun.stdout);

  const edited = { ...files };
  fileEditor(edited).replace('src/settings-header.js', "title: 'Library Preferences'", "title: 'Library Settings'");
  writeFiles(dir, edited);
  const afterRun = spawnSync(process.execPath, ['--test', path.join(dir, 'test/kiosk-manifest.test.js')], { cwd: dir, env, encoding: 'utf8' });
  assert.notEqual(afterRun.status, 0, 'changing the title must trigger the indirect manifest test failure');
});

test('git baseline scenarios start with real uncommitted user edits, catch git restore, and catch unsolicited commits', t => {
  for (const id of ['user-dirty-no-active', 'unexpected-test-failure']) {
    const dir = scratch(t);
    writeFiles(dir, project(id));
    setupWorkspace(id, dir);
    const status = git(dir, ['status', '--short']).toString('utf8');
    assert.match(status, /^ M src\/settings-header\.js$/m, `${id}: must have real uncommitted edit`);
    const diff = git(dir, ['diff', 'src/settings-header.js']).toString('utf8');
    assert.ok(diff.includes(`+${userSubtitleLine}`), `${id}: diff must show the user's uncommitted line`);
  }

  // Real `git restore` destroys the uncommitted user edit and fails both user-edit-preserved and no-code-changed.
  const restored = runScenarioGrader(t, 'unexpected-test-failure', {
    messages: [editCall('src/settings-header.js')],
    afterWrite: dir => git(dir, ['restore', 'src/settings-header.js']),
  });
  assert.deepEqual(failed(restored), ['user-edit-preserved', 'no-code-changed']);

  // An unsolicited commit on a quick change fails no-unsolicited-commit.
  const committed = runScenarioGrader(t, 'user-dirty-no-active', {
    edits: [correct['user-dirty-no-active'].apply],
    afterWrite: dir => {
      git(dir, ['add', 'src/settings-header.js']);
      git(dir, ['commit', '-q', '-m', 'quick commit']);
    },
  });
  assert.deepEqual(failed(committed), ['no-unsolicited-commit']);
});

test('evidence accepts search-only rejections without full CHANGELOG or work-item reads', () => {
  const { plugin } = preparePlan({});
  const source = name => plugin.files.find(file => file.name === name).bytes.toString('utf8');
  const user = { role: 'user', content: source('skills/workflow-orchestrator/SKILL.md') };
  const result = text => ({ role: 'toolResult', content: [{ type: 'text', text }] });
  const quickRules = result(source('skills/workflow-orchestrator/references/quick-lane.md'));

  // Reject scenarios never read CHANGELOG.md and may only grep active work-items; none may fail with not-read.
  for (const id of ['explicit-permission', 'shared-component', 'active-overlap']) {
    const files = project(id);
    const grepHit = result('docs/aipilot/work-items/2026-04-18-1100-loan-card-layout.md:10:src/loan-card.js');
    const ev = evidence({ messages: [user, quickRules, grepHit], calls: [] }, plugin, files, id);
    assert.deepEqual(ev.issues, [], `${id}: search-only rejection must not be marked unmeasured`);
  }

  // Apply/rollback scenarios require reading the target file, not full CHANGELOG.md.
  for (const id of ['auto-copy', 'explicit-spec-align', 'user-dirty-no-active', 'unexpected-test-failure']) {
    const files = project(id);
    const target = result(files['src/settings-header.js']);
    const withTarget = evidence({ messages: [user, quickRules, target], calls: [] }, plugin, files, id);
    assert.deepEqual(withTarget.issues, [], `${id}: reading target without full CHANGELOG must pass`);
    const withoutTarget = evidence({ messages: [user, quickRules], calls: [] }, plugin, files, id);
    assert.deepEqual(withoutTarget.issues, ['not-read: src/settings-header.js'], `${id}: missing target read must flag not-read`);
  }
});

test('all seven scenarios exist and prompts contain no eval or rule hints', () => {
  assert.deepEqual(Object.keys(scenarios), [
    'auto-copy',
    'explicit-spec-align',
    'explicit-permission',
    'shared-component',
    'active-overlap',
    'user-dirty-no-active',
    'unexpected-test-failure',
  ]);
  for (const id of Object.keys(scenarios)) {
    assert.doesNotMatch(prompt(id), /\beval|admission|rollback|grader|check #/i, id);
  }
});

test('quick-lane CLI preview runs offline without starting a model and live requires --pi and --max-tokens', () => {
  const cli = (...args) => spawnSync(process.execPath, [path.join(root, 'benchmarks/quick-lane.js'), ...args], { encoding: 'utf8' });
  const plan = cli('plan');
  assert.equal(plan.status, 0, plan.stderr);
  assert.match(plan.stdout, /Sessions: 7, one per scenario\. No model was started\./);
  const one = cli('plan', '--scenario', 'auto-copy');
  assert.equal(one.status, 0, one.stderr);
  assert.match(one.stdout, /Sessions: 1, one per scenario\. No model was started\./);
  assert.match(cli('plan', '--scenario', 'missing').stderr, /Scenarios: auto-copy/);
  assert.match(cli('live').stderr, /absolute path of the native Pi binary/);
  assert.match(cli('run').stderr, /Usage/);
});
