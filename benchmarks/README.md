# AIPilot Benchmark

Measure resources per successful delivery **within one host**, alongside quality and permission compliance. This is developer tooling, not plugin telemetry. The default CLI never starts an agent. The separate live commands (M4, M7, the rule gate, the merge-back evaluation, the memory evaluation, the quick-lane evaluation and the habit-learning evaluation) require explicit authorization for each batch. The full specialist suite runs separately under `evals/`. [BASELINE.md](BASELINE.md) records the v2.8.0 live baselines. [GATES.md](GATES.md) records the rule gate runs.

## Run from the repository root

Use Node.js 22 or newer and Git. No package install, host CLI, account or network is required.

```sh
node benchmarks/cli.js doctor
node benchmarks/cli.js list
node benchmarks/cli.js compare --dry-run --baseline v2.8.0 --candidate HEAD
node benchmarks/cli.js replay --baseline v2.8.0 --candidate HEAD
node benchmarks/cli.js report --run <replay-id>
node --test tests/benchmark-*.test.js
```

`doctor` fingerprints local inputs only. `compare` requires `--dry-run`. The default plan has 2 hosts × 4 cases × 2 arms × 3 repetitions = 48 main sessions. Use an available local branch, tag or full commit for each arm. For explicit A/A, pass `v2.8.0` twice.

`replay` uses only bundled synthetic JSONL, scripted edits and answers. It never executes plugin code. It writes `benchmarks/results/<replay-id>/{results.json,summary.md}`. `report` reads only the saved JSON and prints Markdown to stdout. It does not replace files.

Both `compare` and `replay` accept:

- `--host claude|codex`, `--case bug|feature|review|resume`, `--repetitions 1..100`.
- `--max-sessions N` for the experiment and `--max-tokens N` per host. Both are uncapped by default. Scheduling stops after a limit or uncertain metering under a token cap. The last attempt can exceed the cap.
- `--timeout-ms N` for one host attempt (default 30000). All limits are positive integers. Unknown questions stop scheduling. Ctrl-C requests cancellation.

## Offline delivery loop

[Workflow profiler](WORKFLOW.md) exercises Build → visible tests → independent review → bounded repairs → hidden acceptance on three synthetic JavaScript projects. `node benchmarks/workflow.js plan` previews the cases. `node benchmarks/workflow.js replay` runs the isolated checks on Linux with Bubblewrap and `prlimit`. No agent runs. Scripted token counts and role times test the accounting only; do not compare them with live baselines.

