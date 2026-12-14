# Rule gate results

Batches A to K used `benchmarks/gate.js`, Pi 1.10.0, `gpt-6-sol`, high effort. Batches A to I ran on 2026-12-13 and 2026-12-14 with `codexJ`. J and K used `codexM`. The 84 metered sessions in A to G, J and K used 1,814,702 tokens, including cache reads and writes. This total excludes the two unmetered attempts in H and I. Token counts are not prices.

The raw results live under the ignored `benchmarks/results/gates/` folder of the measuring checkout. `node benchmarks/gate.js report <id>` reprints the recorded checks without regrading. The result files do not contain replies. During E and G, the coding agent redirected diagnostic replies to temporary files instead of viewing them only in the terminal. Both files were deleted after inspection.

## A: known-answer check of the gate

`v2.6.0` → `v2.7.0`, case `review-flags-mixed-member-order`, three runs per arm. Gate `b87bd18d-e9a7-4543-8ca6-6664eaa8043a`, 127,926 tokens.

| Arm | Passes | Median tokens | Median turns |
|---|---:|---:|---:|
| v2.6.0 (no Code layout rule) | 0/3 | 21,170 | 2 |
| v2.7.0 (Code layout rule) | 3/3 | 21,516 | 2 |

The gate separates a revision without the rule from one with it. Each deciding grader matched in all three v2.7.0 runs and in no v2.6.0 run.

## B: batched required reads

`a8c9ba3` → `406d972`, the four benchmark cases, three runs per arm. Gate `8c552509-12d0-4f98-9b42-78b6e32911c3`, 556,377 tokens. Both arms passed 12/12.

| Case | Tokens per run, before | Tokens per run, after | Turns, before → after |
|---|---|---|---|
| bug | 27,495 / 27,381 / 27,374 | 27,435 / 27,500 / 27,527 | 2 → 2 |
| feature | 28,374 / 28,050 / 28,181 | 28,334 / 27,995 / 27,981 | 2 → 2 |
| review | 18,236 / 18,218 / 18,216 | 18,298 / 18,289 / 18,262 | 2 → 2 |
| resume | 24,047 / 24,052 / 24,085 | 13,699 / 13,664 / 13,684 | 3 → 2 |

- `resume` (`workflow-orchestrator`) lost one turn and about 43% of its tokens in every pair.
- `bug`, `feature` and `review` already read in one batch on Pi. They did not change.
- Across the four cases, the candidate used 10.6% fewer tokens (293,709 → 262,668). Host time varied by run and showed no stable change.
- Claude Code was not measured. Its earlier sessions took more turns, so its effect is unknown.

## C: release gate from v2.8.0

`v2.8.0` → `406d972`, the two behavior cases that the changed files select. Gate `b07cebd9-8134-4042-868a-f78f13b84c79`, 258,246 tokens.

| Case | v2.8.0 | 406d972 |
|---|---:|---:|
| review-flags-mixed-member-order | 3/3 | 3/3 |
| review-flags-names-and-comments | 0/3 | 0/3 |

No case got worse. Each grader matched the same number of runs on both arms.

`review-flags-names-and-comments` failed on both arms in every run. Two graders never matched:

- `adjective-names-a-list`: the review never wrote `enabledExchangeConfigurations` for the list named `enabled`.
- `full-class-name`: the review never wrote `instrumentReader` for the field named `reader`.

`engineering-rules.md` Code naming gives both exact names as examples. The other naming and comment graders matched in every run. This batch recorded neither reads nor replies. A missing suggested name does not establish a missed finding. See E for the diagnosis.

## D: diagnosis of the naming gap

A/A on `dda706b`, case `review-flags-names-and-comments`, three runs per arm. Gate `61e49c02-dc40-43ea-868c-ed2bc202d681`, 125,526 tokens. This gate recorded the files that each session read. It also ran three probes that never decide a pass.

| Check | Runs that matched |
|---|---:|
| Pi expanded the `code-reviewer` skill into the prompt | 6/6 |
| The session read `engineering-rules.md` | 6/6 |
| The review mentions `` `enabled` `` | 6/6 |
| The review mentions `` `reader` `` | 6/6 |
| The review suggests any `enabled…` name, such as `enabledConfigurations` | 0/6 |
| The review writes `instrumentReader` (`full-class-name`) | 0/6 |

