# Rule gate results

Measured on 2026-12-13 with `benchmarks/gate.js`. Pi 1.10.0, provider `codexJ`, `gpt-6-sol`, high effort. Each batch ran under a separately authorized cap of 1,000,000 tokens. All 42 sessions were cleanly metered, with no infrastructure issue and no retry. They used 942,549 tokens in total. Token totals include cache reads and writes. They are not prices.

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
