const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { repository } = require('./benchmark-support');
const { resolveCommit, snapshot, digest } = require('../benchmarks/revisions');
const { planExperiment, schedule } = require('../benchmarks/contract');

const tasks = ['bug', 'feature', 'review', 'resume'].map(id => ({
  id, files: { 'a.js': 'one' }, prompt: id, answers: { commit: 'manual' }, tools: ['read'],
}));

test('arms use the specified Git bytes, not the working tree or the version label', t => {
  const { dir, revision } = repository(t);
  const first = revision('one');
  const second = revision('two');
  fs.mkdirSync(path.join(dir, 'skills'));
  fs.writeFileSync(path.join(dir, 'skills/SKILL.md'), 'dirty');
  const baseline = snapshot(resolveCommit(first, dir), dir);
  const candidate = snapshot(second, dir);
  const skill = plugin => plugin.files.find(file => file.name === 'skills/SKILL.md').bytes.toString();
  assert.equal(skill(baseline), 'one');
  assert.equal(skill(candidate), 'two');
  assert.notEqual(baseline.identity.hash, candidate.identity.hash);
  assert.notEqual(baseline.identity.hash, snapshot(revision('one', 'executable', '100755'), dir).identity.hash);
  assert.throws(() => snapshot(revision('target', 'link', '120000'), dir), /regular/);
  assert.throws(() => resolveCommit('--help', dir));
  assert.throws(() => resolveCommit('absent', dir));
  const options = { tasks, repetitions: 3, graderHash: digest('grader'), budgets: { sessions: 48 } };
  const plan = planExperiment({ ...options, plugins: { baseline, candidate } });
  assert.equal(plan.comparison, 'A/B');
  assert.equal(plan.benchmark.commit, resolveCommit('HEAD'));
  assert.match(plan.benchmark.hash, /^[a-f0-9]{64}$/);
  assert.equal(plan.schema, 1);
  assert.equal(plan.dataset, 'synthetic');
  assert.equal(plan.sessions, 48);
  const runs = [...schedule(plan)];
  assert.equal(new Set(runs.map(run => run.id)).size, 48);
  assert.deepEqual(runs.slice(16, 18).map(run => run.arm), ['candidate', 'baseline']);
  assert.equal(runs[47].order, 48);
  assert.equal(runs[47].requestedPlugin.commit, second);
  assert.equal(plan.cases[0].fixtureHash, digest(JSON.stringify(tasks[0].files)));
  assert.equal(plan.cases[0].promptHash, digest(JSON.stringify(['bug', tasks[0].answers])));
  assert.equal(plan.cases[0].graderHash, options.graderHash);
  for (const copy of [baseline, snapshot(revision('one', 'different commit'), dir)]) {
    assert.equal(planExperiment({ ...options, plugins: { baseline, candidate: copy } }).comparison, 'A/A');
  }
});
