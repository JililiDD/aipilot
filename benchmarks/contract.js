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
// M7 reuses the explicit-skill baseline protocol. Only these two immutable snapshots can form a live pair.
const m7Batches = Object.freeze({ 'm7-claude': 'claude', 'm7-pi-codexJ': 'pi', 'm7-claude-rerun': 'claude',
  'm7-claude-reauth': 'claude' });
const isM7 = batch => Object.hasOwn(m7Batches, batch);
const m7Arms = Object.freeze({
  baseline: Object.freeze({ commit: '9f2c10bdad2d04e0f9d85b9b3f2709088a39acc4', hash: 'dd476db53c3d0bf409e4d7dce171fed32c213be0934f9634512db1a7bdb321e0' }),
  candidate: Object.freeze({ commit: 'f2dfba54228e0e455c77bbbb15279b3c4a4778c0', hash: 'ec9087b07c9c6d680ff7d418194db278813e35bf89d0241ed4f60c2dda76b0fa' }),
});
const m7Versions = Object.freeze({ claude: '2.1.346', pi: '1.10.0' });
// Fingerprints of the four current case descriptors, including prompt, fixture, grader, skill and tools.
const m7Cases = Object.freeze({ claude: 'b29434cd279ab7ff1cb1bba09ae5d69db06531a73b2e0bde8279f5da1d92cbf3',
  pi: 'a3420ad6d6f349f6720167d64f52134622dc7281ea6c46fa6d01708f83170d07' });
function pinnedPlugin(requested, arm) {
  if (arm === undefined) return requested.commit === calibrationBaseline;
  return Object.hasOwn(m7Arms, arm) && requested.commit === m7Arms[arm].commit && requested.hash === m7Arms[arm].hash;
}
const piProviderOf = batch => batch === 'm7-pi-codexJ' ? 'codexJ' : piReviewBatches[batch] ?? piBaselineBatches[batch] ?? piRevisedBatches[batch];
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
  m7Batches, isM7, m7Arms, m7Versions, m7Cases, pinnedPlugin, planExperiment, schedule };
