// A Pi extension for sessions that may write. Pi itself needs the login and the network, but its tools do not.
// Shell commands run in a nested sandbox without either. The file tools reach only the project, the plugin and /tmp.
const fs = require('node:fs');
const path = require('node:path');

const roots = ['/project', '/plugin', '/tmp'];
const quote = text => `'${text.replaceAll("'", "'\\''")}'`;

function sandboxed(command) {
  return ['exec /usr/bin/bwrap --ro-bind / / --dev /dev --bind /project /project --bind /tmp /tmp',
    '--tmpfs "$PI_CODING_AGENT_DIR" --unshare-net --unshare-pid --proc /proc --die-with-parent',
    `-- /usr/bin/bash -c ${quote(command)}`].join(' ');
}

// Plain paths only: Pi expands forms such as "~/file" and "@/file" after this check.
function reachable(name) {
  if (typeof name !== 'string' || !/^[\w./-]+$/.test(name)) return false;
  let file = path.resolve('/project', name);
  while (!fs.existsSync(file)) file = path.dirname(file);
  const real = fs.realpathSync(file);
  return roots.some(root => real === root || real.startsWith(`${root}/`));
}

module.exports = pi => {
  const { createBashTool } = require('@earendil-works/pi-coding-agent');
  pi.registerTool(createBashTool('/project', { spawnHook: spawn => ({ ...spawn, command: sandboxed(spawn.command) }) }));
  pi.on('tool_call', event => {
    if (event.toolName !== 'bash' && !reachable(event.input.path)) return { block: true, reason: 'This path is not available.' };
  });
};
Object.assign(module.exports, { reachable, sandboxed });
