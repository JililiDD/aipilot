const { randomUUID } = require('node:crypto');
const { digest, runnerIdentity } = require('./revisions');

const calibrationBaseline = 'c83620012eebcd233bd22556c2500c965dea004a';
const resumePilot = 'm4.3-claude-resume';
const resumeRetry = 'm4.3-claude-resume-retry';
const resumePilots = Object.freeze([resumePilot, resumeRetry]);
const baselineBatch = 'm4.3-claude-baseline';
const baselineRerun = 'm4.3-claude-baseline-rerun';
// Pi accounts are interchangeable selections, never pooled: each gets its own one-time batches.
const piProviders = Object.freeze(['codexM', 'codexJ']);
const piReviewBatches = Object.freeze(Object.fromEntries(piProviders.map(p => [`m4.3-pi-${p}-review`, p])));
const piBaselineBatches = Object.freeze(Object.fromEntries(piProviders.map(p => [`m4.3-pi-${p}-baseline`, p])));
// Revised cases re-measured after a completed formal baseline on the same host. Other cases keep their figures.
const revisedCases = Object.freeze(['feature', 'resume']);
const claudeRevised = 'm4.3-claude-revised';
const piRevisedBatches = Object.freeze(Object.fromEntries(piProviders.map(p => [`m4.3-pi-${p}-revised`, p])));
const revisedBatches = Object.freeze([claudeRevised, ...Object.keys(piRevisedBatches)]);
const piProviderOf = batch => piReviewBatches[batch] ?? piBaselineBatches[batch] ?? piRevisedBatches[batch];
const baselineBatches = Object.freeze([baselineBatch, baselineRerun, ...Object.keys(piBaselineBatches), ...revisedBatches]);
const baselineWorkflow = 'explicit-skill-baseline';
const schema = 1;
const dataset = 'synthetic';
const hosts = ['claude', 'codex'];
const arms = ['baseline', 'candidate'];

function planExperiment({ plugins, tasks, repetitions, budgets, graderHash, selectedHosts = hosts }) {
  const cases = tasks.map(({ id, files, prompt, answers, tools, skill }) => ({
    id, tools, ...(skill ? { skill } : {}), fixtureHash: digest(JSON.stringify(files)), promptHash: digest(JSON.stringify([prompt, answers])), graderHash,
  }));
  const { baseline, candidate } = plugins;
  return {
    schema, dataset, benchmark: runnerIdentity(),
    arms: { baseline: { ...baseline.identity }, candidate: { ...candidate.identity } },
    comparison: baseline.identity.hash === candidate.identity.hash ? 'A/A' : 'A/B',
    hosts: selectedHosts, cases, repetitions, sessions: selectedHosts.length * cases.length * arms.length * repetitions,
    budgets, priceTable: null, workflow: 'scripted-manual', effort: 'medium',
  };
}

function* schedule(plan) {
  let order = 0;
  for (let repetition = 1; repetition <= plan.repetitions; repetition++) {
    for (const host of plan.hosts) {
      for (const task of plan.cases) {
        const orderOfArms = plan.comparison === 'baseline' ? ['baseline'] : repetition % 2 ? arms : [...arms].reverse();
        for (const arm of orderOfArms) {
          yield {
            id: randomUUID(), order: ++order, repetition, host, arm, task: task.id,
            requestedModel: plan.models?.[host] ?? `synthetic-${host}`, requestedPlugin: plan.arms[arm],
            effort: plan.effort, workflow: plan.workflow, tools: task.tools, ...(task.skill ? { skill: task.skill } : {}),
          };
        }
      }
    }
  }
}

module.exports = { schema, dataset, hosts, arms, calibrationBaseline, baselineWorkflow, resumePilot, resumeRetry, resumePilots, baselineBatch, baselineRerun, baselineBatches,
  piProviders, piReviewBatches, piBaselineBatches, piProviderOf, revisedCases, claudeRevised, piRevisedBatches, revisedBatches,
  planExperiment, schedule };
