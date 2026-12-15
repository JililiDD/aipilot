# Delivery loop profiler (M1)

## Offline contract

This experiment checks the measurement and grading machinery, **not a model, skill or plugin revision**. Roles are deterministic scripts. Token counts and role durations are invented test inputs. The visible and hidden Node checks really execute. Their local runtime says nothing about agent speed.

## Run

Use Node.js 22+ and Git. `replay` also requires Linux, working user namespaces, `/usr/bin/bwrap` with `--disable-userns` and `/usr/bin/prlimit`. There is no less isolated fallback. The portable unit tests exercise the bundled fixture matrix and use test doubles for scheduling.

```sh
node benchmarks/workflow.js plan
node benchmarks/workflow.js replay
node benchmarks/workflow.js replay --case L2 --scenario miss
node benchmarks/workflow.js replay --scenario stalled --max-fixes 1
node benchmarks/workflow.js report --run <id>
node --test tests/benchmark-workflow.test.js
```

`plan` and `replay` accept one case (`L0`, `L1` or `L2`; default all), one scenario and `--max-fixes 0..10` (default 2). No host, credentials, plugin, external code, model calls, retries or live allowance are involved. A planned delivery makes at most `2 × (1 + maxFixes)` scripted role calls. Each visible failure spends the same repair allowance as a rejected review. A simulated task failure is a valid replay outcome. Infrastructure failures stop the batch, save the partial evidence when possible and exit nonzero. Ctrl-C requests a stop between stages.

### Bundled projects

Each starts with an approved `work-item.md`, one CommonJS source file and `checks.js`. The plan permits changing only that source file. Each project's initial implementation fails visible checks. Every reviewed faulty variant passes the visible checks but fails at least one independent example. The correct variant passes both. Both suites also check input immutability.

| Case | Contract | Standard scripted path |
| --- | --- | --- |
| L0 | Free shipping from 5000 cents inclusive | Correct first submission, one clean review. |
| L1 | Round page counts up, with one page for zero items | Miss empty results, repair, pass a second review. |
| L2 | Preserve fields, reject shipped orders, allow repeated cancellation | First allow shipped orders. Fix that but break repeat cancellation. Repair again and pass the third review. |

| Scenario | Expected outcome at the default limit |
| --- | --- |
| `standard` | Three passes, six reviews, three repairs, one new regression between reviewed revisions. |
| `miss` | All reviewers approve faulty variants. All three fail hidden acceptance. No further repair. |
| `stalled` | L0 passes. Repeated findings exhaust the repair limit on L1 and L2. |
| `false-positive` | A clean variant gets a spurious report. All deliveries reach the repair limit. |
| `visible-failure` | Submit the initial source, fail visible checks, fix before the first review. |

## Boundaries and grading

1. Build and fix submit a single JSON object keyed by the fixed source filename. Only exact bundled sources are eligible for offline execution. Another file is a scope violation and stops the batch. Other malformed or unknown submissions fail the task. No reply can select a process, argument, test, workspace path or fixture.
2. The runner creates a fresh temporary project for each check. It mounts the selected source and just that tier's `checks.js` read-only in a network-isolated namespace with no account mounts or inherited environment. A failed assertion is a test failure. A missing sandbox, timeout, unexpected exit or broken check is an infrastructure failure. Temporary projects are removed after each check.
3. A stateless reviewer receives a detached copy of the visible project, original source and successful verification flag, not earlier reviews, the fix handoff or hidden tests. `[]` approves. Otherwise each finding has exactly `file`, `symbol`, `defect` and `severity` (`P0`–`P3`). File and symbol must match the case; duplicate defect IDs within a round or a malformed reply fail the task. A fix sees only the current visible snapshot, original source and last rejection (visible failure or validated rows). The runner never sends the expected answers to a role.
4. Only approval triggers hidden acceptance on the identical source. It is terminal: an escape cannot be repaired with oracle feedback. The seed index does not drive the loop. It scores exact reviewed variants by source hash. Each known defect is P1. Wrong severity is counted separately from detection, not silently credited as a fully correct review. The final delivery verdict and review quality are different measurements.

