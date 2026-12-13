// Opt-in offline Linux check of the actual execution boundary. No agent or account required.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { withWorkspace } = require('../benchmarks/workspace');
const { baselineSuite } = require('../benchmarks/calibrate');

const { item } = require('../benchmarks/cases');
const bug = 'module.exports = xs => xs.reduce((n, x) => n + x.price * (x.quantity ?? 1), 0);';
const feature = `module.exports = (xs, s = 'all') => {
  if (!['open', 'done', 'all'].includes(s)) throw new RangeError();
  return xs.filter(x => s === 'all' || x.done === (s === 'done')).map(x => x.title);
};`;

async function check(id, source, extra = {}) {
  const task = baselineSuite.tasks.find(t => t.id === id);
  return withWorkspace({ files: [] }, task, ({ project }) => {
    const files = { [id === 'bug' ? 'total.js' : 'tasks.js']: source };
    Object.assign(files, extra);
    const timing = {};
    const result = baselineSuite.grade(task, project, JSON.stringify({ files, verify: 'node checks.js' }), timing);
    assert.equal(result.checks.verification, timing.verified);
    // The reply never changes the work-item: the runner owns verification and its record.
    if (id === 'feature') assert.equal(fs.readFileSync(path.join(project, item), 'utf8'), task.files[item]);
    return result;
  });
}

async function main() {
  assert.equal((await check('bug', bug)).pass, true);
  assert.equal((await check('bug', bug.replace('??', '||'))).checks.hidden, false);
  assert.equal((await check('feature', feature)).pass, true);
  const claimed = await check('feature', feature, { [item]: 'claimed\n' });
  assert.equal(claimed.pass, false);
  assert.equal(claimed.checks.scope, false);
  assert.equal((await check('feature', 'module.exports = () => [];')).checks.verification, false);
  assert.equal((await check('bug', 'process.exit(0)')).pass, false);
  assert.equal((await check('bug', `require('node:fs').writeFileSync('extra.txt', 'no');\n${bug}`)).checks.verification, false);
  // Submitted code can hang or flood output. Both are failed checks, never a sandbox fault.
  const hang = await check('bug', `while (true) {}\n${bug}`);
  assert.equal(hang.checks.verification, false);
  assert.equal(hang.pass, false);
  assert.equal((await check('bug', `for (let i = 0; i < 3e4; i++) console.log('x'.repeat(100));\n${bug}`)).pass, true);
  assert.equal((await check('bug', `process.stderr.write('x'.repeat(2e6));\n${bug}`)).checks.verification, false);
  console.log('Offline delivery: three solutions passed; seven invalid submissions rejected.');
}

if (require.main === module) main().catch(() => {
  console.error('Delivery smoke test failed. Check Node permissions, bwrap and prlimit.');
  process.exitCode = 1;
});
