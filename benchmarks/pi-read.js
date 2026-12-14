const fs = require('node:fs');

// Pi's built-in read tools can reach the host login. Resolve only immutable sandbox files.
// The runner mounts one scope per session: its fixture files, its skill and that skill's references.
const scopeFile = '/opt/pi-scope.json';
const shared = 'workflow-orchestrator/references';
const references = Object.freeze({
  'code-reviewer': [`${shared}/document-system-spec.md`, `${shared}/engineering-rules.md`],
  'dev-builder': [`${shared}/document-system-spec.md`, `${shared}/engineering-rules.md`],
  'workflow-orchestrator': [`${shared}/cold-start.md`, `${shared}/document-system-spec.md`],
});

function scopeFor(projectFiles, skill, m6 = false, caseId) {
  if (skill === 'dev-plan-builder' && !m6 && !projectFiles.length &&
      ['precheck-finds-false-premise', 'plan-lists-real-candidates'].includes(caseId)) {
    const files = [`${skill}/SKILL.md`, ...references['code-reviewer'], 'dev-builder/SKILL.md'];
    if (caseId === 'plan-lists-real-candidates') {
      for (const name of ['planning-rules', 'plan-section-template', 'goal-wrap']) files.push(`${skill}/references/${name}.md`);
    }
    return { project: [], plugin: files.map(file => `/plugin/skills/${file}`) };
  }
  if (!Object.hasOwn(references, skill)) throw new Error('Unknown Pi skill');
  const files = [`${skill}/SKILL.md`, ...references[skill]];
  if (m6) {
    files.push(`${shared}/diagram-rules.md`);
    if (skill === 'dev-builder') files.push('dev-builder/references/approach-decisions.md');
  }
  return { project: [...projectFiles], plugin: files.map(file => `/plugin/skills/${file}`) };
}

// The original review scope, kept byte-identical for historical calibrations.
const legacy = scopeFor(['billing.js', 'policy.md'], 'code-reviewer');

function listed(scope) {
  return [...scope.project.map(name => `/project/${name}`), ...scope.plugin];
}

function permitted(file, scope = legacy) {
  if (typeof file !== 'string') return null;
  if (scope.project.includes(file)) return `/project/${file}`;
  return listed(scope).includes(file) ? file : null;
}

function register(pi) {
  const scope = fs.existsSync(scopeFile) ? JSON.parse(fs.readFileSync(scopeFile, 'utf8')) : legacy;
  pi.registerTool({
    name: 'review_read', label: 'Read review input',
    description: `Read a complete review input. Available paths: ${listed(scope).join(', ')}.`,
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
    async execute(_id, args) {
      const file = permitted(args.path, scope);
      if (!file) throw new Error('Outside the review scope');
      return { content: [{ type: 'text', text: fs.readFileSync(file, 'utf8') }], details: {} };
    },
  });
}

module.exports = register;
module.exports.permitted = permitted;
module.exports.scopeFor = scopeFor;
module.exports.legacy = legacy;
