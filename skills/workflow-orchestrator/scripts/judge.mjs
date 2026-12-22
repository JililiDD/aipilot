import { configPaths, judges, loadConfig, resolveAssignment } from './agent-config.mjs';
import { maxHandoff, runStage } from './agent-cli.mjs';
import { readJudgeHabits } from './habits.mjs';
import { checkReviewScope } from './review-diff.mjs';

export const judgeTool = {
  name: 'judge', title: 'Run an independent AIPilot judge',
  description: 'Use for every authorized AIPilot code review or arbitration instead of Agent or stage. '
    + 'Wait for the result without asking for review approval. The configured CLI receives the handoff and optional Git evidence. '
    + 'Use a fresh host judge only when this tool requests one.',
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['role', 'projectDir', 'handoff'],
    properties: {
      role: { type: 'string', enum: judges },
      projectDir: { type: 'string', description: 'Absolute path of the current project root.' },
      handoff: { type: 'string', minLength: 1, maxLength: maxHandoff, description: 'Work-item, scope, review anchor or challenge, and evidence. No conversation history.' },
      anchor: { type: 'string', description: 'For Git code reviews, the recorded commit or ref. Attaches Git evidence.' },
      files: { type: 'array', items: { type: 'string' }, minItems: 1, description: 'With anchor: literal project-relative paths. Omit only for an authorized whole-project diff.' },
    },
  },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
};

/** @param {any} args @param {string | undefined} cwd @param {AbortSignal} signal */
export async function runJudge(args, cwd, signal) {
  const role = judges.find(name => name === args?.role);
  if (!role || !cwd || Object.keys(args).some(key => !Object.hasOwn(judgeTool.inputSchema.properties, key))) {
    throw new Error('Supply a judge role, an absolute project directory and a handoff.');
  }
  const { handoff, anchor, files } = args;
  if (typeof handoff !== 'string' || !handoff.trim() || handoff.length > maxHandoff) {
    throw new Error('Supply a bounded judge handoff (1–64000 characters).');
  }
  if (anchor !== undefined || files !== undefined) {
    if (role !== 'code-reviewer') throw new Error('Only code-reviewer accepts Git evidence.');
    checkReviewScope(anchor, files);
  }
  const assignment = resolveAssignment(loadConfig(configPaths(cwd)), role);
  if (!assignment) {
    const habits = readJudgeHabits();
    return `AIPilot fresh judge: run ${role} in a clean host sub-agent without asking for review approval. Wait for its report. This is not a verdict.`
      + (habits ? `\nAdd this text to the handoff:\n${habits}` : '');
  }
  const report = await runStage(role, assignment, handoff, false, undefined, { cwd, anchor, files, signal });
  const route = `${assignment.model}@${assignment.thinking ?? 'default'}`;
  const next = role === 'code-reviewer'
    ? 'Inspect the verdict now. For blocking findings, fix, reverify and call judge again. Do not ask whether to review.'
    : 'Inspect the ruling now and apply the arbitration rules, including any required user decision.';
  return `[AIPilot judge: ${role} · ${route} requested]\n${report}\n\nIf a routed stage requested this, return the report to that stage immediately. Otherwise: ${next}`;
}