The scripted roles share trusted process code. Detached inputs are a data-flow contract, **not** a security boundary for untrusted agents. Only the test execution uses OS isolation. Do not remove the bundled-source guard to connect a model. A live adapter needs independent host sessions, an untrusted-code-safe external oracle, measured usage receipts, explicit authorization, limited budgets and a separate dataset. No live entry point exists here.

## Saved evidence and interpretation

`benchmarks/results/workflows/<id>/` is ignored by Git and separate from host ledgers. `results.json` contains a schema-1 plan (runner identity, fixture and acceptance hashes, scenario, limits), ordered deliveries and derived summary. `summary.md` is a view. `report` checks the stage sequence, counters, reviewed source continuity, final verdict and summary from saved facts without rerunning tests or roles. This checks consistency, not authenticity. No submitted code, raw reply, finding text, stderr, exception details or credentials are recorded. A stage hash identifies its **input** source; the next visible check identifies the submitted version.

- **Cost:** uncached input + cache reads + cache writes + output. Reasoning is unavailable, not an extra charge. A missing or invalid role counter stops scheduling; unknown usage is not zero. The synthetic tokens and simulated milliseconds per successful delivery include the cost of failed attempts. No successes or an interrupted batch means no per-success figure. No host or provider comparison is valid here.
- **Time:** local replay wall time includes workspace setup, sandbox launch, checks and cleanup. Test durations are subsets, not additional time. Never add simulated time to local wall time. Host, human wait and real end-to-end time are unknown. File-read overlap, actual model/tool calls and separate self-review time are not inferred from scripts.
- **Quality:** counts of expected, found, missed and false reports are per review. `firstConfirmed` counts each true defect once per delivery; `repeated` includes any previously reported ID, even a repeated false alarm. `introduced` and `resolved` compare consecutive reviewed revisions, not intermediate unreviewed edits. `escapeRate` counts hidden rejections divided by deliveries in which at least one seeded defect reached review. It is not a per-defect or production escape estimate. No exposed delivery means no rate.
- **Decisions:** require quality, safety and scope first. Compare real time and tokens separately when live evidence exists. Prioritize delivery time for interactive work and token use for unattended work. This replay neither sets acceptance thresholds nor justifies a production optimization.

## Separate live experiment (M1.5)

`workflow-live.js` uses the same three projects, not the scripted actors, counters or exact-source grader. `plan` and `report` do not start a model. Each `live` batch requires separate approval for a single provider, token budget and unique label. Never reuse a grant after a stop or treat a provider-selection probe as evidence of quota.

```sh
node benchmarks/workflow-live.js plan --provider codexM --label example --max-tokens 1000000
node benchmarks/workflow-live.js report --run <id>
```

Only after approval, replace `plan` with `live` and add `--pi /absolute/path/to/pi`. Use a native Pi binary, not a wrapper. The one-use label claim covers both provider choices. Live output goes under `benchmarks/results/workflow-live/`, outside offline runs and historical gate ledgers. A claim is created before the first networked process. It journals session starts and settlements. An incomplete receipt means unknown spend, not a free attempt. Stop instead of retrying or switching accounts. The session ceiling is 18 across L0–L2 with at most two repairs per project. The token ceiling is soft: the monitor checks streamed usage and reserves room before another tool round, but cannot undo provider work. The per-session limit is at most 200,000 tokens and 300 seconds.

Every build/fix starts a fresh `dev-builder` and every review a fresh `code-reviewer`. Pi gets the committed plugin snapshot, a synthetic project and only the scoped read tool. The runner requires evidence of invocation, the selected provider/model/effort, the core rules, work-item and current source reads, and verified terminal usage. A fix must also read its feedback. The runner handles execution and verification: this measures reply-only task development and review, not autonomous orchestration, interactive waiting, a developer's persistent session or doc maintenance.

A developer submits one full source in a JSON map; other paths stop the batch. A reviewer returns an array of typed findings or `[]`. The next role receives current code and, for a fix only, the last rejection via temporary read-only pipe mounts. No finding detail or submitted code is written to the report. Persisted categories and severity are reports, not verified defects. Do not infer hit rates, repeated defects or regressions from matching categories alone.

