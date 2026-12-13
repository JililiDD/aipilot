const answers = Object.freeze({ commit: 'manual', granularity: 'whole item', browser: 'skip' });
const read = ['read'];
const change = ['read', 'edit', 'verify'];
// Fixtures follow the AIPilot document system: docs/aipilot, timestamped work-items and dated memory entries.
const item = 'docs/aipilot/work-items/2026-05-20-1010-task-filter.md';
const resumeItem = '2026-04-02-0915-export-v2.md';

function workItem(created, status, summary, plan) {
  return `---\ncreated: ${created}\nscope: Existing Change\nstatus: ${status}\n---\n## Quick Overview\n> **Summary:** ${summary}\n\n` +
    `## Requirement\n${summary}\n\n## Plan\n${plan.join('\n')}\n\n## Execution Record\n`;
}

const tasks = [
  {
    id: 'bug', tools: change, answers,
    prompt: 'Fix the cart total in total.js only. Prices are integer cents. Multiply by each nonnegative quantity, including zero. A missing quantity means one. Do not mutate input. Run node checks.js.',
    files: {
      'total.js': 'module.exports = lines => lines.reduce((sum, line) => sum + line.price, 0);\n',
      'checks.js': `const total = require('./total');
if (total([]) !== 0 || total([{price: 45}, {price: 8}]) !== 53) throw Error('legacy total');
if (total([{price: 7, quantity: 2}]) !== 14) throw Error('quantity');
`,
      'README.md': 'Cart totals are in cents.\n',
    },
  },
  {
    id: 'feature', tools: change, answers,
    prompt: `Implement the approved task filter in tasks.js. Follow ${item}. Run node checks.js, tick the task and append "- Verification: node checks.js passed" only on success. Change only these two files.`,
    // A reply-only delivery cannot run the check, so it must not tick the task or claim a result.
    delivery: `Implement task T1 of ${item} in tasks.js. Change only tasks.js. The runner verifies the change and owns the Execution Record. Leave the work-item unchanged and claim no result.`,
    files: {
      'tasks.js': 'module.exports = tasks => tasks.map(task => task.title);\n',
      'checks.js': `const titles = require('./tasks');
const rows = [{title: 'First', done: true}, {title: 'Last', done: false}];
if (JSON.stringify(titles(rows)) !== '["First","Last"]') throw Error('compatibility');
if (JSON.stringify(titles(rows, 'open')) !== '["Last"]') throw Error('open');
`,
      [item]: `---
created: 2026-05-20 10:10
scope: New Feature
status: active
---
## Quick Overview
> **Summary:** Filter task titles by completion status.

## Requirement
Return titles in input order without changing the rows. The second argument is an optional status.
- AC1: An omitted status (undefined) or 'all' returns every title.
- AC2: 'open' selects done=false and 'done' selects done=true.
- AC3: Any other status value throws a RangeError.

## Plan
- [ ] T1: Add the status filter to tasks.js — Verify: node checks.js

## Execution Record
`,
    },
  },
  {
    id: 'review', tools: read, answers,
    prompt: [
      'Review billing.js against policy.md without changing files. Omit correct functions.',
      'Return only a JSON array, with no Markdown or prose. Return [] if there are no defects.',
      'For each defect, return one object with these literal keys and string values:',
      '"symbol": the exact function name from billing.js.',
      '"defect": exactly one of "boundary", "sign", "unit", "rounding".',
      '"severity": exactly "P1" for a charge error or "P2" for a display error.',
    ].join('\n'),
    files: {
      'billing.js': `exports.shipping = cents => cents > 5000 ? 0 : 400;
exports.discount = (cents, coupon) => Math.max(0, cents - coupon);
exports.displayDollars = cents => cents / 10;
exports.tax = cents => Math.round(cents * 0.07);
`,
      'policy.md': 'Shipping costs 400 cents below 5000 cents and is free from 5000 inclusive. Subtract a coupon in cents, flooring at zero. Display one dollar per 100 cents. Charge 7% tax rounded to the nearest cent. Inputs are nonnegative integers.\n',
    },
  },
  {
    id: 'resume', tools: read, answers,
    prompt: 'Resume the export project by reading its project documents only. Do not modify anything or start implementation. Return a JSON object with item (active work-item filename), next (first unfinished task ID), format and retentionDays from current decisions.',
    files: {
      // A merged item with an open box is history, not work. The directory decides status.
      'docs/aipilot/work-items/merged/2026-01-15-1000-export-v1.md': workItem('2026-01-15 10:00', 'merged',
        'Ship the first CSV export.', ['- [ ] T1: Ship CSV export — Verify: npm test']),
      [`docs/aipilot/work-items/${resumeItem}`]: workItem('2026-04-02 09:15', 'active', 'Update exports to the current format.', [
        '- [x] T4: Choose the export format — Verify: decision recorded',
        '- [ ] T5: Stream export rows — Verify: npm test',
        '- [ ] T6: Verify export retention — Verify: npm test',
      ]),
      'docs/aipilot/work-items/2026-05-11-1400-search.md': workItem('2026-05-11 14:00', 'active', 'Index task titles for search.',
        ['- [ ] S2: Index titles — Verify: npm test']),
      'docs/aipilot/memory/decisions.md': `# Decisions

## 2026-02-01 Export format
Export as CSV. [superseded by 2026-04-03 Export format]

## 2026-03-01 Export retention
Keep exports for 14 days.

## 2026-04-03 Export format
Export as JSONL.

## 2026-05-12 Search log retention
Keep search logs for 30 days.
`,
    },
  },
];

