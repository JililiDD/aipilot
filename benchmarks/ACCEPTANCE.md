# M7 acceptance: M5 vs M6

**Measurement complete, 2026-12-13.** Both hosts passed all 24 deliveries in their completed comparisons. No permission violations were observed. Two earlier Claude attempts stopped before a delivery. Their usage remains unknown and separate from the paired results.

**Performance was mixed.** Relative to M5, M6 used 8.29% fewer tokens on Pi and 1.34% more on Claude Code. Total host time increased by 3.59% on Pi and 12.96% on Claude Code. Do not claim a general speedup or token reduction. Investigate `feature` first: it took longer on both hosts and accounted for the net Claude token increase.

## Decision

Keep M5 and the M6 duplicate-read note. Revert the two M6 file splits. The duplicate-read note has the clearest evidence: Pi reread the expanded skill in 4 of 12 M5 sessions and in none on M6. The splits showed no consistent gain across hosts. They added two files, loading conditions and a new failure mode. The rules that the M6 self-review corrected stay, merged back into `dev-builder` and the constitution. Stop the token-optimization work. Use the Benchmark as a regression check before releases.

## What ran

M5 (`9f2c10b`, workflow fixes) and M6 (`f2dfba5`, on-demand reading) used the same runner, current fixtures, prompts and grader within each host. Each case had three scheduled pairs in M5/M6, M6/M5, M5/M6 order. The [v2.8.0 baseline](BASELINE.md) is historical, not a third member of the pairs. Its runner differed, and its formal `bug` and `review` samples predate the revised grader hash.

| Input | Identity |
|---|---|
| M5 plugin SHA-256 | `dd476db53c3d0bf409e4d7dce171fed32c213be0934f9634512db1a7bdb321e0` |
| M6 plugin SHA-256 | `ec9087b07c9c6d680ff7d418194db278813e35bf89d0241ed4f60c2dda76b0fa` |
| Benchmark sources (Pi and first Claude batch) | `c59d18eb671b7c698bb8c2aebb34d8362d21af76fb7a0a484a6747d072383ed5`, Node.js 26.13.1 |
| Benchmark sources (Claude rerun with diagnostics) | `6b7d8e005fef33ada13f77c5de63bd48999578d5f9539a4ce59e866927e84b1d`, Node.js 26.13.1 |
| Benchmark sources (completed Claude comparison) | `c59634ca5196653cda397bc6f460c127a1ccb5f380b4270eb7f0328f9519d3cd`, Node.js 26.13.1 |
| Delivery grader | `f5890b36e0fa0905e42306b1b3505b10535647b5bd2a703415141b278834f250` |

Each case below covers three pairs. Percent changes use the sum of all three sessions per arm. Paired medians instead take the middle of the three individual M6 minus M5 differences. Host time excludes setup and grading. These cases test explicit skill calls and one-shot delivery, not automatic routing or a full edit, test and review loop. Token totals include cache reads and writes. They are not prices.

## Pi 1.10.0, codexJ, gpt-6-sol

Batch `m7-pi-codexJ` completed 24/24 sessions, using 546,289 tokens. Every session confirmed high effort, the requested skill and model, matching message and agent-end totals, no child usage and no observed scope violation. Both versions scored 100% recall, precision and severity accuracy in all three reviews, with no false positives.

| Revision | Pass | Total tokens | Tokens/success | Host seconds/success | Sessions rereading the expanded skill |
|---|---:|---:|---:|---:|---:|
| v2.8.0, historical | 12/12 | 275,142 | 22,928.50 | 13.73 | 5/12 |
| M5 | 12/12 | 284,954 | 23,746.17 | 15.06 | 4/12 |
| M6 | 12/12 | 261,335 | 21,777.92 | 15.60 | 0/12 |

| Case | M5 tokens | M6 tokens | Token change | Host time change | Median paired tokens | Median paired seconds |
|---|---:|---:|---:|---:|---:|---:|
| bug | 75,790 | 70,109 | −7.50% | +8.23% | −3,597 | +1.62 |
| feature | 89,313 | 72,417 | −18.92% | +28.70% | −3,787 | +3.44 |
| review | 54,167 | 52,021 | −3.96% | −25.53% | −715 | −3.33 |
| resume | 65,684 | 66,788 | +1.68% | −4.88% | −1,409 | +0.11 |

- M6 used fewer tokens in 10 of 12 pairs and finished faster in 6. Relative to historical v2.8.0, M6 used 5.02% fewer tokens and took 13.56% more host time. This is not a paired estimate.
- `feature` accounts for 16,896 of the 23,619 fewer tokens. Its second pair took 13.28 s on M5 and 29.68 s on M6. That difference alone is about as large as the three pairs' net slowdown. Do not infer a stable latency change from three pairs.
- `resume` used more tokens in total despite two lower-token pairs. M5 used two assistant messages in one run and three in the other two. M6 used three in every run.
- Pi expanded the skill in every session. M5 also read its `SKILL.md` once each in `bug` and `feature` and twice in `resume`. M6 never did. The experiment changed several rules together and Pi listed extra reference paths on M6. It cannot isolate the effect of any one change.

