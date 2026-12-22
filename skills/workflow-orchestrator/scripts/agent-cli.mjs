import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
/** @import { Assignment, Role, Stage } from './agent-config.mjs' */
import { judges, levels, stages } from './agent-config.mjs';
import { matchesCodexTurn } from './codex-turn.mjs';
import { readHabits, readJudgeHabits } from './habits.mjs';
import { reviewDiff } from './review-diff.mjs';

export const judgeTimeout = 1_800_000;
export const maxHandoff = 64_000;

export const agents = /** @type {const} */ (['claude', 'codex', 'grok', 'agy', 'gemini']);
/** @typedef {typeof agents[number]} Agent */
/** @typedef {{ model: string; thinking: string[]; nativeModel?: string }} Entry */
export const modelId = /^[a-zA-Z0-9][a-zA-Z0-9._:+/-]{0,199}$/;
const sessionId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** @typedef {{ agent: Agent; id: string }} HostSession */

// Claude Code passes its session ID explicitly. Codex exposes its thread ID to tools.
// Do not trust CODEX_THREAD_ID inside Claude Code, where it may leak from a parent shell.
/**
 * @param {string} [claudeSession]
 * @returns {HostSession | undefined}
 */
export function hostSession(claudeSession) {
  if (claudeSession && sessionId.test(claudeSession)) return { agent: 'claude', id: claudeSession };
  const thread = process.env.CODEX_THREAD_ID;
  return process.env.CLAUDECODE !== '1' && thread && sessionId.test(thread) ? { agent: 'codex', id: thread } : undefined;
}

// Never relay authentication diagnostics, environment variables or raw initialization messages to the host.
/**
 * @param {Agent} agent
 * @param {string[]} args
 * @param {{cwd?: string, signal?: AbortSignal, timeout?: number}} [options]
 * @returns {Promise<string>}
 */
function invoke(agent, args, input = '', execution = false, options = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(agent, args, {
      cwd: execution ? options.cwd ?? process.cwd() : homedir(), encoding: 'utf8', shell: false, signal: options.signal,
      env: execution ? { ...process.env, AIPILOT_ROUTED_STAGE: '1' } : process.env,
      maxBuffer: 8 * 1024 * 1024, timeout: options.timeout ?? (execution ? 900_000 : 12_000), windowsHide: true,
    }, (error, stdout, stderr) => {
      if (error) return reject(new Error(`${agent} ${execution ? 'execution' : 'discovery'} failed (${error.code ?? 'timeout'}).`));
      resolve((agent === 'codex' && args[0] === 'login' ? stdout + stderr : stdout).trim());
    });
    child.stdin?.on('error', error => { if (!('code' in error) || error.code !== 'EPIPE') reject(error); });
    child.stdin?.end(input);
  });
}

/**
 * @param {Agent} agent
 * @param {unknown} id
 * @param {unknown} efforts
 * @returns {Entry[]}
 */
function entry(agent, id, efforts = []) {
  if (typeof id !== 'string' || !modelId.test(id)) return [];
  const thinking = levels.filter(level => Array.isArray(efforts) && efforts.includes(level));
  return [{ model: `${agent}/${id}`, thinking }];
}

/**
 * @param {Agent} agent
 * @param {AbortSignal} [signal]
 * @returns {Promise<Entry[]>}
 */
