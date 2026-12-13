# AIPilot v2.8.0 live baselines (M4.3)

Measured on 2026-12-13 against the pinned v2.8.0 plugin. Later optimizations compare against these figures. Measure each change on the same host with the same inputs. Never compare across hosts.

The raw results live under the ignored `benchmarks/results/` folder of the measuring checkout. `node benchmarks/calibrate.js --report <id>` regenerates each report there. This file preserves the summary for other checkouts.

## Fixed inputs

| Input | Value |
|---|---|
| Plugin | v2.8.0, commit `c83620012eebcd233bd22556c2500c965dea004a`, snapshot SHA-256 `f21bfa0f…dfffbb` |
| Node.js | v26.13.1 |
| Cases | `bug`, `feature`, `review`, `resume`; three repetitions each; explicit skill invocation |
| Fixture SHA-256 | bug `09ae9167…`, feature `a0e98635…`, review `385f44f7…`, resume `ae20b828…` |
| Soft cap | 200,000 tokens per session; no retries, subagents or paid graders |

Every session had read-only tools. For `bug` and `feature`, the model submits complete source files and requests `node checks.js`. The runner applies only approved paths in a disposable fixture. It runs the visible test and hidden grader in offline sandboxes. This measures one submitted solution, not an interactive edit-and-retry loop or automatic routing.

The figures come from two batches per host. The formal baseline measured all four cases. A later review revised `feature` and `resume` (see [Case revision](#case-revision)). A second batch then re-measured only those two. The `bug` and `review` prompts, fixtures and scoring rules did not change. The grader hash differs between the batches: `d66e2231…` for the formal baselines and `f5890b36…` for the revised cases.

## Claude Code

Claude Code 2.1.346, `claude-opus-5-5`, high effort requested.

| Case | Skill | Pass | Tokens per session | Median tokens | Median time | Batch |
|---|---|---:|---|---:|---:|---|
| bug | `aipilot:dev-builder` | 3/3 | 66,664 / 66,636 / 66,669 | 66,664 | 6.80 s | formal |
| feature | `aipilot:dev-builder` | 3/3 | 48,112 / 67,432 / 67,552 | 67,432 | 8.20 s | revised |
| review | `aipilot:code-reviewer` | 3/3 | 52,046 / 51,916 / 52,018 | 52,018 | 10.59 s | formal |
| resume | `aipilot:workflow-orchestrator` | 3/3 | 67,776 / 67,838 / 67,714 | 67,776 | 7.37 s | revised |

- Formal: batch `m4.3-claude-baseline-rerun`, result `7f459543-d4c4-4283-95c7-7c7142246545`, runner `8d241d97…`. It used 735,787 tokens, including the earlier `feature` and `resume` versions.
- Revised: batch `m4.3-claude-revised`, result `fb556fe4-1f83-4082-b188-1cd43e081296`, runner `f2b25cf8…`. It used 386,424 tokens.

Review recall, precision and severity accuracy were 100% in every session. Each session confirmed the model, the invoked skill, no child usage, no permission denials and matching final counters. The events did not confirm the effort level.

Output was 506–862 tokens per session. Almost all of the remainder was cache reads and cache writes. The saved metrics do not split that context by source. The first revised `feature` session took one fewer turn than the others and about 19,400 fewer tokens. The saved metrics cannot explain why.

## Pi with codexJ

Pi 1.10.0, provider `codexJ`, `gpt-6-sol`, high effort observed in each response. The formal baseline followed the passing review A/A pair `9ac7e7ab-e4cf-49f5-ba93-ecf33c5237b9` (19,745 and 17,478 tokens).

| Case | Skill | Pass | Tokens per session | Median tokens | Median time | Batch |
|---|---|---:|---|---:|---:|---|
| bug | `aipilot:dev-builder` | 3/3 | 26,324 / 26,159 / 26,254 | 26,254 | 14.77 s | formal |
| feature | `aipilot:dev-builder` | 3/3 | 26,739 / 33,138 / 26,796 | 26,796 | 17.88 s | revised |
| review | `aipilot:code-reviewer` | 3/3 | 19,739 / 19,778 / 17,468 | 19,739 | 12.49 s | formal |
| resume | `aipilot:workflow-orchestrator` | 3/3 | 25,565 / 14,325 / 12,857 | 14,325 | 13.11 s | revised |

- Formal: batch `m4.3-pi-codexJ-baseline`, result `638bf9c5-578d-4f2b-8114-3a2fd097fe0f`, runner `2ea7da5a…`. It used 270,619 tokens, including the earlier `feature` and `resume` versions.
- Revised: batch `m4.3-pi-codexJ-revised`, result `249e3353-8191-446e-b78a-a9f27daa16bc`, runner `f2b25cf8…`. It used 139,420 tokens.

Review quality was 100% in every session. Each session confirmed the provider, model, high effort, skill expansion, no child usage and matching message and agent-end counts. Those counts come from one event stream. They are not independent billing evidence.

Pi expanded the skill into the prompt every time. In 5 of these 12 sessions, it also read the same `SKILL.md` through the tool: two `review`, one `feature` and two `resume`. Each extra read cost roughly the size of that skill, about 1,500–6,400 tokens. The first `resume` session also took an extra turn and cost 12,708 more tokens than the cheapest. This is a candidate for later investigation, not a confirmed defect.

## Case revision

A review after the formal baselines revised two cases:

- `resume` used a `records/` layout that the AIPilot document system does not define. Without `docs/aipilot/`, the orchestrator expects a cold start. The fixture now uses `docs/aipilot/`, timestamped work-items with frontmatter and dated decision entries. A merged item with an open task and a superseded decision remain traps.
- `feature` asked the model to tick its task and record a passing check before any check ran. That contradicts `dev-builder`, which forbids claims without fresh evidence. The model now submits only `tasks.js`. The work-item uses the standard format. Its requirement states that only an omitted status means all, so `null` must throw.

The earlier versions also passed every session. Claude used 67,502 / 67,374 / 67,390 tokens for `feature` and 67,070 / 67,100 / 43,402 for `resume`. Pi used 26,778 / 33,127 / 26,740 and 23,569 / 12,323 / 12,360. Those figures describe the earlier cases only.

## Limitations

- Every session passed on both hosts. The cases are easy enough that a quality regression in skill behavior they do not exercise would go unseen. Interactive edit, test and review loops are not measured.
- Three repetitions show a rough range only. Within one case, a single session differed by up to about 19,400 tokens on Claude and 12,700 on Pi. Small optimization effects need more repetitions or paired runs.
- Results from `codexM` and `codexJ` are not pooled. Comparing the accounts needs the same review run on both.
- Token totals add cache reads and writes to fresh input. Without a price table, they are not cost figures.
- Node.js 22, the CI version, was not available locally. The full suite passed on Node.js 24.22.3 and 26.13.1.
