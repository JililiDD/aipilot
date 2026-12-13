const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { render } = require('../benchmarks/report');
const { command } = require('../benchmarks/cli');
const { experiment, replay } = require('../benchmarks/runner');
const { git, snapshot } = require('../benchmarks/revisions');
const { planExperiment } = require('../benchmarks/contract');
const { repository } = require('./benchmark-support');
const suite = require('../benchmarks/replay');

const refs = ['--baseline', 'HEAD', '--candidate', 'HEAD'];
const root = path.resolve(__dirname, '..');
const cli = (...args) => execFileSync(process.execPath, ['benchmarks/cli.js', ...args], { cwd: root, encoding: 'utf8', timeout: 30000 });

test('both hosts replay all four tasks and regenerate a sanitized A/A report from metrics alone', async t => {
  const plan = await command(['compare', '--dry-run', ...refs], suite);
  assert.equal(plan.sessions, 48);
  const result = JSON.parse(cli('replay', ...refs));
  assert.match(result.id, /^[a-f0-9-]{36}$/);
  const dir = path.join(root, 'benchmarks/results', result.id);
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const json = fs.readFileSync(path.join(dir, 'results.json'), 'utf8');
  const saved = fs.readFileSync(path.join(dir, 'summary.md'), 'utf8');
  const data = JSON.parse(json);
  assert.equal(data.attempts.length, 48);
  assert.ok(data.attempts.every(run => !run.issues.length));
  assert.ok(data.attempts.every(run => run.status === (run.task === 'review' && run.repetition === 2 ? 'task-failed' : 'passed')));
  assert.ok(data.attempts.every(run => run.timing.gradingMs !== null && run.timing.setupMs !== null));
  assert.equal(new Set(data.attempts.map(run => run.id)).size, 48);
  assert.doesNotMatch(json, /shipping|displayDollars|export-v2|node checks|quantity|"prompt"|"reply"|"content"|"event"/);
  assert.match(saved, /SYNTHETIC replay · A\/A/);
  assert.match(saved, /## claude/);
  assert.match(saved, /## codex/);
  assert.match(saved, /review \| baseline \| 2\/3 \| 66\.67% .* 420 \| 210 \| 180/);
  assert.match(saved, /precision 88\.89%/);
  assert.equal((saved.match(/3 pairs; pass 0 pp; median Δ 0 ms, 0 tokens/g) ?? []).length, 8);
  fs.renameSync(path.join(dir, 'summary.md'), path.join(dir, 'original.md'));
  assert.equal(cli('report', '--run', result.id), saved);
});

test('distinct local plugin revisions share one outcome grader and yield a synthetic paired A/B delta', async t => {
  const { dir, revision } = repository(t);
  const plugins = { baseline: snapshot(revision('one'), dir), candidate: snapshot(revision('two'), dir) };
  const tasks = suite.tasks.filter(task => task.id === 'resume');
  const plan = planExperiment({ plugins, tasks, selectedHosts: ['claude'], repetitions: 1,
    graderHash: suite.graderHash, budgets: { sessions: null, tokensPerHost: null, timeoutMs: 1000 } });
  const data = await replay(suite, { plan, plugins });
  assert.equal(data.attempts[0].invoked.hash, plugins.baseline.identity.hash);
  assert.equal(data.attempts[1].invoked.hash, plugins.candidate.identity.hash);
  assert.equal(data.attempts[0].invoked.version, data.attempts[1].invoked.version);
  data.attempts[1].timing.hostMs += 10;
  assert.match(render(data), /SYNTHETIC replay · A\/B[\s\S]*median Δ 10 ms, 0 tokens/);
});

test('report rejects mixed formats and duplicate trials, and excludes mismatched proof or incomplete pairs', async () => {
  const data = await replay(suite, experiment(suite, {
    baseline: 'HEAD', candidate: 'HEAD', repetitions: 1, task: 'resume', selectedHosts: ['codex'],
    budgets: { tokensPerHost: null, sessions: null, timeoutMs: 1000 },
  }));
  assert.throws(() => render({ ...data, plan: { ...data.plan, dataset: 'live' } }));
  assert.throws(() => render({ ...data, attempts: [...data.attempts, data.attempts[0]] }));
  assert.match(render({ ...data, attempts: data.attempts.slice(1) }), /inconclusive: incomplete-pairs/);
  const missing = structuredClone(data);
  missing.attempts[1].usage.raw.input_tokens = null;
  assert.match(render(missing), /inconclusive: incomplete-usage/);
  const conflict = structuredClone(data);
  conflict.plan.arms.candidate.hash = '0'.repeat(64);
  assert.throws(() => render(conflict), /Conflicting plugin hashes/);
  for (const patch of [{ childUsage: 'partial' }, { loaded: null }, { invoked: null }, { observedModel: 'other' }, { hostVersion: 'different' }]) {
    const attempts = [data.attempts[0], { ...data.attempts[1], ...patch }];
    assert.match(render({ ...data, attempts }), /inconclusive:/);
  }
});

test('release archive excludes benchmarks but keeps the plugin, and generated results are ignored', t => {
  const { dir } = repository(t);
  const blob = text => git(dir, ['hash-object', '-w', '--stdin'], text).toString().trim();
  const tree = rows => git(dir, ['mktree'], rows).toString().trim();
  const attributes = blob(fs.readFileSync(path.join(root, '.gitattributes')));
  const content = tree(`100644 blob ${blob('fixture')}\tprobe.js\n`);
  const archiveTree = tree(`100644 blob ${attributes}\t.gitattributes\n040000 tree ${content}\tbenchmarks\n040000 tree ${content}\tskills\n`);
  const zip = git(dir, ['archive', '--format=zip', archiveTree]);
  assert.ok(zip.includes('skills/probe.js'));
  assert.ok(!zip.includes('benchmarks/'));
  assert.equal(git(root, ['check-ignore', 'benchmarks/results/probe/results.json']).toString().trim(), 'benchmarks/results/probe/results.json');
});
