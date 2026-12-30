const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const test = require('node:test');
const { editConfig, loadConfig, quickConfig } = require('../extensions/lib/config.ts');
const { route, configureJudge } = require('../extensions/lib/routing.ts');

const skillsRoot = path.resolve(__dirname, '../skills');
const config = {
  default: { model: 'one/spec' },
  stages: { 'dev-builder': { model: 'two/team/build', thinking: 'high' } },
  judges: { 'code-reviewer': { model: 'one/spec', thinking: 'low' }, arbiter: { model: 'two/team/build' } },
};

function context() {
  const spec = { provider: 'one', id: 'spec' };
  const build = { provider: 'two', id: 'team/build' };
  const router = { provider: 'aipilot', id: 'auto', api: 'pi-virtual' };
  return {
    cwd: process.cwd(),
    scopedModels: [{ model: build }, { model: { provider: 'logged-out', id: 'missing' } }],
    modelRegistry: { getAvailable: () => [spec, router, build] },
  };
}

function tempPaths(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-routing-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { global: path.join(dir, 'global.json'), project: path.join(dir, '.pi/aipilot.json') };
}

function picker(...steps) {
  return {
    notify() {},
    select(title, options) {
      const step = steps.shift();
      if (typeof step === 'function') return step(options);
      if (!step) return undefined;
      const selected = options.find(option => option.startsWith(step));
      assert.ok(selected, `${step} missing from ${title}`);
      return selected;
    },
  };
}

test('simple mode hides all overrides and status creates no settings', async t => {
  const paths = tempPaths(t);
  const ui = picker('Project', options => {
    assert.ok(options.some(label => label.startsWith('Main agent')));
    assert.ok(!options.some(label => label.startsWith('dev-builder')));
    return undefined;
  });
  ui.notify = message => assert.match(message, /simple[\s\S]*Current host/);
  const ctx = { ...context(), ui };
  quickConfig(ctx, paths, 'status');
  await editConfig(ctx, paths, () => []);
  assert.equal(fs.existsSync(paths.project), false);
  assert.equal(fs.existsSync(paths.global), false);
});

test('quick switches preserve stage and judge settings while changing both effective routes', t => {
  const paths = tempPaths(t);
  fs.mkdirSync(path.dirname(paths.project));
  fs.writeFileSync(paths.project, JSON.stringify(config));
  const ctx = { ...context(), ui: picker() };
  for (const mode of ['simple', 'advanced']) {
    quickConfig(ctx, paths, mode);
    const saved = loadConfig(paths);
    assert.deepEqual(saved, { ...config, mode });
    assert.equal(dispatch({ messages: batch(build) }, saved).model.id, mode === 'simple' ? 'spec' : 'team/build');
    const judge = { agent: 'reviewer', task: '[aipilot:arbiter] decide' };
    configureJudge(judge, ctx, saved);
    assert.equal(judge.model, mode === 'simple' ? 'one/spec' : 'two/team/build');
    assert.equal(judge.context, 'fresh');
  }
});

test('advanced mode can inherit the current physical model without a setup wizard', t => {
  const paths = tempPaths(t);
  const ctx = { ...context(), ui: picker(), model: { provider: 'one', id: 'spec' }, thinkingLevel: 'medium' };
  quickConfig(ctx, paths, 'advanced');
  assert.deepEqual(loadConfig(paths).default, { model: 'one/spec', thinking: 'medium' });
  assert.throws(() => quickConfig(ctx, paths, 'advanced drop'), /Use/);
});

test('the picker lists available physical models only, with scoped models first', async t => {
  const paths = tempPaths(t);
  const ui = picker('Global', 'Main agent', options => {
    assert.deepEqual(options, ['two/team/build', 'one/spec']);
    return 'one/spec';
  }, 'Use Pi setting', 'Change mode', 'Advanced:', 'dev-builder', 'two/team/build', options => {
    assert.deepEqual(options, ['Use Pi setting', 'off', 'high']);
    return 'high';
  }, 'Save and use');
  const result = await editConfig({ ...context(), ui }, paths, () => ['off', 'high']);
  assert.equal(result.activate, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(paths.global)), { mode: 'advanced', default: config.default, stages: config.stages });
  assert.equal(fs.existsSync(paths.project), false);
});

test('a project overrides only the selected roles and removing an override restores inheritance', async t => {
  const paths = tempPaths(t);
  fs.writeFileSync(paths.global, JSON.stringify(config));
  const edit = (...steps) => editConfig({ ...context(), ui: picker('Project', ...steps) }, paths, () => ['low']);
  await edit('dev-builder', 'one/spec', 'low', 'Save');
  assert.deepEqual(loadConfig(paths), { ...config, stages: { 'dev-builder': { model: 'one/spec', thinking: 'low' } } });
  assert.deepEqual(loadConfig({ global: paths.global }), config);
  await edit('dev-builder', 'Remove override', 'Save');
  assert.deepEqual(loadConfig(paths), config);
});

test('cancelling the picker discards unsaved changes', async t => {
  const paths = tempPaths(t);
  const ui = picker('Global', 'Main agent', 'one/spec', 'off', undefined);
  await editConfig({ ...context(), ui }, paths, () => ['off']);
  assert.equal(fs.existsSync(paths.global), false);
});

test('an empty local catalog prompts for login when attempting to pick a model', async t => {
  const paths = tempPaths(t);
  const ui = picker('Global', 'Main agent');
  const messages = [];
  ui.notify = message => messages.push(message);
  const ctx = { ...context(), ui, modelRegistry: { getAvailable: () => [] } };
  await editConfig(ctx, paths);
  assert.match(messages[0], /login/);
  assert.equal(fs.existsSync(paths.global), false);
});

