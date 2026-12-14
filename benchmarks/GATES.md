# Rule gate results

Measured on 2026-12-13 with `benchmarks/gate.js`. Pi 1.10.0, provider `codexJ`, `gpt-6-sol`, high effort. Each batch ran under a separately authorized cap of 1,000,000 tokens. All 68 sessions were cleanly metered, with no infrastructure issue and no retry. Batches A to C used 942,549 tokens. Batch D used 125,526, batch E 41,864 and batch F 375,534. Token totals include cache reads and writes. They are not prices.

The raw results live under the ignored `benchmarks/results/gates/` folder of the measuring checkout. `node benchmarks/gate.js report <id>` reprints each one.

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

`engineering-rules.md` Code naming states both cases as examples, with these exact names. The other naming and comment graders matched in every run. The gate does not record which files a session read or the reply, so the cause is open. It is a gap in the rule's effect on this model, not a regression of this change.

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

A/A on `23feb46`, case `review-flags-names-and-comments`, one run per arm, with `--show-replies`. Gate `21e16232-450e-4425-aa94-96364a4f0f1a`, 41,864 tokens. The replies were read once in the terminal and not saved.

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

- The new rule changes the review. No review of the old revision reported the method Javadoc. Two of three reviews of the new revision did.
- No review reported the optional documentation comment on the class.
- The revised naming graders pass every run. The reviews still propose no replacement names.
- Every review in both arms reported at least one P3, so `severity-p3` does not separate the arms in `review-flags-method-javadoc`. The fixture holds another finding that the gate cannot identify without the reply. The failed candidate run may also have named the Javadoc in words that the regex does not match.
