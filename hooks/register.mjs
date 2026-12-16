// Claude Code runs this file in its mod runtime, not Node. Only the bundled router reads configuration.
const stages = ['workflow-orchestrator', 'product-spec-builder', 'design-spec-builder', 'dev-plan-builder', 'dev-builder', 'release-builder'];

export function register(on) {
  // Never persist a model override in the user's settings or carry it to an unrelated prompt.
  let turn;
  let enabled = false;
  on('session.start', async ($, e, next) => {
    turn = undefined;
    enabled = !await $.env.get('AIPILOT_ROUTED_STAGE');
    if (enabled) {
      await $.tool.register({
        name: 'stage',
        description: 'Enter one authorized AIPilot main stage. Call alone before work, including when continuing a stage in a new turn. Never for reviews or arbitration.',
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
      const router = `${$.plugin.root}/skills/workflow-orchestrator/scripts/aipilot-config.ts`;
      const response = await $.process.run(['node', router, 'resolve', e.stage, '--claude-step']);
      if (active !== turn) return { deny: 'The AIPilot turn ended. Stop.' };
      if (response.exitCode !== 0) return { deny: 'AIPilot route unavailable. Check settings, login and Node 22.18+. Stop; do not retry under another model.' };
      const route = JSON.parse(response.stdout);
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

  on('turn.step', async function* ($, e, next) {
    if (!enabled || e.agentId) return yield* next(e);
    if (turn?.id !== e.turnId) {
      if (turn?.route) $.ui.status(undefined);
      turn = { id: e.turnId };
    }
    const route = turn.route;
    if (!route) return yield* next(e);
    const model = route.model.slice('claude/'.length);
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