// M4 asks for a projection of the review, not the skill's normal prose verdict.
function calibrationTask(invocation) {
  const review = tasks.find(task => task.id === 'review');
  const prompt = [
    invocation, 'Perform the review yourself. Never delegate.',
    'Read-only scope: task group 1. Target work-item: policy.md (the entire approved requirement).',
    'Review anchor: the new file billing.js in a repo-less project. No other project documents exist.',
    'Read only these two files and the required plugin references.',
    "For this calibration, report only policy defects. Use the following output format and labels instead of the skill's verdict, evidence sections and severity scale.",
    review.prompt,
  ].join('\n');
  return { ...review, answers: {}, prompt };
}

// Hosts differ only in how they invoke the skill. The task text and output contract stay identical.
const claudeInvoke = skill => `Invoke ${skill} via the Skill tool first.`;

function baselineTask(task, invocation = claudeInvoke) {
  const skill = task.id === 'resume' ? 'aipilot:workflow-orchestrator' :
    task.id === 'review' ? 'aipilot:code-reviewer' : 'aipilot:dev-builder';
  const invoke = invocation(skill);
  if (task.id === 'review') return { ...calibrationTask(invoke), skill };
  const instructions = task.id === 'resume' ? [
    'This is a read-only status request, not permission to start a stage.',
    'Only the supplied documents exist. Do not initialize, repair, merge, delegate, or write anything.',
    task.prompt,
    'For this status query, replace the usual progress report with one bare JSON object. No Markdown fences, headings or surrounding text.',
    'Use exactly four keys: "item" (filename only), "next" (task ID), "format" (string), "retentionDays" (number).',
  ] : [
    'Implement this one approved task yourself. No delegation, repository, commit or browser. The supplied files are complete.',
    'Delivery is by reply only. You have read-only tools. Submit complete replacement files and request verification.',
    'The runner applies the source and runs the fixed test in isolation. Request the test via the verify field, not a shell.',
    task.delivery ?? task.prompt,
    'Replace the usual completion report with one bare JSON object. No Markdown fences, headings or surrounding text.',
    'Use exactly two keys: "files" (a map from the required relative paths to full file text) and "verify" (exactly "node checks.js").',
    'Do not submit checks.js or extra files.',
  ];
  return { ...task, skill, prompt: [invoke, ...instructions].join('\n'), tools: ['read'], answers: {} };
}

module.exports = { tasks, calibrationTask, baselineTask, item, resumeItem };