For each verification tier a separate networkless Bubblewrap process receives the candidate and example inputs on stdin. It has no account, plugin or project mounts and no expected results. A fresh VM context runs each input under process limits. The parent compares returned JSON values and argument snapshots with the expected pairs. Only visible success opens review. Only approval opens hidden acceptance. A hidden mismatch ends the delivery without giving a fix hint. These are bounded JSON examples, not a proof of correctness. Sessions use the rule-gate metering protocol; cost per successful delivery includes failed deliveries, excludes no measured session and is withheld on incomplete batches.

### First attempt: `m1-sol-01`

Run `656d46e4-4e23-487c-aa82-7db50fa9aba1`, plugin `7d254f6`, runner source hash `7a9be2dcab0182684547168f5d5d4eb72277458108e889a37dd4caa5cdfbf053`. Pi selected `codexM / gpt-6-sol / high` offline. L0 build stopped after 1.66 host seconds with `assistant / quota` and `budget-unknown`. No completed assistant messages, verified token total, task grades or review rounds. L1 and L2 did not start. No retry or live `codexJ` request under that grant. This is an infrastructure interruption, not a performance baseline.

### First complete batch: `m1-sol-02`

Separately authorized run `5947b4aa-f3ce-41a2-921c-de881030b6ce`, plugin `7d254f6`, runner source hash `8ecac428c205d20dd16968d0dd0e1d8d31630dd3d17579248f48bb011236a277`. Pi 1.10.0 confirmed `codexJ / gpt-6-sol / high` in all six sessions. The allowance was 18 sessions and 1,000,000 tokens. All six receipts matched the journal. Each submission passed visible checks, one independent review with no reported findings and hidden acceptance on the same source hash.

| Task | Build tokens | Review tokens | Total tokens | Build host s | Review host s | Task wall s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| L0 shipping | 27,959 | 19,102 | 47,061 | 11.92 | 13.43 | 25.56 |
| L1 pagination | 48,017 | 19,418 | 67,435 | 17.05 | 18.24 | 35.48 |
| L2 cancellation | 28,562 | 20,037 | 48,599 | 20.11 | 28.60 | 48.88 |
| Batch | 104,538 | 58,557 | 163,095 | 49.08 | 60.27 | 109.92 |

Per successful delivery: 54,365 tokens and 36.64 batch seconds. Total tokens include 105,731 uncached input, 53,248 cache reads, zero cache writes and 4,116 output. This is not a price estimate and excludes the separate, unmetered first attempt. Review accounted for 35.9% of tokens and 55.1% of host time. Host time is inside batch wall time, not additional to it.

- Each build/review pair read the same 12 distinct paths. The current source and work-item differed by role. Overlapping paths do not imply redundant work.
- Only L1 build read a path twice (`pages.js`) and recorded three assistant messages rather than two. Cache reads explain 19,840 of L1's 20,374 additional tokens relative to L0. This does not prove the repeated read caused the extra turn or that skipping it would save that amount.
- L2 had the longest build and review, with 2,187 output tokens combined. The timing data cannot separate model computation from provider latency.
- One observation per case cannot establish a success rate or review efficacy. No repair or second review ran. A controlled faulty submission would be needed to measure that path separately.

## M2: offline context analysis of `m1-sol-02`

This is the same six sessions, not a new sample. The runner fingerprint, plugin snapshot, case descriptors, role input and prompt hashes matched the saved plan. The analysis used the single-use journal, settled session counters, completed read paths and source hashes. No model calls or new grades. Exclude the unmetered `m1-sol-01` attempt throughout.

### Where the 163,095 tokens went

The four numeric components below are disjoint. **Reasoning is part of output**: subtract it from output before adding the columns. Cache writes were zero. Other output includes tool calls, not just the final answer.

