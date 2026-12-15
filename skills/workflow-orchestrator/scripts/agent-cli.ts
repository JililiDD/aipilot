import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judges, levels, type Assignment, type Role } from './agent-config.ts';

const agents = ['claude', 'codex', 'grok', 'agy', 'gemini'] as const;
type Agent = typeof agents[number];
type Entry = { model: string; thinking: string[] };
const modelId = /^[a-zA-Z0-9][a-zA-Z0-9._:+/-]{0,199}$/;
const sessionId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type HostSession = { agent: Agent; id: string };

// Claude Code passes its session ID explicitly. Codex exposes its thread ID to tools.
// Do not trust CODEX_THREAD_ID inside Claude Code, where it may leak from a parent shell.
export function hostSession(claudeSession?: string): HostSession | undefined {
  if (claudeSession && sessionId.test(claudeSession)) return { agent: 'claude', id: claudeSession };
  const thread = process.env.CODEX_THREAD_ID;
  return process.env.CLAUDECODE !== '1' && thread && sessionId.test(thread) ? { agent: 'codex', id: thread } : undefined;
}

// Never relay authentication diagnostics, environment variables or raw initialization messages to the host.
function invoke(agent: Agent, args: string[], input = '', execution = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(agent, args, {
      cwd: execution ? process.cwd() : homedir(), encoding: 'utf8', shell: false,
      env: execution ? { ...process.env, AIPILOT_ROUTED_STAGE: '1' } : process.env,
      maxBuffer: 8 * 1024 * 1024, timeout: execution ? 900_000 : 12_000, windowsHide: true,
    }, (error, stdout, stderr) => {
      if (error) return reject(new Error(`${agent} ${execution ? 'execution' : 'discovery'} failed (${error.code ?? 'timeout'}).`));
      resolve((agent === 'codex' && args[0] === 'login' ? stdout + stderr : stdout).trim());
    });
    child.stdin?.on('error', (error: NodeJS.ErrnoException) => { if (error.code !== 'EPIPE') reject(error); });
    child.stdin?.end(input);
  });
}

function entry(agent: Agent, id: unknown, efforts: unknown = []): Entry[] {
  if (typeof id !== 'string' || !modelId.test(id)) return [];
  const thinking = levels.filter(level => Array.isArray(efforts) && efforts.includes(level));
  return [{ model: `${agent}/${id}`, thinking }];
}

async function catalog(agent: Agent): Promise<Entry[]> {
  if (agent === 'claude') {
    if (JSON.parse(await invoke(agent, ['auth', 'status', '--json'])).loggedIn !== true) return [];
    const request = { type: 'control_request', request_id: 'aipilot-models', request: { subtype: 'initialize' } };
    const output = await invoke(agent, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json',
      '--verbose', '--no-session-persistence', '--strict-mcp-config', '--setting-sources', 'user', '--tools', ''],
    JSON.stringify(request) + '\n');
    for (const line of output.split('\n')) {
      const message = JSON.parse(line);
      if (message.type !== 'control_response' || message.response?.request_id !== request.request_id) continue;
      return message.response.response.models.flatMap((m: { value: string; supportedEffortLevels?: string[] }) =>
        entry(agent, m.value, m.supportedEffortLevels));
    }
    return [];
  }
  if (agent === 'codex') {
    if (!/^Logged in\b/m.test(await invoke(agent, ['login', 'status']))) return [];
    const home = process.env.CODEX_HOME || join(homedir(), '.codex');
    const data = JSON.parse(readFileSync(join(home, 'models_cache.json'), 'utf8'));
    return data.models.flatMap((m: { slug: string; visibility: string; supported_reasoning_levels?: { effort: string }[] }) =>
      m.visibility === 'list' ? entry(agent, m.slug, m.supported_reasoning_levels?.map(item => item.effort)) : []);
  }
  if (agent === 'grok') {
    const output = await invoke(agent, ['models']);
    if (!/you are logged in/i.test(output)) return [];
    return output.split('\n').flatMap(line => entry(agent, /^\s*[*-]\s+(\S+)/.exec(line)?.[1]));
  }
  if (agent === 'agy') {
    // The catalog alone does not establish that the user has signed in.
    await invoke(agent, ['login', '--status']);
    const output = await invoke(agent, ['models']);
    return output.split('\n').flatMap(line => entry(agent, /^(\S+)\t.+/.exec(line)?.[1]));
  }
  // Some Gemini releases list a public catalog even after a failed login. Do not infer access from it.
  const help = await invoke(agent, ['--help']);
  if (!help.includes('--list-models') || !/gemini auth\s/.test(help)) return [];
  if (!/\bstatus\b/.test(await invoke(agent, ['auth', '--help']))) return [];
  if (!/^Logged in\b/im.test(await invoke(agent, ['auth', 'status']))) return [];
  const models = JSON.parse(await invoke(agent, ['--list-models', '--output-format', 'json']));
  return models.flatMap((m: { modelId: string }) => entry(agent, m.modelId));
}