test('Manual is selectable without models and leaves all of the advanced choices intact', async t => {
  const paths = tempPaths(t);
  fs.writeFileSync(paths.global, JSON.stringify(config));
  const ui = picker('Global', 'Change mode', options => {
    assert.deepEqual(options.map(option => option.split(':')[0]), ['Manual', 'Simple', 'Advanced']);
    assert.match(options[0], /host’s controls/);
    assert.match(options[1], /entire workflow/);
    assert.match(options[2], /each stage/);
    return options[0];
  }, options => {
    assert.ok(!options.some(option => option.startsWith('Main agent') || option.startsWith('dev-builder')));
    return 'Save and use';
  });
  const ctx = { ...context(), ui, modelRegistry: { getAvailable: () => [] } };
  assert.deepEqual(await editConfig(ctx, paths), { activate: true });
  assert.deepEqual(loadConfig(paths), { ...config, mode: 'manual' });
  const withModels = { ...context(), ui: picker() };
  quickConfig(withModels, paths, 'advanced --global');
  assert.deepEqual(loadConfig(paths), { ...config, mode: 'advanced' });
  quickConfig(ctx, paths, 'manual');
  assert.deepEqual(loadConfig(paths), { ...config, mode: 'manual' });
});

test('Manual prevents aipilot/auto from routing or rewriting tagged judges', () => {
  const saved = { ...config, mode: 'manual' };
  const failed = { model: { provider: 'two', id: 'team/build' }, thinkingLevel: 'high' };
  for (const request of [{ messages: batch(build) }, { reason: 'direct' }, { reason: 'retry', failed }]) {
    assert.throws(() => dispatch(request, saved), /Use \/model/);
  }
  const input = { agent: 'reviewer', task: '[aipilot:arbiter] check' };
  configureJudge(input, context(), saved);
  assert.deepEqual(input, { agent: 'reviewer', task: '[aipilot:arbiter] check' });
});

test('invalid settings report their path and cannot silently change the route', t => {
  const paths = tempPaths(t);
  for (const value of ['{', 'null', '{"stages":{"typo":{}}}', '{"default":{"model":"missing-provider"}}',
    '{"judges":{"arbiter":{"model":"one/spec","thinking":"typo"}}}']) {
    fs.writeFileSync(paths.global, value);
    assert.throws(() => loadConfig(paths), /global\.json/);
  }
});

function batch(...calls) {
  return [
    { role: 'assistant', content: calls.map(([name, args], i) => ({ type: 'toolCall', name, arguments: args, id: String(i) })) },
    ...calls.map(([, , isError], i) => ({ role: 'toolResult', toolCallId: String(i), isError })),
  ];
}
const build = ['aipilot_stage', { stage: 'dev-builder', workItem: 'feature.md' }];
const readSkill = stage => ['read', { path: path.join(skillsRoot, stage, 'SKILL.md') }];
const dispatch = (request, overrides = config) => route({ messages: [], thinkingLevel: 'medium', reason: 'continuation', ...request }, context(), overrides, skillsRoot);

test('a successful handoff changes the next request and persists the stage across compaction', () => {
  const { state, model, thinkingLevel } = dispatch({ messages: batch(build) });
  assert.deepEqual(state, { stage: 'dev-builder', workItem: 'feature.md', explicit: true });
  assert.equal(model.id, 'team/build');
  assert.equal(thinkingLevel, 'high');
  assert.equal(dispatch({ state, reason: 'user' }).model.id, 'team/build');
  assert.equal(dispatch({ state, messages: batch(readSkill('dev-plan-builder')) }).state, state);
  assert.equal(dispatch({ state, messages: batch(['aipilot_stage', { stage: 'workflow-orchestrator' }]) }).model.id, 'spec');
});

test('only a successful, unambiguous read of a bundled main skill infers a stage', () => {
  const read = readSkill('dev-builder');
  assert.equal(dispatch({ messages: batch(read) }).model.id, 'team/build');
  for (const messages of [batch([...read, true]), batch([...build, true]), batch(read, readSkill('design-spec-builder')),
    batch(['read', { path: '/other/skills/dev-builder/SKILL.md' }]), batch(readSkill('code-reviewer'))]) {
    assert.equal(dispatch({ messages }).state, undefined);
  }
});

test('direct requests use the default, while retries stay on the failed physical model', () => {
  const state = dispatch({ messages: batch(build) }).state;
  assert.equal(dispatch({ state, reason: 'direct' }).model.id, 'spec');
  const failed = { model: { provider: 'two', id: 'team/build' }, thinkingLevel: 'high' };
  assert.deepEqual(dispatch({ reason: 'retry', failed }), failed);
});

test('a missing model or recursive virtual route fails instead of sending context elsewhere', () => {
  assert.throws(() => dispatch({}, {}), /default model/);
  for (const model of ['aipilot/auto', 'logged-out/missing']) {
    assert.throws(() => dispatch({}, { default: { model } }), /unavailable/);
  }
});

test('tagged reviewer calls use the configured judge in a fresh context without changing other requests', () => {
  for (const [role, model] of [['code-reviewer', 'one/spec:low'], ['arbiter', 'two/team/build']]) {
    const input = { agent: 'reviewer', task: `[aipilot:${role}] check`, context: 'fork', options: { context: 'fork', agentScope: 'user' } };
    const originalOptions = input.options;
    configureJudge(input, context(), config);
    assert.equal(input.model, model);
    assert.equal(input.context, 'fresh');
    assert.deepEqual(input.options, { agentScope: 'user' });
    assert.deepEqual(originalOptions, { context: 'fork', agentScope: 'user' });
    assert.equal(input.async, false);
  }
  const unrelated = { agent: 'reviewer', task: 'other review' };
  configureJudge(unrelated, context(), config);
  assert.equal(unrelated.model, undefined);
});
