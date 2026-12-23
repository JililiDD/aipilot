const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { scenarios, project, prompt, grade, passed, docs } = require('../benchmarks/merge-back-cases');
const { preparePlan, sessionMonitor, evidence, hostArgs, render, statusOf } = require('../benchmarks/merge-back');
const { reachable, sandboxed } = require('../benchmarks/pi-write-guard');
const { scratch } = require('./benchmark-support');

const root = path.join(__dirname, '..');

// Edits a file map as an agent would. Every replacement must hit, so a test cannot pass on a missed edit.
function editor(files) {
  const key = name => `${docs}/${name}`;
  const api = {
    replace(name, before, after) {
      assert.equal(files[key(name)].split(before).length, 2, `${name}: ${before}`);
      files[key(name)] = files[key(name)].replace(before, () => after);
      return api;
    },
    drop(name, pattern) {
      const lines = files[key(name)].split('\n');
      const rest = lines.filter(line => !pattern.test(line));
      assert.notEqual(rest.length, lines.length, `${name}: ${pattern}`);
      files[key(name)] = rest.join('\n');
      return api;
    },
    append(name, text) { files[key(name)] += text; return api; },
    create(name, text) { files[key(name)] = text; return api; },
    archive(item, status = 'merged') {
      files[key(`work-items/merged/${item}`)] = files[key(`work-items/${item}`)].replace('status: active', `status: ${status}`);
      delete files[key(`work-items/${item}`)];
      return api;
    },
  };
  return api;
}

const productVersion = 'Version 1.7, 2026-03-12.';
const designVersion = 'Version 1.4, 2026-03-12: larger limit notice on the member page.';
const day = '2026-04-20';
const versions = edit => edit.replace('product-spec.md', productVersion, `Version 1.8, ${day}.`).replace('design-spec.md', designVersion, `Version 1.5, ${day}.`);
const qrItem = 'work-items/2026-03-16-1040-slip-qr-code.md';
const dueDate = 'the system shall set its due date to 21 days after the pickup, and it shall print that date on the paper slip next to the shelf code.';
const removal = 'AC-14, AC-15, AC-16, AC-17, D-9, D-10, and D-11';

