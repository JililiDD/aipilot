const os = require('node:os');
const path = require('node:path');
const { tasks, calibrationTask, baselineTask } = require('./cases');
const { pinnedPlugin, piProviders } = require('./contract');
const { mounts, environment } = require('./isolation');
const { model, provider: defaultProvider, skillPath } = require('./pi-monitor');

const piInvoke = skill => {
  const name = skill.replace(/^aipilot:/, '');
  return `/skill:${name} Use the loaded ${name} skill. Use review_read to read files.`;
};
const piTask = calibrationTask(piInvoke('aipilot:code-reviewer'));
const { prompt } = piTask;
// The same review prompt serves the calibration and the review case of the Pi baseline.
const piBaselineTasks = tasks.map(task => baselineTask(task, piInvoke));
const prompts = new Map([[prompt, 'code-reviewer'], ...piBaselineTasks.map(task => [task.prompt, task.skill.replace(/^aipilot:/, '')])]);
const agent = '/home/user/.pi/agent';
const piEnv = { ...environment, PI_CODING_AGENT_DIR: agent, PI_OFFLINE: '1', NO_COLOR: '1' };
const skillFile = skill => `/plugin/skills/${skill}/SKILL.md`;

function selection(provider) {
  if (!piProviders.includes(provider)) throw new Error('Unknown Pi provider');
  return ['--provider', provider, '--model', model, '--thinking', 'high'];
}
const flags = skills => ['--offline', '--no-session', '--no-extensions', '--extension', '/opt/ext/index.ts',
  '--no-mcp', '--no-context-files', '--no-skills', ...skills.flatMap(file => ['--skill', file]),
  '--no-approve', '--no-prompt-templates', '--no-themes'];

function base(binary, dirs) {
  if (!path.isAbsolute(binary) || path.basename(binary) !== 'pi') throw new Error('Invalid Pi binary');
  return [...mounts(binary, 'pi', dirs), '--dir', agent,
    '--ro-bind-try', path.join(path.dirname(binary), 'package.json'), '/cli/package.json'];
}

function login() {
  const home = path.join(os.homedir(), '.pi/agent');
  return [
    '--ro-bind', path.join(home, 'extensions/codex-accounts/index.ts'), '/opt/ext/index.ts',
    '--ro-bind', path.join(home, 'codex-accounts.json'), `${agent}/codex-accounts.json`,
    '--ro-bind', path.join(home, 'auth.json'), `${agent}/auth.json`,
  ];
}

function providerMounts(offline, dirs) {
  return offline ? ['--ro-bind', path.join(dirs.home, 'fixture.js'), '/opt/ext/index.ts'] : [
    '--share-net', ...login(),
    '--ro-bind', '/etc/resolv.conf', '/etc/resolv.conf', '--ro-bind', '/etc/hosts', '/etc/hosts',
    '--ro-bind', '/etc/ssl/certs/ca-certificates.crt', '/etc/ssl/certs/ca-certificates.crt',
  ];
}

function session(binary, dirs, skill, offline, provider, prompt) {
  return [
    ...base(binary, dirs), ...providerMounts(offline, dirs),
    '--ro-bind', path.join(__dirname, 'pi-read.js'), '/opt/pi-read.js',
    '--ro-bind', path.join(dirs.home, 'pi-scope.json'), '/opt/pi-scope.json',
    '--ro-bind', path.join(dirs.home, 'settings.json'), `${agent}/settings.json`,
    '--', '/usr/bin/stdbuf', '-oL', '-eL', '/cli/pi', ...flags([skillFile(skill)]), '--extension', '/opt/pi-read.js',
    '--mode', 'json', '--print', '--no-builtin-tools', '--tools', 'review_read', ...selection(provider), '--', prompt,
  ];
}

function piProbeArgs(binary, dirs, mode, provider = defaultProvider, skills = [skillPath]) {
  const args = base(binary, dirs);
  if (mode === 'version') return [...args, '--', '/cli/pi', '--version'];
  return [...args, ...login(), '--', '/cli/pi', ...flags(skills), '--no-tools', '--mode', 'rpc',
    ...(mode === 'selection' ? selection(provider) : [])];
}

// No process launcher or arbitrary command argument here. Only calibrate.js owns the live transport.
function piSandboxArgs(binary, dirs, spec, offline = false, provider = defaultProvider, comparisonArm) {
  const skill = prompts.get(spec.prompt);
  if (spec.tools.join() !== 'read' || !skill || !pinnedPlugin(spec.requested, comparisonArm) ||
      (comparisonArm !== undefined && provider !== 'codexJ') ||
      (spec.skillPath ?? skillPath) !== skillFile(skill)) {
    throw new Error('Invalid Pi calibration scope');
  }
  return session(binary, dirs, skill, offline, provider, spec.prompt);
}

// A rule gate compares any two local revisions, so it checks the session's shape instead of pinned commits.
function piGateArgs(binary, dirs, spec, offline = false, provider = 'codexJ') {
  const skill = /^\/plugin\/skills\/([a-z-]+)\/SKILL\.md$/.exec(spec.skillPath ?? '')?.[1];
  if (spec.tools.join() !== 'read' || !skill || !Array.isArray(spec.scope?.project) || spec.scope.plugin[0] !== spec.skillPath) {
    throw new Error('Invalid Pi gate scope');
  }
  return session(binary, dirs, skill, offline, provider, spec.prompt);
}

module.exports = { piEnv, piProbeArgs, piSandboxArgs, piGateArgs, piTask, piBaselineTasks, piInvoke, prompt, skillFile };