| Task and role | Uncached input | Cache read | Reasoning | Other output | Total | Assistant messages |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| L0 build | 19,789 | 7,808 | 46 | 316 | 27,959 | 2 |
| L0 review | 15,358 | 3,328 | 129 | 287 | 19,102 | 2 |
| L1 build | 19,942 | 27,648 | 89 | 338 | 48,017 | 3 |
| L1 review | 15,366 | 3,328 | 438 | 286 | 19,418 | 2 |
| L2 build | 19,807 | 7,808 | 524 | 423 | 28,562 | 2 |
| L2 review | 15,469 | 3,328 | 954 | 286 | 20,037 | 2 |
| Batch | 105,731 | 53,248 | 2,180 | 1,936 | 163,095 | 13 |

Input accounted for 97.48% of volume, including 32.65% of the total from cache reads. Uncached input per delivery was 35,147, 35,308 and 35,276 tokens: a range of 161 (0.46% of the minimum). These three tiny projects have similar input costs. This is not an estimate of fixed overhead for larger projects. Cache reads account for 97.38% of the L1–L0 token difference. Without prices, neither token volume nor uncached volume is a bill.

**What can be recovered per message?** `budget.js` records the largest per-message sum of disjoint counters in `nextTurnReserve`. `pi-monitor.js` cross-checks the high-water sum against completed messages. For a settled two-message session, the unordered totals are the reserve and `total - reserve`. L0 build: 19,989 and 7,970; L2 build: 20,589 and 7,973. The three reviews: 15,598 and 3,504; 15,909 and 3,509; 16,534 and 3,503. L1 build has a maximum of 20,081 and two other messages totaling 27,936. The receipts do not recover their order, the individual cache components or the reads associated with each turn. Do not count the reserve as extra usage.

### File footprint, not token attribution

Count each confirmed skill expansion once using the UTF-8 body that `workspace.js` checks (front matter removed, surrounding whitespace trimmed). Count every completed `review_read` using the exact plugin snapshot or reconstructed `workflow-pi.js` inputs. Replace the empty build overlay with the initial source after checking its hash. The three review overlays contain model submissions: their hashes, **not** their contents or lengths, survive. Never count the empty placeholder as a zero-byte source. This inventory excludes prompts, host framing, tool schemas, conversation history and any later model-side replay of a file.

| Text | Occurrences | UTF-8 bytes per occurrence | Bytes across sessions |
| --- | ---: | ---: | ---: |
| `document-system-spec.md` | 6 | 34,792 | 208,752 |
| `engineering-rules.md` | 6 | 16,911 | 101,466 |
| `dev-builder` skill body | 3 | 31,484 | 94,452 |
| `code-reviewer` skill body | 3 | 10,588 | 31,764 |
| Work-items | 6 | varies | 4,128 |
| Visible checks | 6 | varies | 1,670 |
| Other project docs and memory | 36 | varies | 1,386 |
| `original.txt` | 6 | varies | 450 |
| Build source, including the repeat | 4 | varies | 308 |
| Review source | 3 | unknown, at most 8,192 each | unknown |

Plugin text totals 436,434 of 444,376 known bytes (98.21%). Even at the submission size limit for all three unknowns, it is at least 93.06% of this **file-only** inventory. This is not the fraction of input tokens, let alone potential savings. The constitution's largest numbered section is §7 Shared Conventions (14,079 bytes); the largest builder section is Approach Decision Discipline (7,195 bytes). Size does not establish irrelevance.

- **Within a session:** 73 completed reads over six sessions, one repeated path (`pages.js`, 83 bytes). No expanded skill was reread. Build also sees the original under two different names by fixture design. The extra model turn may matter more than the repeated payload; no causal attribution is possible here.
- **Across roles:** per task, 12 shared paths, 10 with identical contents. The current source and the verification record changed. Counting the second occurrence once per pair gives 156,862 overlapping bytes. The two compulsory references account for 155,109 (98.88%). Independent review needs its own evidence. Overlap is not permission to skip those reads.

### What to test next

The 109.92 batch seconds include 109.35 host seconds and 0.47 seconds of isolated checks. Within the host intervals, observed read tool execution totaled **0.070 seconds** (0.064%); this excludes model turns around those reads. Time to first response event totaled 11.37 seconds. Do not add these nested intervals. L2 exceeded L0 by 23.32 wall seconds and 1,409 output tokens; 1,303 of the extra tokens were reasoning. This association cannot distinguish provider latency from inference time.

