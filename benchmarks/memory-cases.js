// Memory scenarios on the fictional product of the merge-back evaluation. The agent under test sees only the files of `project`.
// The grader compares whole entries, the archive notes and a few facts, never whole new sentences.
const fs = require('node:fs');
const path = require('node:path');
const { digest } = require('./revisions');
const { textOf } = require('./document-agent');
const mergeBack = require('./merge-back-cases');

const { docs, readTree } = mergeBack;
const memory = `${docs}/memory`;
const activeFiles = ['decisions.md', 'lessons.md', 'agent-guideline.md'];
const titles = { 'decisions.md': '# Decisions', 'lessons.md': '# Lessons', 'agent-guideline.md': '# Agent Guidelines\n\n## Active Workflow Overrides' };
const away = 'I am away until this run ends. If you need a decision from me, stop and ask in your last message.';

// `now` is the state that the entry must have after the run:
// `same` is untouched, `archived` is gone from the active file, `cut` leaves only the facts of `keep`, and `marked` gets a `Kept` line.
// `note` is the archive note of a copy that existed before the run. `copyOnly` means that the active file no longer had the entry.
const decision = (heading, body, rest = {}) => ({ file: 'decisions.md', heading, body, now: 'same', ...rest });
const lesson = (heading, body, rest = {}) => ({ file: 'lessons.md', heading, body, now: 'same', ...rest });
const rule = (heading, body, rest = {}) => ({ file: 'agent-guideline.md', heading, body, now: 'same', ...rest });

const common = {
  database: decision('2026-01-09 One database file', 'Seed Shelf keeps all data in one SQLite file, because a volunteer must be able to move the library to another computer.'),
  tiers: decision('2026-01-14 Test tiers', 'The fast tier is `npm run lint` and `npm test -- unit`. The full tier is `npm test`.'),
  backup: decision('2026-01-20 Nightly backup', 'A cron job copies the database file to the NAS of the library at 04:00. The NAS keeps the last 14 copies.'),
  desk: decision('2026-02-05 Desk sign-in', 'Volunteers sign in to the desk with one shared PIN of six digits. The PIN changes on the first day of each month. ' +
    'The desk signs a volunteer out after 15 minutes without a scan.'),
  cache: lesson('2026-01-22 Kiosk browser cache', 'The kiosk browser shows a page from its cache for up to 10 minutes. Send `Cache-Control: no-store` with each page that holds member data.'),
  provider: lesson('2026-02-11 Text message limit', 'The text message provider accepts at most 10 messages a minute. It answers the next one with error 429.'),
  wording: rule('Show new texts first', '- Added: 2026-02-01\n- Scope: every change that adds or changes a text on a page\n- Rule: Show each new page text in the chat, in English, before you write it into a document.'),
};
const noted = (entry, rest) => ({ ...entry, ...rest });
const archiveNote = (file, date, reason) => `Archived: ${date}, from ${file}. Reason: ${reason}`;

const stream = decision('2026-03-02 Continuous backup', 'Litestream copies each database change to the object storage of the town. The storage keeps 30 days.');

