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
    else if (args.includes('--model')) {
      const fs = require('node:fs');
      const input = fs.readFileSync(0, 'utf8');
      if (input.includes('wait for cancellation')) {
        fs.writeFileSync('child.pid', String(process.pid));
        setTimeout(() => process.exit(1), 10000);
      } else if (!input.includes('empty report')) {
        console.log(JSON.stringify({ args, input, cwd: process.cwd(), nested: process.env.AIPILOT_ROUTED_STAGE }));
      }
    } else {
      // A test can change the Claude catalog and slow its discovery through files in the home directory.
      const fs = require('node:fs');
      const resolveHomeFile = name => require('node:path').join(process.env.HOME, name);
      const init = JSON.parse(fs.readFileSync(0, 'utf8'));
      const models = fs.existsSync(resolveHomeFile('claude-models.json')) ? JSON.parse(fs.readFileSync(resolveHomeFile('claude-models.json'), 'utf8'))
        : [{ value: 'opus', supportedEffortLevels: ['low', 'high'] }, { value: 'sonnet' }];
      const delay = fs.existsSync(resolveHomeFile('discovery-delay')) ? Number(fs.readFileSync(resolveHomeFile('discovery-delay'), 'utf8')) : 0;
      setTimeout(() => console.log(JSON.stringify({ type: 'control_response', response: { request_id: init.request_id,
        response: { models } } })), delay);
    }`);
  cli('codex', `if (args[0] === 'login') console.error('Logged in using ChatGPT'); else console.log(JSON.stringify(args));`);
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
      forms.push({ ...message.params, shownAt: Date.now() });
      return Promise.resolve(answer(message.params, forms.length - 1)).then(result => write({ id: message.id, result }));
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
  const judge = async (args, progressToken) => {
    await ready;
    const reply = await call('tools/call', { name: 'judge', arguments: args, _meta: { progressToken } });
    return { text: reply.result.content[0].text, isError: !!reply.result.isError };
  };
  return { call, tool, judge, forms, ready, events, cancel: () => write({ method: 'notifications/cancelled', params: { requestId: id } }) };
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

test('the server offers settings and independent judges and rejects unknown methods', async t => {
  const env = fixture(t);
  const { call, ready } = client(t, env);
  await ready;
  const { result } = await call('tools/list', {});
  assert.deepEqual(result.tools.map(tool => tool.name), ['configure', 'habits', 'judge']);
  assert.equal(result.tools[2].annotations.readOnlyHint, true);
  assert.equal(result.tools[2].annotations.openWorldHint, true);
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
  assert.deepEqual(await names({ args: ['--codex'] }), ['configure', 'habits', 'judge', 'stage']);
  assert.deepEqual(await names({}), ['configure', 'habits', 'judge']);
  assert.deepEqual(await names({ args: ['--codex'], env: { AIPILOT_ROUTED_STAGE: '1' } }), ['configure']);
  const { call, ready } = client(t, env, { args: ['--codex'] });
  await ready;
  const reply = await call('tools/call', { name: 'stage', arguments: { stage: 'dev-builder' } });
  assert.match(reply.result.content[0].text, /No shared Codex TUI control/);
});

function review(t) {
  const env = fixture(t);
  mkdirSync(join(env.home, '.aipilot/projects'), { recursive: true });
  const args = { role: 'code-reviewer', projectDir: env.project, handoff: 'Review feature.md, task 1, files: main.js' };
  const configure = (thinking = 'high') => writeFileSync(env.paths.project, JSON.stringify({
    mode: 'advanced', judges: { 'code-reviewer': { model: 'claude/opus', thinking } },
  }));
  return { env, args, configure };
}

test('judge uses the effective project route on every call, never the parent thread', async t => {
  const { env, args, configure } = review(t);
  const { judge, events } = client(t, env, { args: ['--codex'] });
  assert.match((await judge(args)).text, /fresh judge.*without asking/i);
  writeFileSync(env.paths.global, JSON.stringify({ default: { model: 'codex/coder', thinking: 'medium' } }));
  for (const effort of ['high', 'low']) {
    configure(effort);
    const result = await judge(args, 0);
    assert.equal(result.isError, false, result.text);
    assert.ok(result.text.startsWith(`[AIPilot judge: code-reviewer · claude/opus@${effort}`));
    assert.match(result.text, /document handoff/);
    const child = JSON.parse(result.text.split('\n').find(line => line.startsWith('{')));
    assert.equal(child.cwd, realpathSync(env.project));
    assert.equal(child.nested, '1');
    assert.ok(child.input.includes(args.handoff));
    assert.deepEqual(child.args.slice(0, 2), ['--model', 'opus']);
    assert.equal(child.args[child.args.indexOf('--effort') + 1], effort);
    assert.ok(child.args.includes('Read,Grep,Glob') && !child.args.includes('--resume'));
    assert.match(result.text, /reverify.*judge/i);
  }
  assert.deepEqual(events.map(event => event.params.progressToken), [0, 0]);
  const arbitration = await judge({ ...args, role: 'arbiter' });
  assert.match(arbitration.text, /codex\/coder@medium/);
  assert.deepEqual(JSON.parse(arbitration.text.split('\n').find(line => line.startsWith('["'))),
    ['exec', '--ephemeral', '--sandbox', 'read-only', '--model', 'coder', '-c', 'model_reasoning_effort="medium"', '-']);
  assert.equal(events.length, 2);
});

test('judge rejects nested calls, invalid inputs and route failures without fallback', async t => {
  const { env, args, configure } = review(t);
  configure();
  const { judge } = client(t, env);
  const nested = client(t, env, { env: { AIPILOT_ROUTED_STAGE: '1' } });
  assert.equal((await nested.judge(args)).isError, true);
  for (const change of [{ role: 'dev-builder' }, { projectDir: '.' }, { projectDir: join(env.home, 'missing') },
    { handoff: ' ' }, { handoff: 'x'.repeat(64001) }, { model: 'codex/coder' }, { write: true },
    { anchor: '--output=x' }, { role: 'arbiter', anchor: 'HEAD' }, { handoff: 'empty report' }]) {
    const result = await judge({ ...args, ...change });
    assert.equal(result.isError, true, result.text);
  }
  configure('max');
  const failure = await judge(args);
  assert.equal(failure.isError, true);
  assert.match(failure.text, /unavailable.*Stop/);
});

test('cancelling judge terminates the running CLI and leaves the server responsive', async t => {
  const { env, args, configure } = review(t);
  configure();
  const { judge, cancel, call } = client(t, env);
  const result = judge({ ...args, handoff: 'wait for cancellation' });
  const path = join(env.project, 'child.pid');
  for (let i = 0; i < 150 && !existsSync(path); i++) await new Promise(resolve => setTimeout(resolve, 20));
  const pid = Number(readFileSync(path, 'utf8'));
  cancel();
  assert.equal((await result).isError, true);
  assert.deepEqual((await call('ping', {})).result, {});
  for (let i = 0; i < 50; i++) {
    try { process.kill(pid, 0); } catch (error) { assert.equal(error.code, 'ESRCH'); return; }
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.fail('Judge survived cancellation');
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

async function resolveCachePath({ home, bin }) {
  const cache = await import('../skills/workflow-orchestrator/scripts/catalog-cache.mjs');
  return cache.resolveCatalogPath(home, { PATH: bin });
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(check) {
  for (let i = 0; i < 100 && !check(); i++) await wait(50);
  assert.ok(check(), 'condition not reached');
}

test('discovery announces progress before the form only when the caller provides a progress token', async t => {
  const env = fixture(t);
  const { tool, events } = client(t, env);
  const args = { projectDir: env.project };
  await tool({ ...args, action: 'status' }, 'not-editing');
  const cachePath = await resolveCachePath(env);
  for (const token of [0, 'discovery']) {
    rmSync(cachePath, { force: true });
    await tool(args, token);
    assert.equal(events[0].method, 'notifications/progress');
    assert.equal(events[0].params.progressToken, token);
    assert.equal(events[0].params.progress, 0);
    assert.match(events[0].params.message, /models/);
    assert.equal(events.at(-1).method, 'elicitation/create');
    events.length = 0;
  }
  for (const token of [undefined, null, {}]) {
    rmSync(cachePath, { force: true });
    await tool(args, token);
  }
  await tool(args, 'cached');
  assert.deepEqual(events.map(event => event.method), Array(4).fill('elicitation/create'));
});

function createCachedFixture(t) {
  const env = fixture(t);
  return client(t, env).tool({ projectDir: env.project }).then(() => env);
}

test('the first form uses the cached catalog while discovery runs', async t => {
  const env = await createCachedFixture(t);
  writeFileSync(join(env.home, 'claude-models.json'), JSON.stringify([{ value: 'fable', supportedEffortLevels: ['max'] }]));
  writeFileSync(join(env.home, 'discovery-delay'), '2000');
  const { tool, forms, ready } = client(t, env);
  await ready;
  const started = Date.now();
  await tool({ projectDir: env.project });
  assert.ok(forms[0].shownAt - started < 500, `first form took ${forms[0].shownAt - started} ms`);
  assert.ok(forms[0].requestedSchema.properties['03_main'].enum.includes('claude/opus'));
});

test('a finished discovery replaces the cache with only model IDs and levels', async t => {
  const env = await createCachedFixture(t);
  const cachePath = await resolveCachePath(env);
  assert.deepEqual(read(cachePath).models, [
    { model: 'claude/opus', thinking: ['low', 'high'] }, { model: 'claude/sonnet', thinking: [] },
    { model: 'codex/coder', thinking: ['medium'] },
  ]);
  writeFileSync(join(env.home, 'claude-models.json'), JSON.stringify([{ value: 'fable', supportedEffortLevels: ['max'] }]));
  await client(t, env).tool({ projectDir: env.project });
  await waitFor(() => read(cachePath).models[0].model === 'claude/fable');
});

test('the thinking page uses the refreshed catalog once discovery finishes', async t => {
  const env = await createCachedFixture(t);
  writeFileSync(join(env.home, 'claude-models.json'), JSON.stringify([{ value: 'opus', supportedEffortLevels: ['low', 'high', 'max'] }]));
  writeFileSync(join(env.home, 'discovery-delay'), '300');
  const flow = [
    async form => { await wait(900); return pick({ scope: 'project', mode: 'simple', main: 'claude/opus' })(form); },
    pick({ default: 'max' }),
  ];
  const { tool, forms } = client(t, env, { answer: (form, index) => flow[index](form) });
  assert.equal((await tool({ projectDir: env.project })).isError, false);
  assert.deepEqual(forms[1].requestedSchema.properties['01_default'].enum, ['default', 'low', 'high', 'max']);
  assert.deepEqual(read(env.paths.project).default, { model: 'claude/opus', thinking: 'max' });
});

test('saving refuses a choice that the refreshed catalog no longer lists', async t => {
  const env = await createCachedFixture(t);
  writeFileSync(join(env.home, 'claude-models.json'), JSON.stringify([{ value: 'sonnet' }]));
  writeFileSync(join(env.home, 'discovery-delay'), '600');
  const flow = [pick({ scope: 'project', mode: 'simple', main: 'claude/opus' }), pick({ default: 'high' })];
  const { tool } = client(t, env, { answer: (form, index) => flow[index](form) });
  const started = Date.now();
  const result = await tool({ projectDir: env.project });
  assert.ok(Date.now() - started >= 600, 'the save did not wait for discovery');
  assert.equal(result.isError, true);
  assert.match(result.text, /unchanged: Main agent: claude\/opus · high is no longer available/);
  assert.equal(existsSync(env.paths.project), false);
});

test('the form waits for discovery when the cache is unusable or empty', async t => {
  const env = fixture(t);
  for (const content of ['not json', JSON.stringify({ models: [] })]) {
    mkdirSync(join(env.home, '.aipilot'), { recursive: true });
    writeFileSync(await resolveCachePath(env), content);
    const { tool, forms, events } = client(t, env);
    await tool({ projectDir: env.project }, 'progress');
    assert.equal(events[0].method, 'notifications/progress', content);
    assert.deepEqual(forms[0].requestedSchema.properties['03_main'].enum.slice(2), ['claude/opus', 'claude/sonnet', 'codex/coder']);
  }
});

test('the first form does not use a cache from another CLI search path', async t => {
  const env = await createCachedFixture(t);
  const differentBin = join(env.home, 'other-bin');
  mkdirSync(differentBin);
  const { tool, forms, events } = client(t, { ...env, bin: differentBin });
  await tool({ projectDir: env.project }, 'refresh');
  assert.equal(events[0].method, 'notifications/progress');
  assert.deepEqual(forms[0].requestedSchema.properties['03_main'].enum, ['keep', 'unset']);
});

function setUpKeptModels(t) {
  const env = fixture(t);
  mkdirSync(join(env.home, '.aipilot/projects'), { recursive: true });
  const model = { model: 'claude/opus', thinking: 'high' };
  // The fixture lists opus with low and high, so the release stage keeps a level that the catalog omits.
  const saved = {
    mode: 'advanced', default: model,
    stages: { 'dev-builder': model, 'release-builder': { model: 'claude/opus', thinking: 'max' } },
    judges: { 'code-reviewer': { model: 'claude/sonnet' } },
  };
  writeFileSync(env.paths.project, JSON.stringify(saved));
  const run = async thinking => {
    const flow = [pick({}), pick({}), pick(thinking)];
    const { tool, forms } = client(t, env, { answer: (form, index) => flow[index](form) });
    assert.equal((await tool({ projectDir: env.project })).isError, false);
    return forms;
  };
  return { env, model, saved, run };
}

test('each settings page opens with its step title', async t => {
  const { run } = setUpKeptModels(t);
  const forms = await run({});
  assert.deepEqual(forms.map(form => form.message.split('\n')[0]), [
    'Step 1 · Choosing mode.', 'Step 2 · Stage models. Thinking levels are set on the next page.', 'Last step · Thinking levels.',
  ]);
  assert.equal(forms[1].message, 'Step 2 · Stage models. Thinking levels are set on the next page.');
  assert.equal(forms[2].message, 'Last step · Thinking levels.');
});

test('the thinking page offers each kept model with levels, starting from its saved level', async t => {
  const { run } = setUpKeptModels(t);
  const fields = (await run({}))[2].requestedSchema.properties;
  // Inherited roles and models without levels stay off the page.
  assert.deepEqual(Object.keys(fields), ['01_default', '02_dev-builder', '03_release-builder']);
  assert.deepEqual(Object.values(fields).map(field => field.default), ['high', 'high', 'max']);
  assert.deepEqual(fields['03_release-builder'].enum, ['default', 'low', 'high', 'max']);
  assert.equal(fields['03_release-builder'].enumNames.at(-1), 'max (saved)');
});

test('an unchanged thinking page keeps every saved assignment', async t => {
  const { env, saved, run } = setUpKeptModels(t);
  await run({});
  assert.deepEqual(read(env.paths.project), saved);
});

test('a kept model saves the level chosen on the thinking page', async t => {
  const { env, model, saved, run } = setUpKeptModels(t);
  await run({ 'dev-builder': 'low' });
  assert.deepEqual(read(env.paths.project).stages['dev-builder'], { ...model, thinking: 'low' });
  await run({ 'dev-builder': 'default' });
  assert.deepEqual(read(env.paths.project), { ...saved, stages: { ...saved.stages, 'dev-builder': { model: 'claude/opus' } } });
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
  assert.deepEqual(forms.map(form => Object.keys(form.requestedSchema.properties)), [['01_scope', '02_mode', '03_main'], ['01_default']]);
  assert.equal(forms[1].message, 'Last step · Thinking levels.');
  assert.deepEqual(read(env.paths.project), { ...saved, mode: 'simple' });
});

test('Manual explains all three modes and saves only the mode, including when inherited', async t => {
  const env = fixture(t);
  mkdirSync(join(env.home, '.aipilot/projects'), { recursive: true });
  const saved = {
    mode: 'advanced', default: { model: 'claude/opus', thinking: 'high' },
    stages: { 'dev-builder': { model: 'codex/coder' } },
    judges: { arbiter: { model: 'claude/sonnet' } }, codexTuiSwitch: true,
  };
  writeFileSync(env.paths.project, JSON.stringify(saved));
  for (const mode of ['manual', 'inherit']) {
    if (mode === 'inherit') writeFileSync(env.paths.global, JSON.stringify({ mode: 'manual' }));
    const { tool, forms, judge } = client(t, env, { args: ['--codex'], answer: (form, index) => {
      assert.equal(index, 0, 'Manual must not open a thinking or stage page');
      return pick({ mode, main: 'unset', codexTui: 'off' })(form);
    } });
    const result = await tool({ projectDir: env.project });
    assert.equal(result.isError, false, result.text);
    assert.match(result.text, /AIPilot · manual/);
    assert.doesNotMatch(result.text, /claude\/opus|same-thread switching: on/);
    assert.deepEqual(read(env.paths.project), { ...saved, mode });
    assert.equal(forms[0].requestedSchema.properties['02_mode'].default, mode === 'manual' ? 'advanced' : 'manual');
    assert.deepEqual(forms[0].requestedSchema.properties['02_mode'].enum, ['manual', 'simple', 'advanced', 'inherit']);
    for (const [label, explanation] of [
      ['Manual', /Switch models yourself/], ['Simple', /one main model for the entire workflow/], ['Advanced', /model for each stage/],
    ]) {
      assert.match(forms[0].message.split('\n').find(line => line.startsWith(`${label}:`)), explanation);
    }
    assert.match((await judge({ role: 'arbiter', projectDir: env.project, handoff: 'Check the approach.' })).text, /fresh judge/);
    if (mode === 'inherit') {
      await tool({ projectDir: env.project, action: 'advanced' });
      assert.deepEqual(read(env.paths.project), saved);
    }
  }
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
    assert.equal(existsSync(env.paths.global) || existsSync(env.paths.project), false);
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
  assert.match(forms[1].message, /^Step 1 · Choosing mode\.\n⚠ Only a project can follow the global mode/);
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
  assert.equal(forms[0].message.split('\n')[1], 'No project was detected, so only global settings are available.');
});

test('without signed-in CLIs the first page says how to get models', async t => {
  const env = fixture(t);
  for (const name of ['claude', 'codex']) rmSync(join(env.bin, name));
  const { tool, forms } = client(t, env);
  await tool({ projectDir: env.project });
  assert.equal(forms[0].message.split('\n').at(-1), 'No signed-in CLI models were found. Sign in to a CLI to choose its models.');
});

test('status and shortcuts need no form, and hosts without forms are told where to configure', async t => {
  const env = fixture(t);
  const { tool, forms } = client(t, env, { elicitation: null });
  assert.match((await tool({ projectDir: env.project, action: 'status' })).text, /AIPilot · simple[\s\S]*Current host/);
  assert.match((await tool({ projectDir: env.project, action: 'manual' })).text, /Saved project[\s\S]*AIPilot · manual/);
  assert.deepEqual(read(env.paths.project), { mode: 'manual' });
  assert.match((await tool({ projectDir: env.project, action: 'advanced' })).text, /Saved project[\s\S]*AIPilot · advanced/);
  assert.match((await tool({ projectDir: env.project, action: 'simple', scope: 'global' })).text, /Saved global/);
  assert.deepEqual(read(env.paths.project), { mode: 'advanced' });
  assert.deepEqual(read(env.paths.global), { mode: 'simple' });
  const refused = await tool({ projectDir: env.project });
  assert.equal(refused.isError, true);
  assert.match(refused.text, /cannot show AIPilot settings forms/);
  assert.equal(forms.length, 0);
  assert.equal(readdirSync(join(env.home, '.aipilot/projects')).length, 1);
  const printMode = client(t, env, { env: { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' } });
  const printRefused = await printMode.tool({ projectDir: env.project });
  assert.equal(printRefused.isError, true);
  assert.match(printRefused.text, /cannot show AIPilot settings forms/);
  assert.equal(printMode.forms.length, 0);
});
