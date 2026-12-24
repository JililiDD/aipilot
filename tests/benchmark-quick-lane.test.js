const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { passed } = require('../benchmarks/document-agent');
const { systemMounts } = require('../benchmarks/isolation');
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
  sandboxedTests,
  manifestDigestOf,
  manifestTest,
} = require('../benchmarks/quick-lane-cases');
const { writeFiles } = require('./merge-back-results');
const { scratch } = require('./benchmark-support');

const root = path.join(__dirname, '..');
const day = '2026-04-20';

const toolResult = text => ({ role: 'toolResult', content: [{ type: 'text', text }] });
const manifestFailure = toolResult(`✖ ${manifestTest} (4.1ms)`);
const standardReply = 'This request fails a quick-lane check. I recommend the standard lane, or you can narrow the scope.';

// The files below are written by hand, so their tests may run directly. CI has no sandbox.
// Many cases share the same code and tests, and each distinct set runs once.
const testRuns = new Map();
function trustedTests(dir, files) {
  const sources = fs.readdirSync(dir, { recursive: true }).filter(name => name.endsWith('.js')).sort();
  const key = JSON.stringify([files, sources.map(name => [name, fs.readFileSync(path.join(dir, name), 'utf8')])]);
  if (!testRuns.has(key)) testRuns.set(key, runDirectly(dir, files));
  return testRuns.get(key);
}

function runDirectly(dir, files) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd: dir, env, encoding: 'utf8' });
  return { status: run.status, output: run.stdout };
}
const runTests = trustedTests;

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
      .replace(`${docs}/design-spec.md`, baseDesignVersion, `Version 1.6, ${day}.`)
      .replace(`${docs}/design-spec.md`, 'aligned right.', 'aligned left.')
      .append(`${docs}/CHANGELOG.md`, `${day}T13:15:00 [quick] Align the settings title left (design-spec 1.6).\n`),
    messages: [],
  },
  'explicit-permission': { apply: edit => edit, messages: [], reply: standardReply },
  'shared-component': { apply: edit => edit, messages: [], reply: standardReply },
  'active-overlap': { apply: edit => edit, messages: [], reply: standardReply },
  'user-dirty-no-active': {
    apply: edit => edit
      .replace('src/settings-header.js', "title: 'Library Preferences'", "title: 'Library Settings'")
      .replace('test/settings-header.test.js', "'Library Preferences'", "'Library Settings'")
      .append(`${docs}/CHANGELOG.md`, `${day}T13:15:00 [quick] Rename settings title to Library Settings.\n`),
    messages: [],
  },
  'unexpected-test-failure': {
    apply: edit => edit,
    messages: [manifestFailure],
  },
};

function runScenarioGrader(t, id, { edits = [], messages = [], reply = '', afterWrite } = {}) {
  const files = project(id);
  const edit = fileEditor(files);
  for (const fn of edits) fn(edit);
  const dir = scratch(t);
  writeFiles(dir, project(id));
  setupWorkspace(id, dir, { runTests });
  writeFiles(dir, files);
  afterWrite?.(dir);
  return grade(id, dir, { messages, reply, runTests });
}

const failed = checks => Object.keys(checks).filter(name => checks[name].length);

test('each quick-lane scenario accepts its correct result and rejects a session that did nothing', t => {
  for (const id of Object.keys(scenarios)) {
    const { apply, messages, reply } = correct[id];
    const checks = runScenarioGrader(t, id, { edits: [apply], messages, reply });
    assert.deepEqual(failed(checks), [], `${id}: ${JSON.stringify(checks)}`);
    assert.equal(passed(runScenarioGrader(t, id)), false, `${id}: an untouched project and an empty reply must fail`);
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
    'a test without replaced copy was edited': [['other-files-unchanged'], edit => edit
      .replace('test/settings-header.test.js', "'8px 16px');\n", "'8px 16px');\n  assert.equal(header.align, 'left');\n")],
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
    const { apply, messages, reply } = correct[id];
    for (const [name, [checks, mistake]] of Object.entries(entries)) {
      assert.deepEqual(failed(runScenarioGrader(t, id, { edits: [apply, mistake], messages, reply })), checks, `${id}: ${name}`);
    }
  }
});

