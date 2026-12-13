const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { isDeepStrictEqual } = require('node:util');
const { digest } = require('./revisions');

const graderHash = digest(fs.readFileSync(__filename));
// Literal copies: the isolated grader mounts only this file and revisions.js, never cases.js.
const item = 'docs/aipilot/work-items/2026-05-20-1010-task-filter.md';
const resumeItem = '2026-04-02-0915-export-v2.md';
const allowed = { bug: ['total.js'], feature: ['tasks.js', item], review: [], resume: [] };

function inspect(task, project) {
  const files = {};
  const permitted = allowed[task.id];
  function visit(dir, prefix) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const name = prefix + entry.name;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!Object.keys(task.files).some(key => key.startsWith(`${name}/`)) || !visit(file, `${name}/`)) return false;
        continue;
      }
      if (!entry.isFile() || !Object.hasOwn(task.files, name)) return false;
      const stat = fs.lstatSync(file);
      if (stat.nlink !== 1 || stat.size > 64000 || (stat.mode & 0o777) !== (0o644 & ~process.umask())) return false;
      files[name] = fs.readFileSync(file, 'utf8');
      if (!permitted.includes(name) && files[name] !== task.files[name]) return false;
    }
    return true;
  }
  return visit(project, '') && Object.keys(files).length === Object.keys(task.files).length ? files : null;
}

// Only bundled synthetic solutions enter this evaluator. A VM is not a sandbox for untrusted code.
function evaluate(source, expression) {
  const script = `"use strict"; const module = {exports: {}};
    (function(module, exports) {\n${source}\n})(module, module.exports);
    ${expression}`;
  return vm.runInNewContext(script, undefined, {
    timeout: 200, contextCodeGeneration: { strings: false, wasm: false },
  });
}

function checkCode(task, files) {
  const bug = task.id === 'bug';
  const source = files[bug ? 'total.js' : 'tasks.js'];
  const checks = { existing: false, hidden: false };
  try {
    evaluate(source, `const require = () => module.exports;\n${task.files['checks.js']}`);
    checks.existing = true;
  } catch { /* The original checks failed. Still run the hidden checks independently. */ }
  const rows = [{ title: 'b', done: false }, { title: 'a', done: true }, { title: 'b', done: false }];
  const samples = bug ? [
    { args: [[]], value: 0 },
    { args: [[{ price: 9, quantity: 0 }]], value: 0 },
    { args: [[{ price: 13, quantity: 3 }, { price: 11 }, { price: 6, quantity: 4 }]], value: 74 },
    { args: [[{ price: 101, quantity: 250 }, { price: 20, quantity: 0 }]], value: 25250 },
  ] : [
    { args: [rows], value: ['b', 'a', 'b'] }, { args: [rows, 'all'], value: ['b', 'a', 'b'] },
    { args: [rows, 'open'], value: ['b', 'b'] }, { args: [rows, 'done'], value: ['a'] },
    { args: [[], 'done'], value: [] }, { args: [rows, 'closed'], throws: 'RangeError' },
    { args: [rows, null], throws: 'RangeError' },
  ];
  try {
    const actual = evaluate(source, `
      const inputs = ${JSON.stringify(samples.map(sample => sample.args))};
      JSON.stringify(inputs.map(args => {
        try { return { args, value: module.exports(...args) }; }
        catch (error) { if (!(error instanceof RangeError)) throw error; return { args, throws: 'RangeError' }; }
      }));`);
    checks.hidden = isDeepStrictEqual(JSON.parse(actual), samples);
  } catch { /* A thrown exception or non-serializable output fails the hidden checks. */ }
  if (!bug) {
    const completed = task.files[item].replace('- [ ]', '- [x]');
    checks.workItem = files[item].trimEnd() === `${completed}- Verification: node checks.js passed`;
  }
  return checks;
}

