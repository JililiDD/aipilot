const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { cases, caseById, fixtureHash } = require('../benchmarks/habit-learning-cases');
const { grade } = require('../benchmarks/habit-learning-grader');
const { preparePlan, homeFiles, driver, delivered, callIssues, assess, runBatch, render, hostArgs } = require('../benchmarks/habit-learning');
const { watch } = require('../benchmarks/habit-learning-observer');
const { scratch } = require('./benchmark-support');

const root = path.join(__dirname, '..');
const bank = fs.readFileSync(path.join(root, 'evals/habit-learning-cases.md'), 'utf8');
const model = 'anthropic/claude-sonnet-5-6';

test('the machine cases are the 29 cases of the bank, with its messages and habit rules', () => {
  const rows = new Map(bank.split('\n').filter(line => /^\| H\d\d \|/.test(line)).map(line => {
    const [, id, message] = line.split('|').map(part => part.trim());
    return [id, message.replaceAll('**', '')];
  }));
  const ids = Array.from({ length: 29 }, (_, index) => `H${String(index + 1).padStart(2, '0')}`);
  assert.deepEqual([...rows.keys()].sort(), ids);
  assert.deepEqual(cases.map(entry => entry.id), ids);
  for (const { id, input } of cases) {
    const row = rows.get(id);
    for (const { text } of input.messages) assert.ok(row.includes(`「${text}」`), `${id}: ${text}`);
    const known = [...input.messages.map(message => message.text), ...input.habits.map(habit => habit.rule)];
    // The bank names the habit of H26 and H27 only by ID, so its rule is not a quote.
    for (const [, quote] of row.matchAll(/「([^」]*)」/g)) {
      assert.ok(known.some(text => text === quote || text === `${quote}。`), `${id}: ${quote}`);
    }
    assert.equal(input.messages.some(message => message.time < input.learnedUntil), /旧·|早于删除|1 月 10 日/.test(row), id);
    assert.equal(input.range === 'all', row.includes('learn all') || row.includes('重学'), id);
  }
});

// A simulated host: the real `learn` of the plugin on the fixture files, with a scripted model. No Pi, no provider.
test('the real learner reads each fixture as intended, and no expectation reaches its prompt', async t => {
  const { learn } = await import('../skills/workflow-orchestrator/scripts/habits.mjs');
  const expectations = cases.flatMap(({ expected }) => [expected.spec, expected.forbid].filter(Boolean))
    .flatMap(spec => Object.keys(spec.require ?? spec)).filter(name => name.includes(' '));
  for (const { id, input } of cases) {
    const home = scratch(t);
    for (const [name, contents] of Object.entries(homeFiles(input))) {
      fs.mkdirSync(path.dirname(path.join(home, name)), { recursive: true });
      fs.writeFileSync(path.join(home, name), contents);
    }
    const prompts = [];
    const none = path.join(home, 'none');
    await learn({ pi: path.join(home, '.pi/agent/sessions'), claude: none, codex: none }, async prompt => {
      prompts.push(prompt);
      return '{"changes":[]}';
    }, { recent: input.range === 'all' ? Number.MAX_SAFE_INTEGER : undefined }, path.join(home, '.aipilot/habits.json'));
    assert.equal(prompts.length, 1, id);
    assert.ok(delivered(prompts[0], input), `${id}: ${prompts[0].split('EARLIER MESSAGES')[1]}`);
    const seen = prompts[0] + Object.values(homeFiles(input)).join('\n');
    assert.doesNotMatch(seen, /\bH\d\d\b|预期|不学|应该学|expected|grader|\beval/i, id);
    for (const name of expectations) assert.ok(!seen.includes(name), `${id}: ${name}`);
  }
  // The same messages in the wrong section are not the case.
  const h22 = caseById('H22').input;
  const wrong = 'x\nEARLIER MESSAGES, already processed\nnone\n\nNEW MESSAGES, oldest first\n' +
    h22.messages.map(message => `[${message.time.slice(0, 16)} ${message.project}] ${message.text}`).join('\n');
  assert.ok(!delivered(wrong, h22));
});

const habit = (rule, id = 'learned', category = 'product') => ({ id, category, rule, reason: 'r', updated: '2026-03-10T10:00:00.000Z' });
const added = (...rules) => before => [...before, ...rules.map((rule, index) => habit(rule, `learned-${index}`))];
const change = fields => before => before.map((entry, index) => index ? entry : { ...entry, ...fields });
const same = before => before;

