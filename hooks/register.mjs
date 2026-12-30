// Claude Code runs this file in its mod runtime, not Node. Only the bundled router and MCP server read configuration.
const stages = ['workflow-orchestrator', 'product-spec-builder', 'design-spec-builder', 'dev-plan-builder', 'dev-builder', 'release-builder'];
const settingsCommand = 'aipilot:aipilot-config';
const habitsCommand = 'aipilot:aipilot-habits';
const settingsUsage = 'Use /aipilot-config [manual|simple|advanced|status] [--global].';

/** @param {string} args */
function parseSettingsArgs(args) {
  const words = args.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const actions = words.filter(word => ['manual', 'simple', 'advanced', 'status'].includes(word));
  const isGlobal = words.includes('--global');
  if (actions.length > 1 || words.length !== actions.length + Number(isGlobal)) return undefined;
  return { action: actions[0] ?? 'edit', ...(isGlobal ? { scope: 'global' } : {}) };
}

/**
 * Opens a form of the MCP server. Without the server or the tool, the skill of the command runs instead.
 * @param {string} tool
 * @param {() => object | Promise<object>} readInput
 */
async function openForm($, e, next, tool, readInput) {
  const connection = await $.mcp.connect('aipilot').catch(() => undefined);
  if (!connection?.isConnected) return next(e);
  const input = await readInput();
  try {
    const result = await $.mcp.call(connection.server, tool, input);
    return { text: result.content.map(block => block.text ?? '').join('\n') };
  } catch (error) {
    // Claude raises this lookup error before dispatch. A failed or uncertain dispatch must not be repeated.
    const missingTool = `$.mcp.call: no connected MCP tool "${tool}" on a server named ${JSON.stringify(connection.server)}`;
    if (error?.name === 'HooksError' && (error.message === missingTool || error.message === `aipilot: ${missingTool}`)) return next(e);
    throw error;
  }
}

export function register(on) {
  // Never persist a model override in the user's settings or carry it to an unrelated prompt.
  let turn;
  let enabled = false;
  const verified = new Map();
  on('session.start', async ($, e, next) => {
    turn = undefined;
    verified.clear();
    enabled = !await $.env.get('AIPILOT_ROUTED_STAGE');
    if (enabled) {
      await $.tool.register({
        name: 'stage',
        description: 'Enter one authorized AIPilot main stage. Call alone before work, including when continuing a stage in a new turn. Never for reviews or arbitration. Use the AIPilot judge tool instead.',
        inputSchema: {
          type: 'object', properties: { stage: { type: 'string', enum: stages } },
          required: ['stage'], additionalProperties: false,
        },
        isDeferred: false, runsCode: true,
      });
    }
    return next(e);
  });

  on('tool.call', { tool: 'mcp__aipilot__stage' }, async ($, e) => {
    if (!enabled || e.agentId || !turn || !stages.includes(e.stage)) {
      return { deny: 'Only the main conversation may enter an AIPilot main stage. Stop.' };
    }
    const active = turn;
    if (active.pending) return { deny: 'Declare one stage at a time. Stop.' };
    active.pending = true;
    try {
      const router = `${$.plugin.root}/skills/workflow-orchestrator/scripts/aipilot-config.mjs`;
      // Always re-read settings. Only reuse successful catalog checks, for at most one minute.
      const cached = verified.get(e.stage);
      const now = Date.now();
      const fresh = cached && now >= cached.time && now - cached.time < 60_000;
      const args = ['node', router, 'resolve', e.stage, '--claude-step'];
      if (fresh) args.push(cached.route.cacheKey);
      const response = await $.process.run(args);
      if (active !== turn) return { deny: 'The AIPilot turn ended. Stop.' };
      if (response.exitCode !== 0) return { deny: 'AIPilot route unavailable. Check settings, login and Node 18+. Stop; do not retry under another model.' };
      let route = JSON.parse(response.stdout);
      if (route.context === 'cached step') {
        if (!fresh || route.cacheKey !== cached.route.cacheKey) return { deny: 'Invalid cached route. Stop.' };
        route = cached.route;
      } else {
        verified.delete(e.stage);
        if (route.model === 'claude/default' && !route.nativeModel) return { deny: 'Cannot resolve claude/default. Stop.' };
        if (route.context === 'native step' && route.cacheKey) verified.set(e.stage, { time: now, route });
      }
      if (route.context === 'document handoff') {
        active.route = undefined;
        $.ui.status(undefined);
        return { result: `Document handoff to ${route.model}. Follow agent-routing.md: router run ${e.stage} ${route.model}. Do not work on this stage here.` };
      }
      if (route.context !== 'native step' && route.context !== 'current host') return { deny: 'Unexpected AIPilot route. Stop.' };
      active.route = route.context === 'native step' ? route : undefined;
      const label = [e.stage, route.model || 'current host', route.thinking && `requested effort: ${route.thinking}`].filter(Boolean).join(' · ');
      $.ui.status(active.route ? label : undefined);
      return { result: `AIPilot same session: ${label}. Continue here within the approved scope. Do not call the CLI router for this stage.` };
    } catch {
      return { deny: 'AIPilot could not resolve this stage. Stop and report the error.' };
    } finally {
      active.pending = false;
    }
  }).catch(() => ({ deny: 'AIPilot stage lookup failed. Stop; do not retry with another route.' }));

  // The skill would spend a model turn only to call this tool, so the mod calls it directly.
  on('command.run', { command: settingsCommand }, async ($, e, next) => {
    if (!enabled) return next(e);
    const request = parseSettingsArgs(e.args);
    if (!request) return { text: settingsUsage };
    return openForm($, e, next, 'configure', async () => ({ projectDir: await $.session.cwd(), ...request }));
  }).catch(() => ({ text: 'AIPilot settings did not finish. Check /mcp, then run /aipilot-config again.' }));

  // Older versions had options after this command. They open the menu too.
  on('command.run', { command: habitsCommand }, async ($, e, next) =>
    enabled ? openForm($, e, next, 'habits', () => ({})) : next(e),
  ).catch(() => ({ text: 'AIPilot habits did not finish. Check /mcp, then run /aipilot-habits again.' }));

  on('turn.step', async function* ($, e, next) {
    if (!enabled || e.agentId) return yield* next(e);
    if (turn?.id !== e.turnId) {
      if (turn?.route) $.ui.status(undefined);
      turn = { id: e.turnId };
    }
    const route = turn.route;
    if (!route) return yield* next(e);
    const model = route.nativeModel || route.model.slice('claude/'.length);
    if (model === e.model && (!route.thinking || route.thinking === e.effort)) return yield* next(e);
    return yield* next({ ...e, model, ...(route.thinking ? { effort: route.thinking } : {}) });
  });

  on('turn.complete', ($, e, next) => {
    if (!e.agentId && turn?.id === e.turnId) {
      if (turn.route) $.ui.status(undefined);
      turn = undefined;
    }
    return next(e);
  });
}
