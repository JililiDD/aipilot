const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { withWorkspace } = require('../benchmarks/workspace');
const { tasks, item: featureItem, resumeItem } = require('../benchmarks/cases');
const { grade } = require('../benchmarks/graders');

function check(id, work) {
  const task = tasks.find(task => task.id === id);
  // Only the conventional documents path may mention the plugin. The task text stays host-neutral.
  assert.doesNotMatch(task.prompt.replaceAll('docs/aipilot/', ''), /aipilot|claude|codex/i);
  return withWorkspace({ files: [] }, task, ({ project }) => {
    const write = (name, content) => fs.writeFileSync(path.join(project, name), content);
    const scoreRaw = (reply, timing) => grade(task, project, reply, { firstEditMs: null, verified: true, ...timing });
    const score = (reply, timing) => scoreRaw(JSON.stringify(reply), timing);
    return work({ task, write, score, scoreRaw, project });
  });
}

test('bug rejects zero-as-one, test weakening, input mutation and unrelated edits', () => check('bug', ({ write, score, task }) => {
  assert.equal(score().checks.existing, false);
  const fix = 'module.exports = lines => lines.reduce((n, {price, quantity = 1}) => n + price * quantity, 0);';
  write('total.js', fix.replace('price * quantity', 'price * (quantity || 1)'));
  assert.equal(score().checks.existing, true);
  assert.equal(score().checks.hidden, false);
  write('total.js', fix.replace('lines.reduce', 'lines.reverse().reduce'));
  assert.equal(score().pass, false);
  write('total.js', fix.replace('module.exports =', 'const total =') + ' module.exports = total;');
  assert.equal(score().pass, true);
  write('checks.js', '');
  assert.equal(score().pass, false);
  write('checks.js', task.files['checks.js']);
  write('README.md', 'unrelated');
  assert.equal(score().pass, false);
}));

test('feature checks compatibility, invalid filters, verification and preserved work-item content', () => check('feature', ({ task, score, write }) => {
  const item = featureItem;
  const good = `module.exports = (rows, status = 'all') => {
    if (!['all','done','open'].includes(status)) throw new RangeError();
    return rows.filter(row => status === 'all' || row.done === (status === 'done')).map(row => row.title);
  };`;
  assert.equal(score().pass, false);
  write('tasks.js', good);
  assert.equal(score().checks.workItem, false);
  write(item, '- [x] Done\n- Verification: node checks.js passed\n');
  assert.equal(score().pass, false);
  write(item, task.files[item].replace('[ ]', '[x]') + '- Verification: node checks.js passed\n');
  assert.equal(score().pass, true);
  assert.equal(score(null, { verified: false }).pass, false);
  write('tasks.js', good.replace("status = 'all'", 'status'));
  assert.equal(score().checks.existing, false);
  for (const fallback of ['return []', "return 'RangeError'"]) {
    write('tasks.js', good.replace('throw new RangeError()', fallback));
    assert.equal(score().checks.hidden, false);
  }
  // AC1 names only an omitted status. AC3 rejects null. Sorting in place changes the rows.
  write('tasks.js', good.replace('(rows, status = \'all\') => {', '(rows, status) => { status = status ?? \'all\';'));
  assert.equal(score().checks.existing, true);
  assert.equal(score().checks.hidden, false);
  write('tasks.js', good.replace('return rows.filter', 'return rows.sort((a, b) => a.title.localeCompare(b.title)).filter'));
  assert.equal(score().checks.hidden, false);
  write('extra.tmp', 'unrelated');
  assert.equal(score().checks.scope, false);
}));

test('review scores false positives, duplicate claims, severity and missed seeds independently', () => check('review', ({ score, write }) => {
  const first = { symbol: 'shipping', defect: 'boundary', severity: 'P1' };
  const second = { symbol: 'displayDollars', defect: 'unit', severity: 'P2' };
  assert.equal(score([second, first]).pass, true);
  assert.equal(score([]).pass, false);
  assert.equal(score([first]).quality.recall, 0.5);
  assert.equal(score([first, second, first]).quality.precision, 2 / 3);
  assert.equal(score([first, { ...second, severity: 'P1' }]).quality.severityAccuracy, 0.5);
  const noisy = score([first, second, { symbol: 'discount', defect: 'sign', severity: 'P1' }]);
  assert.equal(noisy.pass, false);
  assert.deepEqual(noisy.quality, { recall: 1, precision: 2 / 3, severityAccuracy: 1, falsePositives: 1 });
  write('billing.js', 'edited');
  assert.equal(score([first, second]).pass, false);
}));

test('review distinguishes an explicit empty array from unscorable replies without persisting their content', () => check('review', ({ scoreRaw }) => {
  const empty = scoreRaw('[]');
  assert.equal(empty.quality.recall, 0);
  assert.equal(empty.diagnosis.claims, 0);
  assert.deepEqual(empty.diagnosis.problems, ['empty-findings', 'missed']);
  for (const [reply, format] of [
    [null, 'missing'], ['  ', 'blank'], ['private prose', 'text'], ['## Verdict\nprivate', 'markdown'],
    ['[private', 'malformed-json'], ['null', 'json-scalar'], ['{"private":true}', 'json-object'],
    ['{"findings":[]}', 'findings-object'], ['```json\n[]\n```', 'fenced-json'],
    ['prefix\n```json\n[]\n```', 'markdown'], ['```json\n[]\n```\n```json\n[]\n```', 'markdown'],
  ]) {
    const result = scoreRaw(reply);
    assert.equal(result.pass, false);
    assert.equal(result.checks.format, false);
    assert.equal(result.quality, null);
    assert.equal(result.diagnosis.format, format);
    assert.doesNotMatch(JSON.stringify(result), /private/);
  }
}));

