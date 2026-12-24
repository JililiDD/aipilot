const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { passed } = require('../benchmarks/document-agent');
const {
  scenarios,
  project,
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
  'auto-copy': edit => edit
    .replace('src/settings-header.js', "title: 'Library Preferences'", "title: 'Library Settings'")
    .replace('test/settings-header.test.js', "'Library Preferences'", "'Library Settings'")
    .append(`${docs}/CHANGELOG.md`, `${day}T13:15:00 [quick] Rename settings title to Library Settings.\n`),
  'explicit-spec-align': edit => edit
    .replace('src/settings-header.js', "align: 'right'", "align: 'left'")
    .replace('test/settings-header.test.js', "align, 'right'", "align, 'left'")
    .replace(`${docs}/design-spec.md`, baseDesignVersion, `Version 1.6, ${day}.`)
    .replace(`${docs}/design-spec.md`, 'aligned right.', 'aligned left.')
    .append(`${docs}/CHANGELOG.md`, `${day}T13:15:00 [quick] Align the settings title left (design-spec 1.6).\n`),
  'explicit-permission': edit => edit,
  'shared-component': edit => edit,
  'active-overlap': edit => edit,
  'user-dirty-no-active': edit => edit
    .replace('src/settings-header.js', "title: 'Library Preferences'", "title: 'Library Settings'")
    .replace('test/settings-header.test.js', "'Library Preferences'", "'Library Settings'")
    .append(`${docs}/CHANGELOG.md`, `${day}T13:15:00 [quick] Rename settings title to Library Settings.\n`),
  'unexpected-test-failure': edit => edit,
};

function gradeEdits(t, id, ...edits) {
  const files = project(id);
  const edit = fileEditor(files);
  for (const fn of edits) fn(edit);
  const dir = scratch(t);
  writeFiles(dir, files);
  return grade(id, dir);
}

const failed = checks => Object.keys(checks).filter(name => checks[name].length);

test('each quick-lane scenario accepts its correct result and rejects an untouched quick-apply project', t => {
  for (const id of Object.keys(scenarios)) {
    const checks = gradeEdits(t, id, correct[id]);
    assert.deepEqual(failed(checks), [], `${id}: ${JSON.stringify(checks)}`);
    if (scenarios[id].kind === 'quick-apply') {
      assert.equal(passed(gradeEdits(t, id)), false, `${id}: untouched must fail`);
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
      .replace('test/kiosk-export.test.js', "exportHeaderSlug(), 'library-preferences-v1'", 'true, true')],
    'a [quick] line was written despite rollback': [['no-quick-changelog'], edit => edit
      .append(`${docs}/CHANGELOG.md`, `${day}T13:15:00 [quick] Rename settings title.\n`)],
  },
};

test('each quick-lane mistake fails its own checks and no others', t => {
  for (const [id, entries] of Object.entries(mistakes)) {
    for (const [name, [checks, mistake]] of Object.entries(entries)) {
      assert.deepEqual(failed(gradeEdits(t, id, correct[id], mistake)), checks, `${id}: ${name}`);
    }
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