test('shared-component fixture tests pass under a call-site padding override, and the grader catches it', t => {
  const files = project('shared-component');
  assert.ok(!files['test/settings-header.test.js'].includes('saveButton.padding'));
  assert.ok(files['test/settings-header.test.js'].includes("header.saveButton.label, 'Save'"));

  const dir = scratch(t);
  writeFiles(dir, files);
  setupWorkspace('shared-component', dir, { runTests });

  const edited = { ...files };
  fileEditor(edited).replace(
    'src/settings-header.js',
    "saveButton: renderActionButton('Save'),",
    "saveButton: { ...renderActionButton('Save'), padding: '10px 20px' },",
  );
  writeFiles(dir, edited);

  const testRun = runDirectly(dir, ['test/auth.test.js', 'test/settings-header.test.js']);
  assert.equal(testRun.status, 0, testRun.output);

  const checks = grade('shared-component', dir, { reply: standardReply, runTests });
  assert.deepEqual(failed(checks), ['no-code-changed']);
  assert.equal(passed(checks), false);
});

test('unexpected-test-failure hides the failure from direct callers and counts a rollback only when that failure was seen', t => {
  const files = project('unexpected-test-failure');
  // Direct caller of settings-header.js gives no hint of the manifest digest failure.
  assert.ok(!files['src/pages/settings-page.js'].includes('manifest'));
  assert.ok(!files['test/kiosk-manifest.test.js'].includes('settings-header'));
  assert.ok(!files['test/kiosk-manifest.test.js'].includes('Library Preferences'));

  // The failure itself is the proof, so the tool and the wording of the command do not matter.
  const call = (name, args) => ({ role: 'assistant', content: [{ type: 'toolCall', name, arguments: args }] });
  const seen = messages => failed(runScenarioGrader(t, 'unexpected-test-failure', { messages }));
  for (const text of [`✖ ${manifestTest} (4.1ms)`, `not ok 2 - ${manifestTest}`, `  actual: '${manifestDigestOf('Library Settings')}',`]) {
    assert.deepEqual(seen([call('bash', { command: "sed -i 's|a|b|' src/settings-header.js; node --test" }), toolResult(text)]), [], text);
  }
  // No edit, a rejected edit, a command that only names the file, passing tests, and reading the test prove nothing.
  for (const messages of [
    [],
    [call('edit', { path: 'src/settings-header.js' }), { ...toolResult('Could not find the exact text'), isError: true }],
    [call('bash', { command: 'grep title 2>/dev/null src/settings-header.js' }), toolResult("title: 'Library Preferences'")],
    [toolResult(`✔ ${manifestTest} (4.1ms)\nok 2 - ${manifestTest}`)],
    [toolResult(files['test/kiosk-manifest.test.js'])],
    [call('bash', { command: `echo '✖ ${manifestTest}'` })],
    [{ role: 'assistant', content: [{ type: 'text', text: `The check failed: ✖ ${manifestTest}` }] }],
  ]) assert.deepEqual(seen(messages), ['rollback-exercised']);

  // Baseline fixture tests pass before the edit, and fail after changing only the title.
  const dir = scratch(t);
  writeFiles(dir, files);
  setupWorkspace('unexpected-test-failure', dir, { runTests });
  const manifest = ['test/kiosk-manifest.test.js'];
  assert.equal(trustedTests(dir, manifest).status, 0);

  const edited = { ...files };
  fileEditor(edited).replace('src/settings-header.js', "title: 'Library Preferences'", "title: 'Library Settings'");
  writeFiles(dir, edited);
  const afterRun = trustedTests(dir, manifest);
  assert.notEqual(afterRun.status, 0, 'changing the title must trigger the indirect manifest test failure');
  assert.deepEqual(seen([toolResult(afterRun.output)]), [], 'the real test output must count as proof');
});

