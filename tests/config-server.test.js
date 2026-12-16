const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync, realpathSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { createInterface } = require('node:readline');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

const server = resolve(__dirname, '../skills/workflow-orchestrator/scripts/config-server.mjs');

// A synthetic home and PATH: two signed-in CLIs, no live credentials.
function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'aipilot-form-'));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  const bin = join(home, 'bin');
  const project = join(home, 'project');
  for (const dir of [bin, project, join(home, '.codex')]) mkdirSync(dir);
  const cli = (name, source) => writeFileSync(join(bin, name), `#!${process.execPath}\nconst args = process.argv.slice(2);\n${source}`, { mode: 0o700 });
  cli('claude', `
    if (args[0] === 'auth') console.log(JSON.stringify({ loggedIn: true }));
    else {
      const init = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
      console.log(JSON.stringify({ type: 'control_response', response: { request_id: init.request_id,
        response: { models: [{ value: 'opus', supportedEffortLevels: ['low', 'high'] }, { value: 'sonnet' }] } } }));
    }`);
  cli('codex', `console.error('Logged in using ChatGPT');`);
  writeFileSync(join(home, '.codex/models_cache.json'), JSON.stringify({ models: [
    { slug: 'coder', visibility: 'list', supported_reasoning_levels: [{ effort: 'medium' }] },
  ] }));
  const paths = {
    global: join(home, '.aipilot/agents.json'),
    project: join(home, '.aipilot/projects', `${createHash('sha256').update(realpathSync(project)).digest('hex')}.json`),
  };
  return { home, bin, project, paths };
}