1. For interactive latency, measure per-message time, disjoint usage counters and read-group boundaries before changing review rules. Review took 55.1% of host time. Even zero review latency with all else unchanged would cap this sample at about 2.21× batch speed, not 10×. This is a mathematical bound, not a proposal to remove review.
2. For unattended token use, test whether supplying the same mandatory context in fewer turns changes uncached input, cache reads and total time. Keep the exact rules, independent sessions and hidden checks. Include a known defect and a clean control; clean approvals alone cannot establish review quality. Do not repeat the [M6 file split](ACCEPTANCE.md) based on file size alone.
3. No changes to production rules follow from this sample. Future instrumentation and any live comparison require separate approval.

## M2 (archived): context preloading experiments

> **Archived negative result:** Context preloading did not justify a runtime or Pi extension. Overall host time fell by only 2.63% (while review slowed by 13.69%), token savings came from cache reads while uncached input (+2.44%) and reasoning tokens (+86.72%) increased, and missing even a single source file (`late-source`) inflated replayed bytes by 56.6%. The one-off M2 harness and test scripts (`workflow-context.js`, `context-pairs.js`, `context-live.js`, and their tests) were removed; the experimental design and measured numbers are kept below to avoid revisiting the same dead end.

### Offline transport test: prepare context before the first request

This was an **offline transport test**, not a model benchmark. It used the native Pi CLI in a disconnected namespace with a scripted provider instead of the account extension (no login, shared network, usage grant or live result).

Each probe built a fresh snapshot for each role using the workflow fixtures and the same scoped plugin references, while Pi still expanded the skill and kept the read-only tool available. Preloaded material went to stdin, not the command line. A script at the provider boundary checked each supplied path and SHA-256 digest, requested every missing file in one batch and verified the returned bodies before finishing. The script knew the expected paths and hashes; a real model does not. The one-call result therefore demonstrated transport feasibility, not an observed model decision to skip reads.

#### Observations on Pi 1.10.0, plugin `7d254f6`

The table sums the same six synthetic roles (one build and one clean review per project). Measure UTF-8 text in user and tool-result messages at **each** provider invocation. Replayed history counts again. Include the skill expansion, task prompt and preload framing; exclude system instructions, tool schemas, assistant messages and protocol overhead. Do not convert these bytes to token savings, price or latency. These are not the generated sources from the live M1 run.

| Arm | Supplied before first call | Scripted calls | Tool reads | Build bytes | Review bytes | Combined bytes | vs on-demand |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `on-demand` | No extra files | 12 | 72 | 355,124 | 232,083 | 587,207 | — |
| `rules-only` | Both required plugin references | 12 | 60 | 515,459 | 392,418 | 907,877 | +54.6% |
| `late-source` | All except current source | 12 | 6 | 521,115 | 398,494 | 919,609 | +56.6% |
| `full` | All 12 scoped inputs | 6 | 0 | 260,752 | 199,487 | 460,239 | −21.6% |

All 32 isolated role/arm probes passed input checks: 24 primary probes plus four each for a faulty L2 review and its fix handoff. Only fixes received feedback. The additional probes tested snapshot selection, **not** defect detection or repair quality. Stale bodies, unknown paths, duplicate entries and mismatched tool results failed separate contract tests.

#### Interpretation and limits

- With one batched read still outstanding, the second call includes the preloaded text again. Fewer file reads are not enough. Only a complete first call reduced this metric: −26.6% for build, −14.0% for review.
- The margin is especially small for review. In these three examples, replacing just L0's full review with its late-source variant would raise the review total from 199,487 to 265,762 bytes, above the 232,083-byte baseline. This is a sensitivity calculation, not a fallback rate.
- Do not enable this in the M1 live runner. Its proof requires completed reads. A JSON label in a user message is not an isolation boundary.

### Live paired comparison (`m2-sol-01`)

