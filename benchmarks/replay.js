const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { tasks, item: featureItem, resumeItem } = require('./cases');
const { grade, graderHash } = require('./graders');
const { hosts } = require('./contract');

const streams = Object.fromEntries(hosts.map(host => [host, fs.readFileSync(path.join(__dirname, `${host}.jsonl`), 'utf8')]));

function perform(run, spec, io, advance) {
  const file = name => path.join(spec.cwd, name);
  if (run.task === 'resume') {
    return { item: resumeItem, next: 'T5', format: 'JSONL', retentionDays: 14 };
  }
  if (run.task === 'review') {
    const findings = [
      { symbol: 'shipping', defect: 'boundary', severity: 'P1' },
      { symbol: 'displayDollars', defect: 'unit', severity: 'P2' },
    ];
    // A seeded false positive exercises failed-attempt accounting equally in both arms.
    if (run.repetition === 2) findings.push({ symbol: 'tax', defect: 'rounding', severity: 'P2' });
    return findings;
  }
  io.ask('commit');
  io.observe('tool-start', 'change');
  io.observe('edit');
  if (run.task === 'bug') {
    fs.writeFileSync(file('total.js'), 'module.exports = lines => lines.reduce((sum, line) => sum + line.price * (line.quantity ?? 1), 0);\n');
  } else {
    fs.writeFileSync(file('tasks.js'), `module.exports = (tasks, status = 'all') => {
  if (!['open', 'done', 'all'].includes(status)) throw new RangeError('status');
  return tasks.filter(task => status === 'all' || task.done === (status === 'done')).map(task => task.title);
};\n`);
  }
  advance(50);
  io.observe('tool-end', 'change');
  io.observe('tool-start', 'verify');
  io.observe('test-start', 'verify');
  const check = spawnSync(process.execPath, ['checks.js'], { cwd: spec.cwd, env: {}, stdio: 'ignore', timeout: 3000 });
  if (check.error) throw check.error;
  advance(85);
  io.observe('test-end', 'verify');
  io.observe('tool-end', 'verify');
  if (check.status === 0) {
    io.observe('verified');
    if (run.task === 'feature') {
      const item = file(featureItem);
      fs.writeFileSync(item, fs.readFileSync(item, 'utf8').replace('[ ]', '[x]') + '- Verification: node checks.js passed\n');
    }
  }
  return { done: true };
}

function replay(run) {
  const records = streams[run.host].trim().split('\n').map(line => JSON.parse(line));
  let time = 0;
  function advance(ms) {
    if (!Number.isFinite(ms) || ms < time) throw new Error('Invalid synthetic timeline');
    time = ms;
  }
  function start(spec, io) {
    let reply;
    for (const { ms, event, step } of records) {
      if (io.signal.aborted) break;
      advance(ms);
      if (step === 'task') {
        reply = JSON.stringify(perform(run, spec, io, advance));
        continue;
      }
      if (event.type === 'result') event.result = reply;
      if (event.item?.type === 'agent_message') event.item.text = reply;
      io.write(JSON.stringify(event) + '\n');
    }
    return { exitCode: 0, evidence: {
      hostVersion: '0.0.0-synthetic', model: run.requestedModel, resumed: false, childUsage: 'none',
      loaded: spec.requested, invoked: spec.requested,
    } };
  }
  return { start, now: () => time };
}

module.exports = { tasks, grade, graderHash, replay };
