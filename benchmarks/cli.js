const { save, load } = require('./storage');
const { parseArgs } = require('node:util');
const { hosts } = require('./contract');
const { runnerIdentity, snapshot } = require('./revisions');
const { experiment, replay } = require('./runner');

function options(args, names, dryRun = false) {
  const flags = Object.fromEntries(names.map(name => [name, { type: 'string' }]));
  if (dryRun) flags['dry-run'] = { type: 'boolean' };
  const { values, tokens } = parseArgs({ args, options: flags, tokens: true });
  if (new Set(tokens.map(token => token.name)).size !== tokens.length) throw new Error('Repeated option');
  return values;
}

function integer(value, fallback, max = Number.MAX_SAFE_INTEGER) {
  if (value === undefined) return fallback;
  if (!/^[1-9]\d*$/.test(value) || Number(value) > max) throw new Error('Invalid limit');
  return Number(value);
}

function parseComparison(args, dryRun) {
  const flags = options(args, ['baseline', 'candidate', 'host', 'case', 'repetitions', 'max-sessions', 'max-tokens', 'timeout-ms'], dryRun);
  if (dryRun && !flags['dry-run']) throw new Error('Only compare --dry-run is supported');
  if (!flags.baseline || !flags.candidate) throw new Error('Both revisions are required');
  if (flags.host !== undefined && !hosts.includes(flags.host)) throw new Error('Unknown host');
  if (flags.case === '') throw new Error('Missing case');
  return {
    baseline: flags.baseline, candidate: flags.candidate, task: flags.case,
    selectedHosts: flags.host ? [flags.host] : hosts,
    repetitions: integer(flags.repetitions, 3, 100),
    budgets: {
      sessions: integer(flags['max-sessions'], null), tokensPerHost: integer(flags['max-tokens'], null),
      timeoutMs: integer(flags['timeout-ms'], 30000, 2147483647),
    },
  };
}

async function command([action, ...args], suite, render, signal) {
  switch (action) {
    case 'doctor': {
      options(args, []);
      const benchmark = runnerIdentity();
      return { benchmark, head: snapshot(benchmark.commit).identity, live: false, hostValidation: 'pending' };
    }
    case 'list':
      options(args, []);
      return { hosts, cases: suite.tasks.map(task => task.id) };
    case 'compare':
    case 'replay': {
      const dryRun = action === 'compare';
      const prepared = experiment(suite, parseComparison(args, dryRun));
      const { plan } = prepared;
      if (dryRun) {
        const { sessions, tokensPerHost } = plan.budgets;
        return { ...plan, dryRun, budgetStatus: {
          sessions: sessions === null ? 'uncapped' : sessions < plan.sessions ? 'truncated' : 'within-limit',
          tokensPerHost: tokensPerHost === null ? 'uncapped' : 'unknown-until-replay',
        } };
      }
      const data = await replay(suite, prepared, signal);
      const id = save(data, render(data));
      return { dataset: plan.dataset, comparison: plan.comparison, id, attempts: data.attempts.length,
        stopReason: data.stopReason, directory: `benchmarks/results/${id}` };
    }
    case 'report': return render(load(options(args, ['run']).run));
    default: throw new Error('Expected doctor, list, compare --dry-run, replay or report');
  }
}

module.exports = { command, parseComparison, save, load };

if (require.main === module) {
  const args = process.argv.slice(2);
  const suite = ['list', 'compare', 'replay'].includes(args[0]) ? require('./replay') : null;
  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());
  command(args, suite, require('./report').render, controller.signal).then(output => {
    process.stdout.write(typeof output === 'string' ? output : JSON.stringify(output, null, 2) + '\n');
  }).catch(error => {
    console.error('Offline benchmark failed:', error.code ?? (error.status !== undefined ? 'Git revision unavailable' : error.message));
    process.exitCode = 1;
  });
}
