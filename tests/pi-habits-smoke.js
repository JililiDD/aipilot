// Opt-in: node tests/pi-habits-smoke.js /absolute/path/to/pi
// Uses a synthetic model, so it needs no login and no quota.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createInterface } = require('node:readline');

function fixture(pi) {
  const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let judge;
  pi.registerTool({
    name: 'subagent', label: 'Stub', description: 'Capture a judge assignment without launching an agent',
    parameters: { type: 'object', properties: { agent: { type: 'string' }, task: { type: 'string' } } },
    async execute(_id, input) {
      judge = input.task;
      return { content: [{ type: 'text', text: 'Stub result' }], details: {} };
    },
  });
  function stream(model, context) {
    const events = createAssistantMessageEventStream();
    const messages = JSON.stringify(context.messages);
    const isLearning = messages.includes('You maintain the personal habits');
    const callsJudge = messages.includes('call-judge') && !judge;
    const text = messages.includes('A model proposed') ? '{"requirements":[]}' : isLearning
      ? JSON.stringify({ changes: [{ action: 'add', id: 'synthetic', category: 'product', rule: 'Synthetic rule', reason: 'r' }] })
      : JSON.stringify({ session: messages.includes('Synthetic rule'), judge: judge?.includes('Synthetic rule') });
    const message = {
      role: 'assistant', provider: model.provider, model: model.id, api: model.api, timestamp: Date.now(),
      content: callsJudge ? [{ type: 'toolCall', id: 'call', name: 'subagent', arguments: { agent: 'reviewer', task: '[aipilot:code-reviewer] synthetic' } }]
        : [{ type: 'text', text }],
      stopReason: callsJudge ? 'toolUse' : 'stop',
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { ...cost, total: 0 } },
    };
    setTimeout(() => {
      events.push({ type: 'start', partial: { ...message, content: [], stopReason: 'pending' } });
      events.push({ type: 'done', reason: message.stopReason, message });
      events.end(message);
    }, isLearning ? 1_500 : 0);
    return events;
  }
  pi.registerProvider('local', {
    baseUrl: 'https://example.invalid', api: 'local', apiKey: 'synthetic-only', stream, streamSimple: stream,
    models: [{ id: 'model', name: 'model', reasoning: false, input: ['text'], cost, contextWindow: 128000, maxTokens: 2048 }],
  });
}

async function main() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aipilot-habits-'));
  const agent = path.join(home, 'agent');
  const sessions = path.join(agent, 'sessions', '--app--');
  const file = path.join(home, '.aipilot', 'habits.json');
  fs.mkdirSync(sessions, { recursive: true });
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify({ mode: 'manual', habits: [] }));
  fs.writeFileSync(path.join(sessions, 'a.jsonl'), JSON.stringify({
    type: 'message', timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'user', content: 'delete the subtitle' },
  }));
  fs.writeFileSync(path.join(home, 'fixture.ts'), `import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';\nexport default ${fixture}`);
  const child = spawn(process.argv[2], [
    '--mode', 'rpc', '--offline', '--no-context-files', '--no-extensions', '-e', path.resolve(__dirname, '..'),
    '-e', './fixture.ts', '--model', 'local/model',
  ], { cwd: home, env: { HOME: home, PATH: process.env.PATH, PI_CODING_AGENT_DIR: agent }, stdio: ['pipe', 'pipe', 'inherit'] });
  const events = [];
  let wake = () => {};
  child.on('exit', code => { events.push({ type: 'exit', code }); wake(); });
  createInterface({ input: child.stdout }).on('line', line => { events.push(JSON.parse(line)); wake(); });
  const send = message => child.stdin.write(JSON.stringify(message) + '\n');
  async function next(matches) {
    const deadline = Date.now() + 15_000;
    for (;;) {
      const index = events.findIndex(event => event.type === 'exit' || matches(event));
      if (index >= 0) {
        const [event] = events.splice(0, index + 1).slice(-1);
        assert.notEqual(event.type, 'exit', 'Pi must keep running');
        return event;
      }
      assert.ok(Date.now() < deadline, 'Timed out');
      await new Promise(resolve => { wake = resolve; setTimeout(resolve, 500); });
    }
  }
  try {
    send({ type: 'prompt', message: '/aipilot-habits learn all' });
    await next(event => event.method === 'notify' && /is learning/.test(event.message));
    // Replacing the session makes the context of the running learner stale.
    send({ type: 'new_session' });
    await next(event => event.type === 'response' && event.command === 'new_session');
    while (fs.existsSync(`${file}.lock`)) await new Promise(resolve => setTimeout(resolve, 100));
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).habits, [], 'Pi aborts the learner, so nothing is half stored');
    send({ type: 'prompt', message: '/aipilot-habits learn all' });
    await next(event => event.method === 'notify' && /Learned: Synthetic rule/.test(event.message));
    send({ type: 'prompt', message: 'call-judge' });
    const { message } = await next(event => event.type === 'message_end' && event.message.role === 'assistant' && event.message.stopReason === 'stop');
    assert.deepEqual(JSON.parse(message.content[0].text), { session: true, judge: true });
    console.log('Pi: a new session stops the learner safely, the next run learns, and the habit reaches the session and the judge.');
  } finally {
    child.kill();
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