The sessions read the naming rules, so a missing read does not cause the gap. Each review names both identifiers but never proposes the fix that the rule states. The probes cannot tell whether the review reports these names as findings without a fix, or names them in another context. Only the reply text can settle that, and the gate does not keep it.

## E: the two replies

A/A on `23feb46`, case `review-flags-names-and-comments`, one run per arm, with `--show-replies`. Gate `21e16232-450e-4425-aa94-96364a4f0f1a`, 41,864 tokens. The two replies were inspected for naming findings.

Both reviews report `reader`, `enabled` and `configurationList` together as one P3 Code naming finding. Each review names the broken rule: a class-typed value, a non-boolean adjective, and a container type. Neither review proposes replacement names. The two graders require the exact names `enabledExchangeConfigurations` and `instrumentReader`, so they fail.

- The naming rule works on this model. `code-reviewer` does not ask a finding to propose a fix, so the graders demand more than the skill requires.
- Both reviews said that the Java overlay was unavailable. The gate scope of `code-reviewer` holds only its skill, the constitution and `engineering-rules.md`. Java cases therefore run without `java-backend-expert`.
- Both reviews also reported P1 findings that the case does not grade: the tests cannot demonstrate AC-1 and AC-2.

## F: comment rule and removed Java overlay

`f75d55c` → `2838a05`, the three behavior cases, three runs per arm. Gate `dc49db47-055c-4a35-b161-287190db88fa`, 375,534 tokens. The candidate allows documentation comments only on types and removes the Java overlay. Both arms used the revised naming graders, which accept a naming finding without a suggested name.

| Case | f75d55c | 2838a05 |
|---|---:|---:|
| review-flags-mixed-member-order | 3/3 | 3/3 |
| review-flags-method-javadoc | 0/3 | 2/3 |
| review-flags-names-and-comments | 3/3 | 3/3 |

- The method grader matched 0/3 baseline and 2/3 candidate replies. All six matched `severity-p3`. No reply matched the class-comment probe. Neither check proves what the review said about a particular comment. F did not retain replies, so the candidate miss remains unexplained.
- Both arms passed the revised naming graders. No suggested name matched the `enabled…` probe. The unchanged scores cover only these cases. Neither arm could read the Java overlay.

## G: inspect the method Javadoc miss

A/A on `2838a05`, `review-flags-method-javadoc`, two runs per arm with `--show-replies`. Gate `64de020a-1b39-4d35-a79f-1f59546495a2`, 82,879 tokens. Both arms used the same plugin, prompt and graders.

| Check | Recorded matches | Findings in the four replies |
|---|---:|---:|
| Method Javadoc | 3/4 | 4/4 P3 |
| Class comment probe | 0/4 | 1/4 P3 |

The missed reply called out the method Javadoc without naming `findLatestQuote`. The grader required the identifier. The same reply criticized the class comment for repeating the code, a separate Code text rule. The probe missed the phrase “class comment”. A class may have a comment, but that does not excuse repetition.

All four reviews found that a cache with one global quote could pass the test without satisfying AC-1. Two questioned the premature Completion entry. One read pricing-job integration as in scope. The revised fixture checks two instruments, states the integration boundary, records fresh verification before Completion and uses the class comment to explain thread ownership.

The revised grader checks for a P3 method documentation finding with or without the identifier. The class probe tracks mentions, not whether the review objected. Only the Claude eval grades that distinction. Offline tests use paraphrases and negative controls. Neither H nor I produced graded replies for the revised fixture or graders.

## H: isolated comment rule comparison stopped before grading

`856f6a3` → `44b5494`, `review-flags-method-javadoc`, three runs planned per arm. Gate `025eb406-6dea-49e0-b9c0-5f2a21522181`, 300,000-token cap. Only `engineering-rules.md` differed in the plugin snapshots.

The first baseline attempt stopped with `host-error` after 2.1 seconds of host time. Pi expanded `code-reviewer`, but the monitor recorded no completed assistant message, no completed file read and no complete usage record. The underlying error is unknown. The gate stopped without retrying or starting the other five sessions. Token use is unknown, not zero. Neither arm has a score.

## I: quota signal on the isolated comparison

Gate `75b95e82-4480-4f1a-ac26-482fa53c8f5c` repeated H with the diagnostic runner at `978ffe1`. The plugin snapshots, prompt and grader hashes, model settings and 300,000-token cap matched H.

