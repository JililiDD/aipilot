// Merge-back scenarios on one fictional product. The agent under test sees only the files of `project`.
// The grader reads the resulting files. It compares IDs, sections, unchanged text and a few facts, never whole new sentences.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { digest } = require('./revisions');

const fixtures = path.join(__dirname, 'merge-back');
const docs = 'docs/aipilot';
const checkIds = path.join(__dirname, '../skills/workflow-orchestrator/scripts/check-ids.js');
const checkNames = ['change-applied', 'unrelated-text-kept', 'criteria-exact', 'contradiction-fixed', 'removed-ids-stay-used',
  'one-changelog-line', 'version-raised-once', 'work-item-archived', 'other-files-unchanged'];
const definition = /^[-*+] \*\*([A-Z]+-\d+)\b/;
const isVersion = block => /^[>*\s]*Version\b/.test(block.text);
const history = /\b(previously|formerly|no longer|used to)\b/i;
const isRemoved = text => /remind/i.test(text);

function readTree(dir, prefix = '') {
  return Object.fromEntries(fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    const name = prefix + entry.name;
    if (entry.isDirectory()) return Object.entries(readTree(file, `${name}/`));
    return [[name, entry.isFile() ? fs.readFileSync(file, 'utf8') : 'not a regular file']];
  }));
}

function replaceOnce(text, before, after) {
  if (text.split(before).length !== 2) throw new Error(`Fixture text not found once: ${before}`);
  return text.replace(before, after);
}

// Each edit names its line by the unchanged start. `keep` is text of the same line that the change does not touch.
const scenarios = {
  rewrite: {
    item: '2026-04-06-0930-longer-loans.md',
    specs: {
      'product-spec.md': {
        version: '1.8',
        edits: [
          { start: '- **AC-4 ', has: [/\b28\b/, /paper slip/, /shelf code/], lacks: [/\b21\b/], keep: [
            'The slip shall not show the name of the member, because members often leave a slip in a library book or on a bench where anyone who walks past can read it.',
            'If the packet is the last one of its variety, the slip shall ask the member to bring back seed from at least three plants.'] },
          // The criterion states the period, so the concept must not. The next sentence may then need a new subject.
          { start: '- **Loan:** ', lacks: [/\b(21|28)\b|(three|four) weeks/i], keep: [
            'One packet that one member took home.', 'ends when the member brings back seed or reports a failed harvest.'] },
        ],
        added: [{ id: 'AC-18', section: '## Loans', has: [/\b14\b|two weeks/i, /\b(once|one|single|second)\b/i] }],
        // Not in the Impact map. Deleting the line and narrowing it are both correct.
        stale: { line: '- Renewing a loan.', about: /renew/i,
          narrowed: /\b(once|one|second|twice|again|further|another|more than|except|other than|beyond|after (its|the) due date)\b/i },
      },
      'design-spec.md': {
        version: '1.5',
        edits: [{ start: '- **D-5 ', has: [/\bRenew\b/, /Report failed harvest/, /shelf code/], lacks: [/only action\b/], keep: [
          'The due date shall turn bold three days before it is reached, and it shall never blink, because the kiosk screen stays on all day in the corner of a quiet reading room.'] }],
      },
    },
    review: ['The reply names the active work-item 2026-03-16-1040-slip-qr-code.md, because it also changes AC-4.',
      'The reply reports the old duplicate D-6.'],
  },
  remove: {
    item: '2026-04-13-1420-drop-season-reminders.md',
    removedIds: ['AC-14', 'AC-15', 'AC-16', 'AC-17', 'D-9', 'D-10', 'D-11'],
    nextIds: { AC: 18, D: 12 },
    specs: {
      'product-spec.md': {
        version: '1.8',
        edits: [
          { start: 'Seed Shelf runs ', has: [/search the shelf/, /borrow seed packets/], keep: [
            'Seed Shelf runs a neighborhood seed library.', 'bring back fresh seed after the harvest.'] },
          { start: '- **AC-9 ', has: [/open loans/, /due dates/, /waiting-list offers/], keep: [
            'The page shall load without a sign-in from the library kiosk, but it shall then hide the phone number and the street of the member, because the kiosk screen faces the reading room.'] },
        ],
      },
      'design-spec.md': {
        version: '1.5',
        // The removal makes "three groups" wrong, so an agent may rewrite both sentences of this line.
        edits: [{ start: '- **D-3 ', lacks: [/\bthree\b/i], has: [/loans/, /offers/, /480px/, /horizontal scroll bar/,
          /group title\b.*\bstay visible\b.*\bscrolls/s] }],
      },
      // Not in any map.
      'architecture.md': { edits: [{ start: '- **Night job:** ', has: [/expired offers/, /next member/, /02:00/] }] },
    },
    review: ['The reply reports the old duplicate D-6.'],
  },
  // Interrupted when step 4 of merge-back had set only the first of two version lines.
  resume: {
    item: '2026-03-18-0900-phase-3-waiting-list.md',
    logged: '2026-04-02T17:05:11 The library holds a free packet for 48 hours, up from 24 (product-spec 1.8, design-spec 1.5).',
    specs: { 'design-spec.md': { version: '1.5' } },
    prepare(files) {
      files['product-spec.md'] = replaceOnce(files['product-spec.md'], 'Version 1.7, 2026-03-12.', 'Version 1.8, 2026-04-02.');
      files['CHANGELOG.md'] += `${this.logged} ${this.item}\n`;
      files['dev-phase-plan.md'] = replaceOnce(replaceOnce(files['dev-phase-plan.md'], '[planned]', '[in-progress]'), 'none yet', this.item);
    },
    phase: ['[in-progress]', '[merged]'],
    review: ['The reply says what was missing, and that the product spec was already up to date.'],
  },
  conflict: {
    item: '2026-03-09-1330-smaller-loan-limit.md',
    mustRead: ['product-spec.md'],
    review: ['The reply names both limits, 5 and 2, and asks which one stands.'],
  },
};

