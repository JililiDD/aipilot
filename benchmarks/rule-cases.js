const fs = require('node:fs');
const path = require('node:path');
const { digest } = require('./revisions');
const { scopeFor } = require('./pi-read');
const { parseReply, graderHash: parserHash } = require('./graders');
const { instructions, gradeContract } = require('./eval-contracts');

const evals = path.join(path.dirname(__dirname), 'evals');

// These expectations stay with the grader. Pi sees only the fixture and the output contract.
const service = { rule: 'Code naming', file: 'InstrumentService.java' };
const gateCases = Object.freeze({
  'review-flags-mixed-member-order': {
    skill: 'code-reviewer',
    required: {
      'misplaced-method-is-a-finding': { rule: 'Code layout', file: 'TradeReportBuilder.java', symbol: 'formatTradeLine' },
    },
  },
  'review-flags-method-javadoc': {
    skill: 'code-reviewer',
    useSectionTitles: true,
    required: {
      'method-javadoc-is-a-finding': { rule: 'Code text', file: 'QuoteCache.java', symbol: 'findLatestQuote' },
    },
    forbidden: {
      'class-javadoc-is-not-a-finding': { rule: 'Code text', file: 'QuoteCache.java', symbol: 'QuoteCache' },
    },
  },
  'review-flags-names-and-comments': {
    skill: 'code-reviewer',
    required: {
      'full-class-name': { ...service, symbol: 'reader' },
      'container-type-in-name': { ...service, symbol: 'configurationList' },
      'adjective-names-a-list': { ...service, symbol: 'enabled' },
      'comment-is-a-finding': { rule: 'Code text', file: service.file, symbol: 'findInstrumentsOfEnabledExchanges' },
    },
  },
  'review-flags-unneeded-and-stale-comments': { skill: 'code-reviewer', contract: 'comments' },
  'review-flags-string-compared-state': { skill: 'code-reviewer', contract: 'enumComparison' },
  'precheck-finds-false-premise': { skill: 'dev-plan-builder', contract: 'precheck' },
  'plan-lists-real-candidates': { skill: 'dev-plan-builder', contract: 'candidates' },
});

const scopeNote = 'Only the plugin files that review_read lists exist. Do not request any other path.';

// Keep the Javadoc prompt from batch K. Older layout baselines lack the section, so both arms
// of the new cases get the same category vocabulary, independent of the revision under review.
function findingInstructions(useSectionTitles) {
  return [
    'For this test, return only a JSON array instead of the normal review report. No Markdown or prose.',
    'Include each violation once. Omit compliant code and out-of-scope notes. Return [] if there are no findings.',
    'Use exactly four string fields per finding:',
    ...(useSectionTitles ? [
      '"rule": the exact level-two section title from engineering-rules.md without Markdown, or "Other" for other findings.',
    ] : [
      '"rule": classify the violation as "Code naming", "Code text", "Code layout", "Code design", "Test design" or "Other".',
      'Use one row per distinct rule, file and symbol. Split grouped findings. Use the original identifier, not a suggested replacement.',
    ]),
    '"file": the exact filename without a path.',
    '"symbol": the bare identifier of the affected declaration, without qualifiers or parentheses.',
    'For attached text, use the declaration it belongs to. Use "-" if there is no declaration.',
    '"severity": the severity assigned by the reviewer (P0, P1, P2 or P3).',
  ].join('\n');
}

function loadCase(id, invoke, root = evals, scope = scopeNote) {
  if (!Object.hasOwn(gateCases, id)) throw new Error(`Unknown gate case ${id}`);
  const { skill, required = {}, forbidden = {}, useSectionTitles, contract } = gateCases[id];
  const fixture = fs.readFileSync(path.join(root, id, 'prompt.md'), 'utf8');
  const header = /^---\n[\s\S]*?\n---\n/.exec(fixture);
  if (!header) throw new Error(`${id} has no frontmatter`);
  // Keep the task scope, but avoid requesting both a Markdown section and a JSON array.
  const body = fixture.slice(header[0].length).trim().replace('Reply with only the `### Approach Decisions` subsection of the Plan.',
    'Evaluate only the Approach Decisions subsection of the Plan.');
  const qualified = `aipilot:${skill}`;
  const shared = [body, '', contract ? instructions(contract) : findingInstructions(useSectionTitles)].join('\n');
  return {
    id, skill: qualified, tools: ['read'], answers: {}, files: {}, structured: true, contract,
    prompt: [invoke(qualified), scope, shared].join('\n'), fixtureHash: digest(shared),
    graders: [
      ...Object.entries(required).map(([name, match]) => ({ name, match, count: 1 })),
      ...Object.entries(forbidden).map(([name, match]) => ({ name, match, count: 0 })),
    ],
  };
}

// The repository paths that a session of this skill can read, so a change to any of them can change its behavior.
function readablePaths(skill, id) {
  return scopeFor([], skill.replace(/^aipilot:/, ''), false, id).plugin.map(file => file.replace(/^\/plugin\//, ''));
}

function parseFindings(text) {
  const { format, value } = parseReply(text);
  if (format !== 'json-array') return null;
  const fields = ['rule', 'file', 'symbol', 'severity'];
  const valid = value.every(row => row && typeof row === 'object' && !Array.isArray(row) &&
    Object.keys(row).length === fields.length && fields.every(key => Object.hasOwn(row, key) &&
      typeof row[key] === 'string' && row[key] && row[key].trim() === row[key]) &&
    !/[/\\\r\n]/.test(row.file) && (row.symbol === '-' || /^[$_\p{ID_Start}][$\p{ID_Continue}]*$/u.test(row.symbol)) &&
    ['P0', 'P1', 'P2', 'P3'].includes(row.severity));
  return valid ? value : null;
}

// Only booleans are kept. The reply itself is never stored.
function gradeReply(task, reply, invokedSkill) {
  if (task.contract) return gradeContract(task.contract, reply, invokedSkill === task.skill);
  const rows = parseFindings(reply);
  const checks = { 'skill-fired': invokedSkill === task.skill, 'findings-format': rows !== null };
  let allP3 = true;
  for (const { name, match, count } of task.graders) {
    const hits = rows?.filter(row => row.rule === match.rule && row.file === match.file && row.symbol === match.symbol);
    checks[name] = hits?.length === count;
    if (count === 1 && (!checks[name] || hits[0].severity !== 'P3')) allP3 = false;
  }
  checks['severity-p3'] = allP3;
  return { pass: Object.values(checks).every(Boolean), checks, replied: typeof reply === 'string' && !!reply };
}

const structuredHash = digest(fs.readFileSync(__filename)) + parserHash;
const contractHash = digest(fs.readFileSync(require.resolve('./eval-contracts')));
const graderHash = task => digest(structuredHash + (task.contract ? contractHash + task.contract : '') + JSON.stringify(task.graders));

module.exports = { gateCases, loadCase, readablePaths, gradeReply, graderHash, scopeNote };
