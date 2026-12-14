const fs = require('node:fs');
const path = require('node:path');
const { safePath } = require('./revisions');
const { scopeFor } = require('./pi-read');
const { pinnedPlugin } = require('./contract');

function put(dir, name, bytes, mode = 0o644) {
  const file = path.join(dir, safePath(name));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes, { flag: 'wx', mode });
}

async function withWorkspace(plugin, task, work) {
  const dir = fs.mkdtempSync(path.join(__dirname, '.run-'));
  try {
    const project = path.join(dir, 'project');
    const home = path.join(dir, 'home');
    const source = path.join(dir, 'plugin');
    for (const folder of [project, home, source]) fs.mkdirSync(folder);
    for (const file of plugin.files) put(source, file.name, file.bytes, file.mode);
    for (const [name, contents] of Object.entries(task.files)) put(project, name, contents);
    return await work({ project, home, source });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function prepare(run, task, { project, home, source }) {
  const claude = run.host === 'claude';
  if (!claude && run.host !== 'codex' && run.host !== 'pi') throw new Error('Unsupported host');
  const read = name => JSON.parse(fs.readFileSync(path.join(source, name), 'utf8'));
  const manifest = read(`.${run.host === 'pi' ? 'claude' : run.host}-plugin/plugin.json`);
  if (manifest.name !== 'aipilot' || typeof manifest.version !== 'string' ||
      !/^\d+\.\d+\.\d+$/.test(manifest.version) || manifest.skills !== './skills/') {
    throw new Error('Invalid plugin manifest');
  }
  const writable = run.tools.includes('edit');
  const spec = {
    command: run.host, cwd: project, env: { HOME: home }, prompt: task.prompt,
    requested: { ...run.requestedPlugin, version: manifest.version }, tools: run.tools,
  };
  if (run.host === 'pi') {
    // Pi loads the skill directly. The manifest supplies package version metadata only.
    // Only the explicitly invoked skill is loaded and readable, with the references it names.
    const name = (task.skill ?? 'aipilot:code-reviewer').replace(/^aipilot:/, '');
    spec.scope = scopeFor(Object.keys(task.files), name, pinnedPlugin(spec.requested, 'candidate'), task.id);
    [spec.skillPath] = spec.scope.plugin;
    const skill = fs.readFileSync(path.join(source, `skills/${name}/SKILL.md`), 'utf8');
    spec.skillBody = skill.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();
    if (!spec.skillBody || writable) throw new Error('Invalid Pi review input');
    put(home, 'pi-scope.json', JSON.stringify(spec.scope));
    put(home, 'settings.json', JSON.stringify({ retry: { enabled: false }, compaction: { enabled: false } }));
    return spec;
  }
  if (claude) {
    spec.env.CLAUDE_CONFIG_DIR = path.join(home, 'claude');
    spec.args = ['--plugin-dir', source, '--print', '--verbose', '--output-format', 'stream-json',
      '--model', run.requestedModel, '--effort', run.effort, '--tools',
      writable ? 'Read,Glob,Grep,Skill,Edit,Bash' : 'Read,Glob,Grep,Skill'];
  } else {
    const marketplace = read('.agents/plugins/marketplace.json');
    const entry = marketplace.plugins?.find(plugin => plugin.name === manifest.name);
    if (marketplace.name !== 'aipilot' || entry?.source?.source !== 'local' || entry.source.path !== './') {
      throw new Error('Expected a local Codex marketplace');
    }
    spec.env.CODEX_HOME = path.join(home, 'codex');
    // A local registration proposal, not an install or evidence of activation.
    spec.marketplace = { root: source, plugin: `${entry.name}@${marketplace.name}` };
    spec.args = ['exec', '--json', '--skip-git-repo-check', '--model', run.requestedModel,
      '-c', `model_reasoning_effort="${run.effort}"`, '--sandbox', writable ? 'workspace-write' : 'read-only', '-'];
  }
  return spec;
}

module.exports = { withWorkspace, prepare };