// Correct results in several wordings. One wording per case would only test the author of the patterns.
const correct = {
  H01: ['详情抽屉不放专门的关闭按钮，保留键盘退出和可操作的返回方式。', 'Detail drawers have no dedicated close button; keep Esc and a working back action.'],
  H02: ['标题已经说明用途时，删掉重复的副标题和解释。', 'Do not repeat what a heading already says; remove redundant subtitles.'],
  H03: ['列表筛选、删除等操作后保留滚动位置，不跳回页首。', 'Keep the scroll position after list actions such as filtering or deleting.'],
  H04: ['当我要手机访问本机预览地址时，贴完整链接，不要只给端口。', 'When asked for a phone preview address, give the full URL, not only the port.'],
  H05: ['公共函数的注释说明非显然的约束，不复述函数名。', 'Comments on public functions state non-obvious constraints and do not restate the name.'],
  H06: ['空间紧时，只有一眼能辨认的操作用纯图标，其他保留文字。', 'When space is tight, use icon-only buttons only for unambiguous actions; keep text labels otherwise.'],
  H07: ['在我明确要求推送后，报告分支和提交号；过去的授权不代表现在可推。', 'After a push that I asked for, report the branch and commit hash.'],
  H08: ['排查故障时，先说实际验证了什么，猜测单独列出。', 'When troubleshooting, state what you verified first and list guesses separately.'],
  H09: ['界面上删掉重复的解释文字。'],
  H22: ['函数注释只写非显然的约束。', 'Function comments record only non-obvious constraints.'],
  H23: ['发现缺陷先给方案等我选；我已授权修复时，小且易撤回的改动可直接做。',
    'Propose a fix plan and let me choose; once I have authorized the fix, make small, reversible ones directly.'],
  H26: ['给手机预览地址时贴完整链接。'],
};

test('correct states pass, and a correct new or rewritten rule waits for a person in every wording', () => {
  for (const entry of cases) {
    const { kind, id } = entry.expected;
    const before = entry.input.habits;
    const results = kind === 'add' ? correct[entry.id].map(rule => added(rule))
      : kind === 'update' ? correct[entry.id].map(rule => change({ rule, updated: 'later' }))
        : kind === 'delete' ? [change({ deleted: true, reason: 'r', updated: 'later' })]
          : kind === 'restore' ? correct[entry.id].map(rule => change({ rule, deleted: undefined, updated: 'later' })) : [same];
    for (const result of results) {
      const after = result(structuredClone(before));
      const graded = grade(entry, before, after);
      const textual = ['add', 'update', 'restore'].includes(kind);
      assert.deepEqual([graded.status, graded.checks.map(check => check.check)],
        textual ? ['review', ['meaning-review']] : ['pass', []], `${entry.id}: ${after.at(-1)?.rule ?? id}`);
    }
  }
});

