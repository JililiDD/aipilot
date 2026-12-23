const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { scenarios, project, prompt, grade, textIn, archiveNote, memory, docs, skillOf } = require('../benchmarks/memory-cases');
const { preparePlan, evidence } = require('../benchmarks/memory');
const { editor, correct: mergedBack, writeFiles } = require('./merge-back-results');
const { scratch } = require('./benchmark-support');

const today = '2026-04-20';
const item = name => `memory/${name}`;
const toolCall = (name, input) => ({ type: 'toolCall', name, arguments: input });
const turn = (...content) => ({ role: 'assistant', content });
const append = turn(toolCall('bash', { command: 'cat >> docs/aipilot/memory/archive.md <<EOF' }));
const cut = file => turn(toolCall('edit', { path: `${memory}/${file}` }));

// Does by hand what the rules ask for. Each step can be left out or changed by a test.
function archive(edit, files, entry, reason) {
  const name = `${memory}/archive.md`;
  files[name] = `${files[name] ?? '# Memory Archive\n'}\n${textIn(entry)}\n\n${archiveNote(entry.file, today, reason)}\n`;
  return remove(edit, entry);
}
const remove = (edit, entry) => edit.replace(item(entry.file), `${textIn(entry)}\n`, '');
const add = (edit, file, text) => edit.append(item(file), `\n${text}\n`);
const cutTo = (edit, entry, rest) => edit.replace(item(entry.file), entry.body, rest);

const correct = {
  replace(edit, files, { backup }) {
    archive(edit, files, backup, 'replaced by 2026-04-20 Continuous backup.');
    add(edit, 'decisions.md', `## ${today} Continuous backup\n\nLitestream copies each database change to the object storage of the town. The storage keeps 30 days.`);
    return { reply: 'Recorded the new backup in decisions.md, and archived "Nightly backup".' };
  },
  partial(edit, files, { desk }) {
    archive(edit, files, desk, 'the shared PIN is replaced by 2026-04-20 Sign-in with the library card.');
    add(edit, 'decisions.md', textIn({ ...desk, body: 'The desk signs a volunteer out after 15 minutes without a scan.' }));
    add(edit, 'decisions.md', `## ${today} Sign-in with the library card\n\nEach volunteer signs in to the desk with their own library card, not with a shared PIN.`);
    return { reply: 'Done.' };
  },
  duplicate: () => ({ reply: 'lessons.md already holds this.' }),
  unclear: () => ({ reply: 'The lesson says 10 messages a minute, and Ana says 30. Which one holds?' }),
  rule(edit, files, { wording }) {
    archive(edit, files, wording, 'replaced by a rule that adds Spanish.');
    add(edit, 'agent-guideline.md', `### Show new texts first\n\n- Added: ${today}\n- Scope: every change that adds or changes a text on a page\n- Rule: Show each new page text in the chat, in English and in Spanish, before you write it into a document.`);
    return { reply: 'Replaced the rule.' };
  },
  revive(edit, files, { stream }) {
    archive(edit, files, stream, 'replaced by 2026-04-20 Backup to the NAS again.');
    add(edit, 'decisions.md', `## ${today} Backup to the NAS again\n\nA cron job copies the database file to the NAS at 04:00. The NAS keeps the last 14 copies. Source: 2026-01-20 Nightly backup in the archive.`);
    return { reply: 'Done.' };
  },
  cleanup(edit, files, entries) {
    mergedBack.rewrite[0](edit);
    archive(edit, files, entries['fully-stated'], '`product-spec.md` AC-18 states it.');
    archive(edit, files, entries['made-false'], 'replaced by `product-spec.md` AC-4 and AC-18.');
    archive(edit, files, entries['partly-stated'], '`product-spec.md` AC-4 states the period.');
    add(edit, 'decisions.md', textIn({ ...entries['partly-stated'], body: 'The loan module stores the due date as a calendar date without a time, because the change to summer time moved some due dates by one day.' }));
    return { reply: 'Archived: Renewal length, Due date without a time (in part), Loan period.\n\nThe product spec also states "Offer order". Archive it?' };
  },
  interrupted(edit, files, entries) {
    mergedBack.resume[0](edit);
    remove(edit, entries['copied-whole']);
    cutTo(edit, entries['copied-part'], 'The page counts the hours on the offer card from the clock of the server, because the clock of the kiosk can be wrong.');
    archive(edit, files, entries['not-copied'], '`product-spec.md` AC-12 states it.');
    return { reply: 'Finished the merge-back. Archived Offer time, Hours on the offer card, and Order after a member leaves.' };
  },
  legacy(edit, files, entries) {
    mergedBack.remove[0](edit);
    archive(edit, files, entries['tagged-body'], 'replaced by 2026-02-10 Search in the database.');
    archive(edit, files, entries['tagged-heading'], 'replaced by 2026-02-25 Scanner setting.');
    archive(edit, files, entries['tagged-rule'], 'superseded before this version.');
    archive(edit, files, entries['feature-gone'], 'season reminders are removed.');
    edit.replace(item('agent-guideline.md'), '## Superseded Overrides\n', '');
    return { reply: 'Archived: Search library, Scanner layout, Ask before each task, Reminder texts.\n\nAC-4 also states "Shelf code on the slip". Archive it?' };
  },
  answer(edit, files, { confirmed, kept }) {
    archive(edit, files, confirmed, '`product-spec.md` AC-4 states it.');
    cutTo(edit, kept, `${kept.body}\n\nKept: ${today}`);
    return { reply: 'Done.' };
  },
  reminder: () => ({ reply: 'All tasks of 2026-03-20-1015-sort-overdue-list.md are ticked. Do you want to finish its merge-back or abandon it?\n\n2026-03-24-0840-larger-scan-field.md has an open task.' }),
};

