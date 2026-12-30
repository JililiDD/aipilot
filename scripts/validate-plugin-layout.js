#!/usr/bin/env node

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');

function readJson(relativePath) {
  const absolutePath = path.join(root, relativePath);
  return JSON.parse(fs.readFileSync(absolutePath, 'utf8'));
}

// The Claude manifest is the single version source; every other manifest must agree with it.
function pluginVersion() {
  const { version } = readJson('.claude-plugin/plugin.json');
  assert.match(version, /^\d+\.\d+\.\d+$/, '.claude-plugin/plugin.json version must be MAJOR.MINOR.PATCH');
  return version;
}

function assertManifest(relativePath, expected) {
  const manifest = readJson(relativePath);
  assert.strictEqual(manifest.name, 'aipilot', `${relativePath} name`);
  assert.strictEqual(manifest.version, pluginVersion(), `${relativePath} version`);
  assert.strictEqual(manifest.skills, './skills/', `${relativePath} skills`);
  assert.strictEqual(manifest.author.name, 'JililiDD', `${relativePath} author`);
  assert.strictEqual(manifest.repository, 'https://github.com/JililiDD/aipilot', `${relativePath} repository`);

  for (const field of expected.absentFields || []) {
    assert.ok(!Object.prototype.hasOwnProperty.call(manifest, field), `${relativePath} must not declare ${field}`);
  }
}

function assertManifestsInSync() {
  const claudeManifest = readJson('.claude-plugin/plugin.json');
  const codexManifest = readJson('.codex-plugin/plugin.json');
  const sharedFields = [
    'name',
    'version',
    'description',
    'author',
    'homepage',
    'repository',
    'license',
    'keywords',
    'skills',
  ];

  for (const field of sharedFields) {
    assert.deepStrictEqual(
      codexManifest[field],
      claudeManifest[field],
      `codex and Claude manifests disagree on ${field}`,
    );
  }

  assert.strictEqual(claudeManifest.displayName, 'AIPilot', 'Claude displayName');
  assert.strictEqual(claudeManifest.commands, './commands/', 'Claude commands');
  // The settings form server: Claude expands its plugin root, Codex resolves `./` paths from the plugin root.
  const server = 'skills/workflow-orchestrator/scripts/config-server.mjs';
  assert.ok(fs.existsSync(path.join(root, server)), 'settings form server must exist');
  assert.deepStrictEqual(claudeManifest.mcpServers, {
    aipilot: { command: 'node', args: [`\${CLAUDE_PLUGIN_ROOT}/${server}`] },
  }, 'Claude settings form server');
  assert.strictEqual(codexManifest.mcpServers, './.codex-plugin/mcp.json', 'Codex MCP config path');
  const codexServer = readJson('.codex-plugin/mcp.json').mcpServers.aipilot;
  assert.deepStrictEqual([codexServer.command, codexServer.args, codexServer.cwd], ['node', [`./${server}`, '--codex'], './'], 'Codex settings form server');
  assert.deepStrictEqual(codexServer.env_vars, ['CODEX_HOME', 'AIPILOT_ROUTED_STAGE']);
  assert.ok(!Object.prototype.hasOwnProperty.call(claudeManifest, 'interface'), 'Claude manifest must not use Codex interface metadata');
  // Claude loads its mod by convention. Keep Codex from parsing Claude-only modules as Codex hooks.
  assert.deepStrictEqual(readJson('hooks/hooks.json'), { modules: ['./register.mjs'] });
  assert.ok(fs.existsSync(path.join(root, 'hooks/register.mjs')), 'Claude stage router must exist');
  const habitsCli = 'skills/workflow-orchestrator/scripts/habits-cli.mjs';
  assert.ok(fs.existsSync(path.join(root, habitsCli)), 'habit learner must exist');
  const habitHook = (hooks, event) => hooks[event][0].hooks[0].command;
  assert.deepStrictEqual(Object.keys(claudeManifest.hooks), ['SessionStart', 'SessionEnd'], 'only the habit hooks are declared for Claude');
  assert.strictEqual(habitHook(claudeManifest.hooks, 'SessionStart'), `node "\${CLAUDE_PLUGIN_ROOT}/${habitsCli}" session-start claude`);
  assert.strictEqual(habitHook(claudeManifest.hooks, 'SessionEnd'), `node "\${CLAUDE_PLUGIN_ROOT}/${habitsCli}" session-end claude`);
  assert.deepStrictEqual(Object.keys(codexManifest.hooks.hooks), ['SessionStart'], 'only the habit hook is declared for Codex');
  assert.strictEqual(habitHook(codexManifest.hooks.hooks, 'SessionStart'), `node "$PLUGIN_ROOT/${habitsCli}" session-start codex`);
  assert.strictEqual(codexManifest.interface.displayName, 'AIPilot', 'Codex displayName');
}