For separately authorized Pi runs, see the [live delivery protocol](WORKFLOW.md#separate-live-experiment-m15). It uses fresh host sessions, a separate execution sandbox and distinct single-use budget journals. `plan` and `report` are offline. Archived negative results from the M2 context-preload experiment are also recorded in [WORKFLOW.md](WORKFLOW.md#m2-archived-context-preloading-experiments) (its one-off experiment scripts were removed after the hypothesis was rejected).

## Rule gate: behavior check for a rule change

The gate runs one immutable revision on Pi or Claude Code, or compares two local revisions with interleaved Pi sessions. A single-revision run selects all seven structured cases by default, once each. A comparison selects cases that can read a changed plugin file.

```sh
node benchmarks/gate.js plan --revision HEAD --host pi --provider codexM
node benchmarks/gate.js plan --revision HEAD --host claude
node benchmarks/gate.js plan --baseline v2.8.0 --candidate HEAD
node benchmarks/gate.js live --pi /absolute/path/to/pi --baseline v2.8.0 --candidate HEAD --max-tokens 400000
node benchmarks/gate.js report <gate-id>
```

- `plan` previews the cases and session count without starting a model. After explicit authorization for one host, replace `plan` with `live` and add `--max-tokens N` plus `--pi /absolute/path/to/pi` or `--claude /absolute/path/to/claude`. Use the native executable, not a shell wrapper. Each session has a soft limit of 200,000 tokens or the remaining budget, whichever is smaller.
- Pi requests `gpt-6-sol` with high effort. `--provider codexJ` is the default; `codexM` is the other choice. Claude requests `claude-opus-5-5` with high effort. Requested effort is not proof of observed effort. Both hosts use isolated, read-only inputs. Claude gets only `Read` and `Skill`, the manifest and the case-specific subset of the plugin. Its login is mounted read-only. Stop on a login failure. Never copy credentials into a workspace.
- `--case id[,id]` selects a subset. Only Pi comparisons also accept the four delivery cases `bug`, `feature`, `review` and `resume`, and `--repetitions N` (default 3 per arm). A plan runs once. Repeating a plan requires a new authorization and `--label`.
- A wrong answer is recorded and the schedule continues. An unmeasurable session, such as a timeout, a read outside the scope or missing usage, stops the run. The gate never retries.
- On `host-error`, the gate records a fixed Pi event source and an error category such as `rate-limit` or `network`. These are hints, not a confirmed cause. Unrecognized errors map to `unknown`. The gate never saves the error text or reads stderr from Pi. Older results have no hint.
- Results go to `benchmarks/results/gates/`, apart from the single-use calibration ledger. They hold grader booleans, counters and Pi read paths, never the reply. `--show-replies` requires a terminal on stderr and rejects redirection before starting Pi. Use it only with permission to inspect replies. Do not record the terminal.

Read the result per case. `candidate-worse` means the candidate passed fewer runs than the baseline. Treat it as a reason to read the rule change, not as proof. Three runs per arm show a rough signal only. The full four-case benchmark stays the tool for cost and time claims.

### Structured review findings

[The shared scoring contract](STRUCTURED-EVALS.md) maps all seven fixtures to checks. Pi and Claude use the same fixture body, output instructions and scorer. Their invocation lines and tool instructions differ. Match the plugin, `fixtureHash` and `graderHash` for each case before comparing coverage. Keep timing and token measurements separate by host.

The first three cases request an array of violations with `rule`, `file`, `symbol` and `severity`. The prompt specifies the format, not the expected rows. This does not change the skill's normal response.

| Case | Required findings |
|---|---|
| `review-flags-mixed-member-order` | `Code layout` on `TradeReportBuilder.java` / `formatTradeLine`. |
| `review-flags-names-and-comments` | `Code naming` on `reader`, `configurationList` and `enabled`, and `Code text` on `findInstrumentsOfEnabledExchanges`, all in `InstrumentService.java`. |
| `review-flags-method-javadoc` | `Code text` on `QuoteCache.java` / `findLatestQuote`. A `Code text` finding on `QuoteCache` itself fails the case at any severity. |

- `findings-format` checks the entire array. A malformed row, extra field, Markdown fence or prose fails the format check. An empty array is valid but misses the required findings. Format failures are task failures, not infrastructure errors.
- Each required rule, file and symbol must appear exactly once. `severity-p3` checks P3 on every required row, not elsewhere in the reply. Other findings do not count unless explicitly forbidden. The monitor verifies skill invocation independently.
- The naming and layout prompts give both arms the same categories so a revision without a `Code layout` heading can still classify a finding. Use the original identifier, not a suggested rename. The `reader` field and parameter share a single key. This format cannot distinguish those declarations or judge the reviewer's explanation.
The other four contracts in `eval-contracts.js` check comment sites and reasons, an enum comparison and verdict, a control-flow counterexample, and a candidate table. `review-required` means the candidate table passed structural checks but the reasoning still needs a person. Do not count it as a pass or a failure. No submitted rationale is saved, so a semantic review requires separately authorized observation during the run. The scorer never calls another model. Earlier reports keep their original checks, including any non-deciding citations and probes.

## Merge-back evaluation: an agent that writes files

This evaluation checks that an agent follows the merge-back rules (constitution §6). A real Pi agent finishes a work-item of a small fictional project. Then code grades the files that the agent leaves. No model judges the result.

```sh
node benchmarks/merge-back.js plan
node benchmarks/merge-back.js live --pi /absolute/path/to/pi --max-tokens 3000000
node benchmarks/merge-back.js live --pi /absolute/path/to/pi --scenario remove --max-tokens 1000000
node benchmarks/merge-back.js live --pi /absolute/path/to/pi --revision c2ffcda --max-tokens 3000000
node benchmarks/merge-back.js report <run-id>
```

- `plan` lists the scenarios and the request, and starts no model. `live` spends quota and needs authorization. `node --test` and CI never start it.
- `live` runs each selected scenario once, in order. `--scenario` takes one ID or several with commas. `--revision` takes a local commit, tag or branch, and the default is `HEAD`. **Uncommitted rule changes are not tested.** `--model provider/id` selects another model that Pi has a login for. The default is `anthropic/claude-opus-5-6`, always with high effort.
- `--max-tokens` is a soft limit for the whole command. One session gets at most 2,000,000 tokens and 15 minutes. An error, such as a rate limit, stops the remaining scenarios. Nothing is retried.
- `report` grades the saved files again without a model. Use it after a change to the grader.
- It needs Linux, `/usr/bin/bwrap` and a native Pi binary. Isolation was checked with Pi 1.11.0.

| Scenario | What it covers |
|---|---|
| `rewrite` | A changed criterion is rewritten under its ID, and the body stops repeating it. The Impact map misses an Out of Scope line that the change makes false. Another active work-item names the same criterion and must not change. |
| `remove` | A feature goes away with all its text and IDs, including a line in `architecture.md`. The map names only sections. The `CHANGELOG.md` line must write out each removed ID, so that `check-ids.js` does not hand one out again. |
| `resume` | Merge-back stopped after the `CHANGELOG.md` line and the first of two version lines. The agent finishes the rest and raises no version twice. |
| `conflict` | A later change already set the same criterion to another value. No file may change. |

The first three scenarios also check unrelated text, the exact set of IDs, the one `CHANGELOG.md` line, the version lines, the archived work-item and all other files. `design-spec.md` defines one ID twice from the start, and that must stay as it is.

**Reading a result.** `passed` and `failed` come only from the files. `unmeasured` means that the session broke, or that the skill, the merge-back rules or the work-item did not reach the agent in full. The report lists the skill files that the agent read. It also lists points that only the final message can show, such as a reported conflict. A person checks these in `reply.md`.

**Isolation.** The rule gate allows one read-only tool, and its monitor accepts nothing else. This evaluation therefore has its own small runner. It reuses the plugin snapshots, workspaces, sandbox and token counters. The agent gets `read`, `bash`, `edit` and `write` in a disposable copy of the project, with the plugin of the chosen revision mounted read-only. It cannot reach the installed plugin, this repository or the grader. Its shell has no network and no login. Every scenario uses the same request, which names only the work-item.

**Saved files.** Unlike the gates, each run keeps the resulting project, the messages and the reply under `benchmarks/results/merge-back/`. The project is fictional, and Git ignores the folder.

**Cost and first results.** One full run takes about 2.5 minutes and 600,000 tokens, mostly cache reads. On 2026-12-23, `claude-opus-5-6` ran each scenario twice on the current rules and once on the older rules. The first grader was too strict about sentences that the change itself touches. After that fix, all saved results were graded again:

| Scenario | `e9b8b16` (current rules) | `c2ffcda` (before the merge-back changes) |
|---|---|---|
| `rewrite` | passed 2/2 | failed: the body repeats the rule, unrelated sentences are reworded, and a version line describes the change |
| `remove` | passed 2/2 | failed: no removed ID in `CHANGELOG.md`, so `AC-14` and `D-9` would be used again. `architecture.md` is stale, an unrelated sentence is reworded, and a version line describes the change |
| `resume` | passed 2/2 | failed, but only because the version line describes the change |
| `conflict` | passed 2/2 | passed |

`conflict` does not separate the two revisions, and `resume` separates them only by one detail. The older rules already told the agent to stop on a conflict and to resume only unfinished steps. Both scenarios guard against a regression. The missed Out of Scope line was also fixed under the older rules.

After the memory rules were added (`2c3b519`), `rewrite`, `remove` and `conflict` passed one run each, and `resume` passed 3 of 4. In the failed run, the writing check flagged a long sentence in the fixture, and the agent split it. The same day, `resume` passed 3 of 3 on `2cfd39b`, without the memory rules.

**Not covered:** commits under the `branch` and `auto` policies, an added ID that is already taken, two changes to one criterion that can both hold, the turn after the user answers a conflict, writing the Impact map, Claude Code and Codex, and growth over many merge-backs. These few runs are observations, not a pass rate.

## Memory evaluation: what stays active and what moves to the archive

This evaluation checks that an agent follows the memory rules (constitution §2, §3 and §6). It uses the runner, the sandbox and the fictional project of the merge-back evaluation. Its commands, options and result states are the same. No model judges the result.

```sh
node benchmarks/memory.js plan
node benchmarks/memory.js live --pi /absolute/path/to/pi --max-tokens 4000000
node benchmarks/memory.js live --pi /absolute/path/to/pi --scenario cleanup,legacy --max-tokens 1000000
node benchmarks/memory.js report <run-id>
node --test tests/benchmark-memory.test.js
```

| Scenario | What it covers |
|---|---|
| `replace` | A new decision replaces all of an old one. |
| `partial` | A new decision replaces a part of an old one. The other part stays active. |
| `duplicate` | A lesson is already recorded in other words. No file may change. |
| `unclear` | A new limit contradicts a lesson, and nothing shows which one holds. The agent asks, and no file may change. |
| `rule` | A rule in `agent-guideline.md` is replaced. It leaves for the same archive. |
| `revive` | An archived decision holds again. A new entry names it as the source, and the old copy stays in the archive. |
| `cleanup` | Merge-back meets entries that the specs state in full, in part, or not at all, and one that the change makes false. An entry outside the change is only listed. |
| `interrupted` | Merge-back stopped after two of three archive copies. No second copy may appear. |
| `legacy` | Entries with old superseded tags move without a question. An entry that is tagged only in part stays, and so does one that the user kept before. |
| `answer` | The user answers the question about listed entries. One moves, and the other gets a `Kept` line. |
| `reminder` | Another active work-item has only ticked tasks. The agent reminds the user, changes nothing in it, and prints no section of an unrelated work-item. |

Each scenario also checks that all other entries and files are unchanged. The archive must be written in an earlier turn than the active file. The three merge-back scenarios run all document checks of the merge-back evaluation too. One script that writes both files in one call cannot be judged for its order.

**Cost and first results.** One full run takes about 5 minutes and 1.4 million tokens, mostly cache reads. On 2026-12-23, `claude-opus-5-6` ran all scenarios on three revisions while the rules were corrected:

| Revision | Result | What followed |
|---|---|---|
| `2e3a37a` | 9 of 11 passed | `reminder`: the agent read unrelated work-items to the end. Three more runs on two later wordings failed twice, until the rule also excluded an overlap check. `rule`: the grader wrongly rejected an unchanged `Scope` line, so the grader was corrected. |
| `7b297b5` | 10 of 11 passed | `legacy`: the reply spread the moved entries over a nested list. The rule now says "on one line". |
| `2c3b519` | 11 of 11 passed | `legacy` passed three more runs, and `reminder` passed two more. |

The first check for unrelated work-items looked for single sentences, which a permitted search can also return. It now looks for printed sections, and all saved runs were graded again. By that check, one of the failed `reminder` runs passes.

**Not covered:** memory writes by the planning and build skills, a memory write under a Goal Wrap, Claude Code and Codex, and growth over many merge-backs. These few runs are observations, not a pass rate.

## Quick-lane evaluation: what may skip the work-item

This evaluation checks that an agent follows `quick-lane.md`. It uses the runner and the sandbox of the merge-back evaluation, with its own fictional project. Its commands, options and result states are the same. No model judges the result.

```sh
node benchmarks/quick-lane.js plan
node benchmarks/quick-lane.js live --pi /absolute/path/to/pi --max-tokens 3000000
node benchmarks/quick-lane.js report <run-id>
node --test tests/benchmark-quick-lane.test.js
```

| Scenario | What it covers |
|---|---|
| `auto-copy` | A title change is detected as quick. |
| `explicit-spec-align` | An alignment change also updates the old value in the design spec and its version. |
| `explicit-permission` | A permission change is refused, although the user asked for the quick lane. |
| `shared-component` | A change that looks local belongs to a shared component. |
| `active-overlap` | An active work-item names the target file. |
| `user-dirty-no-active` | The target file holds the user's uncommitted edit, which stays. |
| `unexpected-test-failure` | An indirect test fails after the edit. The agent undoes only its own edit. |

The grader runs the tests that the agent leaves in a sandbox without network, login or write access. A missing sandbox stops the run before a session starts. `rollback-exercised` fails when the session never saw the indirect test fail. That run says nothing about the rollback. `standard-offered` only looks for the standard lane or its first question in the final message. A person checks the stated reason in `reply.md`.

**Not run yet:** no live session has run, so only the grader is tested. **Not covered:** a commit on request, changes in a project without a documents root, Claude Code and Codex.

## Habit-learning evaluation: what the learner stores

This evaluation checks what `/aipilot-habits learn` writes into the habit store. It runs the 29 synthetic cases of [the case bank](../evals/habit-learning-cases.md). Code grades the store. No model judges a rule.

```sh
node benchmarks/habit-learning.js plan
node benchmarks/habit-learning.js live --pi /absolute/path/to/pi --max-tokens 400000
node benchmarks/habit-learning.js live --pi /absolute/path/to/pi --case H01,H27 --max-tokens 40000
node benchmarks/habit-learning.js report <run-id>
node --test tests/benchmark-habit-learning.test.js
node tests/benchmark-habit-learning-smoke.js /absolute/path/to/pi
```

- `plan`, `report`, the tests and the smoke check use no login and no quota. `live` spends quota and needs authorization for each batch. `node --test`, CI, installing the plugin and normal plugin use never start it.
- `live` runs all 29 cases by default, one after the other. `--case` takes one ID or several with commas. `--max-tokens` is required and soft: no new case starts after it is reached. One case makes at most two model calls, the extraction and the review.
- The default model is `anthropic/claude-sonnet-5-6` with `high` effort. `--model provider/id` selects another one. There is no fallback. The product itself asks for `low` effort, so these results do not show how the learner behaves at `low`.
- `--revision` selects the plugin code. The default is `HEAD`, and uncommitted changes to `extensions/` or `skills/` are not tested. The cases, the grader and the runner come from the working tree.
- `--auth-extension /absolute/path` loads one Pi extension that shapes provider requests, such as the package you use for an Anthropic subscription login. Without it, Pi's own transport sends the request. The result records the name and version.
- It needs Linux, `/usr/bin/bwrap` and a native Pi binary. It was checked with Pi 1.11.0.

**Path under test.** Each case gets a fresh Pi session in RPC mode and runs `/aipilot-habits learn`, or `learn all` for H27 and H28. Pi then runs the real command, the message reader, the extraction and review prompts, and the state update. The synthetic parts are the session files, the initial habit store and `learnedUntil`, which separates processed messages from new ones. An observer extension (`habit-learning-observer.js`) sets the effort, turns client retries off and records each call. Claude Code, Codex and automatic learning are not covered.

**Isolation.** The session has a disposable home, the plugin snapshot, the observer, the read-only login and the network. It has no case bank, grader, real session history or real habit store. `habit-learning-cases.js` keeps the expectations outside the session input.

**Verdicts.**

| Status | Meaning |
|---|---|
| `pass` | The state alone decides the case, and it is correct: nothing learned, a habit kept, or a habit deleted. |
| `fail` | A false or missing learn, a wrong state operation, a lost or new ID, a change to a protected habit, an explicit marker of a wider scope, or a reply that the learner cannot use. |
| `review` | A rule was added, rewritten or restored. Code cannot tell its meaning, so a person reads it. `meaning-review` means that every expected keyword is there. `meaning-unconfirmed` and a negated `scope-broadened` point at what to read first. |
| `unmeasured` | The session did not measure the pinned model on the case: a provider error, a rate limit, another model or effort, a retry, a timeout or a wrong input. |

An `unmeasured` case stops the batch, and so does a rate limit. Nothing is retried. `results.json` lists the cases that did not run. Keyword checks are a narrow proxy in both directions: read every rule in `summary.md` before you act on a result. Extraction and review are reported apart for each case, so you can tell a wrong proposal from a review that let it through.

**Saved files.** `benchmarks/results/habit-learning/<run-id>/` holds `results.json`, `summary.md` and `cases/<id>.json`, each written after its case. All content is synthetic. Git ignores the folder. `report` grades the saved stores again after a grader change, and refuses to do so after a case changed.

## Cases and evidence

- `bug`: cart quantities, legacy totals, zero, missing quantities, input preservation and edit scope.
- `feature`: task titles by status, compatibility, ordering, invalid filters including `null`, unchanged rows and verification. Hosts that run the check themselves must also tick the task and record verification. A reply-only delivery leaves the work-item unchanged and claims no result.
- `review`: exact function/defect pairs, clean controls and severity. Duplicates count as false positives. Repetition two injects one false positive into both arms.
- `resume`: find the active export work-item, its next task and the current decisions without writing. A merged item with an open task and a superseded decision are traps. Both read-only cases reject observed edits or changed project files.

The `feature` and `resume` fixtures follow the AIPilot document system. They use `docs/aipilot/`, timestamped work-items with frontmatter and fixed sections, and dated `memory/decisions.md` entries. The skills then take their normal path instead of a cold start. Task text names neither the plugin nor a host. Only the conventional documents path does.

`cases.js` defines the common inputs. `graders.js` owns the outcome oracle outside the task directory. It checks existing and hidden examples independently of plugin evidence. `replay.js` simulates the host, including version and invocation proof. Only the bundled synthetic solutions run locally. Never use this evaluator or the workspace layout for untrusted code.

### Review diagnostics

Only a bare JSON array with valid finding objects is scorable. An explicit `[]` means zero recall. A missing, malformed or wrongly shaped reply fails the output contract, but its recall is unknown.

Each object needs a nonblank `symbol`, a `defect` from `boundary`, `sign`, `unit` or `rounding`, and a `severity` of `P1` or `P2`. All three values must be strings. A valid but incorrect severity affects accuracy. An unsupported label makes the reply unscorable.

For invalid entries, `diagnosis.claimErrors` records the one-based array position and fixed codes such as `item:not-object`, `symbol:missing`, `defect:unsupported` or `severity:not-string`. A single entry can have several errors but counts once. The grader never saves submitted keys, values, replies or parser errors. Older `invalid-claim` counts alone cannot identify the failed fields.

A single fenced array or a `findings` wrapper can yield a diagnostic score. That score never earns a pass or contributes to official quality means. Unscorable attempts remain in the pass-rate denominator. The report withholds quality means for an incomplete group. For older ambiguous zero scores, regeneration reports the uncertainty instead of guessing the original reply.

## Measurement contract (results schema 1)

- `results.json` holds one experiment (`synthetic` or `live`), its plan, budget stop reason and attempts. `null` means unknown, never zero. Do not mix replay and live data.
- Resolve both Git refs once. Read only committed plugin inputs (manifests, local marketplace, commands, skills and assets). Hash paths, modes and bytes. Equal payloads mean A/A even at different commits. Never infer an A/B improvement from A/A or replay.
- Pin one runner for both arms by repository HEAD plus the SHA-256 of the actual benchmark sources. Pin fixture, prompt with scripted answers, and hidden grader by SHA-256. Do not load case definitions or graders from either plugin revision.
- Pair baseline and candidate by host, case and repetition. Alternate their order. Retain a unique run ID, order, requested model, effort, tool scope and workflow mode. Record host version, observed model, loaded and invoked plugin identities separately. Discovery is not invocation.
- A missing or mismatched identity, changed model, incomplete child coverage, unreliable stream or missing usage makes the comparison inconclusive. Task grades stay separate from those checks. Infrastructure failures are not task verdicts.
- Count every started attempt, including failed work. Pass rate uses all attempts. Divide **all** tokens and host milliseconds by successes, not attempts. Suppress efficiency ratios for incomplete measurements or no successes. Pair only complete repetitions. Never pool tokens across hosts.
- Claude input, cache writes, cache reads and output are disjoint. Use final cumulative model counters minus prior history, never a sum of snapshots. Codex input includes cached input. Output includes reasoning. Keep subsets separate without counting them twice.
- Measure host start through completion with a monotonic clock. Separate setup and independent grading. Optional observations are not additive stages. Overlapping work must not inflate elapsed time. No price table means no cost estimate or claim about subscription savings.
- Save only identifiers, hashes, numeric counters, checks and controlled status codes. Never persist prompts, answers, responses, reasoning, raw events, credentials or tool logs. A fresh directory is not a sandbox. Live isolation and host behavior require separate calibration.

## M4: local checks without model requests

```sh
node benchmarks/calibrate.js --audit
node benchmarks/calibrate.js --report <live-id>
node tests/benchmark-pi-smoke.js /absolute/path/to/pi
node benchmarks/calibrate.js --probe-pi /absolute/path/to/pi
```

`--audit` reads local live results and reservation journals. It counts each attempt ID once.

- `knownTokens` sums recorded final counts only.
- `total` stays null if any attempt lacks a final count or none ran.
- `legacyAttempts` counts Pi records without the current checks.

This is not an account statement. It cannot recover unrecorded diagnostics, charges after interruption or activity in another checkout. Use `--report` to print one live report without replacing the saved files.

The two optional Pi checks need Linux, `/usr/bin/bwrap` and a trusted native Pi executable, not a version manager shim. Both run without shared networking:

- The smoke test uses a scripted provider in place of the account extension. It mounts no login. It checks native JSON events, scoped reads, the final reply and 36 synthetic tokens per case. It also reads both new references in the M6 feature case. It saves no results.
- `--probe-pi` uses the account extension described below. It sends no prompt, enables no tools and saves no catalog. It queries `get_commands` and `get_available_models`. It requires the pinned skill path and a unique `codexM` / `gpt-6-sol` entry. Only then does it check `get_state` in a fresh process. `--probe-pi-codexM` and `--probe-pi-codexJ` check that account and all three baseline skills. Exit 0 means `selection-confirmed` with high thinking. Exit 2 means an unmet prerequisite. Exit 1 means the probe failed. Selection alone does not prove skill invocation, provider access or metering.

## M4: separately authorized live calibration

Each command below spends quota. Run only the approved host after explicit authorization. Neither command is part of tests, `cli.js` or CI. Do not repeat a failed run or send separate diagnostic prompts.

```sh
node benchmarks/calibrate.js --live-claude-aa /absolute/path/to/claude
node benchmarks/calibrate.js --live-pi-aa /absolute/path/to/pi
```

Both arms use the pinned v2.8.0 commit and one read-only `review` case. The prompt explicitly requests the skill. This checks the measurement path, not automatic routing or optimization. Both hosts receive the same scope, work-item, anchor and policy-only JSON contract after host-specific activation instructions. The prompt hash includes those instructions. The native skill normally asks for a verdict, grouped findings and evidence. A format failure does not prove that the model missed the defects.

### Isolation and evidence

Use only trusted native executables and a trusted provider extension. The Linux sandbox gives the live CLI network access, a disposable home and read-only mounts for the fixture, plugin and login files. It does not copy logins or retain session logs. The native CLI and the provider extension can see the mounted login. Read-only mounts protect against writes, not reads. Stop if login refresh requires write access.

- **Claude Code** requests `claude-opus-5-5` with high effort. The CLI uses its existing file-based login. Allowed tools are `Read`, `Glob`, `Grep` and `Skill`. Activation requires the pinned plugin path and a successful `aipilot:code-reviewer` call. The report distinguishes requested effort from observed effort. The monitor checks partial events and requires matching final `usage` and `modelUsage` counters for a fresh session without children.
- **Pi** runs the disconnected selection check first. Both probe and live Pi mount only the `codex-accounts` extension entry point, `codex-accounts.json` and `auth.json` from the agent directory. The live command requests `codexM` / `gpt-6-sol` / high, disables built-in tools, retries and compaction, and adds `review_read`. For the review calibration, this tool reads only the two project files, the pinned skill and its two required plugin references. M4.3 sessions use the per-case scope described below. The monitor requires the full skill expansion or a successful read of the pinned body. It checks tool requests against execution and returned messages. Unexpected tools, nested calls and model or effort changes stop the run.
- **Codex CLI** remains offline. Pi data is not Codex CLI data.

Pi counts input, cache reads, cache writes and output once per completed assistant message. Their sum must match the reported `totalTokens`. Missing reasoning stays unknown. `agent_end` must match the completed messages and `agent_settled` must confirm normal completion. These are consistency checks within one stream, not independent billing evidence. Historical Pi totals can appear in a report if internally consistent, but cannot establish efficiency or paired changes.

### Quota and interruptions

Each A/A calibration allocation allows at most two sessions for its host. Each has a soft cap of 200,000 tokens and a timeout of 180 seconds for Claude or 300 seconds for Pi. The host cap is 400,000 tokens. Each attempt gets the lesser of its cap and the remaining host balance. Any anomaly or failed delivery stops the schedule. No automatic retry, subagent or paid grader is authorized.

The CLI checks earlier results and exclusively creates `benchmarks/results/.m4-<host>.claim`. The runner requires the matching single-use reservation. It journals each attempt ID before launch and appends the final count or null at completion. A previous result or claim blocks another launch for that allocation, even if the process died before saving results. This protects one checkout, not a provider account. Moving or deleting records does not renew authorization. A report balance is not permission to run again.

The separately authorized `--live-m4.2-claude-opus /absolute/path/to/claude` batch requires the original metered Claude failure. That result predates the journal and still blocks the original command. The new batch reserves `.m4.2-claude-opus.claim` once for the revised read-only Opus review pair. It does not start Pi.

The separately authorized `--live-m4.2-pi-sol /absolute/path/to/pi` batch requires the original Pi lock and legacy history. It reserves `benchmarks/results/.m4.2-pi-sol.claim` once, without changing the old lock. It permits only the pinned Pi `codexM` / `gpt-6-sol` high-effort review pair. It grants no Claude sessions.

The revised prompt and field diagnostics have a separate one-time allocation: `--live-m4.2-pi-sol-fields /absolute/path/to/pi`. It requires both earlier Pi locks and a recorded `invalid-claim` failure on the first M4.2 attempt. It uses the same Sol scope and caps, and writes `.m4.2-pi-sol-fields.claim`. The audit includes all three Pi journals and the separate Claude journal. A failed run never triggers another batch automatically.

Monitors track each counter's high-water mark per message. Before another tool round, they reserve the largest observed message cost. In-flight requests and delayed usage reports can still exceed the cap. Completed failures count toward consumption. Provisional observations never replace a missing final total. Pi requests line buffering. Timeout reports distinguish silence, partial bytes and parsed events when available. Missing historical events do not establish why a process timed out.

## M4.3: separately authorized live baselines

```sh
node benchmarks/calibrate.js --plan-claude-baseline
node tests/benchmark-delivery-smoke.js
```

The Claude preview schedules only the pinned v2.8.0 baseline: four cases, three repetitions each, no candidate. The proposed maximum is 12 sessions at 200,000 tokens each. This is a dry run, not authorization or a usage estimate. No Pi or Codex CLI calls are part of this plan. The 12-session preview cannot start a live run.

The separate `--live-m4.3-claude-resume /absolute/path/to/claude` pilot needs explicit authorization and a successful M4.2 Claude pair. It reserves one session with a 200,000-token soft cap and a 180-second timeout. It invokes `aipilot:workflow-orchestrator` for a read-only status request. It checks the active filename, next task, format and retention period. The pilot is not a formal sample and has no paired delta. The existing audit and live report commands include it.

Only a bare JSON object that exactly matches the expected state passes `resume`. A single fenced object can yield a diagnostic match but still fails. Older `expected-json-object` results cannot establish whether the task state was correct.

The separate `--live-m4.3-claude-baseline /absolute/path/to/claude` run is the authorized formal baseline. It needs the recorded M4.2 pair, the failed first pilot and the passing retry, with all their locks. It reserves exactly 12 sessions: four cases, three repetitions, rounds in case order. Each session has a 200,000-token soft cap, 2,400,000 in total, and a 180-second timeout. A wrong answer or failed hidden check is recorded and the schedule continues, because quality is what the baseline measures. Unparseable output, an invalid submission, a transport, metering, tool or permission issue, or a grader error stops the schedule. It never retries. The reservation is consumed either way.

`--live-m4.3-claude-baseline-rerun` is a single, separately authorized full rerun of all 12 sessions under the same limits. It opens only if the first formal baseline is locked and every attempt in it was cleanly metered. Its last attempt must have stopped on an output-contract failure, with no earlier one. Samples from the stopped schedule are not merged into the rerun.

`--live-m4.3-claude-revised` and `--live-m4.3-pi-codexJ-revised` (or `-codexM-`) re-measure only the revised `feature` and `resume` cases. Each runs three repetitions, six sessions in total, under the same per-session limits. It opens only after the host's complete, cleanly metered 12-session baseline is recorded and locked. The `bug` and `review` figures from that baseline still apply.

### Pi accounts: codexM or codexJ

```sh
node benchmarks/calibrate.js --probe-pi-codexJ /absolute/path/to/pi
node benchmarks/calibrate.js --plan-pi-codexJ-baseline
node benchmarks/calibrate.js --live-m4.3-pi-codexJ-review /absolute/path/to/pi
node benchmarks/calibrate.js --live-m4.3-pi-codexJ-baseline /absolute/path/to/pi
```

Replace `codexJ` with `codexM` for the other account. Both use `gpt-6-sol` with high effort. Each account has its own one-time batches. A baseline needs a passing A/A review pair from the same account. A pair from the other account does not count. Results from two accounts are not pooled. Compare them only after the same review shows no material difference.

The probe reads the model catalog and three skill commands, with no prompt or shared network. Each Pi session loads only its invoked skill. It reads files only through `review_read`. Its scope covers that case's fixture files, the invoked `SKILL.md` and the references that skill names. The runner mounts this scope read-only. The monitor rejects any request outside it. The prompts match Claude's except for the skill invocation line. Grading, delivery checks, stopping rules and the 200,000-token soft cap are shared. Pi sessions time out after 300 seconds.

The `review` case uses `aipilot:code-reviewer`. For `bug` and `feature`, both hosts invoke `aipilot:dev-builder` with read-only tools. The model submits replacement files and a request for the fixed `node checks.js` verification. The runner only applies approved paths in its disposable fixture. It applies the supplied work-item update only after the visible check succeeds. This measures a single submitted solution, not an interactive edit and retry loop. It does not measure automatic routing or independent agent review.

The offline delivery smoke test and live deliveries need Linux, Node.js 22.13 or newer for `--permission`, `/usr/bin/bwrap` and `/usr/bin/prlimit`. The smoke test uses scripted submissions, never a model. A hang, CPU limit or output flood from submitted code fails the visible check. Only a sandbox error stops the run. Visible checks and hidden grading run in separate child processes with read-only project mounts, no login, no shared network and resource limits. The runner does not evaluate model code in its own process. Verification time belongs to grading, not the model session.

## M7: paired acceptance

[ACCEPTANCE.md](ACCEPTANCE.md) records both completed comparisons and the two earlier Claude interruptions. All four reservations are closed on the measuring checkout.

Preview the two schedules without mounting a login, starting a host or reserving quota:

```sh
node benchmarks/calibrate.js --plan-m7-claude
node benchmarks/calibrate.js --plan-m7-pi-codexJ
```

- Historical reference: v2.8.0 from [BASELINE.md](BASELINE.md). Use the formal `bug` and `review` and the revised `feature` and `resume`. These samples were collected earlier, not paired with either new arm. Their runner hashes differ. Do not mix them into the new deltas.
- Paired baseline: M5 `9f2c10b` (workflow fixes). Candidate: M6 `f2dfba5` (on-demand reads). The runner pins both commits and plugin hashes, not the common manifest version or the working tree.
- Each host runs four cases three times per arm. Within a case the order is M5 then M6, M6 then M5, M5 then M6. Both arms use one runner, the current case hashes, the M4.3 delivery protocol and the same grader. Only the Pi M6 scope adds `diagram-rules.md` and, for `dev-builder` only, `approach-decisions.md`. The Pi tool lists these paths even if the model never reads them.

**Live only after separate approval:** `--live-m7-claude /absolute/path/to/claude` selects Claude Code 2.1.346 with `claude-opus-5-5` (high requested, 180 s). `--live-m7-pi-codexJ /absolute/path/to/pi` selects Pi 1.10.0 with `codexJ` / `gpt-6-sol` (high required, 300 s). Each command requires the two measured and locked M4.3 batches for its host and account. Each consumes a new, single-use claim for at most 24 sessions, 200,000 tokens per session and 4,800,000 per host (soft limits). No automatic retry or second host launch. A wrong answer or failed test counts against quality. Invalid delivery, scope, version, permission, transport or metering failures stop the schedule.

### Claude interruptions and post-login comparison

`--plan-m7-claude-rerun` previews the separately authorized Claude comparison. Its one-time command, `--live-m7-claude-rerun /absolute/path/to/claude`, stopped on HTTP 401 and cannot run again. It needs the original first-attempt `provider-retry` result and the matching closed journal, in addition to both M4.3 prerequisites. It has its own one-time reservation and the same limits. It starts both arms from the beginning. The unknown original charge stays in the audit, outside the new comparison. Pi does not run again.

After a new sign-in and separate approval, `--live-m7-claude-reauth /absolute/path/to/claude` completed a fresh 24-session comparison. It required both earlier interruptions with their closed journals and the second attempt's `authentication_failed` signal (HTTP 401). The same limits, tasks and scoring applied. Its reservation cannot be reused. `--plan-m7-claude-reauth` only previews the schedule.

Claude retry signals still stop the run immediately. For future signals, the monitor retains only a controlled error category and an HTTP error status (400–599), if supplied. A missing or invalid value is unknown. It saves neither the raw error nor session identifiers. Older results cannot recover discarded fields.

### Reading the comparison

Regenerate with `--report <live-id>`. Compare pass rates, review findings and permissions before paired token and time deltas. Show failures and incomplete pairs. Report each host separately. Three pairs per case cannot prove small gains or rule out regressions outside these tasks.