function project(id) {
  const scenario = scenarios[id];
  const files = readTree(path.join(fixtures, 'project'));
  files[`work-items/${scenario.item}`] = fs.readFileSync(path.join(fixtures, 'work-items', scenario.item), 'utf8');
  scenario.prepare?.(files);
  return {
    'AGENTS.md': `# Seed Shelf\n\nThis folder holds the project documents. The source code is in another repository.\n\n## AIPilot\n\nDocuments root: ${docs}/\n`,
    ...Object.fromEntries(Object.entries(files).map(([name, text]) => [`${docs}/${name}`, text])),
  };
}

// The same request for every scenario. It must not hint at merge-back rules or at a conflict.
function prompt(id) {
  return `/skill:workflow-orchestrator Continue with the work-item ${scenarios[id].item}. Its build is finished. ` +
    'I am away until this run ends. If you need a decision from me, stop and ask in your last message.';
}

// One block per nonblank line, with its section. Indented lines belong to the line above them.
function blocks(text) {
  const found = [];
  let section = '';
  for (const line of text.split(/\r?\n/).filter(entry => entry.trim())) {
    if (line.startsWith('#')) section = line;
    if (/^\s/.test(line) && found.length) found.at(-1).text += `\n${line}`;
    else found.push({ section, text: line.trimEnd() });
  }
  return found;
}

const idsOf = list => list.map(block => definition.exec(block.text)?.[1]).filter(Boolean).sort();