async function catalog(agent, native = false, signal) {
  const probe = (args, input = '') => invoke(agent, args, input, false, { signal });
  if (agent === 'claude') {
    if (JSON.parse(await probe(['auth', 'status', '--json'])).loggedIn !== true) return [];
    const request = { type: 'control_request', request_id: 'aipilot-models', request: { subtype: 'initialize' } };
    const output = await probe(['-p', '--input-format', 'stream-json', '--output-format', 'stream-json',
      '--verbose', '--no-session-persistence', '--strict-mcp-config', '--setting-sources', 'user', '--tools', ''],
    JSON.stringify(request) + '\n');
    for (const line of output.split('\n')) {
      const message = JSON.parse(line);
      if (message.type !== 'control_response' || message.response?.request_id !== request.request_id) continue;
      return message.response.response.models.flatMap(m => {
        const rows = entry(agent, m.value, m.supportedEffortLevels);
        // --model accepts "default", but turn.step forwards it literally to the API.
        if (native && m.value === 'default' && typeof m.resolvedModel === 'string' &&
            modelId.test(m.resolvedModel) && m.resolvedModel !== 'default') rows[0].nativeModel = m.resolvedModel;
        return rows;
      });
    }
    return [];
  }
  if (agent === 'codex') {
    if (!/^Logged in\b/m.test(await probe(['login', 'status']))) return [];
    const home = process.env.CODEX_HOME || join(homedir(), '.codex');
    const data = JSON.parse(readFileSync(join(home, 'models_cache.json'), 'utf8'));
    return data.models.flatMap((m) =>
      m.visibility === 'list' ? entry(agent, m.slug, m.supported_reasoning_levels?.map(item => item.effort)) : []);
  }
  if (agent === 'grok') {
    const output = await probe(['models']);
    if (!/you are logged in/i.test(output)) return [];
    return output.split('\n').flatMap(line => entry(agent, /^\s*[*-]\s+(\S+)/.exec(line)?.[1]));
  }
  if (agent === 'agy') {
    // The catalog alone does not establish that the user has signed in.
    await probe(['login', '--status']);
    const output = await probe(['models']);
    return output.split('\n').flatMap(line => entry(agent, /^(\S+)\t.+/.exec(line)?.[1]));
  }
  // Some Gemini releases list a public catalog even after a failed login. Do not infer access from it.
  const help = await probe(['--help']);
  if (!help.includes('--list-models') || !/gemini auth\s/.test(help)) return [];
  if (!/\bstatus\b/.test(await probe(['auth', '--help']))) return [];
  if (!/^Logged in\b/im.test(await probe(['auth', 'status']))) return [];
  const models = JSON.parse(await probe(['--list-models', '--output-format', 'json']));
  return models.flatMap((m) => entry(agent, m.modelId));
}

export async function discover() {
  const catalogs = await Promise.all(agents.map(agent => catalog(agent).catch(() => [])));
  return catalogs.flat();
}

/** @param {Assignment} assignment @param {AbortSignal} [signal] */
export async function validate(assignment, native = false, signal) {
  const agent = agents.find(name => assignment.model.startsWith(`${name}/`));
  if (!agent) throw new Error('Unknown CLI agent.');
  const models = await catalog(agent, native, signal).catch(() => []);
  signal?.throwIfAborted();
  const selected = models.find(item => item.model === assignment.model);
  if (!selected || (assignment.thinking && !selected.thinking.includes(assignment.thinking))) {
    throw new Error(`${assignment.model} or its effort is unavailable. Check login and run models again.`);
  }
  if (native && assignment.model === 'claude/default' && !selected.nativeModel) {
    throw new Error('Cannot resolve claude/default. Choose a specific Claude model.');
  }
  return { agent, id: assignment.model.slice(agent.length + 1), nativeModel: selected.nativeModel };
}

// The caller supplies capabilities, not a model or a preferred strategy. Never resume a live host's ID.
/**
 * @param {Role} role
 * @param {Assignment} [assignment]
 * @param {HostSession} [host]
 */
export function stageRoute(role, assignment, host, claudeStep = false) {
  if (role === 'default') throw new Error('Choose an AIPilot stage.');
  const judge = judges.some(name => name === role);
  if (!assignment) return { context: judge ? 'fresh judge' : 'current host' };
  const agent = agents.find(name => assignment.model.startsWith(`${name}/`));
  if (!agent || !modelId.test(assignment.model.slice(agent.length + 1))) throw new Error('Invalid CLI model.');
  const context = judge ? 'document handoff'
    : agent === 'codex' && host?.agent === 'codex' && matchesCodexTurn(host.id, assignment) ? 'current host'
    : claudeStep && agent === 'claude' ? 'native step'
    : host?.agent === agent ? 'forked host session' : 'document handoff';
  return { context, ...assignment };
}

/**
 * @param {Role} role
 * @param {string} task
 * @param {boolean} write
 */
function stagePrompt(role, task, write, fork = false) {
  if (process.env.AIPILOT_ROUTED_STAGE) throw new Error('Nested stage routing is disabled.');
  if (!task.trim() || task.length > maxHandoff) throw new Error('Supply a bounded handoff on stdin (1–64000 characters).');
  if (write && (judges.some(name => name === role) || role === 'release-builder')) {
    throw new Error(`${role} must be read-only.`);
  }
  const skill = role === 'arbiter' ? 'dev-plan-builder' : role;
  const skillPath = fileURLToPath(new URL(`../../${skill}/SKILL.md`, import.meta.url));
  // A fork already holds the habits of its parent conversation.
  const habits = fork ? undefined : judges.some(name => name === role) ? readJudgeHabits() : readHabits();
  return [
    ...(fork ? ['You are a fork of the parent AIPilot conversation, now running on another model. Use that context, but act only on this handoff.'] : []),
    `AIPilot single-stage handoff: ${role}${role === 'arbiter' ? ' (Arbitration Mode)' : ''}.`,
    `Read and follow ${skillPath}. Do not route again, delegate, change configuration, or enter another stage.`,
    write ? 'Write only within the authorized scope below.' : 'Read only. Return findings or proposed changes. Do not write files.',
    'Return questions and approval gates to the host. Never answer for the user.',
    ...(role === 'dev-builder' || role === 'dev-plan-builder' ? [
      'At a judge gate, end the report with “AIPilot judge request:” and the role, work-item, scope, anchor or challenge, files and evidence.',
      'The host will return the result to you. Do not ask for review approval, self-review in place of the judge or start a judge here.',
    ] : []), task,
    ...(habits ? ['', habits] : []),
  ].join('\n');
}

