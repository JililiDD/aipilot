// Opt-in: node tests/benchmark-habit-learning-smoke.js /absolute/path/to/pi [/path/to/auth-extension]
// Runs the evaluation harness in real Pi sessions without network, login or quota. Needs Linux and Bubblewrap.
// First a scripted provider answers. Then Pi's own Anthropic transport builds the request, which cannot leave.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { preparePlan, runBatch, runCase, liveTransport } = require('../benchmarks/habit-learning');
const { caseById } = require('../benchmarks/habit-learning-cases');

// Loaded in place of the network. It takes the same hooks as the real transport.
function scripted(pi) {
  pi.registerProvider('anthropic', {
    api: 'anthropic-messages',
    streamSimple(model, context, options) {
      const stream = createAssistantMessageEventStream();
      const prompt = context.messages[0].content[0].text;
      void (async () => {
        await options.onPayload?.({ model: model.id, max_tokens: options.maxTokens, messages: context.messages,
          thinking: { type: 'adaptive' }, output_config: { effort: options.reasoning } }, model);
        await options.fetch('data:,ok', { body: JSON.stringify({ model: model.id, output_config: { effort: options.reasoning } }) });
        const changes = prompt.startsWith('A model proposed') ? undefined
          : prompt.includes('副标题') ? [{ action: 'add', id: 'no-repeat', category: 'product', rule: '删除重复说明', reason: 'r' }]
            : prompt.includes('我已经授权修复时') ? [{ action: 'update', id: 'review-first', category: 'collaboration',
              rule: '缺陷先给方案等我选；已授权修复时，小且易撤回的可直接做。', reason: 'r' }]
              : prompt.includes('结束吧') ? 'broken' : [];
        const text = changes === 'broken' ? 'no json here' : JSON.stringify(changes ? { changes } : { requirements: [] });
        const message = { role: 'assistant', provider: model.provider, model: model.id, api: model.api, timestamp: Date.now(),
          content: [{ type: 'text', text }], stopReason: 'stop',
          usage: { input: 7, output: 3, cacheRead: 0, cacheWrite: 0, totalTokens: 10, cost: { total: 0 } } };
        stream.push({ type: 'start', partial: { ...message, content: [] } });
        stream.push({ type: 'done', reason: 'stop', message });
        stream.end(message);
      })();
      return stream;
    },
  });
}

async function main() {
  const [binary, authExtension] = process.argv.slice(2);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'habit-eval-smoke-'));
  try {
    const run = async (name, cases, transport) => {
      const prepared = preparePlan({ case: cases });
      return runBatch(prepared.plan, id => runCase(caseById(id), prepared, binary, transport), path.join(dir, name));
    };
    const write = (name, value) => {
      fs.writeFileSync(path.join(dir, name), value);
      return path.join(dir, name);
    };
    const offline = { network: false, authFile: write('key.json', JSON.stringify({ anthropic: { type: 'api_key', key: 'synthetic' } })),
      extensions: [write('scripted.ts', `import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';\nexport default ${scripted}`)] };
    const { runs, stop } = await run('scripted', 'H02,H10,H21,H23,H27', offline);
    assert.equal(stop, null);
    assert.deepEqual(runs.map(entry => [entry.id, entry.status, entry.issues, entry.calls.length]),
      [['H02', 'review', [], 2], ['H10', 'pass', [], 1], ['H21', 'fail', [], 1], ['H23', 'review', [], 1], ['H27', 'pass', [], 1]]);
    assert.equal(runs[0].calls[0].productEffort, 'low', 'the product still asks for low');
    assert.equal(runs[0].calls[0].wire[0].request.effort, 'high');
    assert.equal(runs[0].calls[0].payload.effort, 'high');
    assert.equal(runs[0].tokens.totalTokens, 20);
    assert.equal(runs[2].checks[0].check, 'learn-failed', 'an unreadable reply is a miss, not a pass');
    assert.match(runs[0].calls[0].prompt, /EARLIER MESSAGES, already processed\n\[2026-02-20T10:00 库存工具\]/);
    console.log('Scripted provider: command, question, state update and grading passed.');

    const login = { anthropic: { type: 'oauth', access: 'sk-ant-oat01-synthetic', refresh: 'synthetic', expires: Date.now() + 3600000 } };
    const real = { ...liveTransport(authExtension), network: false, authFile: write('oauth.json', JSON.stringify(login)) };
    const blocked = await run('transport', 'H01', real);
    const [record] = blocked.runs;
    assert.equal(record.status, 'unmeasured');
    assert.match(blocked.stop, /^H01: provider-error/);
    const [call] = record.calls;
    assert.equal(call.wire.length, 1, 'no retry');
    const { model, effort, topLevelEffort, thinking, maxTokens, tools, system, messages } = call.wire[0].request;
    console.log('Anthropic request:', JSON.stringify({ model, effort, topLevelEffort, thinking, maxTokens, tools, system: system?.map(block => block.text),
      messages: messages.map(entry => [entry.role, entry.output_config ?? entry.content?.length]) }));
    assert.deepEqual([model, effort, tools], ['claude-sonnet-5-6', 'high', 0]);
    console.log('Built-in transport: model and effort confirmed on the request. Nothing was sent.');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
