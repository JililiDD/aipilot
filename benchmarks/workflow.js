#!/usr/bin/env node

// Offline only. No host selection, plugin execution, arbitrary submission or networked mode.
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { randomUUID } = require('node:crypto');
const { runnerIdentity, digest } = require('./revisions');
const { ensureResults, results, load } = require('./storage');
const { projects } = require('./workflow-cases');
const { delivery } = require('./workflow-loop');
const { render, summarize, scenarios } = require('./workflow-report');

const root = path.join(results, 'workflows');

// Artificial counters exercise attribution. They are not estimates for any model or provider.
const receipts = {
  build: { uncached: 800, cached: 100, cacheWrite: 100, output: 200, simulatedMs: 900 },
  review: { uncached: 450, cached: 200, cacheWrite: 50, output: 100, simulatedMs: 600 },
  fix: { uncached: 200, cached: 300, cacheWrite: 0, output: 100, simulatedMs: 400 },
};
const scripts = {
  L0: { first: 'correct', observations: { 'exact-only': 'exact-only' } },
  L1: { first: 'empty-page', observations: { 'empty-page': 'empty-page' } },
  L2: { first: 'shipped-order', observations: { 'shipped-order': 'shipped-order', 'repeat-cancel': 'repeat-cancel' } },
};

// Stand-ins for role responses, not the grader. No direct access to acceptance examples or defect receipts.
function reviewer(file, symbol, reports, scenario) {
  return ({ files }) => {
    let defect = reports.get(digest(files[file]));
    if (scenario === 'miss') defect = null;
    if (scenario === 'false-positive' && !defect) defect = 'unnecessary-change';
    const findings = defect ? [{ file, symbol, defect, severity: 'P1' }] : [];
    return { reply: JSON.stringify(findings), usage: receipts.review };
  };
}

function scriptedActors({ id, file, variants, symbol }, scenario) {
  const script = scripts[id];
  const reports = new Map(Object.entries(script.observations).map(([key, defect]) => [digest(variants[key]), defect]));
  const submit = (body, usage) => ({ reply: JSON.stringify({ [file]: body }), usage });
  return {
    review: reviewer(file, symbol, reports, scenario),
    build() {
      if (scenario === 'visible-failure') return submit(variants.initial, receipts.build);
      if (scenario === 'miss' && id === 'L0') return submit(variants['exact-only'], receipts.build);
      return submit(variants[script.first], receipts.build);
    },
    fix({ files, handoff }) {
      if (scenario === 'stalled') return submit(files[file], receipts.fix);
      const regression = handoff.findings.some(row => row.defect === 'shipped-order');
      return submit(regression ? variants['repeat-cancel'] : variants.correct, receipts.fix);
    },
  };
}

function plan({ case: caseId, scenario = 'standard', 'max-fixes': limit = '2' } = {}) {
  if (!scenarios.includes(scenario)) throw new Error('Unknown workflow scenario');
  if (!/^(?:[0-9]|10)$/.test(limit)) throw new Error('Expected --max-fixes 0..10');
  const selected = projects.filter(project => caseId === undefined || project.id === caseId);
  if (!selected.length) throw new Error('Expected --case L0, L1 or L2');
  return { schema: 1, workflow: 'delivery-loop', dataset: 'synthetic', benchmark: runnerIdentity(),
    scenario, maxFixes: Number(limit), cases: selected.map(({ id, fixtureHash, acceptanceHash }) => ({ id, fixtureHash, acceptanceHash })) };
}

async function replay(options, { check, signal } = {}) {
  const experiment = plan(options);
  const deliveries = [];
  for (const { id } of experiment.cases) {
    const project = projects.find(entry => entry.id === id);
    const result = await delivery(project, scriptedActors(project, experiment.scenario),
      { maxFixes: experiment.maxFixes, check, signal });
    deliveries.push(result);
    if (result.status === 'infrastructure') break;
  }
  const data = { plan: experiment, deliveries };
  return { ...data, summary: summarize(data) };
}

function save(data) {
  const report = render(data);
  ensureResults();
  ensureResults(root);
  const id = randomUUID();
  const dir = path.join(root, id);
  fs.mkdirSync(dir, { mode: 0o700 });
  fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  fs.writeFileSync(path.join(dir, 'summary.md'), report, { flag: 'wx' });
  return { id, report };
}

async function command([action, ...args], signal) {
  if (!['plan', 'replay', 'report'].includes(action)) throw new Error('Expected plan, replay or report. No live mode.');
  const names = action === 'report' ? ['run'] : ['case', 'scenario', 'max-fixes'];
  const { values, tokens } = parseArgs({ args, tokens: true, options: Object.fromEntries(names.map(key => [key, { type: 'string' }])) });
  if (new Set(tokens.map(token => token.name)).size !== tokens.length) throw new Error('Repeated workflow option');
  if (action === 'report') return render(load(values.run, root));
  if (action === 'plan') return JSON.stringify(plan(values), null, 2) + '\n';
  const data = await replay(values, { signal });
  const { id, report } = save(data);
  if (data.deliveries.some(entry => entry.status === 'infrastructure')) process.exitCode = 1;
  return `${report}\nReprint: node benchmarks/workflow.js report --run ${id}\n`;
}

module.exports = { command, plan, replay };

if (require.main === module) {
  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());
  command(process.argv.slice(2), controller.signal).then(output => process.stdout.write(output)).catch(error => {
    console.error('Offline workflow failed:', error.code ?? error.message);
    process.exitCode = 1;
  });
}