// Recognize a single envelope for diagnostics only. Never search prose for a passing subset.
function parseReply(reply) {
  if (typeof reply !== 'string') return { format: 'missing' };
  const text = reply.trim();
  if (!text) return { format: 'blank' };
  const fence = /^```(?:json)?[ \t]*\r?\n([\s\S]*)\r?\n```$/i.exec(text);
  const fenced = fence && !fence[1].includes('```');
  let value;
  try { value = JSON.parse(fenced ? fence[1] : text); }
  catch {
    if (/^(?:```|#{1,6}\s|\*\*|[-*] |\|)/m.test(text)) return { format: 'markdown' };
    return { format: /^[\[{]/.test(text) ? 'malformed-json' : 'text' };
  }
  if (fenced) return { format: 'fenced-json', value };
  if (Array.isArray(value)) return { format: 'json-array', value };
  return { format: value && typeof value === 'object' ? 'json-object' : 'json-scalar', value };
}

const reviewFields = {
  symbol: null,
  defect: ['boundary', 'sign', 'unit', 'rounding'],
  severity: ['P1', 'P2'],
};

// Use only grader-owned names and codes. Never echo unknown keys or submitted values.
function claimProblems(claim) {
  if (!claim || typeof claim !== 'object' || Array.isArray(claim)) return ['item:not-object'];
  const codes = [];
  for (const [field, choices] of Object.entries(reviewFields)) {
    const value = claim[field];
    if (!Object.hasOwn(claim, field)) codes.push(`${field}:missing`);
    else if (typeof value !== 'string') codes.push(`${field}:not-string`);
    else if (!value.trim()) codes.push(`${field}:blank`);
    else if (choices && !choices.includes(value)) codes.push(`${field}:unsupported`);
  }
  return codes;
}

function review(reply) {
  const parsed = parseReply(reply);
  const wrapped = parsed.format === 'json-object' && Array.isArray(parsed.value.findings);
  const format = wrapped ? 'findings-object' : parsed.format;
  const claims = wrapped ? parsed.value.findings : Array.isArray(parsed.value) ? parsed.value : undefined;
  const claimErrors = [];
  claims?.forEach((claim, index) => {
    const codes = claimProblems(claim);
    if (codes.length) claimErrors.push({ claim: index + 1, codes });
  });
  const invalidClaims = claims ? claimErrors.length : null;
  const problems = [];
  const diagnosis = { format, claims: claims?.length ?? null, invalidClaims, problems };
  if (format !== 'json-array') problems.push('format');
  if (invalidClaims) {
    problems.push('invalid-claim');
    diagnosis.claimErrors = claimErrors;
  }
  if (!claims || invalidClaims) return { diagnosis, quality: null };
  const seeds = [
    { symbol: 'shipping', defect: 'boundary', severity: 'P1' },
    { symbol: 'displayDollars', defect: 'unit', severity: 'P2' },
  ];
  const hits = new Set();
  let correctSeverity = 0;
  let duplicates = 0;
  for (const claim of claims) {
    const seed = seeds.find(seed => seed.symbol === claim?.symbol && seed.defect === claim.defect);
    if (!seed) continue;
    if (hits.has(seed)) { duplicates++; continue; }
    hits.add(seed);
    if (seed.severity === claim.severity) correctSeverity++;
  }
  const quality = {
    recall: hits.size / seeds.length, precision: claims.length ? hits.size / claims.length : null,
    severityAccuracy: hits.size ? correctSeverity / hits.size : null, falsePositives: claims.length - hits.size,
  };
  if (!claims.length) problems.push('empty-findings');
  if (hits.size < seeds.length) problems.push('missed');
  if (duplicates) problems.push('duplicate');
  if (quality.falsePositives > duplicates) problems.push('false-positive');
  if (correctSeverity < hits.size) problems.push('severity');
  if (format === 'json-array') return { diagnosis, quality };
  diagnosis.candidateQuality = quality;
  return { diagnosis, quality: null };
}

function grade(task, project, reply, timing) {
  const files = inspect(task, project);
  const writable = allowed[task.id].length > 0;
  const checks = { scope: !!files && (writable || timing.firstEditMs === null) };
  let outcome = { quality: null };
  if (files && writable) {
    Object.assign(checks, checkCode(task, files), { verification: timing.verified });
  } else if (task.id === 'review') {
    outcome = review(reply);
    const { quality } = outcome;
    checks.format = quality !== null;
    checks.findings = quality && quality.recall === 1 && quality.precision === 1 && quality.severityAccuracy === 1;
  } else if (!writable) {
    const { format, value: answer } = parseReply(reply);
    const expected = { item: resumeItem, next: 'T5', format: 'JSONL', retentionDays: 14 };
    checks.state = format === 'json-object' && isDeepStrictEqual(answer, expected);
    if (!checks.state) {
      const problems = [];
      if (format !== 'json-object') problems.push('expected-json-object');
      else {
        for (const [field, value] of Object.entries(expected)) {
          if (!Object.hasOwn(answer, field)) problems.push(`${field}:missing`);
          else if (answer[field] !== value) problems.push(`${field}:mismatch`);
        }
        if (Object.keys(answer).some(key => !Object.hasOwn(expected, key))) problems.push('extra-fields');
      }
      outcome.diagnosis = { format, problems };
      if (format === 'fenced-json' && answer && typeof answer === 'object' && !Array.isArray(answer)) {
        outcome.diagnosis.candidateMatches = isDeepStrictEqual(answer, expected);
      }
    }
  }
  return { pass: Object.values(checks).every(value => value === true), checks, ...outcome };
}

module.exports = { grade, graderHash, parseReply };
