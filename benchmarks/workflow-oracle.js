const { spawnSync } = require('node:child_process');
const { isDeepStrictEqual } = require('node:util');

// This process receives only source and inputs, never expected values, paths or credentials.
// The namespace and resource limits contain the process. A VM alone is NOT a security boundary.
const program = `
const vm = require('node:vm');
const { source, inputs } = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const results = [];
for (const input of inputs) {
  try {
    const code = '"use strict"; const module = {exports:{}}; const encode = JSON.stringify; ' +
      'const args = ' + JSON.stringify(input) + '; (function(module,exports){\\n' + source +
      '\\n})(module,module.exports); const result = module.exports(...args); ' +
      'if (result === undefined || (typeof result === "number" && !Number.isFinite(result))) throw 0; ' +
      'encode([args,result])';
    const row = vm.runInNewContext(code, Object.create(null), { timeout: 200, contextCodeGeneration: { strings: false, wasm: false } });
    if (typeof row !== 'string' || row.length > 4096) throw 0;
    results.push(JSON.parse(row));
  } catch { results.push(null); }
}
process.stdout.write(JSON.stringify(results));`;

function checkExamples(project, source, tier, launch = spawnSync) {
  if (!['visible', 'hidden'].includes(tier) || typeof source !== 'string' || Buffer.byteLength(source) > 8192) {
    throw new Error('Invalid check input');
  }
  const examples = project.examples[tier];
  const inputs = examples.map(([args]) => args);
  const [major, minor] = process.versions.node.split('.').map(Number);
  const permission = major === 22 && minor < 13 ? '--experimental-permission' : '--permission';
  const args = ['--unshare-all', '--unshare-user', '--disable-userns', '--die-with-parent', '--new-session',
    '--ro-bind', '/usr', '/usr', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib', '/lib64',
    '--dev', '/dev', '--ro-bind', process.execPath, '/node', '--chdir', '/', '--remount-ro', '/',
    '--', '/usr/bin/prlimit', '--cpu=2', '--nproc=32', '--fsize=0', '--nofile=64', '--core=0', '--data=536870912',
    '--', '/node', '--jitless', '--max-old-space-size=48', '--no-addons', permission, '-e', program];
  const result = launch('/usr/bin/bwrap', args, { cwd: '/', env: {}, input: JSON.stringify({ source, inputs }),
    stdio: ['pipe', 'pipe', 'ignore'], encoding: 'utf8', timeout: 4000, killSignal: 'SIGKILL', maxBuffer: 65536 });
  if (result.error || result.signal || result.status !== 0) throw new Error('Check unavailable');
  const actual = JSON.parse(result.stdout);
  if (!Array.isArray(actual) || actual.length !== examples.length) throw new Error('Incomplete check');
  return isDeepStrictEqual(actual, examples);
}

module.exports = { checkExamples };
