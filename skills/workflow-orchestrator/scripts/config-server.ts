// Local MCP server behind /aipilot-config on hosts without a plugin UI. The user chooses every value in the
// host's form; the model only opens it and passes the working directory. Only JSON-RPC goes to stdout.
import { statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { createInterface } from 'node:readline';
import { configPaths, loadConfig, readConfig, saveConfig, status, type Config } from './agent-config.ts';
import { discover } from './agent-cli.ts';
import {
  applyChoices, basicsForm, effectiveMode, parseBasics, parseStages, parseThinking, selectedModels,
  stagesForm, thinkingForm, type Basics, type CatalogEntry, type Form,
} from './config-form.ts';

type Message = { jsonrpc?: string; id?: number | string; method?: string; params?: any; result?: any; error?: any };
type Answer = { action: 'accept' | 'decline' | 'cancel'; content?: unknown };

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const maxAttempts = 3;
let elicitation: { form?: unknown; url?: unknown } | undefined;
let sequence = 0;
const pending = new Map<string, (message: Message) => void>();

const send = (message: Message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
const text = (value: string, isError = false) => ({ content: [{ type: 'text', text: value }], ...(isError ? { isError } : {}) });

function request(method: string, params: unknown) {
  const id = `aipilot-${++sequence}`;
  return new Promise<Message>(resolve => {
    pending.set(id, resolve);
    send({ id, method, params });
  });
}

// A client that names only `url` cannot show forms. An empty object predates form and url modes.
function canShowForms() {
  if (!elicitation) return false;
  return elicitation.form !== undefined || elicitation.url === undefined;
}

async function ask(form: Form): Promise<Answer> {
  const params = { ...(elicitation?.form !== undefined ? { mode: 'form' } : {}), ...form };
  const reply = await request('elicitation/create', params);
  const action = reply.result?.action;
  return action === 'accept' || action === 'decline' ? reply.result : { action: 'cancel' };
}

// The server starts in the plugin directory, so the model supplies the project directory. Unverified paths fall back to global.
function project(dir: unknown) {
  if (typeof dir !== 'string' || !isAbsolute(dir)) return undefined;
  try {
    return statSync(dir).isDirectory() ? dir : undefined;
  } catch {
    return undefined;
  }
}

async function edit(dir?: string) {
  if (!canShowForms()) {
    return text('This host cannot show AIPilot settings forms. Use /aipilot-config in Claude Code or Pi, or the router commands in agent-routing.md.', true);
  }
  const paths = configPaths(dir);
  const global = readConfig(paths.global);
  const local = paths.project ? readConfig(paths.project) : undefined;
  const catalog: CatalogEntry[] = await discover();
  const cancelled = text('AIPilot settings unchanged.');

  let basics: Basics | undefined;
  let error: string | undefined;
  for (let attempt = 0; attempt < maxAttempts && !basics; attempt++) {
    const answer = await ask(basicsForm({ project: dir, global, local, catalog, error }));
    if (answer.action !== 'accept') return cancelled;
    ({ basics, error } = parseBasics(answer.content, { project: dir, catalog }) as { basics?: Basics; error?: string });
  }
  if (!basics) return text(`AIPilot settings unchanged: ${error}`, true);

  const target = basics.scope === 'global' ? paths.global : paths.project!;
  const draft: Config = basics.scope === 'global' ? global : local ?? {};
  let stages = {};
  if (effectiveMode(basics, global) === 'advanced') {
    const answer = await ask(stagesForm(draft, catalog, basics.scope === 'project' ? global : {}));
    if (answer.action !== 'accept') return cancelled;
    const parsed = parseStages(answer.content, catalog);
    if (parsed.error) return text(`AIPilot settings unchanged: ${parsed.error}`, true);
    stages = parsed.choices!;
  }

  const selected = selectedModels(basics.main, stages);
  let thinking = {};
  const levels = thinkingForm(selected, catalog);
  if (levels) {
    const answer = await ask(levels);
    if (answer.action !== 'accept') return cancelled;
    const parsed = parseThinking(answer.content, selected, catalog);
    if (parsed.error) return text(`AIPilot settings unchanged: ${parsed.error}`, true);
    thinking = parsed.thinking!;
  }

  saveConfig(target, applyChoices(draft, { basics, stages, thinking }));
  const scope = basics.scope === 'global' ? 'global' : 'project';
  return text(`Saved ${scope} AIPilot settings.\n${status(loadConfig(paths))}`);
}

function shortcut(action: 'simple' | 'advanced', dir: string | undefined, scope: unknown) {
  const global = scope === 'global';
  if (!global && !dir) return text('Pass the absolute project directory, or set scope to global.', true);
  const paths = configPaths(global ? undefined : dir);
  const target = global ? paths.global : paths.project!;
  const draft = readConfig(target);
  draft.mode = action;
  saveConfig(target, draft);
  return text(`Saved ${global ? 'global' : 'project'} AIPilot settings.\n${status(loadConfig(configPaths(dir)))}`);
}

async function call(name: string, args: any) {
  if (name !== 'configure') return text(`Unknown tool: ${name}`, true);
  const dir = project(args?.projectDir);
  const action = args?.action ?? 'edit';
  if (action === 'status') {
    const note = dir ? '' : '\nNo project directory was verified, so this shows global settings.';
    return text(status(loadConfig(configPaths(dir))) + note);
  }
  if (action === 'simple' || action === 'advanced') return shortcut(action, dir, args?.scope);
  if (action === 'edit') return edit(dir);
  return text(`Unknown action: ${action}`, true);
}

const tool = {
  name: 'configure',
  title: 'AIPilot settings',
  description: 'Open the AIPilot settings form, where the user chooses the main agent and the model for each stage. '
    + 'Call it only when the user asks to configure AIPilot, and never choose settings for the user. '
    + 'Pass projectDir as the absolute path of the current working directory.',
  inputSchema: {
    type: 'object',
    properties: {
      projectDir: { type: 'string', description: 'Absolute path of the current working directory' },
      action: { type: 'string', enum: ['edit', 'status', 'simple', 'advanced'], description: 'edit opens the form. The others are the shortcuts that the user typed.' },
      scope: { type: 'string', enum: ['project', 'global'], description: 'Only for simple and advanced. Defaults to project.' },
    },
    required: ['projectDir'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
};

async function handle(message: Message) {
  if (message.id !== undefined && !message.method) {
    const resolve = pending.get(String(message.id));
    pending.delete(String(message.id));
    return resolve?.(message);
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
    if (message.method === 'tools/list') return send({ id: message.id, result: { tools: [tool] } });
    if (message.method === 'tools/call') {
      return send({ id: message.id, result: await call(message.params?.name, message.params?.arguments) });
    }
    send({ id: message.id, error: { code: -32601, message: `Method not found: ${message.method}` } });
  } catch (error) {
    send({ id: message.id, result: text(error instanceof Error ? error.message : String(error), true) });
  }
}

createInterface({ input: process.stdin }).on('line', line => {
  let message: Message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  void handle(message);
});