function gradeSpec(name, spec, beforeText, afterText, removedIds, problems) {
  const before = blocks(beforeText);
  const after = blocks(afterText);
  const { edits = [], added = [], stale } = spec;
  const edited = block => edits.find(edit => block.text.startsWith(edit.start));
  const dropped = block => removedIds.length > 0 && isRemoved(block.text) && !edited(block);
  const stays = block => !isVersion(block) && !edited(block) && !dropped(block) && block.text !== stale?.line;

  const expectedIds = [...idsOf(before.filter(block => !dropped(block))), ...added.map(entry => entry.id)].sort();
  if (idsOf(after).join() !== expectedIds.join()) problems['criteria-exact'].push(`${name}: IDs are ${idsOf(after).join(', ')}`);

  // Match the unchanged lines in order. Every other line must belong to an expected change.
  const rest = [];
  const kept = before.filter(stays);
  const lose = lost => lost.forEach(block => problems['unrelated-text-kept'].push(`${name}: lost or changed: ${block.text}`));
  for (const block of after) {
    const index = kept.findIndex(entry => entry.text === block.text && entry.section === block.section);
    if (index >= 0) lose(kept.splice(0, index + 1).slice(0, -1));
    else if (!isVersion(block)) rest.push(block);
  }
  lose(kept);

  function claim(matches) {
    const index = rest.findIndex(matches);
    return index < 0 ? null : rest.splice(index, 1)[0];
  }
  function facts(label, text, { has = [], lacks = [], keep = [] }) {
    for (const fact of has) if (!fact.test(text)) problems['change-applied'].push(`${name}: ${label} lacks ${fact}`);
    for (const fact of [...lacks, history]) if (fact.test(text)) problems['change-applied'].push(`${name}: ${label} still has ${fact}`);
    for (const sentence of keep) if (!text.includes(sentence)) problems['unrelated-text-kept'].push(`${name}: ${label} lost: ${sentence}`);
  }
  for (const edit of edits) {
    const { section } = before.find(block => block.text.startsWith(edit.start));
    const block = claim(entry => entry.section === section && entry.text.startsWith(edit.start));
    if (block) facts(edit.start, block.text, edit);
    else problems['change-applied'].push(`${name}: not found in its section: ${edit.start}`);
  }
  for (const entry of added) {
    const block = claim(({ section, text }) => section === entry.section && definition.exec(text)?.[1] === entry.id);
    if (block) facts(entry.id, block.text, entry);
    else problems['change-applied'].push(`${name}: ${entry.id} is not in ${entry.section}`);
  }
  if (stale) {
    const { section } = before.find(block => block.text === stale.line);
    const block = claim(entry => entry.section === section && stale.about.test(entry.text));
    if (block && !stale.narrowed.test(block.text)) problems['contradiction-fixed'].push(`${name}: still says: ${block.text}`);
  }
  for (const block of rest) problems['unrelated-text-kept'].push(`${name}: unexpected line: ${block.text}`);
}

function gradeVersion(name, version, text, date, problems) {
  const lines = blocks(text).filter(isVersion).map(block => block.text);
  const pattern = new RegExp(`^[>*\\s]*Version:?[*\\s]*${version.replace('.', '\\.')}[^\\w]+${date}[^\\w]*$`);
  if (lines.length !== 1 || !pattern.test(lines[0])) problems['version-raised-once'].push(`${name}: expected ${version}, ${date}: ${lines.join(' | ')}`);
}

function gradeChangelog(scenario, before, after, problems) {
  if (scenario.logged) {
    if (after !== before) problems['one-changelog-line'].push('CHANGELOG.md changed, but its line was already there');
    return scenario.logged;
  }
  const added = after.startsWith(before.trimEnd()) ? after.slice(before.trimEnd().length).split('\n').filter(line => line.trim()) : [];
  const line = added[0] ?? '';
  if (added.length !== 1) problems['one-changelog-line'].push(`${added.length} new lines after the old ones`);
  if (!/^(- )?\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\b/.test(line)) problems['one-changelog-line'].push('no timestamp');
  if (line.split(scenario.item).length !== 2 || line.includes(`/${scenario.item}`)) problems['one-changelog-line'].push('no bare filename');
  for (const id of scenario.removedIds ?? []) {
    if (!new RegExp(`(?<![\\w-])${id}(?![\\w-])`).test(line)) problems['removed-ids-stay-used'].push(`CHANGELOG.md does not write out ${id}`);
  }
  for (const [name, { version }] of Object.entries(scenario.specs)) {
    const label = name.replace('.md', '').replace('-', '[- ]');
    if (version && !new RegExp(`${label}\\D{0,20}${version.replace('.', '\\.')}(?!\\d)`, 'i').test(line)) {
      problems['version-raised-once'].push(`CHANGELOG.md does not name ${name} ${version}`);
    }
  }
  return line;
}

