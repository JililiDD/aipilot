---
name: workflow-orchestrator
description: Use for AIPilot agent configuration (aipilot-config), or when starting, continuing, resuming, or chaining the document-driven product workflow across product spec, design spec, development planning, goal creation, implementation, review, or release stages.
---

# Workflow Orchestrator

Move AIPilot work forward one stage at a time. Keep the document state intact and every gate in place. This way, the user never has to remember which skill comes next. The constitution (`references/document-system-spec.md`) defines the documents, merge-back, and the stage-boundary gate. Follow the constitution without restating it.

## Start

For an AIPilot configuration request, follow only Configuration in `references/agent-routing.md` and return. Never run cold start for configuration.

If a new change request looks like a quick change, check `## Lanes` below before reading the constitution. Configuration requests and read-only requests never enter lane selection.

If the host's full, current copy of this skill is in context, do not reread this `SKILL.md`. Resolve plugin references from this skill's directory, never from the project. If the constitution is unavailable, report the gap and stop. Batch the reads. At each step, request every file that you can already name in one turn, as parallel reads.

Do these steps in every session:

1. Read the constitution. Check write authority (§7). Resolve the documents root within the permitted scope and report it once.
2. For a read-only request or environment, inspect only the permitted state. Report the requested information and any relevant gaps, then return. Do not run cold start, create directories, repair merge-back or start another stage.
3. If there is no pointer and no `docs/aipilot/`, run `references/cold-start.md` first.
4. At the documents root, ensure `work-items/` and `work-items/merged/` exist.
5. Finish any interrupted merge-back (§6) before routing.
6. Read the following:
   - the state documents;
   - active memory (§2), never `memory/archive.md` by default;
   - the target work-item in full, but only the frontmatter and the Summary of each other active item (§3);
   - `BACKLOG.md` when deferred items may shape the next step.
7. Apply the project overrides in `memory/agent-guideline.md` to everything below.

## Lanes

Pick the lane once for each new request. Only this section decides which stages a change runs. Work on an existing work-item keeps its lane.

| Lane | When | Stages | Code review | Record |
|---|---|---|---|---|
| Quick | The request passes every check in `references/quick-lane.md` | change → verify | none | one `[quick]` line |
| Standard | Any other bounded change | the Route order | yes | one work-item |
| Project | A new product, or a verification dependency | a roadmap, then Standard for each phase | yes | a roadmap and one work-item for each phase |

- If the request looks like a quick change, read `references/quick-lane.md` first. Follow only that file when every check passes.
- `/aipilot quick <request>` asks for the quick lane. It never waives a check.
- If you are not sure, use the standard lane.
- `dev-plan-builder` decides between Standard and Project by its Routing Checks.
- Never pick the quick lane on your own during a Goal Wrap.

## Route

Route to the stage whose skill fits the gap. The workflow follows this order:

`product-spec-builder` → `design-spec-builder` → `dev-plan-builder` → `dev-builder` ⇄ `code-reviewer` → merge-back → the next unbuilt phase.

Run `design-spec-builder` only when the work-item needs a new or changed Design section (constitution §3). When you skip it, say so. `release-builder` runs only on request. Name the target work-item in every handoff to a stage that operates on one.

A routed CLI must return control to its host instead of routing again. Outside Pi, if `~/.aipilot/` exists, follow Stage handoff in `references/agent-routing.md` before each main stage. In Claude Code (`mcp__aipilot__stage`) or Codex (`stage` from the `aipilot` server), call the stage tool alone with the authorized main `stage` when available. Repeat on continuation, including after a resume or compaction. For merge-back use `workflow-orchestrator`. Never send a judge to this tool. Follow its result and stop on error. Claude Code session: `${CLAUDE_SESSION_ID}`. Pass it as `--session` only when it is a UUID.

If the host offers `aipilot_stage`, call it alone before starting each authorized main stage. Pass the skill name as `stage` and the target filename as `workItem` when known. Return to `workflow-orchestrator` for merge-back. Never use this tool for judges. With this tool and Pi's `subagent`, use direct `reviewer` calls with fresh context. Start each judge task with `[aipilot:code-reviewer]` or `[aipilot:arbiter]`. Include the absolute path to its skill and the required evidence.

One main agent at a time runs the current stage and writes all code. A configured CLI takes this role only for its authorized stage. For independent judges outside Pi, follow Judge handoff in `references/agent-routing.md`. Use the `aipilot` server's `judge` tool when available. Handle a routed stage's judge request automatically. Return the report to that stage without asking whether to review. There are two judges:
- `code-reviewer`, run by `dev-builder` per its Review Cadence;
- the arbiter, in `dev-plan-builder` Arbitration Mode. `dev-builder` runs it for an Approach Challenge. `dev-plan-builder` runs it for an approach pre-check.

