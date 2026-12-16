// Codex exposes the active shell call ID, not its model. Only trust a turn containing that
// still-open call. The local rollout format is optional: missing evidence means keep the fork.
import { closeSync, fstatSync, openSync, readdirSync, readSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
/** @import { Assignment } from './config-core.mjs' */

// UUIDv7 identifies the creation day, even for a session resumed months later. Do not search history.
/** @param {string} thread */
function rollout(thread) {
  const home = process.env.CODEX_HOME || join(homedir(), '.codex');
  if (!isAbsolute(home) || thread[14] !== '7') return;
  const date = new Date(parseInt(thread.replaceAll('-', '').slice(0, 12), 16));
  const pad = (n) => String(n).padStart(2, '0');
  // The writer may have used a different timezone. Never guess between duplicate matches.
  const matches = [];
  for (const offset of [0, -1, 1]) {
    const day = new Date(date);
    day.setDate(day.getDate() + offset);
    const folder = join(home, 'sessions', String(day.getFullYear()), pad(day.getMonth() + 1), pad(day.getDate()));
    try {
      for (const file of readdirSync(folder, { withFileTypes: true })) {
        if (file.isFile() && file.name.startsWith('rollout-') && file.name.endsWith(`-${thread}.jsonl`)) {
          matches.push(join(folder, file.name));
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  if (matches.length === 1) return matches[0];
}

/**
 * @param {number} fd
 * @param {number} offset
 * @param {number} size
 */
function readRange(fd, offset, size) {
  const buffer = Buffer.alloc(size);
  if (readSync(fd, buffer, 0, size, offset) !== size) throw new Error('Incomplete Codex metadata.');
  return buffer.toString('utf8');
}

// Inspect bounded local records only. Never return, log, cache or relay transcript contents.
/**
 * @param {number} fd
 * @param {string} thread
 * @param {string} call
 * @param {Assignment} assignment
 */
function matchesTurn(fd, thread, call, assignment) {
  const { size } = fstatSync(fd);
  const header = JSON.parse(readRange(fd, 0, Math.min(size, 64 * 1024)).split('\n', 1)[0]);
  const meta = header.payload;
  if (header.type !== 'session_meta' || meta.id !== thread || (meta.session_id && meta.session_id !== thread) ||
      meta.source !== 'cli' || meta.thread_source !== 'user') return false;

  const offset = Math.max(0, size - 1024 * 1024);
  const lines = readRange(fd, offset, size - offset).trimEnd().split('\n');
  if (offset) lines.shift(); // An incomplete first record cannot establish a turn boundary.
  let found = false;
  let turn;
  for (const line of lines.reverse()) {
    const { type, payload, timestamp } = JSON.parse(line);
    if (type === 'response_item' && payload.call_id === call) {
      // An interrupted shell can leave both an unfinished record and inherited environment variables.
      const age = Date.now() - Date.parse(timestamp);
      if (!Number.isFinite(age) || age < -5000 || age > 300_000) return false;
      if (found || turn || payload.type !== 'function_call' || !['exec_command', 'shell_command', 'shell'].includes(payload.name)) return false;
      found = true;
    } else if (type === 'turn_context') {
      if (!found || turn || !payload.turn_id || payload.turn_id !== payload.root_turn_id ||
          `codex/${payload.model}` !== assignment.model || (assignment.thinking && payload.effort !== assignment.thinking) ||
          !isAbsolute(payload.cwd) || realpathSync(payload.cwd) !== realpathSync(process.cwd())) return false;
      turn = payload.turn_id;
    } else if (type === 'event_msg') {
      if (payload.type === 'task_started') return !!turn && turn === payload.turn_id;
      if (['task_complete', 'turn_aborted', 'model_reroute', 'error'].includes(payload.type)) return false;
      if (payload.type === 'thread_settings_applied') {
        const settings = payload.thread_settings;
        if (payload.thread_id !== thread || `codex/${settings.model}` !== assignment.model ||
            (assignment.thinking && settings.reasoning_effort !== assignment.thinking)) return false;
      }
    }
  }
  return false;
}

/**
 * @param {string} thread
 * @param {Assignment} assignment
 * @returns {boolean}
 */
export function matchesCodexTurn(thread, assignment) {
  const { CODEX_TOOL_CALL_ID: call, CODEX_SESSION_ID: session } = process.env;
  if (!call || (session && session !== thread)) return false;
  try {
    const path = rollout(thread);
    if (!path) return false;
    const fd = openSync(path, 'r');
    try {
      return matchesTurn(fd, thread, call, assignment);
    } finally {
      closeSync(fd);
    }
  } catch {
    return false;
  }
}
