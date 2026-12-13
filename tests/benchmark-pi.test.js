const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { probePi } = require('../benchmarks/pi-probe');
const { calibrationPlan } = require('../benchmarks/calibrate');

const plugin = calibrationPlan().plugins.baseline;
const binary = '/opt/fixture/pi';
const model = { provider: 'codexM', id: 'gpt-6-sol', name: 'GPT-6 Sol (codexM)', reasoning: true, baseUrl: 'private' };
const command = { name: 'skill:code-reviewer', source: 'skill', sourceInfo: { path: '/plugin/skills/code-reviewer/SKILL.md' } };

// No real executable, account or model in tests. Inspect every input at the process boundary.
function fakePi({ models = [model], commands = [command], state = {}, version = '1.10.0', corrupt = false, method = 'setStatus' } = {}) {
  const calls = [];
  function invoke(file, args, opts) {
    assert.equal(file, '/usr/bin/bwrap');
    assert.ok(args.includes('--unshare-all') && !args.includes('--share-net') && !args.includes('--bind'));
    assert.ok(!args.some(arg => arg.includes('/sessions') || arg.includes('/settings.json')));
    assert.equal(opts.env.PI_OFFLINE, '1');
    assert.doesNotMatch(Object.keys(opts.env).join(), /KEY|TOKEN|SECRET/);
    assert.ok(opts.timeout > 0);
    const flags = args.slice(args.indexOf('--') + 2);
    calls.push(flags);
    if (flags[0] === '--version') return `${version}\n`;
    for (const flag of ['--offline', '--no-extensions', '--no-mcp', '--no-context-files', '--no-approve', '--no-tools', '--no-session', '--no-skills']) {
      assert.ok(flags.includes(flag), flag);
    }
    assert.equal(flags[flags.indexOf('--skill') + 1], command.sourceInfo.path);
    assert.equal(flags[flags.indexOf('--extension') + 1], '/opt/ext/index.ts');
    assert.ok(!args.some(arg => arg.includes('models.json')));
    assert.equal(args[args.indexOf('/home/user/.pi/agent/auth.json') - 2], '--ro-bind');
    assert.equal(flags[flags.indexOf('--mode') + 1], 'rpc');
    const mount = args.indexOf('/plugin');
    assert.equal(args[mount - 2], '--ro-bind');
    const bytes = fs.readFileSync(path.join(args[mount - 1], 'skills/code-reviewer/SKILL.md'));
    assert.ok(bytes.equals(plugin.files.find(f => f.name === 'skills/code-reviewer/SKILL.md').bytes));
    const data = {
      get_available_models: { models }, get_commands: { commands },
      get_state: { model, thinkingLevel: 'high', messageCount: 0, pendingMessageCount: 0, isStreaming: false, ...state },
    };
    const responses = opts.input.trim().split('\n').map(line => {
      const query = JSON.parse(line);
      assert.deepEqual(Object.keys(query), ['type']);
      assert.ok(Object.hasOwn(data, query.type));
      return JSON.stringify({ type: 'response', command: query.type, success: true, data: data[query.type] });
    });
    responses.push(JSON.stringify({ type: 'extension_ui_request', method, statusKey: 'private' }));
    return corrupt ? 'private invalid RPC' : responses.reverse().join('\n') + '\n';
  }
  return { invoke, calls };
}

test('Pi probes only pinned discovery, exact provider/model and high effort, never invocation or a prompt', async () => {
  const { invoke, calls } = fakePi({ models: [model, { ...model, provider: 'other' }] });
  const result = await probePi(binary, plugin, invoke);
  assert.equal(result.host, 'pi');
  assert.equal(result.hostVersion, '1.10.0');
  assert.equal(result.provider, 'codexM');
  assert.equal(result.modelId, model.id);
  assert.equal(result.skillListed, true);
  assert.equal(result.observedEffort, 'high');
  assert.equal(result.status, 'selection-confirmed');
  assert.equal(result.live, false);
  assert.equal(result.pluginHash, plugin.identity.hash);
  assert.doesNotMatch(JSON.stringify(result), /private|baseUrl|invoked|sessionId/);
  assert.equal(calls.length, 3);
  const flags = calls.at(-1);
  for (const [flag, expected] of [['--provider', 'codexM'], ['--model', model.id], ['--thinking', 'high']]) {
    assert.equal(flags[flags.indexOf(flag) + 1], expected);
  }
});

test('Pi refuses aliases, ambiguous catalogs, unpinned skills and silent selection changes', async () => {
  for (const [patch, status] of [
    [{ models: [{ ...model, provider: 'codex' }] }, 'provider-unconfirmed'],
    [{ models: [{ ...model, name: 'Sol 6.0 Mini' }] }, 'model-unconfirmed'],
    [{ models: [{ ...model, id: 'unsafe:high' }] }, 'model-unconfirmed'],
    [{ models: [{ ...model, id: 'gpt-6.2-sol' }] }, 'model-unconfirmed'],
    [{ models: [model, { ...model }] }, 'model-ambiguous'],
    [{ commands: [command, command] }, 'skill-unconfirmed'],
    [{ commands: [{ ...command, sourceInfo: { path: '/other' } }] }, 'skill-unconfirmed'],
    [{ state: { model: { ...model, id: 'private-fallback' } } }, 'selection-mismatch'],
    [{ state: { model: { ...model, provider: 'other' } } }, 'selection-mismatch'],
    [{ state: { model: { ...model, reasoning: false } } }, 'selection-mismatch'],
    [{ state: { model: { ...model, name: 'Other' } } }, 'selection-mismatch'],
    [{ state: { thinkingLevel: 'medium' } }, 'selection-mismatch'],
    [{ state: { pendingMessageCount: 1 } }, 'selection-mismatch'],
    [{ state: { messageCount: 1 } }, 'selection-mismatch'],
    [{ version: '0.0.0' }, 'version-unconfirmed'],
  ]) {
    const { invoke, calls } = fakePi(patch);
    const result = await probePi(binary, plugin, invoke);
    assert.equal(result.status, status);
    assert.equal(result.live, false);
    assert.doesNotMatch(JSON.stringify(result), /private|baseUrl/);
    assert.ok(calls.length < 3 || status === 'selection-mismatch');
  }
  await assert.rejects(probePi(binary, plugin, fakePi({ method: 'confirm' }).invoke), /Unexpected/);
  await assert.rejects(probePi('pi', plugin, () => assert.fail('relative binary executed')), /binary/);
  await assert.rejects(probePi(binary, plugin, fakePi({ corrupt: true }).invoke), error => !error.message.includes('private'));
});