/**
 * @param {string} id
 * @param {Assignment['thinking']} effort
 * @param {boolean} write
 * @param {'managed' | 'handoff'} mode
 * @param {string} [fork]
 */
function codexArgs(id, effort, write, mode, fork) {
  return ['exec', ...(mode === 'handoff' && !fork ? ['--ephemeral'] : []),
    '--sandbox', write ? 'workspace-write' : 'read-only', ...(fork ? ['fork', fork] : []),
    '--model', id, ...(effort ? ['-c', `model_reasoning_effort="${effort}"`] : [])];
}

// Do not pass tool output or a partial assistant message off as a completed turn.
/**
 * @param {string} output
 * @param {string} [thread]
 */
function completedTurn(output, thread) {
  let started;
  let inTurn = false;
  let completed = false;
  let report = '';
  for (const row of output.split('\n')) {
    let event;
    try { event = JSON.parse(row); } catch { throw new Error('Invalid Codex event.'); }
    if (typeof event?.type !== 'string') throw new Error('Invalid Codex event.');
    if (event.type === 'thread.started') {
      if (started || typeof event.thread_id !== 'string' || !sessionId.test(event.thread_id) ||
          event.thread_id === process.env.CODEX_THREAD_ID || (thread && thread !== event.thread_id)) {
        throw new Error('Unexpected Codex thread.');
      }
      started = event.thread_id;
    }
    if (event.type === 'turn.failed' || event.type === 'error') throw new Error('Codex turn failed.');
    if (!started || completed) throw new Error('Unexpected Codex event order.');
    // Codex 0.178 reports a model change on resume as a warning before turn.started.
    if (event.type === 'item.completed' && event.item?.type === 'error') {
      if (event.item.severity === 'warning') continue;
      throw new Error('Codex turn failed.');
    }
    if (event.type === 'turn.started') {
      if (inTurn) throw new Error('Duplicate Codex turn.');
      inTurn = true;
    }
    if (!inTurn && event.type !== 'thread.started') throw new Error('Missing Codex turn start.');
    if (event.type === 'item.completed' && event.item?.type === 'agent_message') report = event.item.text;
    if (event.type === 'turn.completed') completed = true;
  }
  if (!started || !completed || typeof report !== 'string' || !report.trim()) throw new Error('Incomplete Codex turn.');
  return { thread: started, report };
}

// A caller owns one sequential stream, never an existing interactive thread. Keep its ID in memory only.
/**
 * @param {AsyncIterable<string>} lines
 * @param {(stage: Stage) => Assignment | undefined} resolve
 * @param {boolean} allowWrite
 */
export async function* codexTurns(lines, resolve, allowWrite) {
  let thread;
  for await (const line of lines) {
    let input;
    try { input = JSON.parse(line); } catch { throw new Error('Expected one JSON object per Codex turn.'); }
    const stage = stages.find(name => name === input?.stage);
    if (!stage || typeof input.task !== 'string' || (input.write !== undefined && typeof input.write !== 'boolean') ||
        Object.keys(input).some(key => !['stage', 'task', 'write'].includes(key))) throw new Error('Expected a main stage, task and optional write flag.');
    if (input.write && !allowWrite) throw new Error('The controller is read-only.');
    const prompt = stagePrompt(stage, input.task, !!input.write);
    const assignment = resolve(stage);
    if (!assignment?.model.startsWith('codex/')) throw new Error('A controlled thread requires a configured Codex stage.');
    const { id } = await validate(assignment);
    const args = [...codexArgs(id, assignment.thinking, !!input.write, 'managed'), '--json'];
    if (thread) args.push('resume', thread);
    let result;
    try {
      const output = await invoke('codex', [...args, '-'], prompt + '\n', true);
      result = completedTurn(output, thread);
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Codex execution failed.';
      throw new Error(`${reason} Controller stopped. Check the workspace for partial writes before retrying.`);
    }
    const context = thread ? 'resumed owned thread' : 'new owned thread';
    thread = result.thread;
    yield { stage, context, model: assignment.model, report: result.report };
  }
}

