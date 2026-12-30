// Local MCP server for settings, habits, judges and Codex stages. Only JSON-RPC goes to stdout.
import { statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { createInterface } from 'node:readline';
import { configPaths, isMode, loadConfig, modes, readConfig, saveConfig, status } from './agent-config.mjs';
/** @import { Config, Mode } from './agent-config.mjs' */
import { discover, judgeTimeout } from './agent-cli.mjs';
import { readCatalog, writeCatalog } from './catalog-cache.mjs';
import { habitsTool, manageHabits } from './habits-cli.mjs';
import { judgeTool, runJudge } from './judge.mjs';
import { codexStages, codexStageTool } from './codex-stage.mjs';

const outerHost = !process.env.AIPILOT_ROUTED_STAGE;
const host = process.argv[2] === '--codex' ? 'codex' : 'claude';
const codex = host === 'codex' && outerHost ? codexStages() : undefined;
const stageCalls = new Map();
const judgeCalls = new Map();
/** @import { Form } from './config-form.mjs' */
import { applyChoices, basicsForm, collectThinkingModels, effectiveMode, findUnavailableChoice, parseBasics, parseStages, parseThinking, stagesForm, thinkingForm } from './config-form.mjs';

/** @typedef {{ jsonrpc?: string; id?: number | string; method?: string; params?: any; result?: any; error?: any }} Message */
/** @typedef {{ action: 'accept' | 'decline' | 'cancel'; content?: unknown }} Answer */

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const maxAttempts = 3;
/** @type {{ form?: unknown; url?: unknown } | undefined} */
let elicitation;
let sequence = 0;
const pending = new Map();

const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
const text = (value, isError = false) => ({ content: [{ type: 'text', text: value }], ...(isError ? { isError } : {}) });

/**
 * @param {string} method
 * @param {unknown} params
 */
function request(method, params) {
  const id = `aipilot-${++sequence}`;
  return new Promise(resolve => {
    pending.set(id, resolve);
    send({ id, method, params });
  });
}

// Print mode of Claude Code offers forms, but cancels each one. A client that names only `url` cannot show forms. An empty object predates form and url modes.
function canShowForms() {
  if (!elicitation || process.env.CLAUDE_CODE_ENTRYPOINT === 'sdk-cli') return false;
  return elicitation.form !== undefined || elicitation.url === undefined;
}

/**
 * @param {Form} form
 * @returns {Promise<Answer>}
 */
async function ask(form) {
  const params = { ...(elicitation?.form !== undefined ? { mode: 'form' } : {}), ...form };
  const reply = await request('elicitation/create', params);
  const action = reply.result?.action;
  return action === 'accept' || action === 'decline' ? reply.result : { action: 'cancel' };
}

// The server starts in the plugin directory, so the caller supplies the project directory. Unverified paths fall back to global.
/** @param {unknown} dir */
function project(dir) {
  if (typeof dir !== 'string' || !isAbsolute(dir)) return undefined;
  try {
    return statSync(dir).isDirectory() ? dir : undefined;
  } catch {
    return undefined;
  }
}

/**
 * @param {string | undefined} dir
 * @param {unknown} progressToken
 */
async function edit(dir, progressToken) {
  if (!canShowForms()) {
    return text('This host cannot show AIPilot settings forms. Use /aipilot-config in Claude Code or Pi, or the router commands in agent-routing.md.', true);
  }
  const paths = configPaths(dir);
  const global = readConfig(paths.global);
  const local = paths.project ? readConfig(paths.project) : undefined;
  // An empty catalog may predate a sign-in, so the form waits for discovery instead.
  const cachedCatalog = readCatalog();
  const hasCachedModels = !!cachedCatalog?.length;
  if (!hasCachedModels && (typeof progressToken === 'string' || typeof progressToken === 'number')) {
    send({ method: 'notifications/progress', params: {
      progressToken, progress: 0, message: 'Checking signed-in CLIs for available models…',
    } });
  }
  const refresh = discover().then(models => {
    try {
      writeCatalog(models);
    } catch {
      // A cache that cannot be written only makes the next form wait for discovery.
    }
    return models;
  });
  // Each page parses its answer against the catalog it showed. The save checks the fresh one.
  let latestCatalog = hasCachedModels ? cachedCatalog : await refresh;
  void refresh.then(models => { latestCatalog = models; });
  const cancelled = text('AIPilot settings unchanged.');

  let basics;
  let error;
  for (let attempt = 0; attempt < maxAttempts && !basics; attempt++) {
    const catalog = latestCatalog;
    const answer = await ask(basicsForm({ project: dir, global, local, catalog, error, codex: !!codex }));
    if (answer.action !== 'accept') return cancelled;
    ({ basics, error } = parseBasics(answer.content, { project: dir, catalog, codex: !!codex }));
  }
  if (!basics) return text(`AIPilot settings unchanged: ${error}`, true);

  const scope = basics.scope;
  const target = scope === 'global' ? paths.global : paths.project;
  const draft = scope === 'global' ? global : local ?? {};
  /** @param {Config} next */
  const save = next => {
    saveConfig(target, next);
    return text(`Saved ${scope} AIPilot settings.\n${status(loadConfig(paths))}`);
  };
  const mode = effectiveMode(basics, global);
  if (mode === 'manual') return save({ ...draft, mode: basics.mode });

  let stages = {};
  if (mode === 'advanced') {
    const catalog = latestCatalog;
    const answer = await ask(stagesForm(draft, catalog, basics.scope === 'project' ? global : {}));
    if (answer.action !== 'accept') return cancelled;
    const parsed = parseStages(answer.content, catalog);
    if (parsed.error) return text(`AIPilot settings unchanged: ${parsed.error}`, true);
    stages = parsed.choices;
  }

  const modelsByRole = collectThinkingModels(draft, basics.main, stages);
  let thinking = {};
  const catalog = latestCatalog;
  const levels = thinkingForm(modelsByRole, catalog, draft);
  if (levels) {
    const answer = await ask(levels);
    if (answer.action !== 'accept') return cancelled;
    const parsed = parseThinking(answer.content, modelsByRole, catalog, draft);
    if (parsed.error) return text(`AIPilot settings unchanged: ${parsed.error}`, true);
    thinking = parsed.thinking;
  }

  const nextConfig = applyChoices(draft, { basics, stages, thinking });
  const unavailableChoice = findUnavailableChoice(draft, nextConfig, await refresh);
  if (unavailableChoice) {
    return text(`AIPilot settings unchanged: ${unavailableChoice} is no longer available. Open the settings again.`, true);
  }
  return save(nextConfig);
}

/**
 * @param {Mode} action
 * @param {string | undefined} dir
 * @param {unknown} scope
 */
function shortcut(action, dir, scope) {
  const global = scope === 'global';
  if (!global && !dir) return text('Pass the absolute project directory, or set scope to global.', true);
  const paths = configPaths(global ? undefined : dir);
  const target = global ? paths.global : paths.project;
  const draft = readConfig(target);
  draft.mode = action;
  saveConfig(target, draft);
  return text(`Saved ${global ? 'global' : 'project'} AIPilot settings.\n${status(loadConfig(configPaths(dir)))}`);
}

/**
 * @param {string} name
 * @param {any} args
 * @param {unknown} progressToken
 */
async function call(name, args, progressToken) {
  if (outerHost && name === 'habits') return text(await manageHabits(canShowForms() ? ask : undefined, host));
  if (name !== 'configure') return text(`Unknown tool: ${name}`, true);
  const dir = project(args?.projectDir);
  const action = args?.action ?? 'edit';
  if (action === 'status') {
    const note = dir ? '' : '\nNo project directory was verified, so this shows global settings.';
    return text(status(loadConfig(configPaths(dir))) + note);
  }
  if (isMode(action)) return shortcut(action, dir, args?.scope);
  if (action === 'edit') return edit(dir, progressToken);
  return text(`Unknown action: ${action}`, true);
}

const tool = {
  name: 'configure',
  title: 'AIPilot settings',
  description: 'Open the AIPilot settings form, where the user chooses a model routing mode and any model assignments. '
    + 'Call it only when the user asks to configure AIPilot, and never choose settings for the user. '
    + 'Pass projectDir as the absolute path of the current working directory.',
  inputSchema: {
    type: 'object',
    properties: {
      projectDir: { type: 'string', description: 'Absolute path of the current working directory' },
      action: { type: 'string', enum: ['edit', 'status', ...modes], description: 'edit opens the form. The others are the shortcuts that the user typed.' },
      scope: { type: 'string', enum: ['project', 'global'], description: 'Scope for a mode shortcut. Defaults to project.' },
    },
    required: ['projectDir'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
};

const tools = [tool, ...(outerHost ? [habitsTool, judgeTool] : []), ...(codex ? [codexStageTool] : [])];

/** @param {number | string} id @param {any} params */
async function judge(id, params) {
  const controller = new AbortController();
  judgeCalls.set(id, controller);
  const deadline = setTimeout(() => controller.abort(), judgeTimeout);
  const progressToken = params._meta?.progressToken;
  let heartbeat;
  if (typeof progressToken === 'number' || typeof progressToken === 'string') {
    let progress = 0;
    const notify = () => send({ method: 'notifications/progress', params: {
      progressToken, progress: progress++, message: 'Waiting for the independent AIPilot judge…',
    } });
    notify();
    heartbeat = setInterval(notify, 30_000);
  }
  try {
    const report = await runJudge(params.arguments, project(params.arguments?.projectDir), controller.signal);
    controller.signal.throwIfAborted();
    return text(report);
  } catch (error) {
    const reason = controller.signal.aborted ? 'Judge cancelled or timed out.' : error instanceof Error ? error.message : 'Judge failed.';
    return text(`${reason} Stop. Do not substitute another model or self-review.`, true);
  } finally {
    clearTimeout(deadline);
    clearInterval(heartbeat);
    judgeCalls.delete(id);
  }
}

/** @param {Message} message */
async function handle(message) {
  if (message.id !== undefined && !message.method) {
    const resolve = pending.get(String(message.id));
    pending.delete(String(message.id));
    return resolve?.(message);
  }
  if (message.method === 'notifications/cancelled') {
    judgeCalls.get(message.params?.requestId)?.abort();
    const callId = stageCalls.get(message.params?.requestId);
    if (callId) codex?.cancel(callId);
    return;
  }
  if (message.id === undefined) return;
  try {
    if (message.method === 'initialize') {
      elicitation = message.params?.capabilities?.elicitation;
      const requested = message.params?.protocolVersion;
      return send({ id: message.id, result: {
        protocolVersion: versions.includes(requested) ? requested : versions[1],
        capabilities: { tools: {} },
        serverInfo: { name: 'aipilot', title: 'AIPilot', version: '1' },
      } });
    }
    if (message.method === 'ping') return send({ id: message.id, result: {} });
    if (message.method === 'tools/list') return send({ id: message.id, result: { tools } });
    if (message.method === 'tools/call') {
      const params = message.params;
      if (outerHost && params?.name === 'judge') return send({ id: message.id, result: await judge(message.id, params) });
      if (codex && params?.name === 'stage') {
        stageCalls.set(message.id, params._meta?.callId);
        try {
          const result = await codex.enter(params.arguments, params._meta);
          return send({ id: message.id, result: text(result) });
        } catch {
          return send({ id: message.id, result: text('Codex stage verification or switch failed. Stop. Check the active model, queue and settings. Do not retry or fork automatically.', true) });
        } finally {
          stageCalls.delete(message.id);
        }
      }
      return send({ id: message.id, result: await call(params?.name, params?.arguments, params?._meta?.progressToken) });
    }
    send({ id: message.id, error: { code: -32601, message: `Method not found: ${message.method}` } });
  } catch (error) {
    send({ id: message.id, result: text(error instanceof Error ? error.message : String(error), true) });
  }
}

createInterface({ input: process.stdin }).on('close', () => {
  for (const controller of judgeCalls.values()) controller.abort();
  codex?.close();
}).on('line', line => {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  void handle(message);
});
