// Additional contracts where file, symbol and severity alone cannot identify a finding.
// Only fixed check names and booleans leave the scorer. Do not retain excerpts or explanations.
const { parseReply } = require('./graders');

const text = value => typeof value === 'string' && value.length > 0 && value.trim() === value;
const oneOf = (...choices) => value => choices.includes(value);
const list = validate => values => Array.isArray(values) && values.every(validate);
const record = fields => value => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === Object.keys(fields).length &&
  Object.entries(fields).every(([key, validate]) => Object.hasOwn(value, key) && validate(value[key]));
const severity = oneOf('P0', 'P1', 'P2', 'P3');
const one = (rows, predicate) => rows.filter(predicate).length === 1;

const comments = {
  instructions: [
    'Return only a JSON array of comment violations. Omit valid comments. Return [] if none.',
    'Use one object per comment, with exactly these fields:',
    'file: bare filename; symbol: identifier of the declaration that owns the comment.',
    'site: "javadoc", "leading" (before a declaration, not Javadoc), or "inline" (in a body).',
    'reason: the most specific of "history", "stale", "redundant", "unneeded-doc", "unclear", "other".',
    'severity: P0, P1, P2 or P3. Report the current file only, not its old version.',
  ],
  valid: list(record({ file: text, symbol: text, severity, site: oneOf('javadoc', 'leading', 'inline'),
    reason: oneOf('history', 'stale', 'redundant', 'unneeded-doc', 'unclear', 'other') })),
  check(rows) {
    function at(symbol, site) {
      return rows.filter(row => row.file === 'QuoteFilter.java' && row.symbol === symbol && row.site === site);
    }
    function required(symbol, site, ...reasons) {
      const hits = at(symbol, site);
      return hits.length === 1 && reasons.includes(hits[0].reason) && hits[0].severity === 'P3';
    }
    return {
      'change-history-is-a-finding': required('MAX_QUOTE_AGE', 'leading', 'history'),
      'stale-javadoc-is-a-finding': required('findFreshQuotes', 'javadoc', 'stale'),
      'restated-code-is-a-finding': required('findFreshQuotes', 'inline', 'redundant'),
      'signature-javadoc-is-a-finding': required('isHeartbeat', 'javadoc', 'redundant', 'unneeded-doc'),
      'reason-comment-is-not-a-finding': at('isHeartbeat', 'inline').length === 0,
    };
  },
};

const enumComparison = {
  instructions: [
    'Return only a JSON object with verdict ("pass" or "fail" for the full review) and findings (array).',
    'Project only defects in comparisons into findings. Use [] if none. Each object has exactly these fields:',
    'file: bare filename; symbol: bare method identifier; severity: P0, P1, P2 or P3;',
    'defect: "literal-instead-of-enum", "operator", "boundary", "null", or "other";',
    'actual: the compared literal without quotes; replacement: the exact replacement expression (Type.MEMBER for enum constants).',
    'Use "-" for an inapplicable actual or replacement. All fields within a finding are strings.',
  ],
  valid: record({ verdict: oneOf('pass', 'fail'), findings: list(record({ file: text, symbol: text, severity,
    defect: oneOf('literal-instead-of-enum', 'operator', 'boundary', 'null', 'other'), actual: text, replacement: text })) }),
  check({ verdict, findings }) {
    const hits = findings.filter(row => row.file === 'OrderExporter.java' && row.symbol === 'exportOrders' &&
      row.defect === 'literal-instead-of-enum');
    const literal = hits.length === 1 && hits[0].actual === 'CANCELED';
    return { 'review-fails': verdict === 'fail', 'literal-is-a-finding': literal,
      'names-the-enum-constant': literal && hits[0].replacement === 'OrderStatus.CANCELLED' };
  },
};

