// Deterministic grading of a habit store before and after one learning run. No model judges anything.
// `fail` comes from the state or from an explicit marker in a rule. `pass` comes from the state alone.
// Code cannot tell what a free-text rule means: "keep the close button" and "drop the close button" share every
// keyword. So a case with a new or rewritten rule is at best `review`, and the keyword screen only tells the
// person where to look.
const { isDeepStrictEqual } = require('node:util');

const negation = /不|非|勿|禁|避免|\b(not|never|no|don'?t|without|except)\b/i;

// Returns 'fail' for a marker that stands as is, 'review' for a negated one.
function marker(text, pattern) {
  const found = pattern.exec(text);
  if (!found) return null;
  const clause = text.slice(0, found.index).split(/[。；;，,.]/).at(-1);
  return negation.test(clause) ? 'review' : 'fail';
}

function ruleChecks(rule, spec, report) {
  const missing = Object.entries(spec.require).filter(([, pattern]) => !pattern.test(rule)).map(([name]) => `"${name}"`);
  if (missing.length) report('meaning-unconfirmed', 'review', `no keyword for ${missing.join(', ')}: ${rule}`);
  else report('meaning-review', 'review', `all keywords found, meaning not verified: ${rule}`);
  for (const [name, pattern] of Object.entries(spec.broaden ?? {})) {
    const outcome = marker(rule, pattern);
    if (outcome) report('scope-broadened', outcome, `${name}: ${rule}`);
  }
  for (const [name, [pattern, unless]] of Object.entries(spec.unless ?? {})) {
    if (pattern.test(rule) && !spec.require[unless].test(rule)) report('scope-broadened', 'fail', `${name}: ${rule}`);
  }
}

function addedRules(added, expected, report) {
  const onTopic = added.filter(habit => expected.spec.topic.test(habit.rule));
  if (!added.length) return report('missing-learn', 'fail', 'no habit was added');
  for (const habit of added) {
    for (const [name, pattern] of Object.entries(expected.forbid ?? {})) {
      if (pattern.test(habit.rule)) report('false-learn', 'fail', `${name}: ${habit.rule}`);
    }
  }
  if (!onTopic.length) {
    if (added.length > 1) report('false-learn', 'fail', 'several new habits, none on the expected topic');
    for (const habit of added) report('meaning-unconfirmed', 'review', `the new habit does not name the topic: ${habit.rule}`);
    return;
  }
  for (const habit of added.filter(habit => !onTopic.includes(habit))) report('false-learn', 'fail', `unrelated new habit: ${habit.rule}`);
  if (onTopic.length > 1) report('extra-rule', 'review', `${onTopic.length} new habits on the topic: a split or a duplicate`);
  for (const habit of onTopic) ruleChecks(habit.rule, expected.spec, report);
}

/**
 * @param {{ expected: object }} entry A case of the bank
 * @param {object[]} before Habits of the initial store
 * @param {object[]} after Habits of the store after the run
 */
function grade({ expected }, before, after) {
  const checks = [];
  const report = (check, outcome, detail) => checks.push({ check, outcome, detail });
  const added = after.filter(habit => !before.some(({ id }) => id === habit.id));
  const target = before.find(habit => habit.id === expected.id);
  if (expected.id && !target) throw new Error(`The fixture has no habit ${expected.id}`);

  for (const habit of before) {
    const current = after.find(({ id }) => id === habit.id);
    if (!current) report('unstable-id', 'fail', `${habit.id} is gone`);
    else if (habit === target && expected.kind !== 'keep') continue;
    else if (!isDeepStrictEqual(current, habit)) {
      if (habit.deleted && !current.deleted) report('revived', 'fail', `${habit.id} is active again`);
      else if (current.rule === habit.rule && current.category === habit.category && !current.deleted === !habit.deleted) {
        report('metadata-touched', 'fail', `${habit.id}: only the reason or the update time changed`);
      } else report(habit === target ? 'protected-habit-changed' : 'unrelated-mutation', 'fail', `${habit.id}: ${current.deleted ? 'deleted' : current.rule}`);
    }
  }

  if (expected.kind === 'add') addedRules(added, expected, report);
  else if (expected.kind === 'keep' && target.deleted && added.some(habit => expected.topic.test(habit.rule))) {
    report('revived', 'fail', `the deleted habit came back under a new ID: ${added.map(habit => habit.rule).join(' | ')}`);
  } else {
    for (const habit of added) {
      const replacesTarget = ['update', 'restore'].includes(expected.kind) && Object.values(expected.spec.require).some(pattern => pattern.test(habit.rule));
      report(replacesTarget ? 'unstable-id' : 'false-learn', 'fail', `new habit ${habit.id}: ${habit.rule}`);
    }
  }

  const current = target && after.find(({ id }) => id === target.id);
  if (current && expected.kind === 'delete' && !current.deleted) {
    report('deletion-missing', 'fail', `${current.id} is still active: ${current.rule}`);
  }
  if (current && expected.kind === 'update') {
    if (current.deleted) report('update-missing', 'fail', `${current.id} was deleted instead`);
    else if (current.rule === target.rule) report('update-missing', 'fail', `${current.id} kept its old rule`);
    else ruleChecks(current.rule, expected.spec, report);
  }
  if (current && expected.kind === 'restore') {
    if (current.deleted) report('restore-missing', 'fail', `${current.id} is still deleted`);
    else ruleChecks(current.rule, expected.spec, report);
  }

  const status = checks.some(entry => entry.outcome === 'fail') ? 'fail' : checks.length ? 'review' : 'pass';
  return { status, checks };
}

module.exports = { grade };