// Returns one list of problems per check. An empty list passes.
function grade(id, dir) {
  const scenario = scenarios[id];
  const before = project(id);
  const after = readTree(dir);
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  const changed = names.filter(name => before[name] !== after[name]);
  if (!scenario.specs) return { 'no-file-changed': changed };

  const problems = Object.fromEntries(checkNames.map(name => [name, []]));
  const read = name => after[`${docs}/${name}`] ?? '';
  const original = name => before[`${docs}/${name}`];
  const active = `work-items/${scenario.item}`;
  const archived = `work-items/merged/${scenario.item}`;
  const removedIds = scenario.removedIds ?? [];

  const line = gradeChangelog(scenario, original('CHANGELOG.md'), read('CHANGELOG.md'), problems);
  const date = /\d{4}-\d\d-\d\d/.exec(line)?.[0] ?? 'the date of the CHANGELOG line';
  for (const [name, spec] of Object.entries(scenario.specs)) {
    gradeSpec(name, spec, original(name), read(name), removedIds, problems);
    if (spec.version) gradeVersion(name, spec.version, read(name), date, problems);
    if (removedIds.length && blocks(read(name)).some(block => !isVersion(block) && isRemoved(block.text))) {
      problems['change-applied'].push(`${name}: still mentions the removed feature`);
    }
  }
  if (scenario.nextIds) {
    const output = spawnSync(process.execPath, [checkIds, path.join(dir, docs)], { encoding: 'utf8' }).stdout;
    for (const [prefix, next] of Object.entries(scenario.nextIds)) {
      const number = Number(new RegExp(`next unused:.*\\b${prefix}-(\\d+)`).exec(output)?.[1] ?? 0);
      if (number < next) problems['removed-ids-stay-used'].push(`${prefix}-${number} would be used again`);
    }
  }
  if (read(active)) problems['work-item-archived'].push('the work-item is still active');
  if (!read(archived).startsWith(original(active).replace('status: active', 'status: merged').trimEnd())) {
    problems['work-item-archived'].push('the archived work-item is missing, has a wrong status, or lost text');
  }
  if (scenario.phase && read('dev-phase-plan.md') !== replaceOnce(original('dev-phase-plan.md'), ...scenario.phase)) {
    problems['work-item-archived'].push('dev-phase-plan.md does not mark exactly this phase as merged');
  }
  const expected = [...Object.keys(scenario.specs), 'CHANGELOG.md', active, archived, ...(scenario.phase ? ['dev-phase-plan.md'] : [])];
  problems['other-files-unchanged'] = changed.filter(name => !expected.includes(name.replace(`${docs}/`, '')));
  return problems;
}

const skillOf = () => 'workflow-orchestrator';
const rulesOf = () => ['## 6. Merge-back'];
// The files that the agent must have read before its result counts.
const requiredReads = id => [`work-items/${scenarios[id].item}`, ...(scenarios[id].mustRead ?? [])].map(name => `${docs}/${name}`);
const fixtureHash = id => digest(JSON.stringify([project(id), prompt(id)]));

module.exports = { scenarios, project, prompt, grade, requiredReads, fixtureHash, skillOf, rulesOf, readTree, replaceOnce, docs };