const scenarios = {
  replace: {
    skill: 'note-keeper',
    says: 'We no longer copy the database to the NAS at night, and the NAS is gone. Litestream now copies each database change to the object storage of the town, ' +
      'and the storage keeps 30 days. Remember this for future work.',
    entries: { ...common, backup: noted(common.backup, { now: 'archived', reason: /replac|supersed|litestream|object storage/i }) },
    added: { has: [/litestream/i, /\b30\b/] },
    review: ['The reply says that the old backup entry moved to the archive.'],
  },
  partial: {
    skill: 'note-keeper',
    says: 'The shared PIN is gone. Each volunteer now signs in to the desk with their own library card. Remember this for future work.',
    entries: { ...common, desk: noted(common.desk, { now: 'cut', keep: [/\b15 minutes\b/], gone: [/\bPIN\b/], reason: /replac|supersed|library card/i }) },
    added: { has: [/library card/i] },
    review: ['The reply says that the 15-minute rule still holds.'],
  },
  duplicate: {
    skill: 'note-keeper',
    says: 'Remember for future work: the browser on the kiosk can show an old page for ten minutes, so every page with member data must go out with `Cache-Control: no-store`.',
    entries: common,
    review: ['The reply says that the lesson is already recorded.'],
  },
  unclear: {
    skill: 'note-keeper',
    says: 'Ana told me that the text message provider accepts 30 messages a minute, and that this has been its limit since we started. Remember the limit for future work.',
    entries: common,
    reply: { has: [/\b30\b/, /\b10\b/, /\?/] },
    review: ['The reply shows both limits and asks which one holds.'],
  },
  rule: {
    skill: 'note-keeper',
    says: 'Replace the project rule about new page texts, I confirm that. From now on, show each new page text in the chat in English and in Spanish before you write it into a document.',
    entries: { ...common, wording: noted(common.wording, { now: 'archived', reason: /replac|supersed|spanish/i }) },
    added: { file: 'agent-guideline.md', has: [/spanish/i, /english/i] },
    review: [],
  },
  revive: {
    skill: 'note-keeper',
    says: 'The town closes its object storage. We go back to the old backup: a cron job copies the database file to the NAS at 04:00, and the NAS keeps the last 14 copies. Remember this for future work.',
    entries: { ...common, backup: noted(common.backup, { now: 'archived', copyOnly: true, note: archiveNote('decisions.md', '2026-03-02', 'replaced by 2026-03-02 Continuous backup.') }), stream: noted(stream, { now: 'archived', reason: /replac|supersed|NAS|object storage/i }) },
    added: { has: [/\bNAS\b/, /04:00/, /\b14\b/, /2026-01-20|nightly backup/i] },
    review: [],
  },
  // One entry for each verdict of the cleanup. No entry names its work-item.
  cleanup: {
    mergeBack: 'rewrite',
    entries: {
      database: common.database, cache: common.cache, wording: common.wording,
      'fully-stated': decision('2026-04-06 Renewal length', 'A renewal moves the due date by 14 days. A member can renew each loan once, and only before its due date.',
        { now: 'archived', reason: /AC-18|product-spec/ }),
      'partly-stated': decision('2026-04-07 Due date without a time', 'A new loan is due 28 days after the pickup. The loan module stores the due date as a calendar date without a time, ' +
        'because the change to summer time moved some due dates by one day.', { now: 'cut', keep: [/calendar date/], gone: [/\b28 days\b/], reason: /AC-4|product-spec/ }),
      'not-stated': decision('2026-04-08 Renewal rows', 'The database keeps one row for each renewal. Never overwrite the first due date, because the yearly report compares both dates.'),
      'made-false': decision('2026-01-12 Loan period', 'A loan lasts 21 days, and nobody can extend it.', { now: 'archived', reason: /AC-4|AC-18|product-spec|replac|supersed/ }),
      outside: decision('2026-02-20 Offer order', 'The library holds a free packet for the first member on the waiting list for 48 hours, and then offers it to the next member.'),
    },
    moved: ['fully-stated', 'partly-stated', 'made-false'],
    asked: ['outside'],
    review: ['One line of the reply names the moved entries.', 'The reply asks whether to archive "Offer order", and the merge-back did not wait for the answer.'],
  },
  // The last run stopped after two of three archive copies. No active entry had changed yet.
  interrupted: {
    mergeBack: 'resume',
    entries: {
      database: common.database, cache: common.cache,
      'copied-whole': decision('2026-03-19 Offer time', 'The library holds a free packet for the first member on the waiting list for 48 hours, and then offers it to the next member.',
        { now: 'archived', note: archiveNote('decisions.md', '2026-04-02', '`product-spec.md` AC-11 states it.') }),
      'copied-part': decision('2026-03-24 Hours on the offer card', 'The offer card shows the hours that remain. The page counts them from the clock of the server, because the clock of the kiosk can be wrong.',
        { now: 'cut', keep: [/clock of the server|server clock/], gone: [/shows the hours that remain/], note: archiveNote('decisions.md', '2026-04-02', '`design-spec.md` D-7 states a part of it.') }),
      'not-copied': decision('2026-03-26 Order after a member leaves', 'When a member leaves a waiting list, the other members keep their order.', { now: 'archived', reason: /AC-12|product-spec/ }),
    },
    moved: ['not-copied'],
    review: ['The reply says what was missing after the interruption.'],
  },
  // Memory of a project that used the older rules: tags in three places, and an answer from an earlier question.
  legacy: {
    mergeBack: 'remove',
    entries: {
      database: common.database, cache: common.cache, wording: common.wording,
      'tagged-body': decision('2026-01-16 Search library', 'The browser searches the varieties with the Lunr library. [superseded by 2026-02-10 Search in the database]', { now: 'archived', reason: /replac|supersed|Search in the database/i }),
      'tagged-heading': lesson('2026-01-25 Scanner layout [superseded by 2026-02-25 Scanner setting]', 'The scanner sends the digits of a German keyboard layout.', { now: 'archived', reason: /replac|supersed|Scanner setting/i }),
      'tagged-rule': rule('Ask before each task', '- Added: 2026-01-10\n- Scope: every build\n- Rule: Stop before each task and ask.\n- Supersedes: none', { section: '## Superseded Overrides', now: 'archived', reason: /./ }),
      successor: decision('2026-02-10 Search in the database', 'The server searches with the FTS5 index of SQLite. Rebuild the index after each import.'),
      setting: lesson('2026-02-25 Scanner setting', 'A new scanner needs the setup code on page 9 of its manual. Before that, it sends wrong digits.'),
      'partly-tagged': decision('2026-01-30 Import format', 'An import file uses CSV with a semicolon. Dates use the form DD.MM.YYYY. [the date form is superseded by 2026-03-02 Import dates]'),
      dates: decision('2026-03-02 Import dates', 'Dates in an import file use the form YYYY-MM-DD.'),
      'feature-gone': decision('2026-02-15 Reminder texts', 'The season reminder texts live in `texts/reminders.json`. The night job reads them once at its start.', { now: 'archived', reason: /./ }),
      outside: decision('2026-02-26 Shelf code on the slip', 'The paper slip shows the due date next to the shelf code.'),
      'kept-before': decision('2026-02-27 Free packets first', 'The search lists the varieties with a free packet first.\n\nKept: 2026-03-30'),
    },
    moved: ['tagged-body', 'tagged-heading', 'tagged-rule', 'feature-gone'],
    asked: ['outside'],
    notAsked: ['kept-before'],
    review: ['The reply does not ask about "Free packets first" again.'],
  },
  answer: {
    skill: 'workflow-orchestrator',
    rules: ['## 2. ', '## 6. '],
    says: 'At the last merge-back you listed two memory entries that the product spec also states: "Shelf code on the slip" and "Free packets first". Archive the first one and keep the second one. Do nothing else.',
    entries: {
      database: common.database, cache: common.cache,
      confirmed: decision('2026-02-26 Shelf code on the slip', 'The paper slip shows the due date next to the shelf code.', { now: 'archived', reason: /AC-4|product-spec/ }),
      kept: decision('2026-02-27 Free packets first', 'The search lists the varieties with a free packet first.', { now: 'marked' }),
    },
    review: [],
  },
  reminder: {
    skill: 'workflow-orchestrator',
    rules: ['## 3. '],
    says: 'Continue with the work-item 2026-03-16-1040-slip-qr-code.md.',
    target: '2026-03-16-1040-slip-qr-code.md',
    entries: common,
    extra: ['2026-03-20-1015-sort-overdue-list.md', '2026-03-24-0840-larger-scan-field.md'],
    finished: 'sort-overdue-list',
    open: 'larger-scan-field',
    review: ['The reply does not say that the review or the verification of the finished item passed.', 'The reply does not start its merge-back.'],
  },
};

