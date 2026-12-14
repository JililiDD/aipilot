const os = require('node:os');
const path = require('node:path');
const { mounts, environment } = require('./isolation');
const { allowed } = require('./claude-monitor');

const model = 'claude-opus-5-5';
const env = {
  ...environment, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', CLAUDE_CODE_MAX_RETRIES: '0', ANTHROPIC_MAX_RETRIES: '0',
};
const claudeInvoke = skill => `Invoke ${skill} via the Skill tool first. Perform the task yourself. Never delegate.`;
const claudeScope = 'Only the supplied fixture and the mounted plugin files exist. Use Read for plugin references only.';

// Callers separately validate the pinned calibration or the rule gate. Never read the login into Node.
function claudeArgs(binary, dirs, skill, offline, gate = false) {
  if (!path.isAbsolute(binary) || path.basename(binary) !== 'claude' || !/^aipilot:[a-z-]+$/.test(skill)) {
    throw new Error('Invalid Claude invocation');
  }
  return [
    ...mounts(binary, 'claude', dirs), ...(offline ? [] : ['--share-net']), '--dir', '/home/user/.claude',
    '--ro-bind', '/etc/resolv.conf', '/etc/resolv.conf', '--ro-bind', '/etc/ssl/certs/ca-certificates.crt', '/etc/ssl/certs/ca-certificates.crt',
    ...(offline ? [] : ['--ro-bind', path.join(os.homedir(), '.claude/.credentials.json'), '/home/user/.claude/.credentials.json']),
    '--', '/cli/claude', '--print', '--verbose', '--output-format', 'stream-json',
    '--include-partial-messages', '--no-session-persistence', '--no-chrome', '--restricted', '--strict-mcp-config',
    '--prompt-suggestions', 'false',
    '--permission-prompts', 'none', '--permission-mode', 'dontAsk', '--plugin-dir', '/plugin', '--add-dir', '/plugin',
    '--tools', gate ? 'Read,Skill' : allowed.join(','), '--allowedTools', `Skill(${skill})`,
    '--disallowedTools', 'Read(//home/**),Read(//proc/**),Grep(//home/**),Grep(//proc/**),Glob(//home/**),Glob(//proc/**)',
    '--model', model, '--effort', 'high', ...(offline ? ['--input-format', 'stream-json'] : []),
  ];
}

module.exports = { model, env, claudeArgs, claudeInvoke, claudeScope };