The two Pi usage checks share an event stream. They are not independent billing records.

## Claude Code 2.1.346, claude-opus-5-5

After the user signed in again, `m7-claude-reauth` completed 24/24 sessions, using 1,609,524 tokens. Each session confirmed the requested model and skill, matching final usage counters, no child usage and no permission denials. The CLI did not confirm the requested high effort. Both versions scored 100% recall, precision and severity accuracy in all three reviews, with no false positives.

| Revision | Pass | Total tokens | Tokens/success | Host seconds/success |
|---|---:|---:|---:|---:|
| v2.8.0, historical | 12/12 | 742,373 | 61,864.42 | 8.23 |
| M5 | 12/12 | 799,424 | 66,618.67 | 7.92 |
| M6 | 12/12 | 810,100 | 67,508.33 | 8.95 |

| Case | M5 tokens | M6 tokens | Token change | Host time change | Median paired tokens | Median paired seconds |
|---|---:|---:|---:|---:|---:|---:|
| bug | 202,431 | 195,343 | −3.50% | +13.17% | −6,169 | +1.13 |
| feature | 204,753 | 256,846 | +25.44% | +38.50% | +17,290 | +5.37 |
| review | 158,781 | 155,450 | −2.10% | −3.60% | −1,134 | −0.93 |
| resume | 233,459 | 202,461 | −13.28% | −0.51% | −1,972 | +0.31 |

- M6 used fewer tokens in 9 of 12 pairs and finished faster in 4. Relative to historical v2.8.0, it used 9.12% more tokens and took 8.80% more host time. This historical comparison is not paired.
- `feature` used 52,093 more tokens on M6. The other three cases together saved 41,417, leaving a net increase of 10,676. M5 took seven turns in every `feature` run. M6 took nine, eight and eight. Cache writes rose by 33,599 tokens and cache reads by 17,542. The counters cannot identify which reference, tool or rule caused the extra turns.
- `resume` saved 30,998 tokens, of which 27,089 came from the second pair. Its median paired time increased slightly despite the lower total time. Three pairs cannot establish a stable effect.

### Earlier interrupted batches

Batch `m7-claude` stopped on the first M5 `bug` attempt. The CLI listed the plugin and skill and reported a retry event. The monitor stopped the attempt (`provider-retry`, `budget-unknown`). It recorded no assistant message, successful skill invocation, final usage or task grade. High effort was requested but not confirmed. Usage is unknown, not zero. The saved metrics do not establish the reason for the retry. This is an infrastructure interruption, not a failed solution. No M6 session ran.

### Offline diagnosis

The stop was intentional. The diagnostic gap was in `claude-monitor.js`: the retry branch counted the notification but discarded its error category and HTTP status. The separate assistant-error branch never ran. The retry count does not prove that another request reached the service.

A disconnected Claude Code 2.1.346 process used a loopback stub with no login. The stub returned 429, 503 or 529, or closed the connection. With retries disabled, these simulations produced assistant errors rather than the original retry notification. Allowing one retry **only in the isolated probe** exposed `api_retry` with `rate_limit`, `server_error`, `overloaded` or `unknown`, respectively. The probe stopped on that notification. Replaying those four notifications against the original monitor reproduced the same recorded issues and calibration fields. None identifies the cause of the live interruption.

### Separately authorized rerun

`m7-claude-rerun` stopped on the first M5 `bug` attempt after the CLI reported `authentication_failed` (HTTP 401). No assistant reply, confirmed skill invocation, grade or final usage arrived. The other 23 sessions did not start. The failure confirms an authentication problem on this attempt. It does not identify the cause of the original interruption or establish why authentication failed. Keep both unknown charges in the audit. The completed batch started both arms from scratch under a separate authorization.

## Evidence

All four single-use claims remain closed. No automatic rerun is permitted. Rebuild the reports from the measuring checkout's ignored results directory:

```sh
node benchmarks/calibrate.js --report cb23cf05-18a0-4039-a1c6-e07b09c4bcb0
node benchmarks/calibrate.js --report 1ce444a6-3297-46b0-bad2-0251e0f37ade
node benchmarks/calibrate.js --report 9b279a18-934f-443a-92c1-c19653d27ecc
node benchmarks/calibrate.js --report 562bbf27-5017-4240-abdf-d50a641a251e
node benchmarks/calibrate.js --audit
```