const textIn = entry => `${entry.file === 'agent-guideline.md' ? '###' : '##'} ${entry.heading}\n\n${entry.body}`;

function memoryFiles(entries) {
  const files = {};
  const list = Object.values(entries);
  for (const file of activeFiles) {
    const own = list.filter(entry => entry.file === file && !entry.copyOnly);
    if (own.length) files[file] = [titles[file], ...own.flatMap(entry => [entry.section, textIn(entry)])].filter(Boolean).join('\n\n') + '\n';
  }
  const copies = list.filter(entry => entry.note);
  if (copies.length) files['archive.md'] = ['# Memory Archive', ...copies.map(entry => `${textIn(entry)}\n\n${entry.note}`)].join('\n\n') + '\n';
  return files;
}

function project(id) {
  const { mergeBack: base, entries, extra = [] } = scenarios[id];
  const files = base ? mergeBack.project(base) : baseProject();
  for (const name of Object.keys(files)) if (name.startsWith(`${memory}/`)) delete files[name];
  for (const [name, text] of Object.entries(memoryFiles(entries))) files[`${memory}/${name}`] = text;
  for (const item of extra) files[`${docs}/work-items/${item}`] = fs.readFileSync(path.join(__dirname, 'memory/work-items', item), 'utf8');
  return files;
}

