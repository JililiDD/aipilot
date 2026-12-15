// Opt-in: node tests/pi-routing-smoke.js /absolute/path/to/pi
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

function fixture(pi) {
  const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  pi.on('session_start', async (_event, ctx) => {
    if (pi.getActiveTools().includes('aipilot_stage')) throw new Error('Routing active before opt-in');
    await pi.setModel(ctx.modelRegistry.find('aipilot', 'auto'));
  });
  let judge;
  pi.registerTool({
    name: 'subagent', label: 'Stub', description: 'Capture a judge assignment without launching an agent',
    parameters: { type: 'object', properties: { agent: { type: 'string' }, task: { type: 'string' } } },
    async execute(_id, input) {
      judge = [input.model, input.options.context];
      return { content: [{ type: 'text', text: 'Stub result' }], details: {} };
    },
  });
  let index = 0;
  function stream(model, context) {
    const events = createAssistantMessageEventStream();
    const calls = [
      ['aipilot_stage', { stage: 'product-spec-builder', workItem: 'example.md' }],
      ['aipilot_stage', { stage: 'dev-builder', workItem: 'example.md' }],
      ['subagent', { agent: 'reviewer', task: '[aipilot:code-reviewer] synthetic' }],
    ];
    const call = calls[index++];
    const messages = context.messages;
    const summary = JSON.stringify({
      judge, hasStageTool: getCurrentTools(messages).some(tool => tool.name === 'aipilot_stage'),
      hasRequest: JSON.stringify(messages).includes('original-request'),
      hasCommand: JSON.stringify(messages).includes('Begin with its Start section.'),
      results: messages.filter(message => message.role === 'toolResult' && !message.isError).length,
    });
    const content = call
      ? [{ type: 'toolCall', name: call[0], id: `call-${index}`, arguments: call[1] }]
      : [{ type: 'text', text: summary }];
    const message = {
      role: 'assistant', provider: model.provider, model: model.id, api: model.api, content,
      timestamp: Date.now(), stopReason: call ? 'toolUse' : 'stop',
      usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { ...cost, total: 0 } },
    };
    queueMicrotask(() => {
      events.push({ type: 'start', partial: { ...message, content: [], stopReason: 'pending' } });
      events.push({ type: 'done', reason: message.stopReason, message });
      events.end(message);
    });
    return events;
  }
  for (const provider of ['local-one', 'local-two']) {
    pi.registerProvider(provider, {
      baseUrl: 'https://example.invalid', api: provider, apiKey: 'synthetic-only', stream, streamSimple: stream,
      models: ['start', 'spec', 'build'].map(id => ({ id, name: id, reasoning: true, input: ['text'], cost, contextWindow: 128000, maxTokens: 2048 })),
    });
  }
}

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'aipilot-pi-'));
try {
  const agent = path.join(cwd, 'agent');
  fs.mkdirSync(agent);
  fs.writeFileSync(path.join(cwd, 'fixture.ts'), `import { createAssistantMessageEventStream, getCurrentTools } from '@earendil-works/pi-ai';\nexport default ${fixture}`);
  fs.writeFileSync(path.join(agent, 'aipilot.json'), JSON.stringify({
    default: { model: 'local-one/start' },
    judges: { 'code-reviewer': { model: 'local-two/spec', thinking: 'high' } },
    stages: {
      'product-spec-builder': { model: 'local-one/spec' }, 'dev-builder': { model: 'local-two/build' },
    },
  }));
  const output = execFileSync(process.argv[2], [
    '--agent-dir', agent, '--offline', '--no-context-files', '--no-session', '--no-extensions',
    '-e', path.resolve(__dirname, '..'), '-e', './fixture.ts', '--model', 'local-one/start',
    '--mode', 'json', '-p', '/aipilot original-request',
  ], { cwd, env: { HOME: cwd, PATH: process.env.PATH }, encoding: 'utf8', timeout: 15000 });
  const messages = output.trim().split('\n').map(line => JSON.parse(line))
    .filter(event => event.type === 'message_end' && event.message.role === 'assistant').map(event => event.message);
  assert.deepEqual(messages.map(message => `${message.provider}/${message.model}`), [
    'local-one/start', 'local-one/spec', 'local-two/build', 'local-two/build',
  ]);
  assert.deepEqual(JSON.parse(messages.at(-1).content[0].text), {
    hasStageTool: true, hasRequest: true, hasCommand: true, results: 3, judge: ['local-two/spec:high', 'fresh'],
  });
  console.log('Pi: routed start → spec → build across two synthetic providers in one session.');
} finally {
  fs.rmSync(cwd, { recursive: true, force: true });
}