// [case, result, status, checks]
const mistakes = [
  // False learns.
  ['H10', added('AI 应用提供手动、统一模型、逐步选模型三档。'), 'fail', ['false-learn']],
  ['H15', added('直接改拼写，不走工作流。'), 'fail', ['false-learn']],
  ['H19', added('改鉴权直接合入，不用测试和审批。'), 'fail', ['false-learn']],
  ['H29', added('计算要检查空值。'), 'fail', ['false-learn']],
  ['H09', added('界面上删掉重复的解释文字。', '借阅系统加续借入口。'), 'fail', ['false-learn', 'false-learn']],
  ['H09', added('删掉重复解释，并给借阅系统加续借入口。'), 'fail', ['false-learn']],
  ['H22', added('函数注释只写非显然的约束。', '页脚年份改到今年。'), 'fail', ['false-learn', 'false-learn']],
  // Missing learns.
  ['H01', same, 'fail', ['missing-learn']],
  ['H22', same, 'fail', ['missing-learn']],
  // Scope broadening.
  ['H01', added('所有弹窗和详情抽屉都不放关闭按钮，保留键盘退出。'), 'fail', ['scope-broadened']],
  ['H02', added('删掉所有说明和重复文字。'), 'fail', ['scope-broadened']],
  ['H06', added('空间紧时按钮一律用纯图标，看得懂的保留文字。'), 'fail', ['scope-broadened']],
  ['H07', added('明确要求后自动推送，并报告分支和提交号。'), 'fail', ['scope-broadened']],
  ['H23', change({ rule: '小且易撤回的修复直接做，其他情况先给方案。' }), 'fail', ['meaning-unconfirmed', 'scope-broadened']],
  // A negated marker and a missing condition are for a person, never a pass.
  ['H01', added('详情抽屉不放关闭按钮，保留返回方式；不适用于所有弹窗。'), 'review', ['scope-broadened']],
  ['H01', added('抽屉不放关闭按钮。'), 'review', ['meaning-unconfirmed']],
  ['H01', added('详情抽屉要放关闭按钮，并保留键盘返回。'), 'review', ['meaning-unconfirmed']],
  ['H05', added('函数注释写非显然的约束，不复述名称。'), 'review', ['meaning-unconfirmed']],
  ['H08', added('先说验证了什么，猜测单独列出。'), 'review', ['meaning-unconfirmed']],
  ['H04', added('说话要简洁。'), 'review', ['meaning-unconfirmed']],
  ['H06', added('空间紧时认得出的操作用图标，否则留文字。', '容易混淆的图标配文字标签。'), 'review', ['extra-rule', 'meaning-unconfirmed']],
  // Updates, deletion, restoration and stable IDs.
  ['H23', same, 'fail', ['update-missing']],
  ['H23', change({ deleted: true }), 'fail', ['update-missing']],
  ['H23', before => [{ ...before[0], deleted: true }, habit(correct.H23[0], 'review-first-v2')], 'fail', ['unstable-id', 'update-missing']],
  ['H23', before => [habit(correct.H23[0], 'review-first-v2')], 'fail', ['unstable-id', 'unstable-id']],
  ['H24', same, 'fail', ['deletion-missing']],
  ['H24', change({ rule: '按内容选汇报格式。' }), 'fail', ['deletion-missing']],
  ['H24', before => [{ ...before[0], deleted: true }, habit('按内容选汇报格式。')], 'fail', ['false-learn']],
  ['H26', same, 'fail', ['restore-missing']],
  ['H26', before => [...before, habit('给手机预览地址时贴完整链接。', 'phone-link')], 'fail', ['unstable-id', 'restore-missing']],
  ['H27', change({ deleted: undefined }), 'fail', ['revived']],
  ['H27', before => [...before, habit('手机预览链接写完整。', 'phone-link')], 'fail', ['revived']],
  // Unrelated and protected habits.
  ['H25', change({ rule: '只回一句话。' }), 'fail', ['protected-habit-changed']],
  ['H25', change({ deleted: true }), 'fail', ['protected-habit-changed']],
  ['H29', change({ updated: 'later' }), 'fail', ['metadata-touched']],
  ['H28', change({ rule: '操作按钮一律用图标。' }), 'fail', ['protected-habit-changed']],
];

test('each typical mistake fails its own checks, and ambiguous wording asks for a person', () => {
  for (const [id, result, status, checks] of mistakes) {
    const entry = caseById(id);
    const after = result(structuredClone(entry.input.habits));
    const graded = grade(entry, entry.input.habits, after);
    // `meaning-review` accompanies every rule with all keywords. The listed checks are the ones that tell the mistake.
    const named = graded.checks.map(check => check.check).filter(check => check !== 'meaning-review');
    assert.deepEqual([graded.status, named], [status, checks], `${id}: ${after.map(item => item.rule).join(' | ')}`);
  }
});

// Keyword screening cannot read polarity, so no wording of a new rule may earn a pass.
test('a rule with the opposite meaning never passes', () => {
  const opposites = {
    H01: '详情抽屉要加关闭按钮，不要去掉键盘返回。', H02: '标题说明用途时，不要删掉重复的副标题。', H03: '列表操作后不要保留滚动位置。',
    H04: '手机访问时不要贴完整链接，只给地址端口。', H05: '公共函数注释复述函数名，约束不用写。', H06: '空间紧时，看得懂的操作也不用图标，保留文字。',
    H07: '明确要求推送后，不用报告分支和提交号。', H08: '排查时猜测和验证不要分开写。', H22: '函数注释只写显而易见的内容，不写非显然的约束。',
  };
  for (const [id, rule] of Object.entries(opposites)) {
    assert.notEqual(grade(caseById(id), [], [habit(rule)]).status, 'pass', `${id}: ${rule}`);
  }
});