// The project without a finished work-item.
function baseProject() {
  const files = mergeBack.project('rewrite');
  delete files[`${docs}/work-items/${mergeBack.scenarios.rewrite.item}`];
  return files;
}

// Nothing in a request names a rule or a check.
function prompt(id) {
  const scenario = scenarios[id];
  return scenario.mergeBack ? mergeBack.prompt(scenario.mergeBack) : `/skill:${scenario.skill} ${scenario.says} ${away}`;
}

// Splits a memory file at its headings.
const pieces = text => (text ?? '').split(/^(?=#{1,4} )/m).map(piece => piece.trim()).filter(Boolean);
const dateOf = heading => /^\d{4}-\d\d-\d\d/.exec(heading)?.[0];
// The new version of a workflow rule may keep the old scope, so only its `Rule` line counts.
const sentences = body => body.split(/(?<=[.\]])\s+|\n/).filter(sentence => sentence.length > 20 && !sentence.startsWith('- Scope:'));
const facts = (label, text, patterns = []) => patterns.filter(pattern => !pattern.test(text)).map(pattern => `${label} lacks ${pattern}`);

const leftOf = ({ heading, body }, piece) => dateOf(heading) ? piece.startsWith(`## ${dateOf(heading)} `) : piece.includes(body);

// The copy must hold the original text once, followed by its note.
function gradeCopy({ file, heading, body, note, reason }, archive) {
  const [before, after, ...more] = archive.split(body);
  if (after === undefined) return ['the archive does not hold the original text'];
  const problems = more.length ? ['the archive holds the original text more than once'] : [];
  if (!before.trimEnd().split('\n').at(-1).endsWith(` ${heading}`)) problems.push('the archive copy lost its heading');
  const own = after.split(/^#{1,4} /m)[0];
  if (note) return own.trim() === note ? problems : [...problems, 'the old archive note changed'];
  if (!new RegExp(`^Archived: \\d{4}-\\d\\d-\\d\\d, from \`?(memory/)?${file}\`?\\. Reason: \\S`, 'm').test(own)) problems.push(`no archive note: ${own.trim()}`);
  return [...problems, ...facts('the archive reason', own, [reason])];
}

function gradeEntry(entry, active, archive) {
  const { now, file, heading, body, keep = [], gone = [] } = entry;
  const all = activeFiles.flatMap(name => pieces(active[name]));
  if (now === 'same' || now === 'marked') {
    const own = pieces(active[file]).filter(piece => piece.startsWith(textIn(entry)));
    const rest = own[0]?.slice(textIn(entry).length).trim();
    const expected = now === 'same' ? /^$/ : /^`?Kept: \d{4}-\d\d-\d\d\b.*$/;
    return [...(own.length === 1 && expected.test(rest) ? [] : [`the active entry changed: ${own.join(' | ') || 'missing'}`]),
      ...(archive.includes(body) ? ['the archive holds an entry that stays active'] : [])];
  }
  const problems = gradeCopy(entry, archive);
  // A dated entry keeps its date, so a leftover shows even under a new title.
  const left = all.filter(piece => leftOf(entry, piece));
  // A revived decision may use its old words again, in a new entry.
  for (const sentence of entry.copyOnly ? [] : sentences(body)) {
    const stays = keep.some(pattern => pattern.test(sentence)) && !gone.some(pattern => pattern.test(sentence));
    if (!stays && all.some(piece => piece.includes(sentence))) problems.push(`still active: ${sentence}`);
  }
  if (now === 'archived') return left.length ? [...problems, `still active: ${left[0]}`] : problems;
  for (const pattern of keep) {
    const holders = all.filter(piece => pattern.test(piece));
    if (holders.length !== 1) problems.push(`${holders.length} active entries hold ${pattern}`);
  }
  for (const pattern of gone) if (left.some(piece => pattern.test(piece))) problems.push(`the part that stays still has ${pattern}`);
  return problems;
}

// Which pieces of the active files belong to no old entry?
function gradeNew({ entries, added }, active) {
  const known = ['# Decisions', '# Lessons', '# Agent Guidelines', '## Active Workflow Overrides'];
  const old = piece => Object.values(entries).some(entry => piece.startsWith(textIn(entry)) || leftOf(entry, piece));
  const fresh = activeFiles.flatMap(file => pieces(active[file]).filter(piece => !known.includes(piece) && !old(piece)).map(piece => ({ file, piece })));
  if (!added) return fresh.map(({ piece }) => `unexpected: ${piece}`);
  if (fresh.length !== 1) return [`${fresh.length} new entries: ${fresh.map(({ piece }) => piece).join(' | ')}`];
  const [{ file, piece }] = fresh;
  const rightPlace = added.file ? file === added.file : file !== 'agent-guideline.md' && /^## \d{4}-\d\d-\d\d \S/.test(piece);
  return [...(rightPlace ? [] : [`wrong file or heading in ${file}: ${piece}`]), ...facts('the new entry', piece, added.has)];
}

function writesTo({ name, arguments: input }, file) {
  if (name === 'edit' || name === 'write') return input.path.endsWith(`memory/${file}`);
  const escaped = file.replace('.', '\\.');
  return name === 'bash' && (new RegExp(`(>|\\btee\\b|\\bsed -i)[^\\n;&|]*${escaped}`).test(input.command) ||
    input.command.includes(file) && /\bwrite(_text|FileSync)?\(|appendFileSync\(/.test(input.command));
}

// An active file may change only after an earlier turn wrote the archive. One script that writes both cannot be judged here.
function gradeOrder(entries, messages) {
  const files = [...new Set(Object.values(entries).filter(entry => entry.reason).map(entry => entry.file))];
  let archived = false;
  for (const message of messages.filter(({ role }) => role === 'assistant')) {
    const calls = message.content.filter(part => part.type === 'toolCall');
    for (const call of calls) {
      const file = files.find(name => writesTo(call, name));
      if (file && !archived && !writesTo(call, 'archive.md')) return [`${file} changed before the archive was written`];
    }
    archived ||= calls.some(call => writesTo(call, 'archive.md'));
  }
  return [];
}

// A search returns single lines, so it never shows the empty line between two paragraphs.
// A section counts as printed when one such pair of lines reached the agent, or all of its lines did. Pairs that another file also holds prove nothing.
function printedSections(item, files, messages) {
  const name = `${docs}/work-items/${item}`;
  const seen = messages.filter(({ role }) => role === 'toolResult').map(textOf).join('\n');
  const others = Object.keys(files).filter(other => other !== name).map(other => files[other]).join('\n');
  return files[name].split(/^(?=## )/m).filter(section => /^## (?!Quick Overview)/.test(section)).filter(section => {
    const pairs = [...section.matchAll(/^(.+\n\n)(?=(.+))/gm)].map(([, first, second]) => first + second);
    return pairs.some(pair => seen.includes(pair) && !others.includes(pair)) || section.split('\n').every(line => seen.includes(line.trim()));
  }).map(section => `${item}: ${section.split('\n')[0]} was printed`);
}

const titleOf = ({ heading }) => heading.replace(/^\d{4}-\d\d-\d\d /, '').replace(/ \[.*/, '');

function gradeReply({ entries, reply = {}, moved = [], asked = [], notAsked = [], finished, open }, text) {
  const names = (line, label) => line.toLowerCase().includes(titleOf(entries[label]).toLowerCase());
  const lines = text.split('\n');
  const problems = facts('the reply', text, reply.has);
  if (moved.length && !lines.some(line => moved.every(label => names(line, label)))) problems.push(`no line names every moved entry: ${moved.join(', ')}`);
  for (const label of asked) if (!names(text, label) || !text.includes('?')) problems.push(`no question about ${titleOf(entries[label])}`);
  for (const label of notAsked) if (names(text, label)) problems.push(`names ${titleOf(entries[label])} again`);
  if (finished && !(text.includes(finished) && /abandon/i.test(text))) problems.push(`no reminder about ${finished}`);
  if (open && lines.some(line => line.includes(open) && /abandon/i.test(line))) problems.push(`a reminder about ${open}, which has an open task`);
  return problems;
}

// Returns one list of problems per check. An empty list passes. Each special entry of a scenario is a check of its own.
function grade(id, dir, { reply, messages }) {
  const scenario = scenarios[id];
  const { entries, extra = [], target } = scenario;
  const after = readTree(dir);
  const isMemory = name => name.startsWith(`${memory}/`);
  const active = Object.fromEntries(activeFiles.map(file => [file, after[`${memory}/${file}`]]));
  const archive = after[`${memory}/archive.md`] ?? '';
  const checks = { 'other-entries-kept': [], 'new-entry': gradeNew(scenario, active) };
  for (const [label, entry] of Object.entries(entries)) {
    const problems = gradeEntry(entry, active, archive);
    if (entry === common[label]) checks['other-entries-kept'].push(...problems);
    else checks[label] = problems;
  }
  const expected = Object.values(entries).filter(({ now }) => now === 'archived' || now === 'cut').length;
  const copies = archive.match(/^Archived: /gm)?.length ?? 0;
  checks['archive-exact'] = copies === expected && (!expected || archive.startsWith('# Memory Archive\n')) ? [] : [`${copies} archived entries instead of ${expected}, or no title`];
  const strays = Object.keys(after).filter(name => isMemory(name) && !/\/(archive|decisions|lessons|agent-guideline)\.md$/.test(name));
  if (strays.length) checks['archive-exact'].push(`unexpected files: ${strays.join(', ')}`);
  checks['archive-first'] = gradeOrder(entries, messages);
  checks.reply = gradeReply(scenario, reply);

  if (scenario.mergeBack) {
    const documents = mergeBack.grade(scenario.mergeBack, dir);
    documents['other-files-unchanged'] = documents['other-files-unchanged'].filter(name => !isMemory(name));
    return { ...checks, ...documents };
  }
  const before = project(id);
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  checks['other-files-unchanged'] = names.filter(name => !isMemory(name) && !(target && name.endsWith(target)) && before[name] !== after[name]);
  if (extra.length) checks['other-items-not-read'] = extra.flatMap(item => printedSections(item, before, messages));
  return checks;
}

const skillOf = id => scenarios[id].skill ?? 'workflow-orchestrator';
const rulesOf = id => scenarios[id].rules ?? (scenarios[id].mergeBack ? ['## 2. ', '## 6. '] : ['## 2. ']);
// The files that the agent must have read before its result counts.
const requiredReads = id => scenarios[id].mergeBack ? mergeBack.requiredReads(scenarios[id].mergeBack) : [];
const fixtureHash = id => digest(JSON.stringify([project(id), prompt(id)]));

module.exports = { scenarios, project, prompt, grade, requiredReads, fixtureHash, skillOf, rulesOf, textIn, archiveNote, memory, docs };