The first baseline attempt stopped after 1.8 seconds of host time. The Pi assistant error matched the `quota` category. This points to a provider usage limit, not the gate's local token cap. It does not identify a reset time or establish the cause of H. No completed assistant message, grade or reliable token total was available. The remaining five sessions did not start. No automatic retry ran.

## J: isolated comment rule comparison on codexM

`856f6a3` → `44b5494`, `review-flags-method-javadoc`. Gate `e330146c-2759-4393-9f18-04805fd07f83`. Both arms used `codexM`. The plugin snapshots, prompt and grader hashes, model, effort and budgets matched I. Only `engineering-rules.md` differed between the arms. All six sessions completed without infrastructure issues and used 122,728 of the 300,000-token budget. The command took 130.9 seconds.

| Check | Baseline | Candidate |
|---|---:|---:|
| All deciding graders passed | 0/3 | 2/3 |
| Method Javadoc finding matched | 0/3 | 2/3 |
| P3 appeared | 0/3 | 3/3 |
| Class comment probe matched | 0/3 | 0/3 |

All six sessions invoked the reviewer and read both the constitution and the engineering rules. The revised rule improved the measured result but fell short of 3/3. Candidate repetition 3 matched P3 but not the method finding. No replies were inspected or retained, so the evidence cannot distinguish a missed finding from a wording mismatch. A silent class probe does not prove that the review accepted the class comment.

## K: structured Javadoc findings on codexM

Gate `bb5c8620-39a5-4a54-9ee1-223b8db5cefc`, runner `b79efb3`, `review-flags-method-javadoc`. The revisions, provider, model, effort and budgets matched J. Both arms used the same new JSON instructions and deterministic field checks. The plugin snapshots differed only in `engineering-rules.md`.

| Check | 856f6a3 | 44b5494 |
|---|---:|---:|
| All deciding graders passed | 0/3 | 3/3 |
| Valid findings array | 3/3 | 3/3 |
| Exactly one Code text finding on `findLatestQuote` | 0/3 | 3/3 |
| P3 on that finding | 0/3 | 3/3 |
| No Code text finding on `QuoteCache` itself | 3/3 | 3/3 |
| Total tokens | 62,257 | 61,365 |

All six sessions invoked the reviewer, read both references and completed without infrastructure issues. The command took 110.1 seconds and used 123,622 of the 300,000-token budget.

The structured case separated the two rules in all three pairs. This tests a projection of the findings, not the normal prose report. Both the requested output and the grader changed since J, so K does not explain J's missed match or establish a general success rate.

## L: seven structured cases on one revision

Both plans used `3c51513` for the plugin and runner. Each selected the same seven case IDs, fixture hashes, grader hashes and read-only tools, once each. The commands ran concurrently. The budgets were 500,000 tokens for Pi and 1,000,000 for Claude, with a 200,000-token soft cap per session.

| Case | Pi status | Pi tokens | Claude status |
|---|---|---:|---|
| `review-flags-mixed-member-order` | passed | 20,972 | authentication failure |
| `review-flags-method-javadoc` | passed | 20,477 | not started |
| `review-flags-names-and-comments` | passed | 21,221 | not started |
| `review-flags-unneeded-and-stale-comments` | passed | 21,667 | not started |
| `review-flags-string-compared-state` | passed | 20,254 | not started |
| `precheck-finds-false-premise` | passed | 34,050 | not started |
| `plan-lists-real-candidates` | review required | 40,286 | not started |

- Pi gate `04981dd1-cb36-4368-b11d-462c6cf93848`: Pi 1.10.0, `codexM`, `gpt-6-sol`, high confirmed in all seven sessions. The command took 144.1 seconds and used 178,927 tokens. All six automatic cases passed. The candidate list passed structural checks, but the ranking and causal explanations were not inspected. The gate did not retain them.
- Claude gate `840e863b-bf3a-472e-bdd6-5eb1637d126f`: Claude Code 2.1.346, `claude-opus-5-5`, high requested. The CLI listed the plugin and skill but signaled `authentication_failed` (HTTP 401) before a successful skill invocation. The monitor stopped on the retry signal. No grade or reliable token count exists. No new attempt was launched.

This is a single Pi observation per case, not a cross-model comparison. Run only the Claude plan again after sign-in and fresh authorization.
