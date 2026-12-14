// Opt-in native Pi protocol check. No login, shared network, live transport or results directory.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { piCalibrationPlan, baselinePlan, comparisonPlan, piBaselineSuite } = require('../benchmarks/calibrate');
const { schedule } = require('../benchmarks/contract');
const { prepare, withWorkspace } = require('../benchmarks/workspace');
const { piEnv, piProbeArgs, piSandboxArgs, piTask } = require('../benchmarks/pi-host');
const { monitorPi, skillPath } = require('../benchmarks/pi-monitor');
const { execute } = require('../benchmarks/adapter');

// Pi loads this function as its only provider extension inside the disposable namespace.
function fixture(pi, skill, reads, provider) {
  const { createAssistantMessageEventStream } = require('@earendil-works/pi-ai');
  const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let turn = 0;
  function stream(model) {
    const events = createAssistantMessageEventStream();
    const read = ++turn === 1;
    const content = read ? [...reads, skill].map((path, i) => ({
      type: 'toolCall', id: `fixture-${i}`, name: 'review_read', arguments: { path },
    })) : [{ type: 'text', text: 'synthetic ✓' }];
    const message = {
      role: 'assistant', provider: model.provider, model: model.id, api: model.api, content,
      responseId: `m${turn}`, timestamp: Date.now(), thinkingLevel: 'high', stopReason: read ? 'toolUse' : 'stop',
      usage: { input: 10, output: 5, cacheRead: 2, cacheWrite: 1, totalTokens: 18, cost: { ...cost, total: 0 } },
    };
    queueMicrotask(() => {
      events.push({ type: 'start', partial: { ...message, content: [], stopReason: 'pending' } });
      events.push({ type: 'done', reason: message.stopReason, message });
      events.end(message);
    });
    return events;
  }
  pi.registerProvider(provider, {
    baseUrl: 'https://example.invalid', api: 'offline-test', apiKey: 'synthetic-only', stream, streamSimple: stream,
    models: [{ id: 'gpt-6-sol', name: 'GPT-6 Sol', reasoning: true, input: ['text'], cost, contextWindow: 128000, maxTokens: 2048 }],
  });
}

async function check(binary, provider = 'codexM', id, arm) {
  const { plan, plugins } = arm ? comparisonPlan('m7-pi-codexJ') : id ? baselinePlan(undefined, provider) : piCalibrationPlan(undefined, provider);
  const run = [...schedule(plan)].find(entry => (!id || entry.task === id) && (!arm || entry.arm === arm));
  const task = id ? piBaselineSuite.tasks.find(entry => entry.id === id) : piTask;
  const reads = id ? [Object.keys(task.files)[0], `/project/${Object.keys(task.files).at(-1)}`] : ['policy.md', '/project/billing.js'];
  if (arm === 'candidate') {
    reads.push('/plugin/skills/workflow-orchestrator/references/diagram-rules.md');
    if (task.skill === 'aipilot:dev-builder') reads.push('/plugin/skills/dev-builder/references/approach-decisions.md');
  }
  return withWorkspace(plugins[run.arm], task, async dirs => {
    function invoke(args) {
      assert.ok(args.includes('--unshare-all'));
      assert.ok(!args.some(arg => /--share-net|auth\.json|codex-accounts|credentials/.test(arg)));
      return execFileSync('/usr/bin/bwrap', args, { cwd: dirs.project, env: piEnv, timeout: 10000, killSignal: 'SIGKILL',
        maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
    }
    const spec = prepare(run, task, dirs);
    assert.equal(spec.skillPath, id ? `/plugin/skills/${task.skill.replace('aipilot:', '')}/SKILL.md` : skillPath);
    const script = `module.exports = pi => (${fixture})(pi, ${[spec.skillPath, reads, provider].map(v => JSON.stringify(v)).join(', ')});`;
    fs.writeFileSync(path.join(dirs.home, 'fixture.js'), script, { flag: 'wx' });
    const monitor = monitorPi(run, spec.requested, plan.budgets.tokensPerAttempt, spec.skillBody,
      { provider, skillPath: spec.skillPath, scope: spec.scope });
    monitor.evidence.hostVersion = invoke(piProbeArgs(binary, dirs, 'version')).toString().trim();
    const calls = [];
    const { metrics, reply } = await execute(run, spec, {
      timeoutMs: 15000, monitor, observe(type) { if (type === 'tool-end') calls.push(type); },
      start(_, io) {
        const output = invoke(piSandboxArgs(binary, dirs, spec, true, provider, arm));
        for (let i = 0; i < output.length; i += 113) io.write(output.subarray(i, i + 113));
        return { exitCode: 0 };
      },
    });
    assert.deepEqual(metrics.issues, []);
    assert.equal(calls.length, reads.length + 1);
    assert.equal(metrics.calibration.skillRead, true);
    assert.equal(metrics.calibration.agree, true);
    assert.equal(metrics.usage.total, 36);
    assert.equal(metrics.usage.reasoning, null);
    assert.equal(reply, 'synthetic ✓');
    assert.equal(metrics.calibration.provider, provider);
    if (id) assert.equal(metrics.calibration.invokedSkill, task.skill);
    return metrics.hostVersion;
  });
}

async function main(binary) {
  const version = await check(binary);
  for (const id of ['bug', 'feature', 'review', 'resume']) await check(binary, 'codexJ', id);
  for (const arm of ['baseline', 'candidate']) await check(binary, 'codexJ', 'feature', arm);
  console.log(`Pi ${version}: synthetic protocol passed (legacy codexM review, four codexJ cases and M5/M6 feature with on-demand references; 36 scripted tokens each).`);
}

if (require.main === module) main(process.argv[2]).catch(error => {
  console.error(error.code === 'ERR_ASSERTION' ? error.message : 'Offline Pi check failed. Supply a trusted native Pi executable.');
  process.exitCode = 1;
});