// A minimal MCP client. `answer` decides each form; recorded forms let tests check what the user saw.
function client(t, { home, bin }, { elicitation = { form: {}, url: {} }, answer = () => ({ action: 'cancel' }), args = [], env = {} } = {}) {
  const child = spawn(process.execPath, [server, ...args], { env: { HOME: home, PATH: bin, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  t.after(() => child.kill());
  const waiting = new Map();
  const forms = [];
  const events = [];
  let id = 0;
  const write = message => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  createInterface({ input: child.stdout }).on('line', line => {
    const message = JSON.parse(line);
    if (message.method) events.push(message);
    if (message.method === 'elicitation/create') {
      forms.push(message.params);
      return write({ id: message.id, result: answer(message.params, forms.length - 1) });
    }
    waiting.get(message.id)?.(message);
  });
  const call = (method, params) => new Promise(done => {
    const requestId = ++id;
    waiting.set(requestId, done);
    write({ id: requestId, method, params });
  });
  const ready = call('initialize', { protocolVersion: '2025-06-18', capabilities: elicitation ? { elicitation } : {}, clientInfo: { name: 'test' } })
    .then(() => write({ method: 'notifications/initialized' }));
  const tool = async (args, progressToken) => {
    await ready;
    const reply = await call('tools/call', { name: 'configure', arguments: args, _meta: { progressToken } });
    return { text: reply.result.content[0].text, isError: !!reply.result.isError };
  };
  return { call, tool, forms, ready, events };
}

// Answer by field name, whatever ordering prefix the server added.
function pick(values) {
  return form => ({
    action: 'accept',
    content: Object.fromEntries(Object.keys(form.requestedSchema.properties).map(key => {
      const name = key.replace(/^\d+_/, '');
      return [key, values[name] ?? form.requestedSchema.properties[key].default];
    })),
  });
}

const read = path => JSON.parse(readFileSync(path, 'utf8'));

test('the server lists one configure tool and rejects unknown methods', async t => {
  const env = fixture(t);
  const { call, ready } = client(t, env);
  await ready;
  const { result } = await call('tools/list', {});
  assert.deepEqual(result.tools.map(tool => tool.name), ['configure']);
  assert.deepEqual(result.tools[0].inputSchema.required, ['projectDir']);
  assert.equal((await call('server/discover', {})).error.code, -32601);
});

test('only the Codex server offers the stage tool, never inside a routed CLI', async t => {
  const env = fixture(t);
  const names = async options => {
    const { call, ready } = client(t, env, options);
    await ready;
    return (await call('tools/list', {})).result.tools.map(tool => tool.name);
  };
  assert.deepEqual(await names({ args: ['--codex'] }), ['configure', 'stage']);
  assert.deepEqual(await names({}), ['configure']);
  assert.deepEqual(await names({ args: ['--codex'], env: { AIPILOT_ROUTED_STAGE: '1' } }), ['configure']);
  const { call, ready } = client(t, env, { args: ['--codex'] });
  await ready;
  const reply = await call('tools/call', { name: 'stage', arguments: { stage: 'dev-builder' } });
  assert.match(reply.result.content[0].text, /No shared Codex TUI control/);
});

test('only Codex shows the experimental TUI switch, which is off until the user turns it on', async t => {
  const env = fixture(t);
  const plain = client(t, env, { answer: pick({ scope: 'project', mode: 'simple', main: 'keep' }) });
  await plain.tool({ projectDir: env.project });
  assert.ok(!Object.keys(plain.forms[0].requestedSchema.properties).some(key => key.endsWith('codexTui')));
  assert.deepEqual(read(env.paths.project), { mode: 'simple' });

  for (const [value, saved] of [['keep', undefined], ['on', true], ['off', false], ['unset', undefined]]) {
    const codex = client(t, env, { args: ['--codex'], answer: pick({ scope: 'project', mode: 'simple', main: 'keep', codexTui: value }) });
    const result = await codex.tool({ projectDir: env.project });
    const field = codex.forms[0].requestedSchema.properties['04_codexTui'];
    assert.equal(field.default, 'keep');
    assert.deepEqual(field.enum, ['keep', 'on', 'off', 'unset']);
    assert.equal(read(env.paths.project).codexTuiSwitch, saved, value);
    assert.equal(/Codex TUI same-thread switching: on/.test(result.text), saved === true, value);
  }
});

test('discovery announces progress before the form only when the caller provides a progress token', async t => {
  const env = fixture(t);
  const { tool, events } = client(t, env);
  const args = { projectDir: env.project };
  await tool({ ...args, action: 'status' }, 'not-editing');
  for (const token of [0, 'discovery']) {
    await tool(args, token);
    assert.equal(events[0].method, 'notifications/progress');
    assert.equal(events[0].params.progressToken, token);
    assert.equal(events[0].params.progress, 0);
    assert.match(events[0].params.message, /models/);
    assert.equal(events.at(-1).method, 'elicitation/create');
    events.length = 0;
  }
  for (const token of [undefined, null, {}]) await tool(args, token);
  assert.deepEqual(events.map(event => event.method), Array(3).fill('elicitation/create'));
});

test('reselecting an existing model edits only its thinking level', async t => {
  const env = fixture(t);
  mkdirSync(join(env.home, '.aipilot/projects'), { recursive: true });
  const model = { model: 'claude/opus', thinking: 'high' };
  const saved = { mode: 'advanced', default: model, stages: { 'dev-builder': model } };
  writeFileSync(env.paths.project, JSON.stringify(saved));
  const flow = [pick({}), pick({ 'dev-builder': model.model }), pick({ 'dev-builder': 'low' })];
  const { tool, forms } = client(t, env, { answer: (form, index) => flow[index](form) });
  await tool({ projectDir: env.project });
  for (const form of forms.slice(0, 2)) assert.match(form.message, /select.*again.*thinking/i);
  assert.deepEqual(read(env.paths.project), { ...saved, stages: { 'dev-builder': { ...model, thinking: 'low' } } });
});

test('the user chooses scope, mode, main agent, stage models and supported thinking levels in order', async t => {
  const env = fixture(t);
  const answers = [
    pick({ scope: 'project', mode: 'advanced', main: 'claude/opus' }),
    pick({ 'dev-builder': 'codex/coder', 'code-reviewer': 'claude/sonnet' }),
    pick({ default: 'high', 'dev-builder': 'medium' }),
  ];
  const { tool, forms } = client(t, env, { answer: (form, index) => answers[index](form) });
  const result = await tool({ projectDir: env.project });
  assert.equal(result.isError, false);
  assert.match(result.text, /Saved project AIPilot settings[\s\S]*dev-builder: codex\/coder · medium/);
  assert.deepEqual(read(env.paths.project), {
    mode: 'advanced',
    default: { model: 'claude/opus', thinking: 'high' },
    stages: { 'dev-builder': { model: 'codex/coder', thinking: 'medium' } },
    judges: { 'code-reviewer': { model: 'claude/sonnet' } },
  });
  assert.equal(existsSync(env.paths.global), false);

  // Keys carry an ordering prefix; labels are readable; only models with levels get a thinking field.
  assert.deepEqual(Object.keys(forms[0].requestedSchema.properties), ['01_scope', '02_mode', '03_main']);
  assert.equal(forms[0].mode, 'form');
  assert.match(forms[0].message, new RegExp(`Project: ${env.project}`));
  assert.ok(forms[0].requestedSchema.properties['03_main'].enumNames.includes('Claude Code · opus'));
  assert.equal(Object.keys(forms[1].requestedSchema.properties).length, 8);
  assert.deepEqual(Object.keys(forms[2].requestedSchema.properties), ['01_default', '02_dev-builder']);
  assert.deepEqual(forms[2].requestedSchema.properties['01_default'].enum, ['default', 'low', 'high']);
});

test('simple mode skips stage forms and keeps dormant overrides; keep leaves values unchanged', async t => {
  const env = fixture(t);
  mkdirSync(join(env.home, '.aipilot/projects'), { recursive: true });
  const saved = { mode: 'advanced', default: { model: 'claude/opus' }, stages: { 'dev-builder': { model: 'codex/coder' } } };
  writeFileSync(env.paths.project, JSON.stringify(saved));
  const { tool, forms } = client(t, env, { answer: pick({ scope: 'project', mode: 'simple', main: 'keep' }) });
  assert.match((await tool({ projectDir: env.project })).text, /AIPilot · simple/);
  assert.equal(forms.length, 1);
  assert.deepEqual(read(env.paths.project), { ...saved, mode: 'simple' });
});

test('cancel or decline at any step saves nothing', async t => {
  for (const [step, action] of [[0, 'cancel'], [1, 'decline'], [2, 'cancel']]) {
    const env = fixture(t);
    const flow = [
      pick({ scope: 'global', mode: 'advanced', main: 'claude/opus' }),
      pick({ 'dev-builder': 'codex/coder' }),
      pick({}),
    ];
    const { tool } = client(t, env, { answer: (form, index) => index === step ? { action } : flow[index](form) });
    assert.equal((await tool({ projectDir: env.project })).text, 'AIPilot settings unchanged.');
    assert.equal(existsSync(join(env.home, '.aipilot')), false);
  }
});

test('choosing inherit for every stage leaves no empty override groups', async t => {
  const env = fixture(t);
  const flow = [pick({ scope: 'global', mode: 'advanced', main: 'unset' }), pick(Object.fromEntries(
    ['workflow-orchestrator', 'dev-builder', 'code-reviewer'].map(role => [role, 'inherit'])))];
  const { tool } = client(t, env, { answer: (form, index) => flow[index](form) });
  await tool({ projectDir: env.project });
  assert.deepEqual(read(env.paths.global), { mode: 'advanced' });
});

test('project inheritance shows the global stage model that the router will use', async t => {
  const env = fixture(t);
  mkdirSync(join(env.home, '.aipilot/projects'), { recursive: true });
  const model = { model: 'codex/coder', thinking: 'medium' };
  writeFileSync(env.paths.global, JSON.stringify({ stages: { 'dev-builder': model }, judges: { arbiter: model } }));
  writeFileSync(env.paths.project, JSON.stringify({ stages: { 'dev-builder': { model: 'claude/sonnet' } } }));
  const flow = [pick({ scope: 'project', mode: 'advanced' }), pick({ 'dev-builder': 'inherit' })];
  const { tool, forms } = client(t, env, { answer: (form, index) => flow[index](form) });
  const result = await tool({ projectDir: env.project });
  const fields = forms[1].requestedSchema.properties;
  assert.deepEqual(fields['05_dev-builder'].enumNames.slice(0, 2), ['Keep: claude/sonnet', 'Inherit global: codex/coder · medium']);
  assert.equal(fields['08_arbiter'].enumNames[0], 'Keep: Inherit global: codex/coder · medium');
  assert.equal(fields['01_workflow-orchestrator'].enumNames[1], 'Inherit the main agent');
  assert.deepEqual(read(env.paths.project), { mode: 'advanced' });
  assert.match(result.text, /dev-builder: codex\/coder · medium/);
});

test('an invalid choice is asked again with the reason, and a global follow-global mode is refused', async t => {
  const env = fixture(t);
  const flow = [pick({ scope: 'global', mode: 'inherit', main: 'keep' }), pick({ scope: 'global', mode: 'simple', main: 'unset' })];
  const { tool, forms } = client(t, env, { answer: (form, index) => flow[index](form) });
  assert.match((await tool({ projectDir: env.project })).text, /Saved global/);
  assert.match(forms[1].message, /Only a project can follow the global mode/);
  assert.deepEqual(read(env.paths.global), { mode: 'simple' });
});

test('without a verified project only global settings are offered', async t => {
  const env = fixture(t);
  const { tool, forms } = client(t, env, { answer: pick({ mode: 'simple', main: 'keep' }) });
  for (const projectDir of ['relative/path', join(env.home, 'missing')]) {
    await tool({ projectDir });
    assert.deepEqual(forms.at(-1).requestedSchema.properties['01_scope'].enum, ['global']);
  }
  assert.ok(!existsSync(join(env.home, '.aipilot/projects')));
});

test('status and shortcuts need no form, and hosts without forms are told where to configure', async t => {
  const env = fixture(t);
  const { tool, forms } = client(t, env, { elicitation: null });
  assert.match((await tool({ projectDir: env.project, action: 'status' })).text, /AIPilot · simple[\s\S]*Current host/);
  assert.match((await tool({ projectDir: env.project, action: 'advanced' })).text, /Saved project[\s\S]*AIPilot · advanced/);
  assert.match((await tool({ projectDir: env.project, action: 'simple', scope: 'global' })).text, /Saved global/);
  assert.deepEqual(read(env.paths.project), { mode: 'advanced' });
  assert.deepEqual(read(env.paths.global), { mode: 'simple' });
  const refused = await tool({ projectDir: env.project });
  assert.equal(refused.isError, true);
  assert.match(refused.text, /cannot show AIPilot settings forms/);
  assert.equal(forms.length, 0);
  assert.equal(readdirSync(join(env.home, '.aipilot/projects')).length, 1);
});
