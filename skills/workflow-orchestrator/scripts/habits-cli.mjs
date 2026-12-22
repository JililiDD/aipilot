// Habit learning for Claude Code and Codex: the session hook, the background learner and the MCP tool.
import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { askCli } from './agent-cli.mjs';
import { configPaths, loadConfig, modeOf } from './agent-config.mjs';
import {
  describeState, learn, loadHabits, minimumNewMessages, modes, parseRecent, readHabits, sessionRoots, setDeleted, setMode,
} from './habits.mjs';

/** @typedef {'claude' | 'codex'} Host */
const script = fileURLToPath(import.meta.url);

/**
 * Uses the main model of the settings if it runs in Claude Code or Codex. Otherwise it uses the default of the host.
 * @param {Host} host
 */
function learningModel(host) {
  const config = loadConfig(configPaths());
  const [, agent, model] = modeOf(config) === 'manual' ? [] : /^(claude|codex)\/(.+)$/.exec(config.default?.model ?? '') ?? [];
  return agent ? { agent: /** @type {Host} */ (agent), model } : { agent: host, model: undefined };
}

/**
 * The learner outlives this process, so neither the hook nor the tool makes the user wait.
 * @param {Host} host
 * @param {'new' | 'auto' | string} range `auto` waits for enough new messages. A number or `all` selects the last messages.
 */
function startLearning(host, range) {
  const child = spawn(process.execPath, [script, 'learn', host, range], { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {}); // The next session tries again.
  child.unref();
}

/** @param {Host} host */
function startSession(host) {
  // A routed stage gets its habits with the handoff, and its prompts do not come from the user.
  if (process.env.AIPILOT_ROUTED_STAGE) return;
  const additionalContext = readHabits();
  if (additionalContext) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } }));
  if (loadHabits().mode === 'auto') startLearning(host, 'auto');
}

export const habitsTool = {
  name: 'habits',
  title: 'AIPilot habits',
  description: 'Show or manage the personal habits that AIPilot learned from the user. Call it only when the user asks for it.',
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['list', ...modes, 'learn', 'delete', 'restore'] },
      last: { type: 'string', description: 'For learn: the number of most recent messages, or all. Omit it to learn from new messages only.' },
      id: { type: 'string', description: 'Habit ID for delete and restore.' },
    },
    required: ['action'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
};

/** @param {{ action?: unknown; id?: unknown; last?: unknown } | undefined} args @param {Host} host */
export function manageHabits(args, host) {
  const { action, id, last } = args ?? {};
  const started = 'AIPilot is learning in the background. New sessions use the result. List the habits in a few minutes.';
  if (action === 'auto') {
    setMode(action);
    startLearning(host, 'new');
    return `Habit mode: auto. AIPilot learns from new messages by itself. ${started}`;
  }
  if (action === 'manual') {
    setMode(action);
    return 'Habit mode: manual. New sessions apply the saved habits. AIPilot learns only when you use learn.';
  }
  if (action === 'off') {
    setMode(action);
    return 'Habit mode: off. New sessions neither learn nor apply habits. Saved habits remain.';
  }
  if (action === 'learn') {
    if (loadHabits().mode === 'off') throw new Error('Habits are off. Choose auto or manual first.');
    const range = last === undefined ? 'new' : String(last);
    if (range !== 'new') parseRecent(range);
    startLearning(host, range);
    return started;
  }
  if (action === 'delete' || action === 'restore') {
    if (typeof id !== 'string') throw new Error('Pass the ID of the habit.');
    setDeleted(id, action === 'delete');
    return `${action === 'delete' ? 'Deleted' : 'Restored'} ${id}. New sessions use the change.`;
  }
  if (action !== 'list') throw new Error('Unknown habits action.');
  const store = loadHabits();
  /** @param {boolean} deleted */
  const list = deleted => store.habits.filter(habit => !!habit.deleted === deleted)
    .map(habit => `- ${habit.id} [${habit.category}] ${habit.rule}\n  Why: ${habit.reason}`).join('\n') || '- none';
  return `Habit mode: ${describeState(store)}\n\nActive:\n${list(false)}\n\nDeleted:\n${list(true)}`;
}

// A host can start this file through a symbolic link.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(script)) {
  const [, , command, host, range] = process.argv;
  if ((host !== 'claude' && host !== 'codex') || (command !== 'session-start' && command !== 'learn')) {
    throw new Error('Use habits-cli.mjs session-start|learn claude|codex.');
  }
  if (command === 'session-start') {
    startSession(host);
  } else {
    await learn(sessionRoots(), prompt => {
      const { agent, model } = learningModel(host);
      return askCli(agent, model, prompt);
    }, range === 'auto' ? { minimum: minimumNewMessages } : { recent: range === 'new' ? undefined : parseRecent(range) }).catch(() => {}); // The habits file keeps the error for the list.
  }
}
