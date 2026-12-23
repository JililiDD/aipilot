// Correct merge-back results, written by hand. The merge-back tests and the memory tests start from them.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { scenarios, docs } = require('../benchmarks/merge-back-cases');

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

function writeFiles(dir, files) {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
}

module.exports = { editor, correct, writeFiles, designVersion, day, qrItem, removal };