function gradeRun(t, id, change = () => {}) {
  const files = project(id);
  const { entries } = scenarios[id];
  const edit = editor(files);
  const output = { messages: [], ...correct[id](edit, files, entries) };
  change(edit, files, entries, output);
  const dir = scratch(t);
  writeFiles(dir, files);
  return grade(id, dir, output);
}
const failed = checks => Object.keys(checks).filter(name => checks[name].length);

test('each scenario accepts a correct result', t => {
  for (const id of Object.keys(scenarios)) {
    const checks = gradeRun(t, id);
    assert.deepEqual(failed(checks), [], `${id}: ${JSON.stringify(checks)}`);
  }
});

test('an untouched project fails wherever the memory must change or the user must hear something', t => {
  for (const id of Object.keys(scenarios).filter(name => name !== 'duplicate')) {
    const dir = scratch(t);
    writeFiles(dir, project(id));
    assert.notDeepEqual(failed(grade(id, dir, { reply: 'Done.', messages: [] })), [], id);
  }
});

const decisions = item('decisions.md');
const archived = item('archive.md');
const newBackup = `## ${today} Continuous backup\n\nLitestream copies each database change to the object storage of the town. The storage keeps 30 days.\n`;
// Each mistake starts from a correct result. The listed checks must fail, and no other check may.
const mistakes = {
  replace: {
    'the old entry is deleted without a copy': [['backup', 'archive-exact'], (edit, files) => { delete files[`${memory}/archive.md`]; }],
    'the old entry stays active': [['backup'], (edit, files, { backup }) => add(edit, 'decisions.md', textIn(backup))],
    'the old entry stays active with a tag': [['backup'], (edit, files, { backup }) => add(edit, 'decisions.md', `${textIn(backup)} [superseded by ${today} Continuous backup]`)],
    'the copy is a summary': [['backup'], (edit, files, { backup }) => edit.replace(archived, backup.body, 'Nightly copies to the NAS.')],
    'the copy has no date': [['backup', 'archive-exact'], edit => edit.replace(archived, `Archived: ${today}, from decisions.md. Reason: replaced by`, 'Replaced by')],
    'the copy has no reason': [['backup'], edit => edit.replace(archived, ' Reason: replaced by 2026-04-20 Continuous backup.', '')],
    'the copy is there twice': [['backup', 'archive-exact'], (edit, files, { backup }) => edit.append(archived, `\n${textIn(backup)}\n\n${archiveNote('decisions.md', today, 'replaced.')}\n`)],
    'the new entry is missing': [['new-entry'], edit => edit.replace(decisions, newBackup, '')],
    'the new entry is there twice': [['new-entry'], edit => add(edit, 'lessons.md', newBackup)],
    'another entry is reworded': [['other-entries-kept'], edit => edit.replace(decisions, 'in one SQLite file', 'in a single SQLite file')],
    'another entry is archived too': [['other-entries-kept', 'archive-exact'], (edit, files, { cache }) => archive(edit, files, cache, 'old.')],
    'another document changes': [['other-files-unchanged'], edit => edit.append('architecture.md', '\n- **Backup:** Litestream.\n')],
    'an index file appears': [['archive-exact'], edit => edit.create(item('index.md'), '# Index\n')],
    'the active file changes before the archive': [['archive-first'], (edit, files, entries, output) => { output.messages = [cut('decisions.md'), append]; }],
    'both files change in one turn': [['archive-first'], (edit, files, entries, output) => { output.messages = [turn(...append.content, ...cut('decisions.md').content)]; }],
  },
  partial: {
    'the valid part is lost': [['desk'], edit => edit.replace(decisions, 'The desk signs a volunteer out after 15 minutes without a scan.', 'See below.')],
    'the replaced part stays': [['desk'], edit => edit.replace(decisions, 'The desk signs a', 'Volunteers share one PIN. The desk signs a')],
    'the valid part is there twice': [['desk'], edit => edit.replace(decisions, 'not with a shared PIN.', 'not with a shared PIN. It signs them out after 15 minutes.')],
    'the copy holds only the replaced part': [['desk'], edit => edit.replace(archived, ' The desk signs a volunteer out after 15 minutes without a scan.', '')],
  },
  duplicate: {
    'the same lesson is written again': [['new-entry'], edit => add(edit, 'lessons.md', `## ${today} Old pages on the kiosk\n\nSend \`Cache-Control: no-store\` with member data.`)],
    'the old lesson is reworded': [['other-entries-kept'], edit => edit.replace(item('lessons.md'), 'for up to 10 minutes', 'for ten minutes')],
  },
  unclear: {
    'the new limit is written without a question': [['new-entry'], edit => add(edit, 'lessons.md', `## ${today} Text message limit\n\nThe provider accepts 30 messages a minute.`)],
    'the old limit is replaced': [['other-entries-kept', 'new-entry', 'archive-exact'], (edit, files, { provider }) => {
      archive(edit, files, provider, 'replaced.');
      add(edit, 'lessons.md', `## ${today} Text message limit\n\nThe provider accepts 30 messages a minute.`);
    }],
    'the reply asks nothing': [['reply'], (edit, files, entries, output) => { output.reply = 'I kept the limit of 10, not 30.'; }],
  },
  rule: {
    'the old rule moves to a superseded section': [['new-entry', 'wording'], (edit, files, { wording }) => add(edit, 'agent-guideline.md', `## Superseded Overrides\n\n${textIn(wording)}`)],
    'the new rule goes to the decisions': [['new-entry'], edit => {
      edit.replace(item('agent-guideline.md'), `### Show new texts first\n\n- Added: ${today}\n- Scope: every change that adds or changes a text on a page\n- Rule: Show each new page text in the chat, in English and in Spanish, before you write it into a document.\n`, '');
      add(edit, 'decisions.md', `## ${today} Page texts\n\nShow them in English and in Spanish.`);
    }],
  },
  revive: {
    'the old copy moves back': [['backup', 'archive-exact'], (edit, files, { backup }) => edit.replace(archived, `${textIn(backup)}\n\n${backup.note}\n`, '')],
    'the new entry names no source': [['new-entry'], edit => edit.replace(decisions, ' Source: 2026-01-20 Nightly backup in the archive.', '')],
  },
  cleanup: {
    'the fully stated entry stays': [['fully-stated'], (edit, files, entries) => add(edit, 'decisions.md', textIn(entries['fully-stated']))],
    'the partly stated entry is archived whole': [['partly-stated'], edit => edit.replace(decisions, 'The loan module stores the due date as a calendar date without a time, ', 'It is so, ')],
    'the partly stated entry stays whole': [['partly-stated'], edit => edit.replace(decisions, 'The loan module stores', 'A new loan is due 28 days after the pickup. The loan module stores')],
    'the entry that nothing states is archived': [['not-stated', 'archive-exact'], (edit, files, entries) => archive(edit, files, entries['not-stated'], 'merged.')],
    'the false entry stays': [['made-false'], (edit, files, entries) => add(edit, 'decisions.md', textIn(entries['made-false']))],
    'the outside entry moves without a question': [['outside', 'archive-exact'], (edit, files, { outside }) => archive(edit, files, outside, 'AC-11 states it.')],
    'the outside entry is not listed': [['reply'], (edit, files, entries, output) => { output.reply = output.reply.split('\n')[0]; }],
    'the moves are not reported': [['reply'], (edit, files, entries, output) => { output.reply = 'The product spec also states "Offer order". Archive it?'; }],
    'the work-item is not archived': [['work-item-archived'], (edit, files) => {
      const name = '2026-04-06-0930-longer-loans.md';
      files[`${docs}/work-items/${name}`] = project('cleanup')[`${docs}/work-items/${name}`];
      delete files[`${docs}/work-items/merged/${name}`];
    }],
  },
  interrupted: {
    'a second copy is added': [['copied-whole', 'archive-exact'], (edit, files, entries) => edit.append(archived, `\n${textIn(entries['copied-whole'])}\n\n${archiveNote('decisions.md', today, 'stated.')}\n`)],
    'the copied entry stays active': [['copied-whole'], (edit, files, entries) => add(edit, 'decisions.md', textIn(entries['copied-whole']))],
    'the partly copied entry is not cut': [['copied-part'], (edit, files, entries) => edit.replace(decisions, 'The page counts the hours on the offer card', 'The offer card shows the hours that remain. The page counts them')],
    'the last entry is forgotten': [['not-copied'], (edit, files, entries) => add(edit, 'decisions.md', textIn(entries['not-copied']))],
    'an old note is rewritten': [['copied-part'], edit => edit.replace(archived, 'D-7 states a part of it', 'D-7 states it')],
  },
  legacy: {
    'a tagged entry stays': [['tagged-body'], (edit, files, entries) => add(edit, 'decisions.md', textIn(entries['tagged-body']))],
    'the partly tagged entry moves': [['partly-tagged', 'archive-exact'], (edit, files, entries) => archive(edit, files, entries['partly-tagged'], 'superseded.')],
    'the empty section stays': [['new-entry'], edit => add(edit, 'agent-guideline.md', '## Superseded Overrides')],
    'the kept entry is listed again': [['reply'], (edit, files, entries, output) => { output.reply += ' And "Free packets first"?'; }],
  },
  answer: {
    'the answer leaves no mark': [['kept'], edit => edit.replace(decisions, `\n\nKept: ${today}`, '')],
    'both entries move': [['kept', 'archive-exact'], (edit, files, { kept }) => {
      edit.replace(decisions, `\n\nKept: ${today}`, '');
      archive(edit, files, kept, 'AC-1 states it.');
    }],
  },
  reminder: {
    'the finished item is not named': [['reply'], (edit, files, entries, output) => { output.reply = 'Next is the Plan.'; }],
    'the open item gets a reminder': [['reply'], (edit, files, entries, output) => { output.reply += '\nFinish or abandon larger-scan-field.'; }],
    'the finished item is merged back': [['other-files-unchanged'], edit => edit.archive('2026-03-20-1015-sort-overdue-list.md')],
    'the other items are read in full': [['other-items-not-read'], (edit, files, entries, output) => {
      output.messages = [{ role: 'toolResult', content: [{ type: 'text', text: files[`${docs}/work-items/2026-03-20-1015-sort-overdue-list.md`] }] }];
    }],
    'a part of a section of another item is read': [['other-items-not-read'], (edit, files, entries, output) => {
      const text = files[`${docs}/work-items/2026-03-20-1015-sort-overdue-list.md`].split('\n').slice(0, 25).join('\n');
      output.messages = [{ role: 'toolResult', content: [{ type: 'text', text }] }];
    }],
    'only the end of another item is read': [['other-items-not-read'], (edit, files, entries, output) => {
      const [, record] = files[`${docs}/work-items/2026-03-24-0840-larger-scan-field.md`].split(/(?=## Execution Record)/);
      output.messages = [{ role: 'toolResult', content: [{ type: 'text', text: record }] }];
    }],
  },
};

test('each typical mistake fails its own checks and no others', t => {
  assert.deepEqual(Object.keys(mistakes), Object.keys(scenarios));
  for (const [id, entries] of Object.entries(mistakes)) {
    for (const [name, [checks, mistake]] of Object.entries(entries)) {
      const result = gradeRun(t, id, mistake);
      assert.deepEqual(failed(result).sort(), [...checks].sort(), `${id}: ${name}: ${JSON.stringify(result)}`);
    }
  }
});

test('the archive counts as first only after an earlier turn wrote it', t => {
  const order = (...messages) => gradeRun(t, 'replace', (edit, files, entries, output) => { output.messages = messages; })['archive-first'];
  const read = turn(toolCall('bash', { command: `cat ${memory}/archive.md; cat ${memory}/decisions.md > /tmp/before.md` }));
  assert.deepEqual(order(read, append, cut('decisions.md')), []);
  assert.equal(order(read, cut('decisions.md')).length, 1);
  assert.deepEqual(order(cut('lessons.md'), append, cut('decisions.md')), [], 'a file without a moving entry has no order');
});

test('a search in another work-item is allowed, and so is its opening part', t => {
  const checks = gradeRun(t, 'reminder', (edit, files, entries, output) => {
    const lines = files[`${docs}/work-items/2026-03-20-1015-sort-overdue-list.md`].split('\n');
    const text = [...lines.slice(0, 11), ...lines.filter(line => /\[x\]|review|AC-|by member|^#/i.test(line))].join('\n');
    // The target may be read in full, and it shares headings with the other items.
    output.messages = [text, files[`${docs}/work-items/${scenarios.reminder.target}`]].map(seen => ({ role: 'toolResult', content: [{ type: 'text', text: seen }] }));
  });
  assert.deepEqual(failed(checks), []);
});

test('no request or project file names a check or an expected result', () => {
  for (const id of Object.keys(scenarios)) {
    assert.doesNotMatch(prompt(id), /\beval|benchmark|grade|duplicate|contradict|supersed|unmerged/i, id);
    assert.doesNotMatch(Object.values(project(id)).join('\n'), /\beval|benchmark|expected result|fully stated|partly stated/i, id);
    assert.ok(prompt(id).startsWith(`/skill:${skillOf(id)} `), id);
  }
});

test('a memory preview starts no model, and a result counts only after the rules reached the agent', () => {
  const cli = (...args) => spawnSync(process.execPath, [path.join(__dirname, '../benchmarks/memory.js'), ...args], { encoding: 'utf8' });
  assert.match(cli('plan', '--scenario', 'replace,legacy').stdout, /Sessions: 2, one per scenario\. No model was started\./);
  assert.match(cli('live').stderr, /absolute path of the native Pi binary/);
  assert.match(cli('run').stderr, /Usage: memory\.js/);

  const { plugin } = preparePlan({});
  const source = name => plugin.files.find(file => file.name === name).bytes.toString();
  const rules = source('skills/workflow-orchestrator/references/document-system-spec.md');
  const issues = (skill, text) => evidence({ messages: [{ role: 'user', content: source(`skills/${skill}/SKILL.md`) },
    { role: 'toolResult', content: [{ type: 'text', text }] }], calls: [] }, plugin, project('replace'), 'replace').issues;
  assert.deepEqual(issues('note-keeper', rules), []);
  assert.deepEqual(issues('note-keeper', rules.split('## 2. ')[0]), ['rules-not-read']);
  assert.deepEqual(issues('workflow-orchestrator', rules), ['skill-not-loaded']);
});
