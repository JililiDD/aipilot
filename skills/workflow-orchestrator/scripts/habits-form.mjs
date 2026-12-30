// The habits menu for hosts that can show a structured form. The caller owns the form transport and the learner.
import { choice, form, readAnswers } from './config-form.mjs';
import {
  countNew, describeState, describeTables, findExpired, listHabits, loadHabits, modes, parseRecent, saveSettings, sessionRoots,
  settingChoices, settingsOf, setDeleted,
} from './habits.mjs';
/** @import { Form } from './config-form.mjs' */
/** @import { Habit, HabitStore, Mode, Settings } from './habits.mjs' */

/** @typedef {(form: Form) => Promise<{ action: 'accept' | 'decline' | 'cancel'; content?: unknown }>} AskForm */

// A habit ID has no underscore, so this value never names a habit.
const BACK = '_back';
const maxLabel = 110;
/** @type {Record<Mode, string>} */
const modeLabels = {
  auto: 'Automatic: learn now and from future messages',
  manual: 'Manual: learn only when asked',
  off: 'Off: stop learning and applying habits',
};

/**
 * Shows one question. A closed form counts as no answer.
 * @param {AskForm} ask
 * @param {string} message
 * @param {string} title
 * @param {[string, string][]} options
 * @param {string} fallback
 */
async function askOne(ask, message, title, options, fallback) {
  const answer = await ask(form(message, [['choice', choice(title, options, fallback)]]));
  const value = answer.action === 'accept' ? readAnswers(answer.content).choice : undefined;
  return options.some(([known]) => known === value) ? value : undefined;
}

/** @param {Habit} habit */
function label({ category, rule }) {
  const text = `[${category}] ${rule}`;
  return text.length > maxLabel ? `${text.slice(0, maxLabel - 1)}…` : text;
}

/**
 * Deletes or restores one habit after another, until the user goes back.
 * @param {AskForm} ask @param {boolean} deleted The new state. @param {string} path
 * @returns {Promise<string[]>} What changed.
 */
async function changeHabits(ask, deleted, path) {
  const [verb, done] = deleted ? ['Delete', 'Deleted'] : ['Restore', 'Restored'];
  const changes = [];
  for (;;) {
    const habits = listHabits(loadHabits(path), !deleted);
    if (!habits.length) return changes;
    const id = await askOne(ask, [`${verb} a habit.`, ...changes.slice(-1)].join('\n'), 'Habit',
      [[BACK, 'Back'], ...habits.map(habit => /** @type {[string, string]} */ ([habit.id, label(habit)]))], BACK);
    const habit = habits.find(candidate => candidate.id === id);
    if (!habit) return changes;
    const answer = await askOne(ask, `[${habit.category}] ${habit.rule}\n\nWhy: ${habit.reason}`, `${verb} this habit?`,
      [[BACK, 'No, go back'], ['yes', verb]], BACK);
    if (answer !== 'yes') continue;
    try {
      setDeleted(habit.id, deleted, path);
      changes.push(`${done}: ${habit.rule}`);
    } catch (error) {
      return [...changes, error instanceof Error ? error.message : String(error)];
    }
  }
}

/**
 * @param {AskForm} ask @param {HabitStore} store
 * @returns {Promise<string | undefined>} `new`, `all` or a number of messages.
 */
async function askRange(ask, store) {
  const news = store.learnedUntil
    ? `New messages since last time (${await countNew(sessionRoots(), store)} new, last: ${store.learnedUntil.slice(0, 10)})` : 'New messages: all, because nothing was learned yet';
  const range = await askOne(ask, 'Learn from which messages?', 'Messages', [
    ['new', news], ...['50', '100', '300'].map(count => /** @type {[string, string]} */ ([count, `Last ${count} messages`])),
    ['all', 'All messages'], ['custom', 'Another number…'], [BACK, 'Back'],
  ], 'new');
  if (range !== 'custom') return range === BACK ? undefined : range;
  let error = '';
  for (;;) {
    const answer = await ask(form([error && `⚠ ${error}`, 'Learn from your last messages.'].filter(Boolean).join('\n'),
      [['count', { type: 'string', title: 'Number of messages, such as 80' }]]));
    if (answer.action !== 'accept') return undefined;
    const count = readAnswers(answer.content).count?.trim() ?? '';
    try {
      parseRecent(count);
      return count;
    } catch (problem) {
      error = problem instanceof Error ? problem.message : String(problem);
    }
  }
}

