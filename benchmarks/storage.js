const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const results = path.join(__dirname, 'results');
const resultId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

function ensureResults(root = results) {
  fs.mkdirSync(root, { recursive: true });
  if (!fs.lstatSync(root).isDirectory()) throw new Error('Invalid results folder');
  return root;
}

function save(data, summary) {
  ensureResults();
  const id = randomUUID();
  const dir = path.join(results, id);
  fs.mkdirSync(dir, { mode: 0o700 });
  fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  fs.writeFileSync(path.join(dir, 'summary.md'), summary, { flag: 'wx' });
  return id;
}

function load(id, root = results) {
  if (!resultId.test(id)) throw new Error('Expected a run ID');
  const file = path.join(root, id, 'results.json');
  if (fs.realpathSync(file) !== file || !fs.lstatSync(file).isFile()) throw new Error('Invalid results path');
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { throw new Error('Unreadable or malformed results'); }
}

module.exports = { save, load, ensureResults, resultId, results };
