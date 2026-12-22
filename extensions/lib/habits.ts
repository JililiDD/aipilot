import { randomUUID } from 'node:crypto';
import { basename, dirname } from 'node:path';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import {
  describeState, habitsPath, loadHabits, modes, parseRecent, sessionRoots, setDeleted, setMode, type Ask, type Mode,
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

export const habitActions = [...modes, 'learn'] as const;

/** Lets the user delete or restore one habit at a time. Learning does not need this review. */
async function reviewHabits(ctx: ExtensionContext, path: string) {
  for (;;) {
    const store = loadHabits(path);
    const habits = [...store.habits].sort((a, b) => Number(!!a.deleted) - Number(!!b.deleted));
    const labels = habits.map((habit, index) => `${index + 1}. ${habit.deleted ? '(deleted) ' : ''}[${habit.category}] ${habit.rule}`);
    const state = describeState(store);
    if (!habits.length) {
      const next = store.mode === 'off' ? 'Change mode to enable learning.' : 'Use Learn now to get started.';
      await ctx.ui.select(`Learned habits · No habits yet. ${next}`, ['Back']);
      return;
    }
    const picked = await ctx.ui.select(`Learned habits · ${state}`, [...labels, 'Back']);
    const habit = picked ? habits[labels.indexOf(picked)] : undefined;
    if (!habit) return;
    const action = habit.deleted ? 'Restore' : 'Delete';
    if (await ctx.ui.select(`${habit.rule}\n\nWhy: ${habit.reason}`, [action, 'Back']) === action) setDeleted(habit.id, !habit.deleted, path);
  }
}

type LearnNow = (recent?: number) => void;

async function chooseRange(ctx: ExtensionContext, learnedUntil: string | undefined, learnNow: LearnNow) {
  const ranges = new Map<string, string | undefined>([
    ...(learnedUntil ? [[`New messages since last time (${learnedUntil.slice(0, 10)})`, undefined] as const] : []),
    ...['50', '100', '300'].map(count => [`Last ${count} messages`, count] as const),
    ['All messages', 'all'],
  ]);
  const range = await ctx.ui.select('Learn from which messages? You can also type a number: /aipilot-habits learn 80', [...ranges.keys()]);
  if (!range || !ranges.has(range)) return false;
  learnNow(parseRecent(ranges.get(range)));
  return true;
}

function changeMode(ctx: ExtensionContext, mode: Mode, path: string, learnNow: LearnNow) {
  setMode(mode, path);
  if (mode === 'auto') return learnNow();
  ctx.ui.notify(mode === 'manual'
    ? 'AIPilot habits: manual. Saved habits apply. Use Learn now to learn.'
    : 'AIPilot habits: off. Nothing is learned or applied. Saved habits remain.', 'info');
}

const modeLabels: Record<Mode, string> = {
  manual: 'Manual — learn only when asked',
  auto: 'Automatic — learn now and from future messages',
  off: 'Off — stop learning and applying habits',
};

async function habitsMenu(ctx: ExtensionContext, path: string, learnNow: LearnNow) {
  for (;;) {
    const store = loadHabits(path);
    const learned = `Learned habits (${store.habits.filter(habit => !habit.deleted).length})`;
    const choices = store.mode === 'off' ? ['Change mode', learned] : ['Learn now', 'Change mode', learned];
    const selected = await ctx.ui.select(`AIPilot habits · ${describeState(store)}`, choices);
    if (selected === 'Learn now' && store.mode !== 'off') {
      if (await chooseRange(ctx, store.learnedUntil, learnNow)) return;
    } else if (selected === 'Change mode') {
      const labels = new Map(modes.map(mode => [modeLabels[mode] + (store.mode === mode ? ' (current)' : ''), mode] as const));
      const choice = await ctx.ui.select('Learning mode', [...labels.keys(), 'Back']);
      const mode = choice && labels.get(choice);
      if (mode && mode !== store.mode) {
        changeMode(ctx, mode, path, learnNow);
        if (mode === 'auto') return;
      }
    } else if (selected === learned) {
      await reviewHabits(ctx, path);
    } else {
      return;
    }
  }
}

/** `learnNow` gets the number of most recent messages, or nothing for new messages only. */
export async function runHabitsCommand(ctx: ExtensionContext, args: string, learnNow: LearnNow, path = habitsPath()) {
  const [action, last, ...extra] = args.trim().split(/\s+/).filter(Boolean);
  if (!action) return habitsMenu(ctx, path, learnNow);
  if (action === 'learn' && !extra.length) {
    const { mode, learnedUntil } = loadHabits(path);
    if (mode === 'off') throw new Error('Habits are off. Use /aipilot-habits auto or manual first.');
    if (last) return learnNow(parseRecent(last));
    await chooseRange(ctx, learnedUntil, learnNow);
    return;
  }
  if (last || !modes.includes(action as Mode)) throw new Error('Use /aipilot-habits [auto|manual|off|learn [number|all]].');
  changeMode(ctx, action as Mode, path, learnNow);
}