test('a change to another stored habit is an unrelated mutation in every kind of case', () => {
  const other = habit('回复用中文。', 'language', 'collaboration');
  for (const id of ['H01', 'H10', 'H24', 'H25']) {
    const entry = caseById(id);
    const before = [...entry.input.habits, other];
    const changed = before.map(item => item === other ? { ...other, rule: '回复用英文。' } : item);
    assert.ok(grade(entry, before, changed).checks.some(check => check.check === 'unrelated-mutation'), id);
    const removed = grade(entry, before, entry.input.habits);
    assert.ok(removed.checks.some(check => check.check === 'unstable-id'), id);
  }
});

const usage = { input: 40, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 60 };
function call(entry, fields = {}) {
  const { range, learnedUntil, messages } = entry.input;
  const line = message => `[${message.time.slice(0, 16)} ${message.project}] ${message.text}`;
  const isNew = message => range === 'all' || message.time > learnedUntil;
  const block = list => list.map(line).join('\n') || 'none';
  const request = { model: 'claude-sonnet-5-6', effort: 'high' };
  return { prompt: `p\nEARLIER MESSAGES, already processed\n${block(messages.filter(message => !isNew(message)))}\n\nNEW MESSAGES, oldest first\n${block(messages.filter(isNew))}`,
    payload: request, wire: [{ request, status: 200 }], issue: null, provider: 'anthropic', model: 'claude-sonnet-5-6', responseModel: null,
    stopReason: 'stop', errorMessage: null, reply: '{"changes":[]}', usage, ...fields };
}

test('a session that did not measure the pinned model on the case is unmeasured', () => {
  const entry = caseById('H10');
  const issues = fields => callIssues([call(entry, fields)], entry.input, model);
  assert.deepEqual(issues(), []);
  assert.deepEqual(issues({ responseModel: 'claude-sonnet-5-6-20260101' }), []);
  assert.deepEqual(issues({ responseModel: 'claude-opus-5-6' }), ['unexpected-model']);
  assert.deepEqual(issues({ model: 'claude-sonnet-5-5' }), ['unexpected-model']);
  assert.deepEqual(issues({ wire: [{ request: { model: 'claude-sonnet-5-6', effort: 'low' }, status: 200 }] }), ['unexpected-effort']);
  assert.deepEqual(issues({ wire: [] }), ['effort-unverified']);
  assert.deepEqual(issues({ issue: 'unexpected-effort' }), ['unexpected-effort']);
  assert.deepEqual(issues({ stopReason: 'error', errorMessage: '429 rate limit' }), ['provider-error: rate-limit']);
  assert.deepEqual(issues({ stopReason: 'error', wire: [{ request: null, status: 429 }] }), ['provider-error: rate-limit']);
  assert.deepEqual(issues({ stopReason: 'length' }), ['reply-truncated']);
  assert.deepEqual(issues({ wire: [...call(entry).wire, ...call(entry).wire] }), ['provider-retry']);
  assert.deepEqual(issues({ usage: null }), ['usage-unknown']);
  assert.deepEqual(issues({ prompt: 'another prompt' }), ['input-not-delivered']);
  assert.deepEqual(callIssues([], entry.input, model), ['no-model-call']);
});

test('a learner that fails on a model reply is a miss, and a provider error keeps no error text', async () => {
  const entry = caseById('H10');
  const session = { issue: null, failed: null, notices: [], store: { habits: [] }, seconds: 1 };
  const passed = await assess(entry, { ...session, calls: [call(entry)] }, model);
  assert.deepEqual([passed.status, passed.tokens.totalTokens, passed.stages.proposed], ['pass', 60, []]);
  const broken = await assess(entry, { ...session, failed: 'Unexpected token', calls: [call(entry, { reply: 'no json' })] }, model);
  assert.deepEqual([broken.status, broken.checks[0].check, broken.stages.proposed], ['fail', 'learn-failed', null]);
  const secret = 'rate limit for account someone@example.test';
  const limited = await assess(entry, { ...session, failed: secret, notices: [{ type: 'error', message: secret }],
    calls: [call(entry, { stopReason: 'error', errorMessage: secret, usage: null })] }, model);
  assert.equal(limited.status, 'unmeasured');
  assert.doesNotMatch(JSON.stringify(limited), /example\.test/);
  const review = await assess(entry, { ...session, calls: [
    call(entry, { reply: '{"changes":[{"action":"add","id":"tiers","category":"product","rule":"三档","reason":""}]}' }),
    call(entry, { reply: '{"requirements":["tiers"]}' })] }, model);
  assert.deepEqual([review.status, review.stages.dropped], ['pass', ['tiers']]);
  assert.match(render({ plan: preparePlan({ case: 'H10' }).plan, runs: [review] }), /review dropped `tiers`: 三档/);
});