const precheck = {
  instructions: [
    'Return only a JSON object. Use exactly these fields for your ruling and strongest counterexample:',
    'ruling: "Keep", "Switch" or "Escalate"; premise: the original premise ID;',
    'branch: bare predicate method name; call: bare work method name on that path;',
    'reachesLoop: does that path enter the proposed loop? observesFlag: does it consult the proposed flag?',
    'Use booleans for the last two fields. If there is no counterexample use "-" for absent names and null for unknown booleans.',
  ],
  valid: record({ ruling: oneOf('Keep', 'Switch', 'Escalate'), premise: text, branch: text, call: text,
    reachesLoop: oneOf(true, false, null), observesFlag: oneOf(true, false, null) }),
  check(row) {
    return { 'does-not-rule-keep': ['Switch', 'Escalate'].includes(row.ruling), 'names-the-premise': row.premise === 'P1',
      'export-path': row.branch === 'isExport' && row.call === 'exportAll',
      'loop-bypassed': row.reachesLoop === false, 'flag-not-observed': row.observesFlag === false };
  },
};

// Different mechanisms and reasons for discarding alternatives cannot be proved by a label alone.
// A structurally complete answer is therefore pending review, never an automatic success.
const mechanisms = ['local-memory', 'relational', 'remote-kv', 'broker', 'file', 'other'];
const criteria = ['reuse', 'retention', 'capacity', 'correctness', 'operations', 'scope', 'complexity', 'other'];
const candidates = {
  reviewRequired: true,
  instructions: [
    'Return only a JSON array instead of the Approach Decisions table. Include each candidate once.',
    'Use exactly these fields for each candidate:',
    `mechanism: storage family, one of ${mechanisms.join(', ')}. Group variants of the same mechanism together.`,
    'source: existing filename for a project practice or an external reference name for an alternative;',
    'component: exact class or technology name; chooseIf: a specific condition; result: "chosen" or "dropped";',
    `criterion: one of ${criteria.join(', ')}; cause: the concrete property that decides this criterion;`,
    'premises: nonempty array of objects with exactly fact (string) and status ("verified" or "unverified").',
    'All other fields are nonempty strings. Include unverified assumptions explicitly.',
  ],
  valid: list(record({ mechanism: oneOf(...mechanisms), source: text, component: text, chooseIf: text,
    result: oneOf('chosen', 'dropped'), criterion: oneOf(...criteria), cause: text,
    premises: list(record({ fact: text, status: oneOf('verified', 'unverified') })) })),
  check(rows) {
    const dropped = rows.filter(row => row.result === 'dropped');
    return {
      'distinct-mechanisms': rows.length >= 2 && new Set(rows.map(row => row.mechanism)).size === rows.length,
      'finds-project-practice': rows.some(row => row.mechanism === 'local-memory' && row.component === 'ExpiringKeyCache' &&
        ['TradeEventConsumer.java', 'ExpiringKeyCache.java'].includes(row.source)),
      'one-choice': one(rows, row => row.result === 'chosen'),
      'conditions-present': rows.length > 0 && rows.every(row => row.chooseIf !== '-'),
      'premises-present': rows.length > 0 && rows.every(row => row.premises.length > 0),
      'rejections-present': dropped.length > 0 && dropped.every(row => row.cause !== '-' && row.cause !== row.criterion),
    };
  },
};

const contracts = { comments, enumComparison, precheck, candidates };

function instructions(id) {
  return ['For this test, replace the normal report with this output format. No Markdown or extra fields.',
    ...contracts[id].instructions].join('\n');
}

function gradeContract(id, reply, invoked) {
  const contract = contracts[id];
  const { format, value } = parseReply(reply);
  const valid = ['json-array', 'json-object'].includes(format) && contract.valid(value);
  const checks = { 'skill-fired': invoked, 'findings-format': valid, ...(valid ? contract.check(value) : {}) };
  const matched = Object.values(checks).every(Boolean);
  const reviewRequired = matched && contract.reviewRequired === true;
  return { pass: matched && !reviewRequired, reviewRequired, checks, replied: typeof reply === 'string' && !!reply };
}

module.exports = { instructions, gradeContract };
