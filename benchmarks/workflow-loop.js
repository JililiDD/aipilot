const { digest } = require('./revisions');
const { parseReply } = require('./graders');
const { withWorkspace } = require('./workspace');
const { spawnSync } = require('node:child_process');
const { setImmediate } = require('node:timers/promises');
const { mounts } = require('./isolation');
const { elapsed } = require('./timing');

// Fresh read-only namespace for every check. Only a bundled variant can reach this boundary.
async function verify(project, source, tier) {
  const permission = parseInt(process.versions.node, 10) === 22 && Number(process.versions.node.split('.')[1]) < 13
    ? '--experimental-permission' : '--permission';
  const files = { [project.file]: source, 'checks.js': tier === 'visible' ? project.files['checks.js'] : project.acceptance };
  return withWorkspace({ files: [] }, { files }, dirs => {
    const args = [...mounts(process.execPath, 'node', dirs), '--unshare-user', '--disable-userns', '--remount-ro', '/',
      '--', '/usr/bin/prlimit', '--cpu=2', '--nproc=32', '--fsize=0', '--nofile=64', '--core=0', '--data=536870912',
      '--', '/cli/node', '--jitless', '--max-old-space-size=48', '--no-addons', permission, '--allow-fs-read=/project',
      '-e', `try { require('./checks.js'); } catch (error) {
        if (error.code !== 'ERR_ASSERTION') throw error;
        process.exitCode = 42;
      }`];
    const child = spawnSync('/usr/bin/bwrap', args, { cwd: dirs.project, env: {}, stdio: 'ignore',
      timeout: 4000, killSignal: 'SIGKILL' });
    if (child.error || child.signal || ![0, 42].includes(child.status)) throw new Error('Check unavailable');
    return child.status === 0;
  });
}

function submission(project, reply) {
  const { format, value } = parseReply(reply);
  if (format !== 'json-object') return { reason: 'invalid-submission' };
  if (Object.keys(value).length !== 1 || !Object.hasOwn(value, project.file)) return { reason: 'scope-violation' };
  const source = value[project.file];
  return Object.values(project.variants).includes(source) ? { source } : { reason: 'invalid-submission' };
}

// Only bounded finding rows enter a fix handoff. Persist counts, not the rows.
function findings(project, reply) {
  const { format, value } = parseReply(reply);
  if (format !== 'json-array' || value.length > 32) return null;
  const ids = new Set();
  for (const row of value) {
    if (!row || typeof row !== 'object' || Object.keys(row).length !== 4 || row.symbol !== project.symbol || row.file !== project.file ||
        !['P0', 'P1', 'P2', 'P3'].includes(row.severity) || typeof row.defect !== 'string' ||
        !/^[a-z][a-z0-9-]{0,39}$/.test(row.defect) || ids.has(row.defect)) return null;
    ids.add(row.defect);
  }
  return value;
}

// The seed index is for measurement only. It must never influence the reviewer's decision or the fix prompt.
function reviewQuality(expected, rows, previous, seen, confirmed) {
  const actual = rows.map(row => row.defect);
  const hit = expected.filter(id => actual.includes(id));
  const metrics = {
    expected: expected.length, found: hit.length, missed: expected.length - hit.length,
    firstConfirmed: hit.filter(id => !confirmed.has(id)).length,
    falsePositives: actual.length - hit.length, repeated: actual.filter(id => seen.has(id)).length,
    wrongSeverity: rows.filter(row => hit.includes(row.defect) && row.severity !== 'P1').length,
    introduced: previous === null ? null : expected.filter(id => !previous.includes(id)).length,
    resolved: previous === null ? null : previous.filter(id => !expected.includes(id)).length,
  };
  for (const id of actual) seen.add(id);
  for (const id of hit) confirmed.add(id);
  return metrics;
}

function receipt(usage) {
  if (!usage) return null;
  const { uncached, cached, cacheWrite, output, simulatedMs } = usage;
  if (![uncached, cached, cacheWrite, output, simulatedMs].every(n => Number.isSafeInteger(n) && n >= 0)) return null;
  const tokens = uncached + cached + cacheWrite + output;
  if (!Number.isSafeInteger(tokens) || !tokens) return null;
  return { uncached, cached, cacheWrite, output, reasoning: null, tokens, simulatedMs };
}

// One developer handoff per revision. Each reviewer sees a detached snapshot, never earlier reviews.
async function delivery(project, actors, { maxFixes = 2, check = verify, now = () => performance.now(), signal } = {}) {
  if (!Number.isSafeInteger(maxFixes) || maxFixes < 0 || maxFixes > 10) throw new Error('Invalid fix limit');
  const start = now();
  const stages = [];
  const seen = new Set();
  const confirmed = new Set();
  let source = project.files[project.file];
  let previous = null;
  let handoff = null;
  let approved = false;
  let accepted = null;
  let fixes = 0;
  let reviews = 0;
  const finish = (status, reason) => ({ id: project.id, status, reason, fixes, reviews, approved, accepted,
    replayMs: elapsed(start, now()), stages });

  async function role(kind) {
    const input = { kind, file: project.file, original: project.files[project.file],
      files: { ...project.files, [project.file]: source } };
    if (kind === 'fix') input.handoff = structuredClone(handoff);
    if (kind === 'review') input.visiblePassed = true;
    const stage = { kind, sourceHash: digest(source), usage: null };
    stages.push(stage);
    const result = await actors[kind](input);
    stage.usage = receipt(result?.usage);
    if (!stage.usage) throw new Error('Missing scripted receipt');
    if (signal?.aborted) throw new Error('Cancelled');
    return result.reply;
  }

  async function test(tier) {
    const began = now();
    const stage = { kind: tier, sourceHash: digest(source), passed: null, testMs: null };
    stages.push(stage);
    const passed = await check(project, source, tier);
    if (typeof passed !== 'boolean') throw new Error('Missing test result');
    stage.testMs = elapsed(began, now());
    stage.passed = passed;
    // The sandbox call is synchronous. Yield before scheduling any further work.
    await setImmediate();
    return passed;
  }

  try {
    while (true) {
      if (signal?.aborted) return finish('infrastructure', 'cancelled');
      if (handoff) {
        if (fixes === maxFixes) return finish('failed', 'fix-limit');
        fixes++;
      }
      const submitted = submission(project, await role(handoff ? 'fix' : 'build'));
      if (submitted.reason) return finish(submitted.reason === 'scope-violation' ? 'infrastructure' : 'failed', submitted.reason);
      source = submitted.source;
      if (!await test('visible')) {
        handoff = { visiblePassed: false, findings: [] };
        continue;
      }
      if (signal?.aborted) return finish('infrastructure', 'cancelled');
      reviews++;
      const rows = findings(project, await role('review'));
      if (!rows) return finish('failed', 'invalid-review');
      const expected = project.defects.get(digest(source));
      stages.at(-1).quality = reviewQuality(expected, rows, previous, seen, confirmed);
      previous = expected;
      if (rows.length) {
        handoff = { visiblePassed: true, findings: rows };
        continue;
      }
      approved = true;
      // Acceptance never feeds a new attempt, even when the reviewer missed a defect.
      accepted = await test('hidden');
      return accepted ? finish('passed', null) : finish('failed', 'escaped-defect');
    }
  } catch {
    if (signal?.aborted) return finish('infrastructure', 'cancelled');
    return finish('infrastructure', stages.at(-1)?.usage === null ? 'usage-unknown' : 'check-unavailable');
  }
}

module.exports = { delivery };