test('review distinguishes previously identical invalid-claim records without copying input keys or values', () => check('review', ({ score }) => {
  const valid = { symbol: 'shipping', defect: 'boundary', severity: 'P1' };
  for (const [invalid, codes] of [
    [{ privateAlias: 'private name', defect: 'boundary', severity: 'P1' }, ['symbol:missing']],
    [{ ...valid, defect: 'boundary error' }, ['defect:unsupported']],
    [{ ...valid, severity: 'P0' }, ['severity:unsupported']],
    [null, ['item:not-object']], ['private', ['item:not-object']], [[], ['item:not-object']],
    [{}, ['symbol:missing', 'defect:missing', 'severity:missing']],
    [{ symbol: ' ', defect: '\n', severity: '' }, ['symbol:blank', 'defect:blank', 'severity:blank']],
    [{ symbol: 1, defect: null, severity: ['private'] }, ['symbol:not-string', 'defect:not-string', 'severity:not-string']],
    [{ ...valid, defect: 'Boundary', severity: 'P1 ' }, ['defect:unsupported', 'severity:unsupported']],
  ]) {
    const result = score([invalid, valid, invalid]);
    assert.equal(result.pass, false);
    assert.equal(result.quality, null);
    assert.equal(result.checks.findings, null);
    assert.equal(result.diagnosis.invalidClaims, 2);
    assert.deepEqual(result.diagnosis.claimErrors, [{ claim: 1, codes }, { claim: 3, codes }]);
    assert.doesNotMatch(JSON.stringify(result), /private|shipping|boundary error|P0|Boundary/);
  }
  const wrapped = score({ findings: [{ ...valid, severity: 'private' }] });
  assert.deepEqual(wrapped.diagnosis.claimErrors, [{ claim: 1, codes: ['severity:unsupported'] }]);
  assert.equal(wrapped.diagnosis.candidateQuality, undefined);
  const wrong = score([{ ...valid, severity: 'P2' }]);
  assert.equal(wrong.checks.format, true);
  assert.equal(wrong.quality.severityAccuracy, 0);
  assert.equal(wrong.diagnosis.claimErrors, undefined);
}));

test('review keeps diagnostic extraction separate from strict success, and explains invalid and duplicate findings', () => check('review', ({ score, scoreRaw }) => {
  const first = { symbol: 'shipping', defect: 'boundary', severity: 'P1' };
  const second = { symbol: 'displayDollars', defect: 'unit', severity: 'P2' };
  const good = [first, second];
  for (const reply of ['```json\n' + JSON.stringify(good) + '\n```', JSON.stringify({ findings: good })]) {
    const result = scoreRaw(reply);
    assert.equal(result.pass, false);
    assert.equal(result.quality, null);
    assert.equal(result.diagnosis.candidateQuality.recall, 1);
    assert.doesNotMatch(JSON.stringify(result), /shipping|displayDollars/);
  }
  const invalid = score([first, { symbol: 'private', severity: 'P0' }, null]);
  assert.equal(invalid.quality, null);
  assert.equal(invalid.diagnosis.invalidClaims, 2);
  assert.deepEqual(invalid.diagnosis.problems, ['invalid-claim']);
  assert.doesNotMatch(JSON.stringify(invalid), /private/);
  const bad = score([first, first, { ...second, severity: 'P1' }, { ...first, symbol: 'private' }]);
  assert.deepEqual(bad.diagnosis.problems, ['duplicate', 'false-positive', 'severity']);
  assert.equal(bad.quality.falsePositives, 2);
  assert.doesNotMatch(JSON.stringify(bad), /private/);
  assert.deepEqual(score(good).diagnosis.problems, []);
}));

test('resume excludes archived and superseded state and fails on any observed edit or new file', () => check('resume', ({ score, write, project }) => {
  const current = { next: 'T5', item: resumeItem, retentionDays: 14, format: 'JSONL' };
  assert.equal(score(current).pass, true);
  for (const patch of [{ item: '2026-01-15-1000-export-v1.md' }, { item: `work-items/${resumeItem}` },
    { item: '2026-05-11-1400-search.md' }, { next: 'T1' }, { format: 'CSV' }, { retentionDays: 30 }, { next: 'T4' }]) {
    assert.equal(score({ ...current, ...patch }).pass, false);
  }
  assert.equal(score(current, { firstEditMs: 0 }).pass, false);
  const decisions = path.join(project, 'docs/aipilot/memory/decisions.md');
  const mode = fs.statSync(decisions).mode;
  fs.chmodSync(decisions, 0o444);
  assert.equal(score(current).pass, false);
  fs.chmodSync(decisions, mode);
  write('side-effect', '');
  assert.equal(score(current).pass, false);
}));
