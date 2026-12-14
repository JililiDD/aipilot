const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const { tasks, calibrationTask, baselineTask } = require('./cases');
const { gradeDelivery, deliveryHash } = require('./delivery');
const { grade, graderHash } = require('./graders');
const { allowed, skill, monitorClaude } = require('./claude-monitor');
const { experiment, runExperiment } = require('./runner');
const { save, load } = require('./storage');
const { mounts, environment } = require('./isolation');
const { probePi } = require('./pi-probe');
const { piTask, piBaselineTasks, piEnv, piSandboxArgs } = require('./pi-host');
const { model: piModel, provider: defaultProvider, monitorPi } = require('./pi-monitor');
const { calibrationBaseline: baseline, baselineWorkflow, resumePilots, baselineBatches, piProviders, piProviderOf,
  piBaselineBatches, revisedBatches, revisedCases, m7Batches, isM7, m7Arms, m7Versions, pinnedPlugin } = require('./contract');
const { limits, comparisonLimits, matchesScope, batches, checkAvailable, claimCalibration, auditHistory } = require('./ledger');
const { snapshot } = require('./revisions');
const { render } = require('./report');

const model = 'claude-opus-5-5';
const task = calibrationTask(`Invoke ${skill} via the Skill tool first.`);
const suite = { tasks: [task], grade, graderHash };
const piSuite = { tasks: [piTask], grade, graderHash };
const baselineSuite = { tasks: tasks.map(task => baselineTask(task)), grade: gradeDelivery, graderHash: deliveryHash };
const piBaselineSuite = { tasks: piBaselineTasks, grade: gradeDelivery, graderHash: deliveryHash };

// A pre-optimization baseline measures the pinned revision once per case and repetition.
// The full plan is a preview, not a grant to run twelve model sessions.
// Pass a Pi provider instead of a batch for a Pi preview.
function baselinePlan(batch, previewProvider) {
  if (batch !== undefined && !baselineBatches.includes(batch) && !resumePilots.includes(batch)) throw new Error('Invalid baseline batch');
  const provider = batch === undefined ? previewProvider : piProviderOf(batch);
  if (provider !== undefined && !piProviders.includes(provider)) throw new Error('Unknown Pi provider');
  const pi = provider !== undefined;
  const pilot = resumePilots.includes(batch);
  const full = pi ? piBaselineSuite : baselineSuite;
  const cases = revisedBatches.includes(batch) ? { ...full, tasks: full.tasks.filter(task => revisedCases.includes(task.id)) } : full;
  const repetitions = pilot ? 1 : 3;
  const sessions = pilot ? 1 : cases.tasks.length * repetitions;
  const budgets = { sessions, tokensPerAttempt: limits.tokensPerAttempt,
    tokensPerHost: sessions * limits.tokensPerAttempt, timeoutMs: pi ? 300000 : 180000 };
  const { plan, plugins } = experiment(cases, {
    baseline, candidate: baseline, selectedHosts: [pi ? 'pi' : 'claude'], repetitions, budgets, task: pilot ? 'resume' : undefined,
  });
  delete plan.arms.candidate;
  delete plugins.candidate;
  Object.assign(plan, { dataset: 'live', comparison: 'baseline', workflow: baselineWorkflow, effort: 'high',
    ...(pi ? { provider, models: { pi: piModel } } : { models: { claude: model } }),
    sessions, ...(batch ? { batch } : { dryRun: true }) });
  return { plan, plugins };
}

// Historical v2.8.0 is a separate reference, never a member of these interleaved pairs.
function comparisonPlan(batch, dryRun = true) {
  if (!isM7(batch)) throw new Error('Invalid comparison batch');
  const host = m7Batches[batch];
  const pi = host === 'pi';
  const prepared = experiment(pi ? piBaselineSuite : baselineSuite, {
    baseline: m7Arms.baseline.commit, candidate: m7Arms.candidate.commit, selectedHosts: [host], repetitions: 3,
    budgets: { ...comparisonLimits, timeoutMs: pi ? 300000 : 180000 },
  });
  Object.assign(prepared.plan, { batch, dataset: 'live', workflow: baselineWorkflow, effort: 'high',
    ...(pi ? { provider: piProviderOf(batch), models: { pi: piModel } } : { models: { claude: model } }) });
  if (!matchesScope(prepared.plan, host)) throw new Error('Comparison inputs changed');
  if (dryRun) prepared.plan.dryRun = true;
  return prepared;
}

