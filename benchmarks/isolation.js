// Only the host binary and fixed inputs are visible by default. The caller adds CLI-specific state.
function mounts(binary, command, dirs) {
  return [
    '--unshare-all', '--die-with-parent', '--new-session',
    '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib', '/lib64',
    '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--dir', '/home/user',
    '--ro-bind', binary, `/cli/${command}`, '--ro-bind', dirs.project, '/project', '--ro-bind', dirs.source, '/plugin',
    '--chdir', '/project',
  ];
}

const environment = { HOME: '/home/user', TMPDIR: '/tmp', PATH: '/usr/bin' };

module.exports = { mounts, environment };
