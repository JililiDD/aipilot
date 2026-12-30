import { randomUUID } from 'node:crypto';
import { basename, dirname } from 'node:path';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import {
  categories, describeState, findExpired, habitsPath, listHabits, loadHabits, modes, parseRecent, saveSettings, sessionRoots,
  setDeleted, settingChoices, settingsOf, type Ask, type HabitStore, type Mode, type Settings,
} from '../../skills/workflow-orchestrator/scripts/habits.mjs';

type Model = NonNullable<ExtensionContext['model']>;
const learnTimeout = 180_000;

/** Pi keeps one folder per project under a shared root. A custom session directory has no such folders. */
export function piSessionRoots(sessionDir: string) {
  const roots = sessionRoots();
  // An unsaved session has no session directory.
  if (!sessionDir) return roots;
  return { ...roots, pi: basename(sessionDir).startsWith('--') ? dirname(sessionDir) : sessionDir };
}

export function askModel({ modelRegistry }: ExtensionContext, model: Model): Ask {
  return async prompt => {
    const reply = await modelRegistry.streamSimple(model, {
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }], timestamp: Date.now() }],
    }, {
      // Without reasoning, a model tends to report no change for a long list of messages.
      ...(model.reasoning ? { reasoning: 'low' as const } : {}),
      maxTokens: 16_384, signal: AbortSignal.timeout(learnTimeout), cacheRetention: 'none', sessionId: randomUUID(),
    }).result();
    const text = reply.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n');
    if (reply.stopReason !== 'stop' || !text) throw new Error(reply.errorMessage ?? `The model stopped early (${reply.stopReason}).`);
    return text;
  };
}

/** Lets the user delete or restore one habit at a time. Learning does not need this review. */
async function changeHabits(ctx: ExtensionContext, deleted: boolean, path: string) {
  const action = deleted ? 'Delete' : 'Restore';
  for (;;) {
    const habits = listHabits(loadHabits(path), !deleted);
    if (!habits.length) return;
    const labels = habits.map((habit, index) => `${index + 1}. [${habit.category}] ${habit.rule}`);
    const picked = await ctx.ui.select(`${action} a habit`, [...labels, 'Back']);
    const habit = picked ? habits[labels.indexOf(picked)] : undefined;
    if (!habit) return;
    if (await ctx.ui.select(`${habit.rule}\n\nWhy: ${habit.reason}`, [action, 'Back']) === action) setDeleted(habit.id, deleted, path);
  }
}

/** Pi shows a notice as plain text, so this is a list and not a table. */
function describeList(store: HabitStore) {
  const groups = categories.flatMap(category => {
    const habits = listHabits(store, false).filter(habit => habit.category === category);
    return habits.length ? [[`${category} (${habits.length})`,
      ...habits.map((habit, index) => `${index + 1}. ${habit.rule}\n   Why: ${habit.reason}`)].join('\n')] : [];
  });
  return [`AIPilot habits: ${describeState(store)}`, ...(groups.length ? groups : ['No habits yet.'])].join('\n\n');
}

type LearnNow = (recent?: number) => void;

async function chooseRange(ctx: ExtensionContext, learnedUntil: string | undefined, learnNow: LearnNow) {
  const custom = 'Another number…';
  const ranges = new Map<string, string | undefined>([
    ...(learnedUntil ? [[`New messages since last time (${learnedUntil.slice(0, 10)})`, undefined] as const] : []),
    ...['50', '100', '300'].map(count => [`Last ${count} messages`, count] as const),
    ['All messages', 'all'],
  ]);
  const range = await ctx.ui.select('Learn from which messages?', [...ranges.keys(), custom]);
  if (range === custom) {
    const count = await ctx.ui.input('Number of messages', '80');
    if (count === undefined) return false;
    learnNow(parseRecent(count.trim()));
    return true;
  }
  if (!range || !ranges.has(range)) return false;
  learnNow(parseRecent(ranges.get(range)));
  return true;
}

const modeLabels: Record<Mode, string> = {
  manual: 'Manual — learn only when asked',
  auto: 'Automatic — learn now and from future messages',
  off: 'Off — stop learning and applying habits',
};
const settingLabels: Record<keyof Settings, string> = {
  minimumNew: 'New messages before automatic learning', maxActive: 'Most habits in use', maxDeleted: 'Most deleted habits to keep',
};

/** Returns true when the new mode starts learning, which closes the menu. */
async function editSettings(ctx: ExtensionContext, path: string, learnNow: LearnNow) {
  for (;;) {
    const store = loadHabits(path);
    const settings = settingsOf(store);
    const names = Object.keys(settingLabels) as (keyof Settings)[];
    const rows = new Map(names.map(name => [`${settingLabels[name]}: ${settings[name]}`, name] as const));
    const modeRow = `Mode: ${store.mode}`;
    const picked = await ctx.ui.select('Habit settings', [modeRow, ...rows.keys(), 'Back']);
    if (picked === modeRow) {
      const labels = new Map(modes.map(mode => [modeLabels[mode] + (store.mode === mode ? ' (current)' : ''), mode] as const));
      const choice = await ctx.ui.select('Learning mode', [...labels.keys(), 'Back']);
      const mode = choice && labels.get(choice);
      if (!mode || mode === store.mode) continue;
      saveSettings(mode, undefined, path);
      if (mode === 'auto') {
        learnNow();
        return true;
      }
      continue;
    }
    const name = picked && rows.get(picked);
    if (!name) return false;
    const value = await ctx.ui.select(settingLabels[name], [...settingChoices[name].map(String), 'Back']);
    if (!value || value === 'Back') continue;
    const next = { ...settings, [name]: Number(value) };
    const expired = findExpired(store, next.maxDeleted).length;
    const remove = `Save and remove ${expired} deleted habits`;
    if (expired && await ctx.ui.select(`This removes the ${expired} oldest deleted habits. You cannot restore them.`, [remove, 'Back']) !== remove) continue;
    saveSettings(store.mode, next, path);
  }
}

/** `learnNow` gets the number of most recent messages, or nothing for new messages only. */
export async function openHabitsMenu(ctx: ExtensionContext, learnNow: LearnNow, path = habitsPath()) {
  const viewAll = 'View all habits and reasons';
  for (;;) {
    const store = loadHabits(path);
    const deletion = `Delete a habit (${listHabits(store, false).length})`;
    const restoration = `Restore a deleted habit (${listHabits(store, true).length})`;
    const selected = await ctx.ui.select(`AIPilot habits · ${describeState(store)}`,
      [viewAll, deletion, restoration, ...(store.mode === 'off' ? [] : ['Learn now']), 'Settings']);
    if (selected === viewAll) return ctx.ui.notify(describeList(store), 'info');
    if (selected === deletion || selected === restoration) {
      await changeHabits(ctx, selected === deletion, path);
    } else if (selected === 'Learn now' && store.mode !== 'off') {
      if (await chooseRange(ctx, store.learnedUntil, learnNow)) return;
    } else if (selected === 'Settings') {
      if (await editSettings(ctx, path, learnNow)) return;
    } else {
      return;
    }
  }
}