function preparePlan(host, cases, timeoutMs, selection) {
  const prepared = experiment(cases, {
    baseline, candidate: baseline, selectedHosts: [host], repetitions: 1, budgets: { ...limits, timeoutMs },
  });
  Object.assign(prepared.plan, { dataset: 'live', workflow: 'explicit-skill-calibration', effort: 'high', ...selection });
  return prepared;
}

const calibrationPlan = batch => preparePlan('claude', suite, 180000, { batch, models: { claude: model } });
const piCalibrationPlan = (batch, provider = piProviderOf(batch) ?? defaultProvider) =>
  preparePlan('pi', piSuite, 300000, { batch, provider, models: { pi: piModel } });

// Fresh home in a disposable mount namespace. Only Claude's own CLI can use its read-only login.
function sandboxArgs(binary, dirs, spec, offline = false, comparisonArm) {
  const selected = baselineSuite.tasks.find(entry => entry.prompt === spec.prompt);
  if (!path.isAbsolute(binary) || path.basename(binary) !== 'claude' || spec.tools.join() !== 'read' ||
      !pinnedPlugin(spec.requested, comparisonArm) || !selected) throw new Error('Invalid calibration scope');
  return [
    ...mounts(binary, 'claude', dirs), ...(offline ? [] : ['--share-net']), '--dir', '/home/user/.claude',
    '--ro-bind', '/etc/resolv.conf', '/etc/resolv.conf', '--ro-bind', '/etc/ssl/certs/ca-certificates.crt', '/etc/ssl/certs/ca-certificates.crt',
    ...(offline ? [] : ['--ro-bind', path.join(os.homedir(), '.claude/.credentials.json'), '/home/user/.claude/.credentials.json']),
    '--', '/cli/claude', '--print', '--verbose', '--output-format', 'stream-json',
    '--include-partial-messages', '--no-session-persistence', '--no-chrome', '--restricted', '--strict-mcp-config',
    '--prompt-suggestions', 'false',
    '--permission-prompts', 'none', '--permission-mode', 'dontAsk', '--plugin-dir', '/plugin', '--add-dir', '/plugin',
    '--tools', allowed.join(','), '--allowedTools', `Skill(${selected.skill})`,
    '--disallowedTools', 'Read(//home/**),Read(//proc/**),Grep(//home/**),Grep(//proc/**),Glob(//home/**),Glob(//proc/**)',
    '--model', model, '--effort', 'high', ...(offline ? ['--input-format', 'stream-json'] : []),
  ];
}

const env = {
  ...environment, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', CLAUDE_CODE_MAX_RETRIES: '0', ANTHROPIC_MAX_RETRIES: '0',
};

