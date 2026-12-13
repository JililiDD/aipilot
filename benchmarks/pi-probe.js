const { execFileSync } = require('node:child_process');
const { withWorkspace } = require('./workspace');
const { piProbeArgs, piEnv } = require('./pi-host');
const { model, provider: defaultProvider } = require('./pi-monitor');
const { piProviders } = require('./contract');

// Discovery only. No prompt, tools, session history, shared network or arbitrary RPC commands.
async function probePi(binary, plugin, invoke = execFileSync, { provider = defaultProvider, skills = ['code-reviewer'] } = {}) {
  if (!piProviders.includes(provider)) throw new Error('Unknown Pi provider');
  const skillPaths = skills.map(name => `/plugin/skills/${name}/SKILL.md`);
  return withWorkspace(plugin, { files: {} }, dirs => {
    function query(mode, commands = []) {
      const args = piProbeArgs(binary, dirs, mode, provider, skillPaths);
      const input = commands.map(type => JSON.stringify({ type }) + '\n').join('');
      let output;
      try {
        output = invoke('/usr/bin/bwrap', args, {
          cwd: dirs.project, env: piEnv, input, encoding: 'utf8', timeout: 10000, killSignal: 'SIGKILL',
          maxBuffer: 8 * 1024 * 1024, stdio: ['pipe', 'pipe', 'ignore'],
        }).trim();
      } catch { throw new Error('Isolated Pi unavailable'); }
      if (mode === 'version') return output;
      const replies = new Map();
      for (const line of output.split('\n')) {
        let event;
        try { event = JSON.parse(line); } catch { throw new Error('Invalid Pi RPC stream'); }
        // The account extension publishes a passive status on startup. Never answer UI requests.
        if (event?.type === 'extension_ui_request' && event.method === 'setStatus') continue;
        if (event?.type !== 'response' || event.success !== true || !commands.includes(event.command) ||
            replies.has(event.command)) throw new Error('Unexpected Pi RPC response');
        replies.set(event.command, event.data);
      }
      if (replies.size !== commands.length) throw new Error('Incomplete Pi RPC stream');
      return Object.fromEntries(replies);
    }
    const version = query('version');
    const result = { host: 'pi', live: false, provider, target: model, effort: 'high', pluginHash: plugin.identity.hash,
      hostVersion: null, skillListed: null, modelId: null, observedEffort: null };
    const finish = status => ({ ...result, status });
    if (!/^\d+\.\d+\.\d+$/.test(version) || version === '0.0.0') return finish('version-unconfirmed');
    result.hostVersion = version;
    const { get_commands, get_available_models } = query('catalog', ['get_commands', 'get_available_models']);
    if (!Array.isArray(get_commands?.commands) || !Array.isArray(get_available_models?.models)) throw new Error('Invalid Pi catalog');
    result.skillListed = skills.every((name, i) => {
      const listed = get_commands.commands.filter(entry => entry?.name === `skill:${name}`);
      return listed.length === 1 && listed[0].source === 'skill' && listed[0].sourceInfo?.path === skillPaths[i];
    });
    if (!result.skillListed) return finish('skill-unconfirmed');
    const available = get_available_models.models.filter(entry => entry?.provider === provider);
    if (!available.length) return finish('provider-unconfirmed');
    const matches = available.filter(entry => entry.id === model);
    if (matches.length > 1) return finish('model-ambiguous');
    if (matches[0]?.reasoning !== true || !/^GPT-6(?:\.0)?[ -]Sol(?: \([^()]+\))?$/i.test(matches[0].name)) {
      return finish('model-unconfirmed');
    }
    const { get_state: state } = query('selection', ['get_state']);
    if (state?.model?.provider !== provider || state.model.id !== model || state.model.name !== matches[0].name ||
        state.model.reasoning !== true || state.thinkingLevel !== 'high' || state.messageCount !== 0 ||
        state.pendingMessageCount !== 0 || state.isStreaming !== false) return finish('selection-mismatch');
    result.modelId = model;
    result.observedEffort = 'high';
    return finish('selection-confirmed');
  });
}

module.exports = { probePi };
