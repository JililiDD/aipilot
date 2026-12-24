const fs = require('node:fs');
const path = require('node:path');

// Mirror host root entries so dynamic linkers resolve on both Arch (/lib64 -> usr/lib),
// Debian/Ubuntu/Fedora (/lib64 -> usr/lib64), and non-usrmerge Linux layouts.
function systemMounts(entries = ['/bin', '/lib', '/lib64'], io = fs) {
  const args = ['--ro-bind', '/usr', '/usr'];
  for (const entry of entries) {
    let stat;
    try {
      stat = io.lstatSync(entry);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) {
      const target = io.readlinkSync(entry);
      const resolved = path.posix.resolve('/', target);
      if (resolved === '/usr' || resolved.startsWith('/usr/') || entries.includes(resolved)) {
        args.push('--symlink', target, entry);
      } else {
        try {
          if (io.statSync(entry).isDirectory()) args.push('--ro-bind', entry, entry);
        } catch {}
      }
    } else if (stat.isDirectory()) {
      args.push('--ro-bind', entry, entry);
    }
  }
  return args;
}

// Only the host binary and fixed inputs are visible by default. The caller adds CLI-specific state.
function mounts(binary, command, dirs) {
  return [
    '--unshare-all', '--die-with-parent', '--new-session',
    ...systemMounts(['/bin', '/lib', '/lib64']),
    '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--dir', '/home/user',
    '--ro-bind', binary, `/cli/${command}`, '--ro-bind', dirs.project, '/project', '--ro-bind', dirs.source, '/plugin',
    '--chdir', '/project',
  ];
}

const environment = { HOME: '/home/user', TMPDIR: '/tmp', PATH: '/usr/bin' };

module.exports = { mounts, systemMounts, environment };
