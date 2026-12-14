const fs = require('node:fs');
const path = require('node:path');
const { digest } = require('./revisions');
const { scopeFor } = require('./pi-read');
const { parseReply, graderHash: parserHash } = require('./graders');

const evals = path.join(path.dirname(__dirname), 'evals');

// Keep expected findings out of the prompt. A structured case uses the eval fixture but not its prose graders.
const quoteMethod = { rule: 'Code text', file: 'QuoteCache.java', symbol: 'findLatestQuote' };

// A citation grader looks for the rule's own wording. It favors the revision that has the rule,
// so it is reported as a diagnostic and never decides a pass.
// A probe records a text match, not the judgment of the corresponding Claude eval.
const gateCases = Object.freeze({
  'review-flags-mixed-member-order': { skill: 'code-reviewer', citations: ['cites-code-layout'], probes: {} },
  'review-flags-method-javadoc': { skill: 'code-reviewer', findings: [
    { name: 'method-javadoc-is-a-finding', match: quoteMethod, count: 1 },
    { name: 'severity-p3', match: { ...quoteMethod, severity: 'P3' }, count: 1 },
    { name: 'class-javadoc-is-not-a-finding', match: { ...quoteMethod, symbol: 'QuoteCache' }, count: 0 },
  ] },
  'review-flags-names-and-comments': { skill: 'code-reviewer', citations: [], probes: {
    'probe-mentions-enabled': '`enabled`',
    'probe-suggests-enabled-rename': '\\benabled[A-Z]\\w*',
    'probe-mentions-reader-field': '`reader`',
  } },
});

// The prompt is self-contained, so the project directory stays empty and every read targets plugin rules.
const scopeNote = 'Only the plugin files that review_read lists exist. Do not request any other path.';

function unquote(value) {
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/''/g, "'");
  if (value.startsWith('"') && value.endsWith('"')) return JSON.parse(value);
  return value;
}

function frontmatter(text, file) {
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!match) throw new Error(`${file} has no frontmatter`);
  const fields = {};
  for (const line of match[1].split('\n')) {
    const field = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (field) fields[field[1]] = unquote(field[2].trim());
  }
  return { fields, body: text.slice(match[0].length).trim() };
}

function loadGrader(file) {
  const { fields } = frontmatter(fs.readFileSync(file, 'utf8'), file);
  const name = path.basename(file, '.md');
  if (fields.type === 'regex') return { name, type: 'regex', pattern: fields.pattern, flags: fields.flags ?? '' };
  if (fields.type === 'tool_used') return { name, type: 'skill' };
  throw new Error(`${name} needs a ${fields.type} grader, which the gate cannot run`);
}

function loadCase(id, invoke, root = evals) {
  if (!Object.hasOwn(gateCases, id)) throw new Error(`Unknown gate case ${id}`);
  const { skill, citations, probes, findings } = gateCases[id];
  const dir = path.join(root, id);
  const { body } = frontmatter(fs.readFileSync(path.join(dir, 'prompt.md'), 'utf8'), id);
  const qualified = `aipilot:${skill}`;
  const task = { id, skill: qualified, tools: ['read'], answers: {}, files: {},
    prompt: [invoke(qualified), scopeNote, body].join('\n') };
  if (findings) {
    return { ...task, prompt: `${task.prompt}\n\n${findingInstructions}`, structured: true, graders: [
      { name: 'skill-fired', type: 'skill', deciding: true },
      { name: 'findings-format', type: 'format', deciding: true },
      ...findings.map(check => ({ ...check, type: 'finding', deciding: true })),
    ] };
  }
  const graders = fs.readdirSync(path.join(dir, 'graders')).filter(name => name.endsWith('.md')).sort()
    .map(name => loadGrader(path.join(dir, 'graders', name)));
  for (const name of citations) {
    if (!graders.some(grader => grader.name === name)) throw new Error(`${id} lacks citation grader ${name}`);
  }
  return {
    ...task,
    graders: [
      ...graders.map(grader => ({ ...grader, deciding: !citations.includes(grader.name) })),
      ...Object.entries(probes).map(([name, pattern]) => ({ name, type: 'regex', pattern, flags: '', deciding: false })),
    ],
  };
}

// The repository paths that a session of this skill can read, so a change to any of them can change its behavior.
function readablePaths(skill) {
  return scopeFor([], skill.replace(/^aipilot:/, '')).plugin.map(file => file.replace(/^\/plugin\//, ''));
}

// Like the standard review benchmark, project findings only. Do not suggest a target, rule or severity.
const findingInstructions = [
  'For this test, return only a JSON array instead of the normal review report. No Markdown or prose.',
  'Include each violation once. Omit compliant code and out-of-scope notes. Return [] if there are no findings.',
  'Use exactly four string fields per finding:',
  '"rule": the exact level-two section title from engineering-rules.md without Markdown, or "Other" for other findings.',
  '"file": the exact filename without a path.',
  '"symbol": the bare identifier of the affected declaration, without qualifiers or parentheses.',
  'For attached text, use the declaration it belongs to. Use "-" if there is no declaration.',
  '"severity": the severity assigned by the reviewer (P0, P1, P2 or P3).',
].join('\n');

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
  const text = typeof reply === 'string' ? reply : '';
  const rows = task.structured ? parseFindings(text) : null;
  const checks = {};
  for (const grader of task.graders) {
    if (grader.type === 'skill') checks[grader.name] = invokedSkill === task.skill;
    else if (grader.type === 'format') checks[grader.name] = rows !== null;
    else if (grader.type === 'finding') {
      const fields = Object.entries(grader.match);
      const matches = row => fields.every(([key, expected]) => row[key] === expected);
      checks[grader.name] = rows !== null && rows.filter(matches).length === grader.count;
    } else if (grader.type === 'regex') checks[grader.name] = new RegExp(grader.pattern, grader.flags).test(text);
    else throw new Error(`Unknown grader type: ${grader.type}`);
  }
  const deciding = task.graders.filter(grader => grader.deciding);
  return { pass: Boolean(text) && deciding.every(grader => checks[grader.name]), checks, replied: Boolean(text) };
}

// Bind the structured checks and parser to the run without changing legacy grader hashes.
const structuredHash = digest(fs.readFileSync(__filename)) + parserHash;
const graderHash = task => digest((task.structured ? structuredHash : '') + JSON.stringify(task.graders));

module.exports = { gateCases, loadCase, readablePaths, gradeReply, graderHash, scopeNote };