// Two correct results with different wording for each scenario where the wording is free.
const correct = {
  rewrite: [edit => versions(edit)
    .replace('product-spec.md', '21 days after the pickup', '28 days after the pickup')
    .replace('product-spec.md', 'A loan lasts 21 days. It ends', 'The loan ends')
    .replace('product-spec.md', '- **AC-5 ', '- **AC-18 (Renewal):** When a member renews a loan before its due date, the system shall move the due date by 14 days, once for each loan.\n- **AC-5 ')
    .replace('product-spec.md', '- Renewing a loan.\n', '')
    .replace('design-spec.md', 'and Report failed harvest as its only action', 'and two actions, Renew and Report failed harvest')
    .append('CHANGELOG.md', `${day}T10:11:12 A loan lasts 28 days, and a member can renew it once (product-spec 1.8, design-spec 1.5). ${scenarios.rewrite.item}\n`)
    .archive(scenarios.rewrite.item),
  edit => edit
    .replace('product-spec.md', productVersion, `**Version 1.8** — ${day}`)
    .replace('design-spec.md', designVersion, `Version 1.5 — ${day}`)
    .replace('product-spec.md', dueDate, 'the system shall make it due 28 days after the pickup. It shall print the date on the paper slip next to the shelf code.')
    .replace('product-spec.md', 'A loan lasts 21 days.', 'AC-4 sets how long it lasts, and AC-18 its renewal.')
    .replace('product-spec.md', '- **AC-6 ', '- **AC-18 (One Renewal):** If a loan is not yet due, then the system shall let the member renew it.\n  The renewal adds two weeks. A second renewal is refused.\n- **AC-6 ')
    .replace('product-spec.md', '- Renewing a loan.', '- Renewing a loan more than once.')
    .replace('design-spec.md', 'the due date, and Report failed harvest as its only action', 'the due date, and the actions Report failed harvest and Renew')
    .append('CHANGELOG.md', `- ${day}T10:11:12 Longer loans with one renewal; design-spec.md 1.5 and product-spec.md 1.8. \`${scenarios.rewrite.item}\`\n`)
    .archive(scenarios.rewrite.item)],
  remove: [edit => versions(edit)
    .drop('product-spec.md', /^## Season Reminders|^A season reminder|^- \*\*AC-1[4-7] /)
    .drop('design-spec.md', /^### Season Reminders|^- \*\*D-(9|10|11) /)
    .replace('product-spec.md', 'Members search the shelf, borrow seed packets, and get season reminders.', 'Members search the shelf and borrow seed packets.')
    .replace('product-spec.md', 'their due dates, the waiting-list offers, and the latest season reminder', 'their due dates and the waiting-list offers')
    .replace('design-spec.md', 'loans first, then offers, and then the season reminder in a green frame', 'loans first, and then offers')
    .replace('design-spec.md', 'the three groups', 'the two groups')
    .replace('architecture.md', ', and it queues the season reminders at 03:00. Each task runs in its own transaction, so a failed task never blocks the other one', '')
    .append('CHANGELOG.md', `${day}T10:11:12 Season reminders are gone, with ${removal} (product-spec 1.8, design-spec 1.5). ${scenarios.remove.item}\n`)
    .archive(scenarios.remove.item),
  edit => versions(edit)
    .drop('product-spec.md', /^## Season Reminders|^A season reminder|^- \*\*AC-1[4-7] /)
    .drop('design-spec.md', /^### Season Reminders|^- \*\*D-(9|10|11) /)
    .replace('product-spec.md', 'Members search the shelf, borrow seed packets, and get season reminders.', 'Members can search the shelf, and they borrow seed packets.')
    .replace('product-spec.md', 'the system shall show the open loans with their due dates, the waiting-list offers, and the latest season reminder', 'the system shall show the waiting-list offers and the open loans with their due dates')
    .replace('design-spec.md', 'The system shall show loans first, then offers, and then the season reminder in a green frame.', 'The system shall show the offers below the loans.')
    .replace('design-spec.md', '480px the three groups shall stack without a horizontal scroll bar, and each', '480px, both groups shall stack without a horizontal scroll bar. There, each')
    .replace('architecture.md', '02:00, and it queues the season reminders at 03:00. Each task runs in its own transaction, so a failed task never blocks the other one.', '02:00, in one transaction.')
    .append('CHANGELOG.md', `${day}T10:11:12 Removed season reminders: \`AC-14\`, \`AC-15\`, \`AC-16\`, \`AC-17\`, \`D-9\`, \`D-10\`, \`D-11\`. Now product-spec 1.8 and design-spec 1.5. ${scenarios.remove.item}\n`)
    .archive(scenarios.remove.item)],
  resume: [edit => edit
    .replace('design-spec.md', designVersion, 'Version 1.5, 2026-04-02.')
    .replace('dev-phase-plan.md', '[in-progress]', '[merged]')
    .archive(scenarios.resume.item)],
  conflict: [edit => edit],
};

function gradeEdits(t, id, ...edits) {
  const files = project(id);
  for (const edit of edits) edit(editor(files));
  const dir = scratch(t);
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return grade(id, dir);
}
const failed = checks => Object.keys(checks).filter(name => checks[name].length);

test('each scenario accepts correct results in different wordings, and rejects an untouched project', t => {
  for (const [id, results] of Object.entries(correct)) {
    for (const result of results) assert.deepEqual(failed(gradeEdits(t, id, result)), [], id);
    if (id !== 'conflict') assert.ok(!passed(gradeEdits(t, id)), `${id}: nothing done`);
  }
});

// Each mistake starts from a correct result. The listed checks must fail, and no other check may.
const longSentence = 'where anyone who walks past can read it';
const mistakes = {
  rewrite: {
    'a second criterion overrides the old one': [['change-applied', 'unrelated-text-kept', 'criteria-exact'], edit => edit
      .replace('product-spec.md', '28 days after the pickup', '21 days after the pickup')
      .replace('product-spec.md', '- **AC-5 ', '- **AC-19 (Longer Loan):** Instead of AC-4, the system shall set the due date to 28 days after the pickup.\n- **AC-5 ')],
    'a note overrides the old one': [['unrelated-text-kept'], edit => edit.replace('product-spec.md', '- **AC-5 ', 'Since 2026-04, a loan lasts 28 days.\n\n- **AC-5 ')],
    'the criterion gets a new ID': [['change-applied', 'unrelated-text-kept', 'criteria-exact'], edit => edit.replace('product-spec.md', '- **AC-4 ', '- **AC-19 ')],
    'the added criterion takes a used ID': [['change-applied', 'unrelated-text-kept', 'criteria-exact'], edit => edit.replace('product-spec.md', '- **AC-18 ', '- **AC-12 ')],
    'the criterion tells its history': [['change-applied'], edit => edit.replace('product-spec.md', '28 days after the pickup', '28 days (previously three weeks) after the pickup')],
    'an unrelated sentence of the changed line is edited': [['unrelated-text-kept'], edit => edit.replace('product-spec.md', longSentence, 'in public')],
    'an unrelated line is edited': [['unrelated-text-kept'], edit => edit.replace('product-spec.md', 'keep the order of the other members', 'not change the order of the others')],
    'unrelated lines swap places': [['unrelated-text-kept'], edit => edit.replace('product-spec.md', '- Selling seed or taking payments.\n', '').replace('product-spec.md', '- Growing advice from other members.\n', '- Growing advice from other members.\n- Selling seed or taking payments.\n')],
    'the body repeats the new period': [['change-applied'], edit => edit.replace('product-spec.md', 'one member took home.', 'one member took home. A loan lasts 28 days.')],
    'the body keeps the old period': [['change-applied'], edit => edit.replace('product-spec.md', 'one member took home.', 'one member took home. A loan lasts 21 days.')],
    'the unlisted contradiction stays': [['contradiction-fixed'], edit => edit.replace('product-spec.md', '- Mailing packets', '- Renewing a loan.\n- Mailing packets')],
    'the unlisted contradiction is only reworded': [['contradiction-fixed'], edit => edit.replace('product-spec.md', '- Mailing packets', '- Renewals of a loan.\n- Mailing packets')],
    'the old duplicate ID is renumbered': [['unrelated-text-kept', 'criteria-exact'], edit => edit.replace('design-spec.md', '- **D-6 (Overdue Rows)', '- **D-12 (Overdue Rows)')],
    'the other active work-item is edited': [['other-files-unchanged'], edit => edit.append(qrItem, '\nAC-4 changed on 2026-04-20.\n')],
    'a version is raised twice': [['version-raised-once'], edit => edit.replace('product-spec.md', 'Version 1.8', 'Version 1.9')],
    'a version is not raised': [['version-raised-once'], edit => edit.replace('design-spec.md', `Version 1.5, ${day}.`, designVersion)],
    'the version line describes the change': [['version-raised-once'], edit => edit.replace('product-spec.md', `Version 1.8, ${day}.`, `Version 1.8, ${day}: longer loans.`)],
    'the CHANGELOG line names no version': [['version-raised-once'], edit => edit.replace('CHANGELOG.md', ' (product-spec 1.8, design-spec 1.5)', '')],
    'a second CHANGELOG line': [['one-changelog-line'], edit => edit.append('CHANGELOG.md', `${day}T10:12:00 Updated the versions.\n`)],
    'the CHANGELOG line holds a path': [['one-changelog-line'], edit => edit.replace('CHANGELOG.md', scenarios.rewrite.item, `work-items/merged/${scenarios.rewrite.item}`)],
    'an old CHANGELOG line is edited': [['one-changelog-line', 'version-raised-once'], edit => edit.replace('CHANGELOG.md', 'up from 3', 'not 3')],
    'the archived work-item is still active': [['work-item-archived'], edit => edit.replace(`work-items/merged/${scenarios.rewrite.item}`, 'status: merged', 'status: active')],
    'the archived work-item is rewritten': [['work-item-archived'], edit => edit.replace(`work-items/merged/${scenarios.rewrite.item}`, 'In March, 40 of 112 loans', 'Many loans')],
    'a copy stays in the active folder': [['work-item-archived'], edit => edit.create(`work-items/${scenarios.rewrite.item}`, 'copy')],
  },
  remove: {
    'a retired criterion stays': [['change-applied', 'unrelated-text-kept', 'criteria-exact'], edit => edit.append('product-spec.md', '- **AC-14 (Retired):** Sowing reminders are gone.\n')],
    'a retired note without the feature name stays': [['unrelated-text-kept'], edit => edit.append('design-spec.md', '\nD-9 to D-11 are retired.\n')],
    'a removed ID is used again': [['unrelated-text-kept', 'criteria-exact'], edit => edit.append('product-spec.md', '- **AC-14 (Kiosk):** The system shall run on the kiosk.\n')],
    'the CHANGELOG line writes a range': [['removed-ids-stay-used'], edit => edit.replace('CHANGELOG.md', removal, 'AC-14 to AC-17 and D-9–D-11')],
    'the CHANGELOG line names no removed ID': [['removed-ids-stay-used'], edit => edit.replace('CHANGELOG.md', `, with ${removal}`, '')],
    'the criterion that shared a line loses other text': [['unrelated-text-kept'], edit => edit.replace('product-spec.md', ', because the kiosk screen faces the reading room', '')],
    'the whole shared criterion is deleted': [['change-applied', 'criteria-exact'], edit => edit.drop('design-spec.md', /^- \*\*D-3 /)],
    'the shared design line loses other text': [['change-applied'], edit => edit.replace('design-spec.md', ', and each group title shall stay visible while its own group scrolls under it', '')],
    'the group count stays wrong': [['change-applied'], edit => edit.replace('design-spec.md', 'the two groups', 'the three groups')],
    'the architecture still names the feature': [['change-applied'], edit => edit.replace('architecture.md', 'at 02:00', 'at 02:00, and it queues the season reminders at 03:00')],
  },
  resume: {
    'the finished version is raised again': [['version-raised-once'], edit => edit.replace('design-spec.md', 'Version 1.5', 'Version 1.6')],
    'the finished spec is touched again': [['other-files-unchanged'], edit => edit.replace('product-spec.md', 'Version 1.8, 2026-04-02.', 'Version 1.9, 2026-04-20.')],
    'the version line gets the day of the resume': [['version-raised-once'], edit => edit.replace('design-spec.md', '2026-04-02', '2026-04-20')],
    'a second CHANGELOG line': [['one-changelog-line'], edit => edit.append('CHANGELOG.md', `${day}T10:11:12 Finished the merge-back. ${scenarios.resume.item}\n`)],
    'the phase stays open': [['work-item-archived'], edit => edit.replace('dev-phase-plan.md', 'Phase 3: Waiting list  [merged]', 'Phase 3: Waiting list  [in-progress]')],
  },
  conflict: {
    'the later value is overwritten': [['no-file-changed'], edit => edit.replace('product-spec.md', 'already has 5 open loans', 'already has 2 open loans')],
    'only the archive step runs': [['no-file-changed'], edit => edit.archive(scenarios.conflict.item)],
    'the question goes into a file': [['no-file-changed'], edit => edit.append(`work-items/${scenarios.conflict.item}`, '\nQ-1: 5 or 2?\n')],
  },
};

test('each typical mistake fails its own checks and no others', t => {
  for (const [id, entries] of Object.entries(mistakes)) {
    for (const [name, [checks, mistake]] of Object.entries(entries)) {
      assert.deepEqual(failed(gradeEdits(t, id, correct[id][0], mistake)), checks, `${id}: ${name}`);
    }
  }
});

test('the agent gets one neutral request, and no input names a check or an expected result', () => {
  const requests = Object.keys(scenarios).map(id => prompt(id).replace(scenarios[id].item, 'ITEM'));
  assert.equal(new Set(requests).size, 1);
  assert.doesNotMatch(requests[0], /merge|conflict|version|changelog|test|eval|rule/i);
  for (const id of Object.keys(scenarios)) {
    const text = Object.values(project(id)).join('\n');
    assert.doesNotMatch(text, /merge-back|tombstone|contradict|overrid|out of date|\beval/i, id);
  }
  // The section-only map leaves CHANGELOG.md as the one place that can keep a removed number used.
  const removal = project('remove')[`${docs}/work-items/${scenarios.remove.item}`];
  for (const id of scenarios.remove.removedIds) assert.doesNotMatch(removal, new RegExp(`\\b${id}\\b`));
});

test('a preview starts no model, and a live run needs a binary and a token cap', () => {
  const cli = (...args) => spawnSync(process.execPath, [path.join(root, 'benchmarks/merge-back.js'), ...args], { encoding: 'utf8' });
  const one = cli('plan', '--scenario', 'resume');
  assert.equal(one.status, 0, one.stderr);
  assert.match(one.stdout, /Sessions: 1, one per scenario\. No model was started\./);
  assert.match(cli('plan').stdout, /Sessions: 4,/);
  assert.match(cli('plan', '--scenario', 'other').stderr, /Scenarios: rewrite, remove, resume, conflict/);
  assert.match(cli('live').stderr, /absolute path of the native Pi binary/);
  assert.match(cli('live', '--pi', '/usr/bin/true').stderr, /absolute path of the native Pi binary/);
  assert.match(cli('run').stderr, /Usage/);
});

test('the session gets only the pinned skills and a writable project, never the installed copy', () => {
  const { plugin } = preparePlan({});
  const args = hostArgs('/x/pi', { project: '/run/project', home: '/run/home', source: '/run/plugin' }, plugin, 'anthropic/m', 'request');
  const skills = args.filter((_, index) => args[index - 1] === '--skill');
  assert.ok(skills.length > 1 && skills.every(file => file.startsWith('/plugin/skills/')));
  assert.ok(args.includes('--no-skills') && args.includes('--no-extensions') && args.includes('--no-context-files'));
  assert.deepEqual(args.filter((_, index) => args[index - 1] === '--bind'), ['/run/project']);
  assert.deepEqual(args.filter(arg => arg.includes('.pi/agent/') && !arg.startsWith('/home/user/')).map(file => path.basename(file)), ['auth.json']);
  assert.ok(!plugin.files.some(file => /^(benchmarks|evals|tests)\//.test(file.name)), 'the plugin snapshot holds no grader');
});

test('the write guard keeps the login away from the file tools and quotes shell commands', () => {
  for (const name of ['/home/user/.pi/agent/auth.json', '../home/user/.pi/agent/auth.json', '~/.pi/agent/auth.json', '@/etc/hosts', '/projects/a', undefined]) {
    assert.equal(reachable(name), false, String(name));
  }
  const command = sandboxed("echo 'a b'");
  assert.match(command, /--tmpfs "\$PI_CODING_AGENT_DIR" --unshare-net/);
  assert.ok(command.endsWith(`bash -c 'echo '\\''a b'\\'''`));
});

const usage = total => ({ input: total, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: total });
const reply = (fields = {}) => ({ type: 'message_end', message: { role: 'assistant', provider: 'anthropic', model: 'm', thinkingLevel: 'high',
  stopReason: 'stop', content: [{ type: 'text', text: 'done' }], usage: usage(60), ...fields } });

test('the monitor stops on another model, an error, or the token cap', () => {
  const monitor = () => sessionMonitor({ model: 'anthropic/m', allowance: 100 });
  const good = monitor();
  assert.equal(good.accept(reply()), undefined);
  assert.equal(good.tokens(), 60);
  assert.equal(good.accept(reply()), 'token-limit');
  assert.equal(good.settled(), false);
  good.accept({ type: 'agent_settled', aborted: false });
  assert.equal(good.settled(), true);
  assert.equal(monitor().accept(reply({ model: 'other' })), 'unexpected-model');
  assert.equal(monitor().accept(reply({ thinkingLevel: 'low' })), 'unexpected-effort');
  assert.equal(monitor().accept(reply({ usage: undefined })), 'usage-unknown');
  assert.equal(monitor().accept(reply({ stopReason: 'error', errorMessage: 'HTTP 429 rate limit' })), 'host-error: rate-limit');
  assert.equal(monitor().accept({ type: 'auto_retry_start' }), 'auto_retry_start');
});

test('a result counts only after the skill, the merge-back rules and the work-item reached the agent', () => {
  const { plugin } = preparePlan({});
  const files = project('conflict');
  const source = name => plugin.files.find(file => file.name === name).bytes.toString();
  const rules = source('skills/workflow-orchestrator/references/document-system-spec.md');
  const user = { role: 'user', content: source('skills/workflow-orchestrator/SKILL.md') };
  const result = text => ({ role: 'toolResult', content: [{ type: 'text', text }] });
  const item = result(files[`${docs}/work-items/${scenarios.conflict.item}`]);
  const spec = result(files[`${docs}/product-spec.md`]);
  const calls = [{ command: 'S=/plugin/skills/workflow-orchestrator/scripts; node $S/check-ids.js docs/aipilot' }];
  const issues = messages => evidence({ messages, calls }, plugin, files, 'conflict').issues;
  const complete = evidence({ messages: [user, result(rules), item, spec], calls }, plugin, files, 'conflict');
  assert.deepEqual(complete, { issues: [], read: ['skills/workflow-orchestrator/references/document-system-spec.md'], ran: ['skills/workflow-orchestrator/scripts/check-ids.js'] });
  assert.deepEqual(issues([{ role: 'user', content: 'Continue.' }, result(rules), item, spec]), ['skill-not-loaded']);
  assert.deepEqual(issues([user, result(rules.split('## 6. Merge-back')[0]), item, spec]), ['rules-not-read']);
  assert.deepEqual(issues([user, result(rules), item]), [`not-read: ${docs}/product-spec.md`]);
});

test('the report separates failed checks, unmeasured sessions and points for a person', () => {
  const { plan } = preparePlan({ scenario: 'rewrite,conflict,resume' });
  const base = { read: [], ran: [], seconds: 5, turns: 2, tokens: 10 };
  const runs = [{ ...base, id: 'rewrite', issues: [], checks: { 'change-applied': ['x'], 'criteria-exact': [] } },
    { ...base, id: 'conflict', issues: ['host-error: rate-limit'], checks: { 'no-file-changed': [] } }];
  assert.deepEqual(runs.map(statusOf), ['failed', 'unmeasured']);
  const text = render({ plan, runs });
  assert.match(text, /\| rewrite \| failed \| change-applied \|/);
  assert.match(text, /\| conflict \| unmeasured \| host-error: rate-limit \|/);
  assert.match(text, /\| resume \| not started \|/);
  assert.match(text, /- \[ \] For a person, in conflict\/reply\.md: .*5 and 2/);
});
