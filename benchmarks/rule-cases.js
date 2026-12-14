const fs = require('node:fs');
const path = require('node:path');
const { digest } = require('./revisions');
const { scopeFor } = require('./pi-read');

const evals = path.join(path.dirname(__dirname), 'evals');

// Pi runs deterministic graders from evals/. Only explicitly listed LLM graders may be skipped.
// A citation grader looks for the rule's own wording. It favors the revision that has the rule,
// so it is reported as a diagnostic and never decides a pass.
// A probe records a text match, not the judgment of the corresponding Claude eval.
const gateCases = Object.freeze({
  'review-flags-mixed-member-order': { skill: 'code-reviewer', citations: ['cites-code-layout'], probes: {} },
  'review-flags-method-javadoc': { skill: 'code-reviewer', citations: [], claudeOnly: ['class-javadoc-is-not-a-finding'], probes: {
    'probe-mentions-class-javadoc': '\\b(?:[Cc]lass|[Tt]ype)(?:[- ]level)? (?:[Jj]avadoc|(?:documentation )?comment)\\b|' +
      '\\b(?:[Jj]avadoc|(?:[Dd]ocumentation )?[Cc]omment) (?:on|of|for) (?:the )?(?:class\\b|`QuoteCache`)',
  } },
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

function loadGrader(file, claudeOnly) {
  const { fields } = frontmatter(fs.readFileSync(file, 'utf8'), file);
  const name = path.basename(file, '.md');
  if (fields.type === 'regex') return { name, type: 'regex', pattern: fields.pattern, flags: fields.flags ?? '' };
  if (fields.type === 'tool_used') return { name, type: 'skill' };
  if (fields.type === 'llm' && claudeOnly.includes(name)) return null;
  throw new Error(`${name} needs a ${fields.type} grader, which the gate cannot run`);
}

function loadCase(id, invoke, root = evals) {
  if (!Object.hasOwn(gateCases, id)) throw new Error(`Unknown gate case ${id}`);
  const { skill, citations, probes, claudeOnly = [] } = gateCases[id];
  const dir = path.join(root, id);
  const { body } = frontmatter(fs.readFileSync(path.join(dir, 'prompt.md'), 'utf8'), id);
  const graders = fs.readdirSync(path.join(dir, 'graders')).filter(name => name.endsWith('.md')).sort()
    .map(name => loadGrader(path.join(dir, 'graders', name), claudeOnly)).filter(Boolean);
  for (const name of citations) {
    if (!graders.some(grader => grader.name === name)) throw new Error(`${id} lacks citation grader ${name}`);
  }
  const qualified = `aipilot:${skill}`;
  return {
    id, skill: qualified, tools: ['read'], answers: {}, files: {},
    prompt: [invoke(qualified), scopeNote, body].join('\n'),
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

// Only booleans are kept. The reply itself is never stored.
function gradeReply(task, reply, invokedSkill) {
  const text = typeof reply === 'string' ? reply : '';
  const checks = {};
  for (const grader of task.graders) {
    checks[grader.name] = grader.type === 'skill' ? invokedSkill === task.skill : new RegExp(grader.pattern, grader.flags).test(text);
  }
  const deciding = task.graders.filter(grader => grader.deciding);
  return { pass: Boolean(text) && deciding.every(grader => checks[grader.name]), checks, replied: Boolean(text) };
}

const graderHash = task => digest(JSON.stringify(task.graders));

module.exports = { gateCases, loadCase, readablePaths, gradeReply, graderHash, scopeNote };
