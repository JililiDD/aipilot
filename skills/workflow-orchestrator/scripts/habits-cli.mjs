// Habit learning for Claude Code and Codex: the session hooks, the background learner and the MCP tool.
import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { askCli } from './agent-cli.mjs';
import { configPaths, loadConfig, modeOf } from './agent-config.mjs';
import { openHabitsMenu } from './habits-form.mjs';
import {
  describeDifference, describeSkipped, describeTables, habitsPath, isLearning, learn, loadHabits, parseRecent, readHabits,
  sessionRoots, settingsOf,
} from './habits.mjs';
/** @import { AskForm } from './habits-form.mjs' */

/** @typedef {'claude' | 'codex'} Host */
const script = fileURLToPath(import.meta.url);
/** The tool reports the result of a short run. A longer run goes on in the background. */
const longestWait = 45_000;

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
 * The learner outlives this process, so the hook does not make the user wait.
 * @param {Host} host
 * @param {'new' | 'auto' | string} range `auto` waits for enough new messages. A number or `all` selects the last messages.
 */
function startLearning(host, range) {
  const child = spawn(process.execPath, [script, 'learn', host, range], { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {}); // The next session tries again.
  child.unref();
  return child;
}

/** @param {Host} host @param {string} range */
async function learnNow(host, range) {
  if (isLearning()) return 'AIPilot is already learning. Open the habits menu again in a few minutes.';
  const before = loadHabits();
  const child = startLearning(host, range);
  const isDone = await new Promise(resolve => {
    const timer = setTimeout(resolve, longestWait, false);
    const finish = () => { clearTimeout(timer); resolve(true); };
    child.once('exit', finish).once('error', finish);
  });
  if (!isDone) return 'AIPilot is still learning in the background. View the habits in a few minutes.';
  const after = loadHabits();
  if (after.lastError) throw new Error(`Learning failed: ${after.lastError} The messages stay unread. Try again later.`);
  const skipped = describeSkipped(after);
  return [describeDifference(before, after), skipped && `Note: ${skipped}. Delete a habit or raise the limit in the settings.`,
    'New sessions use the current habits.'].filter(Boolean).join('\n');
}

/** @param {Host} host */
function startSession(host) {
  // A routed stage gets its habits with the handoff, and its prompts do not come from the user.
  if (process.env.AIPILOT_ROUTED_STAGE) return;
  const additionalContext = readHabits();
  let skipped;
  try {
    const store = loadHabits();
    if (store.mode !== 'off') skipped = describeSkipped(store);
    if (store.mode === 'auto') startLearning(host, 'auto');
  } catch {
    // The habits menu reports an unreadable file. A session must start without an error.
  }
  if (!additionalContext) return;
  console.log(JSON.stringify({
    ...(skipped ? { systemMessage: `AIPilot habits: ${skipped}. Open /aipilot-habits to delete a habit or raise the limit.` } : {}),
    hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext },
  }));
}

/**
 * Learns from any number of new messages, so that the next session can use the result.
 * @param {Host} host
 */
function endSession(host) {
  if (process.env.AIPILOT_ROUTED_STAGE) return;
  try {
    if (loadHabits().mode === 'auto') startLearning(host, 'new');
  } catch {
    // The habits menu reports an unreadable file.
  }
}

export const habitsTool = {
  name: 'habits',
  title: 'AIPilot habits',
  description: 'Open the AIPilot habits menu, where the user views, deletes, restores and learns personal habits and changes the habit settings. '
    + 'Call it only when the user asks for it, and never choose for the user.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
};

/**
 * @param {AskForm | undefined} ask Absent when the host cannot show forms.
 * @param {Host} host
 */
export async function manageHabits(ask, host) {
  if (ask) return openHabitsMenu(ask, range => learnNow(host, range), habitsPath());
  return `${describeTables(loadHabits(), { ids: true })}\n\nThis host cannot show the habits menu. To change habits or settings, use /aipilot-habits in an interactive session, or edit ${habitsPath()}.`;
}

// A host can start this file through a symbolic link.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(script)) {
  const [, , command, host, range] = process.argv;
  if ((host !== 'claude' && host !== 'codex') || !['session-start', 'session-end', 'learn'].includes(command)) {
    throw new Error('Use habits-cli.mjs session-start|session-end|learn claude|codex.');
  }
  if (command === 'session-start') {
    startSession(host);
  } else if (command === 'session-end') {
    endSession(host);
  } else {
    await learn(sessionRoots(), prompt => {
      const { agent, model } = learningModel(host);
      return askCli(agent, model, prompt);
    }, range === 'auto' ? { minimum: settingsOf(loadHabits()).minimumNew } : { recent: range === 'new' ? undefined : parseRecent(range) }).catch(() => {}); // The habits file keeps the error for the menu.
  }
}