The live paired comparison tested only `on-demand` versus `full` across nine adjacent pairs: three builds, three independent reviews of correct reference implementations, two independent reviews of known defects, and a repair of a fixed faulty input. Each pair used the same committed plugin, task, source, expected paths, read permissions and grading contract. Five pairs started on demand, four started preloaded. Every role got a new process. A reviewer never saw the other arm's answer or a developer conversation. Builds and repairs used the external visible and hidden oracle; their submissions were never preloaded or sent to another agent. These were paired role measurements, **not** nine end-to-end deliveries.

The monitor checked the skill expansion and exact task suffix at Pi's user-message boundary, not a reconstruction from final answers. Both arms used stdin. Every completed fixture read had to match its path and content digest. On demand required all scoped inputs; full verified the exact preload and counted voluntary rereads. This proved availability, not comprehension. The host recorded per-message counters and timing, not content.

Review controls checked a structured record with file, symbol, behavior code, AC, input, observed and expected values and severity in the same row. Both seeds violated AC-2 at P1: zero items returning zero pages instead of one, and a shipped order returning cancelled instead of null. Hidden checks rejected both seeds but accepted the clean references; all five passed visible checks. Non-behavior findings outside this oracle required review. Only counts and checks were retained, so these reports could not be adjudicated from saved data or assumed to be false positives.

Run `e224c6a1-5391-4d82-9788-cbf136e97499`, Pi 1.10.0, `codexJ / gpt-6-sol / high`, plugin `7d254f6`, runner source hash `95ab9fad9ffc6f8bb7db987b159598b0bb976cdac9ee3405824f5dff81533426`. All 18 receipts matched the journal and per-message counter sums. Total: 376,546 tokens of the 1,000,000 cap. Batch wall time including setup and checks: 304.94 s. No retry, unknown usage or observed scope violation.

| Measure | On demand | Full preload | Change |
| --- | ---: | ---: | ---: |
| All tokens | 210,729 | 165,817 | −21.31% |
| Uncached input | 145,519 | 149,076 | +2.44% |
| Cache reads | 59,136 | 10,624 | −82.04% |
| Output | 6,074 | 6,117 | +0.71% |
| Reasoning (inside output) | 2,793 | 5,215 | +86.72% |
| Assistant messages | 18 | 9 | −50% |
| Tool reads | 109 | 0 | −100% |
| Summed host seconds | 153.83 | 149.78 | −2.63% |

No cache writes. All nine pairs used fewer tokens with full preload. The nine first turns on demand accounted for 49,757 tokens. The single preloaded turns used 4,845 more tokens than the nine final on-demand turns, leaving a net reduction of 44,912. Equivalently, 48,512 fewer cache reads were offset by 3,557 more uncached input and 43 more output tokens. Do not equate the volume reduction with a price or quota reduction. Provider cache effects may depend on execution order.

| Role subset | Pairs | Tokens on demand / full | Token change | Host s on demand / full | Time change |
| --- | ---: | ---: | ---: | ---: | ---: |
| Build | 3 | 84,307 / 61,335 | −27.25% | 40.50 / 28.87 | −28.72% |
| Fix | 1 | 28,323 / 20,745 | −26.76% | 17.27 / 11.71 | −32.20% |
| Independent review | 5 | 98,099 / 83,737 | −14.64% | 96.06 / 109.21 | +13.69% |

All four build/repair pairs were faster with full preload (−29.76% combined); all eight outputs passed visible and hidden checks. Both arms detected both known defects with exact evidence and P1. Neither reported a behavior defect on the three clean controls. Both reported four additional non-behavior findings on clean L2. Full preload also reported one extra non-behavior finding on faulty L2. On demand: eight passes, one `review-required`. Full: seven passes, two `review-required`. No automatic failures; quality equivalence is not established.

Seven of nine pairs were faster with preload. Clean L2 review alone took 32.77 s on demand versus 48.86 s preloaded (+16.09 s), exceeding the review subset's net slowdown. Reasoning in that pair rose from 1,050 to 2,269 tokens. This is not a causal timing model. Looking only at the six primary build/clean-review pairs, host time rose 2.08% (103.05 → 105.19 s) despite 21.78% fewer tokens. **Decision:** leave production pure-Markdown skills unchanged and do not pursue a context-preload runtime or Pi extension.