function assertSkills() {
  const skillsRoot = path.join(root, 'skills');
  const skillDirs = fs.readdirSync(skillsRoot, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort();

  assert.ok(skillDirs.length > 0, 'skills directory must contain at least one skill');
  assert.deepStrictEqual(skillDirs, [
    'aipilot-config',
    'aipilot-habits',
    'code-reviewer',
    'design-spec-builder',
    'dev-builder',
    'dev-plan-builder',
    'note-keeper',
    'product-spec-builder',
    'release-builder',
    'workflow-orchestrator',
  ]);
  // These entries keep the command name that users type in every host.
  assert.ok(skillDirs.every(name => ['aipilot-config', 'aipilot-habits'].includes(name) || !name.startsWith('aipilot-')), 'skill dirs must not use plugin prefixes');
  assert.ok(
    !skillDirs.includes('workflow-evolver'),
    'removed workflow evolver skill must not be packaged',
  );
  assert.ok(!skillDirs.includes('java-backend-expert'), 'removed Java backend overlay must not be packaged');

  for (const skillName of skillDirs) {
    const skillPath = path.join(skillsRoot, skillName, 'SKILL.md');
    assert.ok(fs.existsSync(skillPath), `${skillName} must include SKILL.md`);

    const contents = fs.readFileSync(skillPath, 'utf8');
    assert.ok(contents.includes(`name: ${skillName}\n`), `${skillName} frontmatter name must match directory`);
    assert.ok(!contents.includes('signals.jsonl'), `${skillName} must not restore workflow signal capture`);
    assert.ok(!contents.includes('workflow-evolver'), `${skillName} must not route to the removed workflow evolver`);
  }
}

function assertMarketplace() {
  const marketplace = readJson('.agents/plugins/marketplace.json');
  assert.strictEqual(marketplace.name, 'aipilot', 'marketplace name');
  assert.strictEqual(marketplace.interface.displayName, 'AIPilot', 'marketplace display name');
  assert.strictEqual(marketplace.plugins[0].name, 'aipilot', 'marketplace plugin name');
  assert.strictEqual(marketplace.plugins[0].source.source, 'local', 'marketplace source type');
  assert.strictEqual(marketplace.plugins[0].source.path, './', 'marketplace local source path');
  assert.strictEqual(marketplace.plugins[0].policy.installation, 'AVAILABLE', 'marketplace installation policy');
  assert.strictEqual(marketplace.plugins[0].policy.authentication, 'ON_INSTALL', 'marketplace auth policy');
  assert.ok(!Object.prototype.hasOwnProperty.call(marketplace.plugins[0].policy, 'products'), 'marketplace products override');
  assert.strictEqual(marketplace.plugins[0].category, 'Productivity', 'marketplace category');

  const claudeMarketplace = readJson('.claude-plugin/marketplace.json');
  assert.strictEqual(claudeMarketplace.name, 'aipilot', 'Claude marketplace name');
  assert.strictEqual(claudeMarketplace.plugins.length, 1, 'Claude marketplace plugin count');
  assert.strictEqual(claudeMarketplace.plugins[0].name, 'aipilot', 'Claude marketplace plugin name');
  assert.strictEqual(claudeMarketplace.plugins[0].source, './', 'Claude marketplace source');
  assert.strictEqual(claudeMarketplace.plugins[0].version, pluginVersion(), 'Claude marketplace version');
  assert.strictEqual(claudeMarketplace.plugins[0].strict, true, 'Claude marketplace strict mode');
}

function assertCanonicalConstitution() {
  const canonicalRelativePath = 'skills/workflow-orchestrator/references/document-system-spec.md';
  const constitution = fs.readFileSync(path.join(root, canonicalRelativePath), 'utf8');
  const coldStartCommand = fs.readFileSync(path.join(root, 'commands/aipilot.md'), 'utf8');
  const orchestrator = fs.readFileSync(path.join(root, 'skills/workflow-orchestrator/SKILL.md'), 'utf8');
  const coldStartPath = path.join(root, 'skills/workflow-orchestrator/references/cold-start.md');
  const readers = [
    'skills/product-spec-builder/SKILL.md',
    'skills/design-spec-builder/SKILL.md',
    'skills/dev-plan-builder/SKILL.md',
    'skills/dev-builder/SKILL.md',
    'skills/code-reviewer/SKILL.md',
    'skills/release-builder/SKILL.md',
    'skills/note-keeper/SKILL.md',
  ];

  assert.ok(constitution.includes('## 8. Stage Boundary Review Gate'), 'constitution must own the review gate');
  assert.ok(constitution.includes('legacy project-local `document-system-spec.md` is non-authoritative and ignored'));
  assert.ok(constitution.includes('Never copy it into a project'), 'the constitution must stay plugin-owned');
  // Natural-language entry and /aipilot must reach the same cold start, so it has one home.
  assert.ok(fs.existsSync(coldStartPath), 'the orchestrator must own the cold start');
  const coldStart = fs.readFileSync(coldStartPath, 'utf8');
  assert.ok(coldStart.includes('Write `Documents root: <path>`'), 'cold start must write the documents-root pointer');
  assert.ok(orchestrator.includes('run `references/cold-start.md` first'), 'orchestrator startup must run the cold start for a new project');
  assert.ok(coldStartCommand.includes('`workflow-orchestrator`'), '/aipilot must delegate to the orchestrator');
  assert.doesNotMatch(coldStartCommand, /documents live/i, '/aipilot must not carry its own copy of the cold start');
  assert.doesNotMatch(orchestrator + coldStartCommand + coldStart, /copy .*document-system-spec\.md/i, 'cold start must not copy the constitution');

  for (const relativePath of readers) {
    const contents = fs.readFileSync(path.join(root, relativePath), 'utf8');
    assert.ok(
      contents.includes('../workflow-orchestrator/references/document-system-spec.md'),
      `${relativePath} must read the canonical plugin constitution directly`,
    );
    assert.ok(
      !contents.includes('`document-system-spec.md` at the documents root'),
      `${relativePath} must not read a project-local constitution`,
    );
  }
}

function validate() {
  assertManifest('.claude-plugin/plugin.json', { absentFields: ['interface'] });
  assertManifest('.codex-plugin/plugin.json', {});
  assertManifestsInSync();
  assertMarketplace();
  assertSkills();
  assertCanonicalConstitution();
}

module.exports = { validate, pluginVersion };

if (require.main === module) {
  validate();
  console.log('Plugin layout validation passed.');
}