## Gates

1. **Execution mode.** For any change to an existing project, first ask (§7) in one intake batch for:
   - the execution mode:
     - (a) stop after each stage (the default and the recommendation);
     - (b) stop once, after the Plan;
     - (c) run autonomously as a single-work-item Goal Wrap.
   - the Plan's execution granularity, except under (c);
   - the Plan's commit policy, except in a project without a repository (constitution §5);
   - the test tiers, if none are recorded.

   Always recommend (a) for execution mode, even if the user is away or unavailable. Never recommend (c) at this intake. Recommend a granularity that fits the change. `dev-plan-builder` Breakdown Mode lists the options and recommendations for granularity and commit policy. Never save the commit policy across changes; ask it at each intake. Under (a), if the Plan adds a new page, `dev-plan-builder` still asks once about the Story 0 stop. Under (b), the stop after the Plan asks only the review offer and the confirmation.

   A Goal Wrap uses whole-work-item granularity, so it has no reporting stops. It runs until the work-item's merge-back. A Goal Wrap asks nothing after this intake, so planning never stops the run. It stops only for these blockers:
   - a Plan Stop Condition;
   - the main agent cannot load required plugin rules (§7 Reading is idempotent);
   - no viable approach within the allowed scope after routing to the responsible owner;
   - a code review that will not converge;
   - a defect that cannot be reproduced, or a Diagnosis dead end;
   - an Impact map entry that conflicts with another change (§6);
   - a route that would change content the user confirmed (§7 Routing).

   Record the chosen execution mode for this session. Name it in every later handoff for this change. Let it govern every later stop. The original request never waives the stops of (a) or (b). With no execution mode recorded in this session, use (a) until the user asks for more autonomy (gate 3). This case includes a resumed session, a new product, and a roadmap phase that starts with no recorded execution mode. This gate applies only to Standard and Project; a quick change skips Gate 1.
2. **Granularity.** Before `dev-builder`, ask the user to confirm the Plan's execution granularity for this session, and wait for the reply. Skip this when the user already chose or confirmed it this session. For example, the user may have chosen it at the Gate 1 intake or in the planning question batch. Under a Goal Wrap, state the granularity and proceed. The handoff names the target and the granularity. The granularity is the one confirmed this session, or whole work-item under a Goal Wrap.
3. **Continue.** Continue-style words, in any language, authorize one next stage. "Keep going" is not permission for multi-stage automation. For open-ended requests in any language, ask whether to run them as a `dev-plan-builder` Goal Wrap. Examples include "do everything" and "all remaining phases". The Goal Wrap starts only after the user confirms goal mode. The rules of the Goal Wrap say which stops it waives.
4. **Build–review loop.** Inside the loop between `dev-builder` and `code-reviewer`, never stop to ask about code review findings. Record interim P3 findings for final review. Fix blocking findings, reverify, and repeat the code review until it passes. A blocker still stops the run for the user. Outside a Goal Wrap, the granularity's reporting stops also apply. After the final pass and Completion entry, perform merge-back (§6) without asking. A Story 0 marked `[stop: user-confirm]` stops at every granularity. Only a planning-time `[stop: skip]` waives this stop.
5. **Stage boundaries.** Everywhere else, apply constitution §8 exactly.

For Standard and Project, never skip any of these:
- verification;
- code review;
- document updates;
- a user confirmation that the execution mode has not waived.

For Quick, never skip verification or the `CHANGELOG.md` entry (`references/quick-lane.md`).

## Report

Report these items briefly:
- the current stage and the stages completed in this run;
- any merge-back: the spec sections updated, the CHANGELOG line, the memory entries moved, the work-item moved, and the phase status. Add each unsettled contradiction and each affected active work-item (§6);
- each finished work-item that is not merged (§3);
- blocking questions;
- the documents updated;
- the next stage and why it is unblocked.

Then wait for confirmation, unless the session's execution mode waives this stop:
- a Goal Wrap reports and continues;
- mode (b) continues until its Plan stop.

When a Goal Wrap ends, finished or stopped, its final report also lists:
- every assumption the run recorded, highest risk first;
- every design made without user confirmation;
- every architecture view made without user confirmation, including a baseline pass;
- every UI request a convention overrode (the request, what was built, and why);
- every approach choice that would otherwise have been asked;
- every simpler candidate that only the scope gate dropped;
- every Approach Challenge and its ruling;
- every contradiction that a merge-back or a memory write left unsettled;
- every memory entry that a merge-back listed as a possible repeat of the specs (§6);
- every bug found in passing.

For each bug in the final report, ask whether to start it now, add it to `BACKLOG.md`, or leave it. Ask once which of the listed memory entries to archive.
