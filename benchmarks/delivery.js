const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { isDeepStrictEqual } = require('node:util');
const { grade, parseReply, graderHash } = require('./graders');
const { digest } = require('./revisions');
const deliveryHash = digest(graderHash + digest(fs.readFileSync(__filename)));
const { elapsed } = require('./timing');

// A reply-only delivery submits source only. It cannot run the check, so it cannot record verification.
const outputs = { bug: ['total.js'], feature: ['tasks.js'] };

// Run the visible test and the independent grader in separate, offline namespaces.
// No prompt, account, plugin, host HOME, writable project mount or model-selected command.
function isolated(task, project, mode) {
  const grading = mode === 'grade';
  const args = [
    '--unshare-all', '--unshare-user', '--disable-userns', '--die-with-parent', '--new-session',
    '--ro-bind', '/usr', '/usr', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib', '/lib64',
    '--dev', '/dev', '--ro-bind', process.execPath, '/node', '--ro-bind', project, '/project', '--chdir', '/project',
  ];
  if (grading) {
    for (const file of ['graders.js', 'revisions.js']) args.push('--ro-bind', path.join(__dirname, file), `/oracle/${file}`);
  }
  args.push('--remount-ro', '/', '--', '/usr/bin/prlimit', '--cpu=2', '--nproc=32', '--fsize=0', '--nofile=64',
    '--core=0', '--data=536870912', '--', '/node', '--jitless', '--max-old-space-size=48', '--no-addons',
    '--permission', '--allow-fs-read=/project');
  if (grading) {
    args.push('--allow-fs-read=/oracle', '-e', `
      const task = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
      const result = require('/oracle/graders').grade(task, '/project', null, { verified: true });
      process.stdout.write(JSON.stringify(result.checks));`);
  } else args.push('checks.js');
  // The visible check needs only an exit status. Its output belongs to the submitted code.
  const child = spawnSync('/usr/bin/bwrap', args, {
    cwd: project, env: {}, input: grading ? JSON.stringify({ id: task.id, files: task.files }) : '',
    timeout: 4000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, encoding: 'utf8',
    stdio: ['pipe', grading ? 'pipe' : 'ignore', 'pipe'],
  });
  const setup = /^(?:bwrap|\/usr\/bin\/prlimit):/.test(child.stderr ?? '');
  const launched = !child.error || ['ETIMEDOUT', 'ENOBUFS'].includes(child.error.code);
  if (setup || !launched) throw new Error('Verification sandbox unavailable');
  // A hang, CPU limit or output flood from submitted code is a failed check, not an infrastructure fault.
  if (!grading) return !child.error && !child.signal && child.status === 0;
  if (child.error || child.signal) throw new Error('Isolated grader failed');
  if (child.status !== 0) throw new Error('Isolated grader failed');
  const checks = JSON.parse(child.stdout);
  // The work-item check belongs to hosts that run the check themselves. Here it stays unchanged.
  const keys = ['scope', 'existing', 'hidden', 'verification'];
  if (!keys.every(key => typeof checks?.[key] === 'boolean')) throw new Error('Incomplete grader result');
  return Object.fromEntries(keys.map(key => [key, checks[key]]));
}

function gradeDelivery(task, project, reply, timing, verify = isolated) {
  if (!Object.hasOwn(outputs, task.id)) {
    if (!['resume', 'review'].includes(task.id)) throw new Error('Unknown task');
    return grade(task, project, reply, timing);
  }
  const failed = checks => ({ pass: false, checks, quality: null });
  const { format, value: submission } = parseReply(reply);
  const files = submission?.files;
  if (format !== 'json-object' || submission.verify !== 'node checks.js' || !files || typeof files !== 'object' ||
      Array.isArray(files) || Object.keys(submission).length !== 2) {
    return { ...failed({ format: false }), diagnosis: { format, problems: ['invalid-submission'] } };
  }
  const [source] = outputs[task.id];
  if (!isDeepStrictEqual(Object.keys(files).sort(), [...outputs[task.id]].sort()) ||
      Object.values(files).some(value => typeof value !== 'string' || !value.trim() || Buffer.byteLength(value) > 64000)) {
    return failed({ format: true, scope: false });
  }
  // Only fixed fixture paths can change. Never synthesize the task tick or verification note.
  fs.writeFileSync(path.join(project, source), files[source]);
  const start = performance.now();
  timing.verified = verify(task, project, 'test');
  timing.testMs = elapsed(start, performance.now());
  if (!timing.verified) return failed({ scope: true, verification: false });
  const checks = verify(task, project, 'grade');
  return { pass: Object.values(checks).every(value => value === true), checks, quality: null };
}

module.exports = { gradeDelivery, deliveryHash };