export async function discover() {
  const catalogs = await Promise.all(agents.map(agent => catalog(agent).catch(() => [])));
  return catalogs.flat();
}

export async function validate(assignment: Assignment) {
  const agent = agents.find(name => assignment.model.startsWith(`${name}/`));
  if (!agent) throw new Error('Unknown CLI agent.');
  const models = await catalog(agent).catch(() => []);
  const selected = models.find(item => item.model === assignment.model);
  if (!selected || (assignment.thinking && !selected.thinking.includes(assignment.thinking))) {
    throw new Error(`${assignment.model} or its effort is unavailable. Check login and run models again.`);
  }
  return { agent, id: assignment.model.slice(agent.length + 1) };
}

export async function runStage(role: Role, assignment: Assignment, task: string, write: boolean, host?: HostSession) {
  if (process.env.AIPILOT_ROUTED_STAGE) throw new Error('Nested stage routing is disabled.');
  if (!task.trim() || task.length > 64_000) throw new Error('Supply a bounded handoff on stdin (1–64000 characters).');
  if (write && (judges.some(name => name === role) || role === 'release-builder')) {
    throw new Error(`${role} must be read-only.`);
  }
  const { agent, id } = await validate(assignment);
  // Main stages from the same provider continue a fork of the host session. Judges always start fresh.
  const fork = host?.agent === agent && !judges.some(name => name === role) ? host.id : undefined;
  const context = fork ? 'forked host session' : 'document handoff';
  const skill = role === 'arbiter' ? 'dev-plan-builder' : role;
  const skillPath = fileURLToPath(new URL(`../../${skill}/SKILL.md`, import.meta.url));
  const prompt = [
    ...(fork ? ['You are a fork of the parent AIPilot conversation, now running on another model. Use that context, but act only on this handoff.'] : []),
    `AIPilot single-stage handoff: ${role}${role === 'arbiter' ? ' (Arbitration Mode)' : ''}.`,
    `Read and follow ${skillPath}. Do not route again, delegate, change configuration, or enter another stage.`,
    write ? 'Write only within the authorized scope below.' : 'Read only. Return findings or proposed changes. Do not write files.',
    'Return questions, approval gates and judge requests to the host. Never answer for the user.', task,
  ].join('\n');
  const args = ['--model', id];
  const effort = assignment.thinking;
  if (agent === 'codex') {
    const sandbox = write ? 'workspace-write' : 'read-only';
    args.unshift(...(fork ? ['exec', '--sandbox', sandbox, 'fork', fork] : ['exec', '--ephemeral', '--sandbox', sandbox]));
    if (effort) args.push('-c', `model_reasoning_effort="${effort}"`);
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
    const stream = await invoke(agent, args, input + '\n', true);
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
  const report = await invoke(agent, args, prompt + '\n', true);
  if (!report) throw new Error(`${agent} returned no report. Check the workspace before retrying.`);
  return `[AIPilot context: ${context}]\n${report}`;
}
