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

/** Resolves the model at the first question, so that `learn` records an unavailable model. */
export function askModel({ modelRegistry }: ExtensionContext, getModel: () => Model): Ask {
  return async prompt => {
    const model = getModel();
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
      ctx.ui.notify(`AIPilot habits: ${state}. Nothing learned yet.`, 'info');
      return;
    }
    const picked = await ctx.ui.select(`AIPilot habits: ${state}`, labels);
    const habit = picked ? habits[labels.indexOf(picked)] : undefined;
    if (!habit) return;
    const action = habit.deleted ? 'Restore' : 'Delete';
    if (await ctx.ui.select(`${habit.rule}\n\nWhy: ${habit.reason}`, [action, 'Back']) === action) setDeleted(habit.id, !habit.deleted, path);
  }
}

const ranges = { 'New messages': undefined, 'Last 50 messages': '50', 'Last 100 messages': '100', 'Last 300 messages': '300', 'All messages': 'all' };

/** `learnNow` gets the number of most recent messages, or nothing for new messages only. */
export async function runHabitsCommand(ctx: ExtensionContext, args: string, learnNow: (recent?: number) => void, path = habitsPath()) {
  const [action, last, ...extra] = args.trim().split(/\s+/).filter(Boolean);
  if (!action) return reviewHabits(ctx, path);
  if (action === 'learn' && !extra.length) {
    if (loadHabits(path).mode === 'off') throw new Error('Habits are off. Use /aipilot-habits auto or manual first.');
    if (last) return learnNow(parseRecent(last));
    const range = await ctx.ui.select('Learn from which messages? You can also type /aipilot-habits learn 80.', Object.keys(ranges));
    if (range) learnNow(parseRecent(ranges[range as keyof typeof ranges]));
    return;
  }
  if (last || !modes.includes(action as Mode)) throw new Error('Use /aipilot-habits [auto|manual|off|learn [number|all]].');
  setMode(action as Mode, path);
  if (action === 'auto') return learnNow();
  ctx.ui.notify(action === 'manual'
    ? 'AIPilot habits: manual. Saved habits apply. Use /aipilot-habits learn to learn.'
    : 'AIPilot habits: off. Nothing is learned or applied. Saved habits remain.', 'info');
}