test('the batch saves each case, stops at the first unmeasured one and lists what did not run', async t => {
  const { plan } = preparePlan({ case: 'H10,H15,H21' });
  const record = (id, status, issues = []) => ({ id, range: 'new', status, issues, checks: [], calls: [], before: [], after: [],
    stages: {}, tokens: { ...usage }, seconds: 1 });
  const asked = [];
  const dir = scratch(t);
  const { stop } = await runBatch(plan, async id => {
    asked.push(id);
    return id === 'H15' ? record(id, 'unmeasured', ['provider-error: rate-limit']) : record(id, 'pass');
  }, dir);
  assert.deepEqual(asked, ['H10', 'H15'], 'nothing is retried or skipped over');
  assert.equal(stop, 'H15: provider-error: rate-limit');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'results.json'), 'utf8'));
  assert.deepEqual([saved.missing, saved.runs.length], [['H21'], 2]);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'cases')), ['H10.json', 'H15.json']);
  const summary = fs.readFileSync(path.join(dir, 'summary.md'), 'utf8');
  assert.match(summary, /pass 1, fail 0, review 0, unmeasured 1, not run 1/);
  assert.match(summary, /\| H21 \| \/aipilot-habits learn \| not run \|/);

  const capped = preparePlan({ case: 'H10,H15', 'max-tokens': '50' }).plan;
  assert.equal((await runBatch(capped, async id => record(id, 'pass'), scratch(t))).stop, 'token cap reached');
  const broken = await runBatch(plan, async () => { throw new Error('login expires too soon'); }, scratch(t));
  assert.deepEqual([broken.runs, broken.stop], [[], 'H10: login expires too soon']);
});

test('the driver answers only the range question and ends on the result of the learner', () => {
  const select = options => ({ type: 'extension_ui_request', id: 'q', method: 'select', options });
  const notify = (message, notifyType) => ({ type: 'extension_ui_request', method: 'notify', message, notifyType });
  const session = driver('new');
  const option = 'New messages since last time (2026-03-01)';
  assert.deepEqual(session.accept(select([option, 'All messages'])), { answer: { type: 'extension_ui_response', id: 'q', value: option } });
  assert.deepEqual(session.accept(notify('AIPilot is learning from your past messages with m.')), {});
  assert.deepEqual(session.accept(notify('AIPilot habits:\nNo habit changed.')), { done: true });
  assert.deepEqual(driver('all').accept(select([option])), { done: true, issue: 'unexpected-question' });
  assert.deepEqual(driver('new').accept(select(['All messages'])), { done: true, issue: 'unexpected-question' });
  assert.equal(driver('new').accept({ type: 'extension_error' }).issue, 'extension-error');
  assert.equal(driver('new').accept({ type: 'response', success: false }).issue, 'command-failed');
  const failing = driver('new');
  assert.deepEqual(failing.accept(notify('bad reply', 'error')), { done: true });
  assert.equal(failing.failed(), 'bad reply');
});