/**
 * @param {AskForm} ask @param {HabitStore} store @param {string} path
 * @returns {Promise<Mode | undefined>} The saved mode.
 */
async function editSettings(ask, store, path) {
  const current = settingsOf(store);
  /** @param {keyof Settings} name @param {string} title @returns {[string, ReturnType<typeof choice>]} */
  const field = (name, title) => {
    // A value that a person wrote into the file stays selectable.
    const values = [...new Set([...settingChoices[name], current[name]])].sort((a, b) => a - b).map(String);
    return [name, choice(title, values.map(value => [value, value]), String(current[name]))];
  };
  const answer = await ask(form('Habit settings. They apply to all projects.', [
    ['mode', choice('Mode', modes.map(mode => [mode, modeLabels[mode]]), store.mode)],
    field('minimumNew', 'Automatic learning: number of new messages to wait for'),
    field('maxActive', 'Most habits in use'),
    field('maxDeleted', 'Most deleted habits to keep'),
  ]));
  if (answer.action !== 'accept') return undefined;
  const values = readAnswers(answer.content);
  const mode = modes.find(known => known === values.mode);
  const settings = { minimumNew: Number(values.minimumNew), maxActive: Number(values.maxActive), maxDeleted: Number(values.maxDeleted) };
  if (!mode || Object.values(settings).some(value => !Number.isInteger(value) || value < 1)) throw new Error('Choose a value for every setting.');
  const expired = findExpired(store, settings.maxDeleted).length;
  if (expired && await askOne(ask, `This removes the ${expired} oldest deleted habits. You cannot restore them.`, 'Save these settings?',
    [[BACK, 'No, change nothing'], ['yes', 'Save and remove them']], BACK) !== 'yes') return undefined;
  saveSettings(mode, settings, path);
  return mode;
}

/**
 * @param {AskForm} ask
 * @param {(range: string) => Promise<string>} learnNow
 * @param {string} path
 * @returns {Promise<string>} The text for the conversation.
 */
export async function openHabitsMenu(ask, learnNow, path) {
  /** @type {string[]} */
  const changes = [];
  const finish = text => [...changes, text].filter(Boolean).join('\n');
  for (;;) {
    const store = loadHabits(path);
    const action = await askOne(ask, [`AIPilot habits · ${describeState(store)}`, ...changes.slice(-1)].join('\n'), 'Action', [
      ['view', 'View all habits and reasons'],
      ['delete', `Delete a habit (${listHabits(store, false).length})`],
      ['restore', `Restore a deleted habit (${listHabits(store, true).length})`],
      ...(store.mode === 'off' ? [] : [/** @type {[string, string]} */ (['learn', 'Learn now'])]),
      ['settings', 'Settings: mode, automatic learning and limits'],
    ], 'view');
    if (action === 'view') return [...changes, describeTables(store)].join('\n\n');
    if (action === 'delete' || action === 'restore') {
      changes.push(...await changeHabits(ask, action === 'delete', path));
    } else if (action === 'learn') {
      const range = await askRange(ask, store);
      if (range) return finish(await learnNow(range));
    } else if (action === 'settings') {
      const mode = await editSettings(ask, store, path);
      if (!mode) continue;
      changes.push(`Saved the habit settings. Mode: ${mode}.`);
      if (mode === 'auto' && store.mode !== 'auto') return finish(await learnNow('new'));
    } else {
      return changes.length ? finish('New sessions use the changes.') : 'AIPilot habits unchanged.';
    }
  }
}