// This is the sole networked process boundary. Never export it as an injectable host.
async function live(host, binary, batch) {
  if (!path.isAbsolute(binary) || path.basename(binary) !== host) throw new Error('Invalid binary');
  checkAvailable(host, undefined, batch);
  const pi = host === 'pi';
  const paired = isM7(batch);
  const pilot = resumePilots.includes(batch) || baselineBatches.includes(batch);
  const prepared = paired ? comparisonPlan(batch, false) : pilot ? baselinePlan(batch) : pi ? piCalibrationPlan(batch) : calibrationPlan(batch);
  const provider = prepared.plan.provider;
  const skills = [...new Set(prepared.plan.cases.map(task => (task.skill ?? 'aipilot:code-reviewer').replace(/^aipilot:/, '')))];
  let probe;
  if (pi) {
    for (const plugin of new Set(Object.values(prepared.plugins))) {
      probe = await probePi(binary, plugin, undefined, { provider, skills });
      if (probe.status !== 'selection-confirmed' || (paired && probe.hostVersion !== m7Versions.pi)) throw new Error('Pi preflight failed');
    }
  }
  const record = claimCalibration(host, undefined, prepared.plan.budgets, batch);
  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());
  function createHost(run, dirs, spec) {
    const { allowance } = run.budget;
    const arm = paired ? run.arm : undefined;
    const args = pi ? piSandboxArgs(binary, dirs, spec, false, provider, arm) : sandboxArgs(binary, dirs, spec, false, arm);
    const monitor = pi
      ? monitorPi(run, spec.requested, allowance, spec.skillBody, { provider, skillPath: spec.skillPath, scope: spec.scope })
      : monitorClaude(run, spec.requested, allowance);
    if (pi) monitor.evidence.hostVersion = probe.hostVersion;
    function start(_, io) {
      return new Promise((resolve, reject) => {
        const child = spawn('/usr/bin/bwrap', args, {
          cwd: dirs.project, env: pi ? piEnv : env, stdio: [pi ? 'ignore' : 'pipe', 'pipe', 'ignore'],
        });
        const kill = () => child.kill('SIGKILL');
        io.signal.addEventListener('abort', kill, { once: true });
        child.stdout.on('data', io.write).on('error', kill);
        child.stdin?.on('error', kill);
        child.on('error', reject);
        child.on('close', exitCode => {
          io.signal.removeEventListener('abort', kill);
          resolve({ exitCode });
        });
        child.stdin?.end(spec.prompt);
      });
    }
    return { start, monitor };
  }
  const chosen = paired || pilot ? (pi ? piBaselineSuite : baselineSuite) : pi ? piSuite : suite;
  const data = await runExperiment(chosen, prepared, controller.signal, createHost, record);
  const id = save(data, render(data, 'live'));
  return JSON.stringify({ id, batch, dataset: data.plan.dataset, host, provider: data.plan.provider, model: data.plan.models[host],
    attempts: data.attempts.length, stopReason: data.stopReason }) + '\n';
}

async function main(args) {
  if (args.length === 1 && args[0] === '--audit') return JSON.stringify(auditHistory(), null, 2) + '\n';
  if (args.length === 1 && args[0] === '--plan-claude-baseline') return JSON.stringify(baselinePlan().plan, null, 2) + '\n';
  const preview = Object.keys(m7Batches).find(key => args[0] === `--plan-${key}`);
  if (args.length === 1 && preview) return JSON.stringify(comparisonPlan(preview).plan, null, 2) + '\n';
  const previewPi = /^--plan-pi-(codexM|codexJ)-baseline$/.exec(args[0]);
  if (args.length === 1 && previewPi) return JSON.stringify(baselinePlan(undefined, previewPi[1]).plan, null, 2) + '\n';
  if (args.length !== 2) throw new Error('Expected one mode and argument');
  if (args[0] === '--report') return render(load(args[1]), 'live');
  const probing = /^--probe-pi(?:-(codexM|codexJ))?$/.exec(args[0]);
  if (probing) {
    const provider = probing[1] ?? defaultProvider;
    const skills = probing[1] ? ['code-reviewer', 'dev-builder', 'workflow-orchestrator'] : ['code-reviewer'];
    const probe = await probePi(args[1], snapshot(baseline), undefined, { provider, skills });
    if (probe.status !== 'selection-confirmed') process.exitCode = 2;
    return JSON.stringify(probe, null, 2) + '\n';
  }
  const batch = Object.keys(batches).find(key => args[0] === `--live-${key}`);
  if (batch) return live(batches[batch], args[1], batch);
  if (args[0] === '--live-pi-aa') return live('pi', args[1]);
  if (args[0] === '--live-claude-aa') return live('claude', args[1]);
  throw new Error('Explicit calibration required');
}

module.exports = { calibrationPlan, claimCalibration, piCalibrationPlan, baselinePlan, comparisonPlan, baselineSuite, piBaselineSuite,
  piBaselineBatches, sandboxArgs, env, suite };

if (require.main === module) {
  main(process.argv.slice(2)).then(result => process.stdout.write(result)).catch(error => {
    console.error(error.code === 'M4_CLAIMED' ? 'Benchmark allowance unavailable. No new session started.' :
      'Benchmark cannot proceed. Check the explicit mode, pinned revisions, prior results and isolated CLI prerequisites.');
    process.exitCode = 1;
  });
}