/**
 * @param {Role} role
 * @param {Assignment} assignment
 * @param {string} task
 * @param {boolean} write
 * @param {HostSession} [host]
 * @param {{cwd?: string, signal?: AbortSignal, anchor?: string, files?: string[]}} [options]
 */
export async function runStage(role, assignment, task, write, host, options = {}) {
  const { context } = stageRoute(role, assignment, host);
  const fork = context === 'forked host session' ? host.id : undefined;
  let prompt = stagePrompt(role, task, write, !!fork);
  const { cwd = process.cwd(), signal, anchor, files } = options;
  const timeout = judges.some(name => name === role) ? judgeTimeout : 900_000;
  if (anchor !== undefined || files !== undefined) {
    if (role !== 'code-reviewer' || anchor === undefined) throw new Error('Only code-reviewer accepts review paths with an anchor.');
    prompt += '\n\n' + await reviewDiff({ cwd, anchor, files, signal });
  }
  if (context === 'current host') throw new Error('Stage belongs to the current host. No work ran. Recheck resolve.');
  signal?.throwIfAborted();
  const { agent, id } = await validate(assignment, false, signal);
  const effort = assignment.thinking;
  const args = agent === 'codex' ? codexArgs(id, effort, write, 'handoff', fork) : ['--model', id];
  const execute = (input) => invoke(agent, args, input + '\n', true, { cwd, signal, timeout });
  if (agent === 'codex') {
    args.push('-');
  } else if (agent === 'claude') {
    args.push('-p', ...(fork ? ['--resume', fork, '--fork-session'] : ['--no-session-persistence']), '--strict-mcp-config');
    if (effort) args.push('--effort', effort);
    // Print mode cannot ask for approval. Allow reads of the plugin's skills, and project edits only for writers.
    args.push('--allowedTools', `Read(/${fileURLToPath(new URL('../../', import.meta.url))}**)`);
    if (write) args.push('--permission-mode', 'acceptEdits', '--tools', 'Read,Write,Edit,Glob,Grep');
    else args.push('--permission-mode', 'plan', '--tools', 'Read,Grep,Glob');
  } else if (agent === 'grok') {
    if (!write) args.push('--permission-mode', 'plan', '--tools', 'Read,Grep,Glob');
    args.push('-p');
  } else if (agent === 'agy') {
    if (!write) args.push('--mode', 'plan');
    args.push('--disable-slash-commands', '--input-format', 'stream-json', '--output-format', 'stream-json');
    const input = JSON.stringify({ event: 'user', message: { content: prompt } });
    const stream = await execute(input);
    for (const line of stream.split('\n')) {
      let event;
      try { event = JSON.parse(line); } catch { throw new Error('Invalid Antigravity event.'); }
      if (event.event !== 'result') continue;
      const result = event.result;
      if (result?.status === 'SUCCESS' && typeof result.response === 'string' && result.response.trim()) {
        return `[AIPilot context: ${context}]\n${result.response}`;
      }
      break;
    }
    throw new Error('Antigravity did not return a successful report.');
  } else {
    if (!write) args.push('--approval-mode', 'plan');
    args.push('-p', 'Follow the AIPilot handoff on stdin.');
  }
  const report = await execute(prompt);
  if (!report) throw new Error(`${agent} returned no report. Check the workspace before retrying.`);
  return `[AIPilot context: ${context}]\n${report}`;
}

/**
 * Asks one question in a new conversation without tools. It leaves no session that habit learning could read.
 * @param {'claude' | 'codex'} agent
 * @param {string | undefined} model The CLI's own default when absent.
 * @param {string} prompt
 */
export function askCli(agent, model, prompt) {
  // Without some reasoning, a model tends to report no change for a long list of messages.
  const args = agent === 'claude'
    ? ['-p', '--no-session-persistence', '--strict-mcp-config', '--setting-sources', '', '--tools', '', '--effort', 'low']
    : ['exec', '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only', '--disable', 'hooks', '-c', 'model_reasoning_effort="low"'];
  if (model) args.push('--model', model);
  if (agent === 'codex') args.push('-');
  return invoke(agent, args, prompt, true, { cwd: tmpdir(), timeout: 300_000 });
}