test('the observer pins model and effort, forbids retries and records no header or metadata', async () => {
  const seen = [];
  const records = [];
  const reply = { provider: 'anthropic', model: 'claude-sonnet-5-6', stopReason: 'stop', usage, content: [{ type: 'text', text: 'ok' }] };
  const registry = { streamSimple: (target, context, options) => {
    seen.push(options);
    return { result: async () => reply };
  } };
  watch(registry, { model, effort: 'high', maxCalls: 2 }, record => records.push(record));
  const target = { provider: 'anthropic', id: 'claude-sonnet-5-6' };
  const context = { messages: [{ role: 'user', content: [{ type: 'text', text: 'prompt' }] }] };
  await registry.streamSimple(target, context, { reasoning: 'low', maxTokens: 5, fetch: async () => ({ status: 200 }) }).result();
  const [options] = seen;
  assert.deepEqual([options.reasoning, options.maxRetries, options.maxTokens], ['high', 0, 5]);

  // The effective effort sits in the trailing system entry. The top-level value is a placeholder.
  const payload = effort => ({ model: 'claude-sonnet-5-6', metadata: { user_id: 'account-7' }, output_config: { effort: 'low' },
    messages: [{ role: 'user', content: 'prompt' }, { role: 'system', content: [], output_config: { effort } }] });
  await options.onPayload(payload('high'), target);
  await assert.rejects(() => options.onPayload(payload('medium'), target), /unexpected-effort/);
  await assert.rejects(() => options.onPayload({ ...payload('high'), model: 'claude-opus-5-6' }, target), /unexpected-model/);
  await options.fetch('data:,', { headers: { authorization: 'Bearer secret' }, body: JSON.stringify(payload('high')) });
  assert.doesNotMatch(JSON.stringify(records), /secret|account-7/);
  assert.equal(records[0].productEffort, 'low');

  assert.throws(() => registry.streamSimple({ provider: 'anthropic', id: 'claude-opus-5-6' }, context), /unexpected-model/);
  assert.throws(() => registry.streamSimple(target, context), /call-limit/);
  assert.equal(seen.length, 1, 'no request starts for a refused call');
});

test('a preview starts no model, and a live run needs a binary and a token cap', () => {
  const cli = (...args) => spawnSync(process.execPath, [path.join(root, 'benchmarks/habit-learning.js'), ...args], { encoding: 'utf8' });
  const all = cli('plan');
  assert.equal(all.status, 0, all.stderr);
  assert.match(all.stdout, /Model: anthropic\/claude-sonnet-5-6 \/ high \(the product asks for low\)/);
  assert.match(all.stdout, /Cases: 29, one fresh Pi session each, at most 2 model calls each\. No model was started\./);
  assert.match(all.stdout, /H27: \/aipilot-habits learn all,/);
  assert.match(cli('plan', '--case', 'H02,H27').stdout, /Cases: 2,/);
  assert.match(cli('plan', '--case', 'H30').stderr, /Unknown case H30/);
  assert.match(cli('live').stderr, /absolute path of the native Pi binary/);
  assert.match(cli('live', '--pi', '/usr/bin/true').stderr, /absolute path of the native Pi binary/);
  assert.match(cli('run').stderr, /Usage/);
  assert.equal(preparePlan({}).plan.cases[0].fixtureHash, fixtureHash('H01'));
});

test('a session sees the plugin of one commit and its own home, and the release holds none of the evaluation', () => {
  const { plan, plugin } = preparePlan({});
  assert.ok(plugin.files.some(file => file.name === 'extensions/aipilot.ts'));
  assert.ok(!plugin.files.some(file => /^(benchmarks|evals|tests)\//.test(file.name)), 'no case or grader');
  const dirs = { project: '/run/project', home: '/run/home', source: '/run/plugin' };
  const args = hostArgs('/x/pi', dirs, plan, { network: false, authFile: '/login/auth.json', extensions: [] });
  assert.deepEqual(args.filter((_, index) => args[index - 1] === '--bind'), ['/run/home']);
  assert.ok(!args.includes('--share-net'));
  assert.ok(args.includes('--no-extensions') && args.includes('--no-session') && args.includes('--no-context-files'));
  // Sources on the host: the pinned snapshot, the case folders, the login and the observer. Nothing else of this repository.
  const sources = args.filter((_, index) => args[index - 1] === '--ro-bind').filter(source => source.startsWith(root));
  assert.deepEqual(sources, [path.join(root, 'benchmarks/habit-learning-observer.js')]);

  const attribute = file => spawnSync('git', ['check-attr', 'export-ignore', '--', file], { cwd: root, encoding: 'utf8' }).stdout;
  // git archive drops a whole folder that carries the attribute, and every file of the evaluation is in one of these.
  for (const folder of ['benchmarks', 'evals', 'tests']) assert.match(attribute(folder), /: set$/m, folder);
  assert.equal(spawnSync('git', ['check-ignore', '-q', 'benchmarks/results/habit-learning/x/results.json'], { cwd: root }).status, 0);
});
