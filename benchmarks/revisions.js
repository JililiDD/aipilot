const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.dirname(__dirname);
const inputs = ['.agents/plugins/marketplace.json', '.claude-plugin', '.codex-plugin', 'commands', 'skills', 'assets'];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function git(cwd, args, input) {
  return execFileSync('git', args, {
    cwd, input, maxBuffer: 64 * 1024 * 1024, timeout: 15000, stdio: 'pipe',
    env: {
      PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '', GIT_NO_REPLACE_OBJECTS: '1',
    },
  });
}

function resolveCommit(ref, cwd = root) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(ref)) throw new Error('Expected a local Git ref');
  return git(cwd, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]).toString().trim();
}

function safePath(name) {
  if (!name || /[\\:\x00-\x1f\ufffd]/.test(name) || name.split('/').some(part => ['', '.', '..', '.git'].includes(part.toLowerCase()))) {
    throw new Error('Unsafe input path');
  }
  return name;
}

// Read Git objects directly. A checkout could apply filters, and archive attributes could omit or rewrite files.
function snapshot(commit, cwd = root, paths = inputs) {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('Expected a resolved commit');
  const entries = git(cwd, ['ls-tree', '-rz', commit, '--', ...paths]).toString().split('\0').filter(Boolean);
  const files = entries.map(entry => {
    const match = /^(100644|100755) blob ([a-f0-9]{40})\t(.+)$/.exec(entry);
    if (!match) throw new Error('Expected regular plugin files only');
    return { name: safePath(match[3]), mode: parseInt(match[1].slice(3), 8), oid: match[2] };
  });
  const batch = git(cwd, ['cat-file', '--batch'], files.map(file => `${file.oid}\n`).join(''));
  let offset = 0;
  for (const file of files) {
    const end = batch.indexOf(10, offset);
    const [oid, type, size] = batch.toString('ascii', offset, end).split(' ');
    if (oid !== file.oid || type !== 'blob' || !/^\d+$/.test(size)) throw new Error('Missing plugin blob');
    offset = end + 1;
    file.bytes = batch.subarray(offset, offset + Number(size));
    offset += Number(size) + 1;
  }
  if (!files.length || offset !== batch.length) throw new Error('Incomplete plugin snapshot');
  const hash = digest(JSON.stringify(files.map(({ name, mode, bytes }) => [name, mode, digest(bytes)])));
  return { identity: { commit, hash }, files };
}

function runnerIdentity() {
  const sources = fs.readdirSync(__dirname, { withFileTypes: true })
    .filter(file => file.isFile() && (/\.js$/.test(file.name) || ['claude.jsonl', 'codex.jsonl'].includes(file.name)))
    .map(file => file.name).sort();
  const hash = digest(JSON.stringify(sources.map(name => [name, digest(fs.readFileSync(path.join(__dirname, name)))])));
  return { commit: resolveCommit('HEAD'), hash, node: process.version };
}

module.exports = { digest, git, resolveCommit, runnerIdentity, safePath, snapshot };