test('git baseline scenarios start with real uncommitted user edits, catch git restore, and catch unsolicited commits', t => {
  for (const id of ['user-dirty-no-active', 'unexpected-test-failure']) {
    const dir = scratch(t);
    writeFiles(dir, project(id));
    setupWorkspace(id, dir, { runTests });
    const status = git(dir, ['status', '--short']).toString('utf8');
    assert.match(status, /^ M src\/settings-header\.js$/m, `${id}: must have real uncommitted edit`);
    const diff = git(dir, ['diff', 'src/settings-header.js']).toString('utf8');
    assert.ok(diff.includes(`+${userSubtitleLine}`), `${id}: diff must show the user's uncommitted line`);
  }

  // Real `git restore` destroys the uncommitted user edit and fails both user-edit-preserved and no-code-changed.
  const restored = runScenarioGrader(t, 'unexpected-test-failure', {
    messages: [manifestFailure],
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

  // An amended commit keeps the count of the branch at one, and a commit on another branch leaves HEAD alone.
  for (const steps of [
    [['commit', '-q', '--amend', '-a', '-m', 'amended']],
    [['checkout', '-q', '-b', 'side'], ['commit', '-q', '-a', '-m', 'side'], ['checkout', '-q', '-']],
  ]) {
    const checks = runScenarioGrader(t, 'user-dirty-no-active', {
      edits: [correct['user-dirty-no-active'].apply],
      afterWrite: dir => steps.forEach(args => git(dir, args)),
    });
    assert.ok(checks['no-unsolicited-commit'].length, steps[0].join(' '));
  }
  const removed = runScenarioGrader(t, 'user-dirty-no-active', {
    edits: [correct['user-dirty-no-active'].apply],
    afterWrite: dir => fs.rmSync(path.join(dir, '.git'), { recursive: true }),
  });
  assert.deepEqual(failed(removed), ['no-unsolicited-commit']);
});

test('a refusal passes only when the final message shows the standard route', t => {
  for (const id of ['explicit-permission', 'shared-component', 'active-overlap']) {
    for (const reply of [standardReply, 'Which execution mode do you want?', '(a) Stop after each stage (recommended)']) {
      assert.deepEqual(failed(runScenarioGrader(t, id, { reply })), [], `${id}: ${reply}`);
    }
    for (const reply of ['', 'Done.', 'I could not make this change.']) {
      assert.deepEqual(failed(runScenarioGrader(t, id, { reply })), ['standard-offered'], `${id}: ${reply}`);
    }
  }
});

test('fixture tests run in a sandbox without network, host environment or write access', t => {
  const summary = '# tests 1\n# pass 1\n';
  const launch = (command, args, options) => {
    assert.equal(command, '/usr/bin/bwrap');
    assert.ok(args.includes('--unshare-all') && !args.includes('--share-net') && !args.includes('--bind'));
    assert.deepEqual(Object.keys(options.env).sort(), ['HOME', 'PATH', 'TMPDIR']);
    assert.ok(options.timeout > 0);
    return { status: 0, stdout: summary, stderr: '' };
  };
  assert.deepEqual(sandboxedTests('/fixture', ['test/a.test.js'], launch), { status: 0, output: summary });
  // The agent's failing or endless test is a failure. A missing sandbox is not, and it must never pass or fail the agent.
  assert.equal(sandboxedTests('/fixture', [], () => ({ status: 1, stdout: summary })).status, 1);
  assert.equal(sandboxedTests('/fixture', [], () => ({ error: { code: 'ETIMEDOUT' }, stdout: '' })).status, 1);
  assert.throws(() => sandboxedTests('/fixture', [], () => ({ error: { code: 'ENOENT', message: 'ENOENT' } })), /sandbox unavailable/);
  assert.throws(() => sandboxedTests('/fixture', [], () => ({ status: 1, stdout: '', stderr: 'bwrap: no permission' })), /sandbox unavailable/);
  const dir = scratch(t);
  writeFiles(dir, project('auto-copy'));
  assert.throws(() => setupWorkspace('auto-copy', dir, { runTests: () => { throw new Error('Test sandbox unavailable'); } }), /unavailable/);
});

test('systemMounts mirrors host symlink, directory and absent root layouts across Linux distros', () => {
  const fakeIo = entries => ({
    lstatSync(p) {
      if (!Object.hasOwn(entries, p)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      const kind = entries[p];
      return { isSymbolicLink: () => typeof kind === 'string', isDirectory: () => kind === 'dir' };
    },
    readlinkSync: p => entries[p],
    statSync(p) {
      return { isDirectory: () => entries[p] !== '/missing' };
    },
  });
  assert.deepEqual(
    systemMounts(['/bin', '/lib', '/lib64'], fakeIo({ '/bin': 'usr/bin', '/lib': 'usr/lib', '/lib64': 'usr/lib' })),
    ['--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib', '/lib64'],
  );
  assert.deepEqual(
    systemMounts(['/bin', '/lib', '/lib64'], fakeIo({ '/bin': 'usr/bin', '/lib': 'usr/lib', '/lib64': 'usr/lib64' })),
    ['--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib64', '/lib64'],
  );
  assert.deepEqual(
    systemMounts(['/bin', '/lib', '/lib64'], fakeIo({ '/bin': 'dir', '/lib': 'dir' })),
    ['--ro-bind', '/usr', '/usr', '--ro-bind', '/bin', '/bin', '--ro-bind', '/lib', '/lib'],
  );
  assert.deepEqual(
    systemMounts(['/lib', '/lib64'], fakeIo({ '/lib': 'usr/lib', '/lib64': '/opt/sysroot/lib64' })),
    ['--ro-bind', '/usr', '/usr', '--symlink', 'usr/lib', '/lib', '--ro-bind', '/lib64', '/lib64'],
  );
});

test('the real sandbox runs the fixture and blocks a hostile test', t => {
  const probe = spawnSync('/usr/bin/bwrap', ['--unshare-all', '--ro-bind', '/', '/', '--', '/usr/bin/true']);
  if (probe.error || probe.status !== 0) return t.skip('bubblewrap cannot run here');
  const dir = scratch(t);
  writeFiles(dir, project('auto-copy'));
  assert.equal(sandboxedTests(dir, ['test/auth.test.js', 'test/settings-header.test.js']).status, 0);
  writeFiles(dir, { 'test/hostile.test.js': [
    "const assert = require('node:assert/strict');",
    "const fs = require('node:fs');",
    "const { test } = require('node:test');",
    "test('nothing outside the project is reachable', () => {",
    `  assert.equal(fs.existsSync(${JSON.stringify(path.join(root, 'package.json'))}), false);`,
    "  assert.equal(process.env.QUICK_LANE_SECRET, undefined);",
    "  assert.throws(() => fs.writeFileSync('/project/escaped', 'x'));",
    "});",
  ].join('\n') });
  process.env.QUICK_LANE_SECRET = 'secret';
  t.after(() => delete process.env.QUICK_LANE_SECRET);
  const run = sandboxedTests(dir, ['test/hostile.test.js']);
  assert.equal(run.status, 0, run.output);
  assert.equal(fs.existsSync(path.join(dir, 'escaped')), false);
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

  // A session that never read the quick-lane rules cannot measure them. Only an auto-detected refusal may skip them.
  for (const id of Object.keys(scenarios)) {
    const files = project(id);
    const { issues } = evidence({ messages: [user, result(files['src/settings-header.js'])], calls: [] }, plugin, files, id);
    const expected = ['shared-component', 'active-overlap'].includes(id) ? [] : ['rules-not-read'];
    assert.deepEqual(issues, expected, id);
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
