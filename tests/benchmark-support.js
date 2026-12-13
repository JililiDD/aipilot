const fs = require('node:fs');
const path = require('node:path');
const { git } = require('../benchmarks/revisions');

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(__dirname, '../benchmarks/.spec-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Unreferenced objects in a throwaway database, never the source repository's index or history.
function repository(t) {
  const dir = scratch(t);
  git(dir, ['init', '--template=', '--object-format=sha1', '.']);
  const blob = source => git(dir, ['hash-object', '-w', '--stdin'], source).toString().trim();
  const tree = rows => git(dir, ['mktree'], rows).toString().trim();
  const metadata = tree(`100644 blob ${blob('{"name":"aipilot","version":"1.0.0","skills":"./skills/"}')}\tplugin.json\n`);
  function revision(source, note = 'fixture', mode = '100644') {
    const skills = tree(`${mode} blob ${blob(source)}\tSKILL.md\n`);
    const root = tree(`040000 tree ${skills}\tskills\n040000 tree ${metadata}\t.claude-plugin\n`);
    const author = 'Fixture <fixture@example.invalid> 1000000000 +0000';
    const object = `tree ${root}\nauthor ${author}\ncommitter ${author}\n\n${note}\n`;
    return git(dir, ['hash-object', '-w', '-t', 'commit', '--stdin'], object).toString().trim();
  }
  return { dir, revision };
}

// Exercise the real ledger on disposable results, never the user's allowance.
async function simulateCalibration(suite, prepared, signal, mock, record) {
  const { runExperiment } = require('../benchmarks/runner');
  const { claimCalibration } = require('../benchmarks/ledger');
  if (record) return runExperiment(suite, prepared, signal, mock, record);
  const dir = fs.mkdtempSync(path.join(__dirname, '../benchmarks/.spec-'));
  try {
    const { hosts, budgets } = prepared.plan;
    return await runExperiment(suite, prepared, signal, mock, claimCalibration(hosts[0], dir, budgets));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { scratch, repository, simulateCalibration };
