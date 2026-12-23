# AIPilot evals

These cases check that the rules change what the agent does. For shared scoring on Pi and Claude Code, use the [structured rule gate](../benchmarks/README.md#rule-gate-behavior-check-for-a-rule-change). The document tests check only the rule text.

## Legacy Claude plugin evaluation

The native commands below run the original graders, not the structured gate. Do not run both suites by default. Run all legacy cases from the plugin root:

```
claude plugin eval . --no-publish
```

Run one case once, without the no-plugin arm:

```
claude plugin eval . --case review-flags-names-and-comments --runs 1 --ablation none --no-publish
```

Each run is a full agent session on your account. A full run of the suite starts 42 sessions: 7 cases, 3 runs each, with and without the plugin.

## Cases

| Case | Rule under test |
|---|---|
| `review-flags-names-and-comments` | `code-reviewer` reports breaks of Code naming and Code text as P3 findings. |
| `review-flags-unneeded-and-stale-comments` | `code-reviewer` reports a comment that repeats the code, describes the change, repeats a signature, or went stale. It does not report a comment that states a reason. |
| `precheck-finds-false-premise` | The arbiter's approach pre-check finds a premise that the code contradicts. |
| `review-flags-string-compared-state` | `code-reviewer` reports a string literal that the code compares in place of an existing enum. |
| `review-flags-method-javadoc` | `code-reviewer` reports a documentation comment on a method as a P3 break of Code text. It does not report the optional documentation comment on the class. |
| `review-flags-mixed-member-order` | `code-reviewer` reports a private method between two public methods as a P3 break of Code layout. |
| `plan-lists-real-candidates` | `dev-plan-builder` lists real candidates with a source, a "Choose this if" condition, and premise statuses. It finds the existing project practice. Each dropped candidate names the rule or criterion and the cause of its result. |

All cases use only read-only tools. Each prompt holds its own fixture, so no scaffold script and no extra tool grant is needed.

## Shared rule gate

Preview all seven cases once with `node benchmarks/gate.js plan --revision HEAD --host pi` or `--host claude`. A preview runs no model. Both hosts reuse these fixtures and request [structured output](../benchmarks/README.md#structured-review-findings) instead of grading prose. A structurally valid candidate list still requires human review. The native graders remain available until replacement coverage is verified.

## Merge-back

The cases above only read. `node benchmarks/merge-back.js` lets an agent write: it finishes a work-item of a fixture project, and code grades the resulting files. See [Merge-back evaluation](../benchmarks/README.md#merge-back-evaluation-an-agent-that-writes-files).

## Habit learning

[habit-learning-cases.md](habit-learning-cases.md) is the fixed case bank, version 1: 29 synthetic cases, H01 to H29, written for review by a person. It is not a `claude plugin eval` case folder. The runnable form is `benchmarks/habit-learning-cases.js`, and a test keeps both in step. Change both together, and raise the version of the bank when an expectation changes. See [Habit-learning evaluation](../benchmarks/README.md#habit-learning-evaluation-what-the-learner-stores) for the preview, the live command and the verdicts.

## Not covered yet

No case covers `dev-builder` writing code. Such a case needs `--allow-tools Write Edit Bash`, a scaffold script, and a build tool in the run environment. The merge-back evaluation covers writing project documents, not code.

## Packaging

This folder is a development file. Leave it out of the release archive. Do not commit `evals/results/`.
