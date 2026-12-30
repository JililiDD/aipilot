# Changelog

All notable changes to AIPilot are documented here. Releases follow Semantic
Versioning.

## [2.15.1] - 2026-12-30

### Added

### Changed

### Fixed

- Pi reviewer routing now passes clean-context selection as the subagent API's top-level `context: "fresh"` field, preserving unrelated options and leaving untagged reviewers unchanged.

## [2.15.0] - 2026-12-30

### Added

- **Habits menu in Claude Code and Codex.** `/aipilot-habits` (or `$aipilot-habits` in Codex) opens a form to view, delete, and restore habits, learn from a chosen range, and change the settings without habit IDs. With the Claude Code mod enabled, it opens without a model turn.
- **Habit settings** in every host: the number of new messages before automatic learning (default 10; choices 10, 20, 30, 50), the most habits in use (default 30; choices 30, 50, 100), and the most deleted habits to keep (default 50; choices 20, 50, 100). Lowering the deleted-habit limit asks before removing older deleted habits.
- **Learning at the end of a Claude Code session.** In automatic mode, a `SessionEnd` hook learns from any number of new messages in the background, so the next session can use the result.
- Viewing all habits shows one Markdown table per category with each habit's reason and date (including IDs only in the no-form fallback). Pi shows a grouped plain-text list.
- AIPilot notifies the user when a full active-habit list causes the last run to skip new habits, and stays quiet once room is freed or a subsequent run processes messages.

### Changed

- **Breaking:** `/aipilot-habits` no longer accepts command options. `auto`, `manual`, `off`, `learn`, `delete`, and `restore` live inside the menu. Trailing text is ignored and opens the menu. The `habits` MCP tool takes no arguments.
- Automatic learning waits for 10 new messages instead of 20 by default. Pi checks at the same interval.
- Restoring a deleted habit stops when the active-habit list is full instead of exceeding the limit.
- When two active habits contradict each other, the learner prompt instructs the model to keep the one with the later `updated` time and delete the other.

### Fixed

- Hosts in Claude Code print mode (`CLAUDE_CODE_ENTRYPOINT=sdk-cli`) are treated as unable to show MCP elicitation forms, returning the table fallback for `habits` and the non-form guidance for `configure`.
- Restoring a previous `skipped` count clears cleanly when the list is no longer full or when the next run processes messages.

### Known limitations

- The habits menu was tested through MCP elicitation and synthetic Pi screens, not in a live terminal. `SessionEnd` learning was verified with synthetic hook tests here (and in Claude Code print mode upstream on Windows); live Claude Code, Codex, and Pi interactive sessions were not tested for this release.
- Codex learns only at session start and on request (`SessionStart` hook only).

## [2.14.1] - 2026-12-29

### Changed

- Quick-lane Reading Scope now reads only the `Code naming`, `Code text`, and `Code layout` sections of `engineering-rules.md`, keeping the complete quick-path rules within the 40 KB budget.
- A quick change may update a multi-use copy constant when the request explicitly asks to change every usage. Shared components and global tokens remain excluded.
- Work-item memory entries now carry a `Work-item: <filename>` line. Before writing, AIPilot searches `memory/archive.md` for the same matter, and merge-back uses the work-item line to identify entries belonging to that change.
- Multi-spec `[quick]` changelog entries use comma-separated spec/version pairs. Spec versioning accounts for the highest version already named in `CHANGELOG.md`.
- When only quick-lane check 8 fails, AIPilot repairs the interrupted merge-back and reruns the admission checks. Rollback now reruns a failed check to distinguish a change-caused failure from a pre-existing one.
- Routed quick-change handoffs name the quick lane. Under a Goal Wrap, merge-back reports possible repeat memory entries in the final report. Archive resumption avoids duplicate `Archived:` lines, and engineering rules use “pattern” for surrounding code.

### Fixed

- Habit learning preserves typed text outside Claude Code `<pasted_content>` blocks, extracts slash-command arguments, and ignores `[Request interrupted by user]` notices. Existing secret redaction, input limits, and generated-prompt filtering remain in place.
- The bwrap sandbox mirrors host root library mounts, fixing access to required host libraries.

### Known limitations

- The imported workflow-rule changes were not live tested with an agent. Habit parsing changes were covered by synthetic session tests; Claude Code, Codex, and Pi live-session behavior was not tested for this release.

## [2.14.0] - 2026-12-24

### Added

- **Three workflow lanes (`Quick`, `Standard`, and `Project`)** under `workflow-orchestrator`, plus `/aipilot quick <request>` for trivial, bounded changes that pass all eight admission checks in `references/quick-lane.md` (including no local call-site overrides of shared components).
- Quick changes skip Gate 1, work-items, planning, and independent code review while still requiring verification, edit-by-edit rollback on unexpected failure without discarding existing user edits, in-place literal spec updates with version bumps when needed, and a `[quick]` entry in `CHANGELOG.md`. Quick changes never commit by default; when explicitly requested, they commit only the quick change's own edits.
- `release-builder` includes `[quick]` lines since the last `RELEASE` marker in release notes, allows quick-only releases, keeps the accounting gate work-item-only, and excludes `[quick]` lines from `pending`.

### Changed

- **Unified Gate 1 intake** for existing-project Standard and Project changes: execution mode (with mode `(a)` recommended), reporting granularity (except under Goal Wrap), commit policy (when Git is present, never persisted across changes), and unrecorded test tiers are asked once up front. `dev-plan-builder` asks only for missing items, keeping Story 0 stop questions under mode `(a)` and granularity confirmation when resuming an existing work-item in a new session.
- **Reference-only Design sections** now apply to all UI work-items (not only phase-derived items) when `design-spec.md` already covers every affected screen, nothing in it changes, and the Requirement has no `[design]` deferred choices.
- Cold start now returns to `workflow-orchestrator` to select the lane instead of routing unconditionally to `product-spec-builder`, and work-item-less bugs route to `workflow-orchestrator` first to select the lane.
- Under `branch` and `auto` commit policies and independent review scope, `dev-builder` excludes files touched only by a separate quick change while keeping files edited by both the work-item and a quick change in scope.

### Development only

- Added the internal quick-lane evaluation `benchmarks/quick-lane.js` covering seven admission, preservation, and rollback scenarios, and added `codex-accounts` model support to `benchmarks/document-agent.js`. These benchmarks, fixtures, and evals are internal developer tooling and are not included in the plugin ZIP.

### Known limitations

- Quick-lane live testing consists of a single-model observation (`codexM/gpt-6.2-sol`, high effort) with one run per scenario and does not represent a statistical pass rate. Commits on request, projects without a documents root, and other hosts (Claude Code and Codex) were not live tested for the quick lane.

### Upgrade or migration notes

- No settings migration is required. Existing work-items, specs, and project changelogs continue to work without changes.
- To roll back, reinstall [v2.13.0](https://github.com/JililiDD/aipilot/releases/tag/v2.13.0). Reinstalling does not undo changes already made to project documents; use their own version history if needed.

## [2.13.0] - 2026-12-23

### Added

- `check-ids.js` prints the next unused criterion numbers of a documents root, and reports each ID that a spec defines twice. It counts merged work-items and `CHANGELOG.md`, so the number of a removed criterion is never reused.
- `memory/archive.md` keeps the memory entries that no longer apply, each with its original text, date and reason. It is never active guidance.
- AIPilot reminds you when all tasks of an active work-item are complete but the work-item is not merged. It never merges back or abandons the work-item by itself.

### Changed

- **Merge-back keeps the specs current instead of growing them.** It rewrites a changed criterion in place under its ID, and deletes removed behavior without a retired entry. Then it checks the state documents for statements that the change made false, including Out of Scope and Assumptions. It fixes what the work-item settles and reports the rest. Unrelated old text stays untouched, also when the writing check reports it.
- `product-spec.md` and `design-spec.md` state each rule once. Checkable behavior is a criterion, and the body does not repeat it. One-time checks stay in the work-item.
- Impact maps name each criterion or statement that a change adds, rewrites, or removes. The final code review notes gaps in them. Active work-items with older maps still work.
- A Goal Wrap also stops when an Impact map entry conflicts with another change to the same behavior.
- The version line of a spec holds only its number and date. Merge-back raises the number, names it in the `CHANGELOG.md` line, and removes an old description from the version line. `CHANGELOG.md` and the merged work-items hold the history.
- **Active memory holds only what still applies and what no spec states.** Before each write, AIPilot compares the new entry with the old ones. It skips a repeat, archives a replaced entry, keeps the part that still applies, and asks when a contradiction is unclear.
- Merge-back archives the memory entries of its change that the specs now state. It moves entries that an older version tagged as superseded without asking. It lists other entries that look like repeats once, and moves them only when you agree.
- A replaced workflow rule moves from `agent-guideline.md` to the archive. The `## Superseded Overrides` section and the `Supersedes` field are gone.
- For an active work-item that is not the current target, AIPilot reads only the metadata and summary by default. When it needs more, it searches for the matching lines without opening the full item.

### Development only

- Added file- or state-based evaluations for merge-back, memory upkeep, and habit learning. The benchmarks, fixtures, and evals are not included in the plugin ZIP.

### Known limitations

- The existing Pi live evaluation passed 3 of 4 merge-back resume runs on the final rules. In the fourth, the agent split an unrelated sentence without changing its meaning; this is not a confirmed regression. Planning and build memory writes and other hosts were not live tested for these changes.

### Upgrade or migration notes

- No settings migration is required. At merge-back, legacy entries already marked as superseded move to `memory/archive.md`; existing work-items with older Impact maps still work.
- To roll back, reinstall [v2.12.1](https://github.com/JililiDD/aipilot/releases/tag/v2.12.1). Reinstalling does not undo changes already made to project documents; use their own version history if needed.

## [2.12.1] - 2026-12-22

### Added

- In Pi, `/aipilot-habits` opens a menu to start learning, change the learning mode, or review saved habits on a separate page.

### Changed

- The English and Chinese READMEs present Pi's menu as the primary way to configure habit learning. Shortcut commands remain available, including custom message counts.

## [2.12.0] - 2026-12-22

### Added

- `/aipilot-habits` (`$aipilot-habits` in Codex) lets AIPilot learn your personal habits from the messages that you type in Pi, Claude Code and Codex. It runs in the background, applies habits in new sessions and in AIPilot reviews, and updates or deletes a habit when you reverse it. The three hosts share one list. By default, it learns only when you use `learn`, optionally from your last messages, such as `learn 100`. Choose `auto` to let it learn by itself. In Codex, trust the `SessionStart` hook in `/hooks` first.

### Changed

- A personal habit can override the plugin's defaults for code naming, code text and code layout. Project rules still come first.
- The READMEs list Claude Code, Codex and Pi as installation options and no longer advertise Grok or Gemini. Runtime integrations are unchanged.

### Fixed

- Pi stays open if you replace a session during habit learning. If the run is interrupted, the next run can retry the unfinished batch.
- Proposed new habits are checked for product-specific requirements before they are saved.

### Known limitations

- The second check covers new habits, not updates. Review changed habits if an update drops an important condition. A learned habit never grants authority to act.

## [2.11.0] - 2026-12-19

### Added

- Select **Manual** in `/aipilot-config` or use `/aipilot-config manual` to switch models with the host’s own controls, such as Claude Code’s `/model`. AIPilot stops routing models automatically, but keeps saved assignments, independent reviews, and approval gates.

### Changed

- The mode picker explains all three choices: **Manual** uses the host’s controls, **Simple** uses one main model for the workflow, and **Advanced** lets you choose a model for each stage.

## [2.10.2] - 2026-12-16

### Changed

- With the Claude Code mod enabled, `/aipilot-config` opens the existing MCP form without a model turn. Codex keeps its existing command and form.
- The settings form shows a cached model catalog when available. It refreshes the catalog on open and checks changed assignments against the fresh list before saving.
- Settings pages use short step titles. The thinking page includes eligible kept models and preselects saved effort levels, so changing effort does not require reselecting a model.

### Fixed

- Catalog caches are isolated by CLI account directories and executable search path. The Claude Code command falls back to the skill when it cannot reach the tool before dispatch, without replaying an uncertain request.

## [2.10.1] - 2026-12-16

### Added

- Claude Code and Codex share a `judge` tool for independent code reviews and arbitration. It requests the configured model and effort and waits up to 30 minutes.

### Changed

- The host handles judge requests from routed builders and returns findings for automatic fixes, verification and re-review. Existing decision gates still apply.

### Fixed

- Review instructions no longer direct builders straight to a native sub-agent, bypassing judge settings.
- The router can supply scoped Git changes to read-only reviewers without granting shell access. Use `--anchor` and optional `--file` paths with `router run code-reviewer`.

## [2.10.0] - 2026-12-16

### Added

- `/aipilot-config` opens a shared MCP settings form in supported hosts. Users choose scope, mode, agents, models and supported thinking levels. In Codex, use `$aipilot-config`.
- Claude Code and Codex can route stages through the shared `aipilot` MCP server. Claude Code can switch models within the current session.
- Codex TUI same-session model switching is experimental and off by default. Enable **Codex TUI model switch** in `$aipilot-config` to use it.
- Experimental `codex-session` lets an external controller switch models between completed turns in a thread it started.

### Changed

- Configuration logic is shared across the form, router and Pi extension. The router and MCP server ship as Node-compatible JavaScript modules.
- Codex stage routing uses the model metadata attached to tool calls. It continues in the current session when the model and requested effort match. Otherwise, it forks or hands off a scoped task.
- The optional Codex TUI switch uses Codex's experimental local app-server interface. It restores the previous model settings after a stage.
- Claude Code re-reads settings at stage declarations and resolves the default model from its CLI catalog.

### Fixed

- Codex session lookup handles symlinked workspaces and adjacent session dates.
- Controlled Codex turns stop on incomplete or failed results. The TUI follow-up verifies its model from Codex metadata instead of relying on another model tool call.
- The TUI switch cancels on interruption, queued user input or configuration changes. It does not retry automatically.

### Known limitations

- The experimental Codex TUI switch depends on a shared app-server interface. Embedded TUI sessions, Codex Desktop, IDE extensions and `codex exec` use the regular router instead.
- A narrow race remains possible if new user input arrives as a follow-up turn starts. If verification fails, routing stops without retrying.
- Cross-provider handoffs contain scoped instructions, not the full conversation. Forked work returns its report and file changes, not its intermediate reasoning.
- The form and router require Node.js 18 or later. Antigravity uses the orchestrator's configuration steps. Grok's live form was not tested.

### Verification performed

- 309 Node tests, plugin layout validation and release preflight passed. The routing tests also passed on Node 18 and 20.
- A live Codex 0.178.0 TUI subscription test switched Luna → Terra → Luna at low effort in one unforked session. Each model recalled information available only in the preceding model's turn. Defaults were restored and the queue stayed empty.
- With the experimental switch off, a live Codex TUI call returned a fork route without connecting to the control socket.
- A Claude Code subscription run passed 13 routing checks, including model switching, fork isolation and scoped handoffs.

### Upgrade notes

- No settings migration is required. The Codex TUI switch is off by default.
- To roll back, reinstall v2.9.1.

## [Unreleased]

### Added

### Changed

### Fixed

## [2.9.1] - 2026-12-15

### Added

- `tests/routing-live-smoke.js` checks routing context with real subscriptions on request. It covers Claude Code, Codex, both cross-provider directions and in-session switching. It is not part of CI.

### Changed

- When the CLI router runs a main stage on another model from the host's provider, it forks the host session. Claude Code to Claude and Codex to Codex keep the full conversation. Other providers still receive a document handoff, and judges still start fresh. Each report names the context it used.

### Fixed

- Claude Code stages routed by the CLI router can now read the plugin's skills. Writers accept edits within the project only. Bash stays unavailable, so the host runs verification.

### Known limitations

- A switch to another provider still passes a scoped handoff, not the full conversation.
- A forked stage returns its report and file changes. The host does not receive the fork's intermediate steps.
- In the live run, read-only stages declined writes on their own, so that check did not exercise the permission layer.

### Verification performed

- Plugin layout validation, 269 Node tests and release preflight passed.
- `tests/routing-live-smoke.js` passed 24 Claude Code and Codex checks and 3 in-session switching checks. A forked stage recalled a random code word from the parent conversation and wrote only inside the project. Document handoffs did not see the code word, and the parent session stayed unchanged.

### Upgrade notes

- No configuration or project document migration is required.
- To roll back, reinstall `v2.9.0`.

## [2.9.0] - 2026-12-15

### Added

- `/aipilot-config` switches between a single main agent and per-stage agent and model assignments. Project settings override global settings. Switching modes preserves the overrides.
- The optional CLI router discovers local models and reuses existing CLI sign-ins. It sends scoped handoffs and does not require Pi.
- The optional Pi extension switches models within a session. It supports separate models for review and arbitration through `pi-subagents`.
- Development-only benchmarks cover isolated Pi and Claude sessions, structured evals, and the delivery loop.

### Changed

- The workflow batches required reads and reuses only complete, current rules that remain in context.
- Engineering guidance limits documentation comments to types, with exceptions for project requirements. The Java backend overlay is no longer bundled.

### Fixed

- Merge-back recovery checks the final review, completion, and prior bookkeeping before it writes or commits.
- Read-only requests no longer authorize initialization or repair. Partial releases preserve pending work-item references.

### Known limitations

- CLI catalogs can be stale. The router lists models only when it can verify the CLI's login. Gemini CLI support depends on that check.
- Cross-CLI handoffs do not preserve a full conversation. Each CLI uses its own permissions, and planning mode is not a sandbox.
- Configured providers may receive task data or session context. Read the privacy notice before enabling routing.
- Offline routing tests use synthetic providers and CLI fixtures. No live subscription handoff was run for this release.

### Verification performed

- Plugin layout validation, 266 Node tests, release preflight, and Pi 1.10 offline routing smoke passed.

### Upgrade notes

- No project document migration is required. Simple mode follows the current host until configured.
- Optional CLI routing needs Node.js 22.18 or later and the selected CLI. Pi is not required.
- To roll back, reinstall `v2.8.0`. Use `/aipilot-config simple` to turn off per-stage overrides without deleting them.

## [2.8.0] - 2026-11-16

### Added

- Comment guidance covers reasons, constraints, contracts, documentation comments, and project requirements. Comments must not repeat code or record change history.
- A sixth development-only eval case checks redundant, historical, and stale comments. It preserves comments that explain a reason.
- A new grader checks the specific reason for each dropped approach candidate.

### Changed

- Dropped candidates name the specific rule or ranking criterion and explain what causes the result. Plans cite constraints, criterion IDs, or source files.
- Builder self-review and code review check comments made stale by changed code. Unrelated existing comments remain untouched.
- The plan template includes examples for constraint violations and ranking losses. Builder guidance accepts both kinds of rejection.

### Fixed

- Regression assertions now protect the comment rules and their builder and reviewer checks.

### Known limitations

- Contract tests verify rule text, not consistent agent behavior. The six-case agent suite was not rerun for this candidate.
- Existing browser-review limitations from v2.4.0 remain unchanged.

### Verification performed

- Plugin layout validation, 113 Node tests, release preflight, and whitespace checks passed for this candidate.
- The strengthened comment and approach tests fail against v2.7.0 and pass with this update.

### Upgrade notes

- No project document migration, runtime dependency, or new permission is required.
- To roll back, install v2.7.0 or check out tag `v2.7.0`.

## [2.7.0] - 2026-11-12

### Added

- Code layout guidance orders new class members by group and access. Builder self-review and code review check added members without moving existing members.
- A fifth development-only eval case checks review findings for mixed member order.
- Keyboard-accessible table resizing in the review page, with visible focus and announced column widths.

### Changed

- The review page uses available width for dense plans. Verified and unverified premise statuses have distinct labels and colors.

### Fixed

- Wide review tables scroll horizontally instead of clipping their final columns.

### Known limitations

- The five development-only eval cases have not been run as agent sessions. Contract tests do not prove runtime agent compliance.
- Existing browser-review limitations from v2.4.0 remain unchanged.

### Verification performed

- Plugin layout validation, 113 Node tests, writing checks, and release preflight passed for this candidate.
- Chrome checks covered light and dark themes, desktop and narrow screens, keyboard resizing, pointer resizing, and table scrolling.

### Upgrade notes

- No project document migration, runtime dependency, or new permission is required.
- To roll back, install v2.6.0 or check out tag `v2.6.0`.

## [2.6.0] - 2026-11-12

### Added

- **Premise status.** Each premise of an approach choice ends with `[verified: …]` or `[unverified: …]`. `dev-plan-builder` checks a premise while it plans, when a probe that leaves project files untouched can check it. An unverified premise gets a task that checks it, placed before the tasks that depend on the choice.
- **Approach pre-check.** Before the Plan's stage report, a clean-context arbiter checks each approach choice that is hard to reverse or binds future work-items. It looks for a failed gate, a premise that the code contradicts, and an unlisted candidate that ranks higher. The Plan records the ruling in a `Pre-check:` line.
- **Simpler candidate outside the scope.** When a candidate that only the scope gate dropped would clearly rank first, `dev-builder` asks whether to change the specification. A Goal Wrap lists the candidate in its final report instead.
- **`check-writing.js`.** The script reports each sentence of a project document over its word limit: 20 words in a step, 25 in a description. It also reports each `AC-n` or `D-n` outside the EARS forms. Constitution §7 Writing says when to run it.
- **Closed value sets** (`engineering-rules.md` Code design). Code that compares or branches on a string or number literal of a fixed set uses an enum instead. It uses the existing enum of that set, or adds one when the set is new. An external string is parsed into the enum once, at the trust boundary. When the project already compares that set as literals, the project's way wins. `dev-builder`'s self-review and `code-reviewer` check each compared literal.
- **Real candidates.** Each candidate of an approach choice names its source and a "Choose this if" condition, and a candidate without them is left out. Every candidate is written down before any is gated or ranked. The Approach Decisions table has the new columns Source and Choose this if. When `dev-builder` or `dev-plan-builder` skips the exploration because the way is obvious, it says why in one line.
- **Eval cases** under `evals/`, for `claude plugin eval`. Four read-only cases check the code review of names, comments, and compared literals, the approach pre-check, and the candidates of an approach choice. The folder is a development file.
- **Code text rules** (`engineering-rules.md`). Comments, documentation comments such as Javadoc and docstrings, and commit messages follow rules 1 to 8 of the condensed ASD-STE100. Each format keeps its standard form: a summary sentence may start with its verb, a tag description may be a phrase, and a commit subject is a short command. The rules apply to added or changed text only. Program output, such as log messages, exception messages, and UI text, is not covered. `dev-builder` checks each added or changed comment in its self-review, and `code-reviewer` reports a break as P3.

### Changed

- **Engineering rules moved to their own file.** Code naming, Code text, Code design, and Test design moved from constitution §7 to `workflow-orchestrator/references/engineering-rules.md`. The file stays part of the constitution. Only `dev-plan-builder`, `dev-builder`, and `code-reviewer` read it, and their references now name `engineering-rules.md`.
- **Approach exploration.** `dev-builder` looks for candidates that differ in where the change lives, which mechanism it uses, and what it reuses. It always includes the smallest change and the candidate that reuses the most. The limit of 10 candidates is gone, and a candidate is never added only to fill the list. In the ranking, an earlier criterion decides only when the survivors clearly differ on it.
- **Code naming is checked at fixed points.** `dev-builder`'s self-review goes through each added or renamed name, one name at a time. `code-reviewer` does the same, and reports a break as a P3 finding instead of dropping it as a style preference. A new name that a Plan proposes follows the same rules, and the Plan's Quality Gate checks it.
- **Value names keep the full class name.** A value whose class names what it is takes the full class name as its head word: `instrumentReader` for an `InstrumentReader`, not `reader`. A collection takes the plural. A role word comes before the class name when two values of one class need different names. A general type, such as a string or a number, still takes a role name.
- **Code naming covers type names and test method names.** A class, an interface, or an enum takes a noun whose head word comes from the project's existing role words. A head word that fits any class, such as `Manager` or `Helper`, is allowed only where the project already uses it for that role. A single implementation may take `Impl`; several implementations are named by their difference. An enum type is singular, and a constant does not repeat the type name. A test method name states the condition and the expected result of one behavior, in the project's own test-name pattern.
- `dev-builder`'s Maintainability Scan points to Code design and keeps only the points that Code design does not hold. Its Engineering Rules no longer repeat the Test design pointer.
- `review-runtime.md` no longer lists the display features of the review page.

### Fixed

- The approach pre-check now inspects a recorded choice before applying the challenge-only trigger gate.
- Added the missing `[2.5.0]` compare link.

### Known limitations

- The new eval cases describe agent behavior. They do not prove runtime compliance without a separate `claude plugin eval` run.
- Existing browser-review limitations from v2.4.0 remain unchanged.

### Verification performed

- Plugin layout validation, 109 Node tests, writing checks, and release preflight passed for this candidate.

### Upgrade notes

- No project document migration, new runtime dependency, or permission change is required.
- To roll back, install v2.5.0 or check out tag `v2.5.0`.

## [2.5.0] - 2026-10-27

### Added

- Shared Code design guidance for domain invariants, boundary parsing and validation, shared-state ownership, repeated execution, and compiler/type-check exceptions.
- Seven document-contract regression tests for the code-design safeguards and their shared ownership.

### Changed

- Expanded the mixed-responsibility rule to separate independently testable calculations from effects without breaking transactions, consistency, or authorization. Valid states come from requirements, not a preferred type shape.
- Builder and reviewer reference the same scoped safeguards and verification guidance. Project conventions govern structure but do not excuse correctness or safety defects. Review severity preserves P0/P1 findings instead of treating every design defect as P2.

### Known limitations

- The regression tests check the written rules and references, not agent compliance during real tasks. No Crapper, Dryer, or Mutator integration is included.
- Existing browser-review limitations documented in v2.4.0 remain unchanged.

### Upgrade notes

- No project document migration, new dependency, or permission change is required.
- To roll back, install v2.4.0 or check out tag `v2.4.0`.

## [2.4.0] - 2026-10-17

### Added

- Disapprove support in browser review with the vendored ezreview 1.0.1 standalone build. Rejection ends only the current review, stops the workflow, preserves source files, and prompts the user for the next instruction. A zero `wait` exit code no longer implies approval.

### Changed

- Visual HTML deliverables are reviewed through scratchpad copies so rejection cannot delete the original mock. The rejected preview and ezreview feedback history are deleted by ezreview. Existing Markdown edits are not rolled back.

### Known limitations

- If Disapprove occurs between attached `wait` calls, ezreview 1.0.1 can delete its session before the next call receives the event. A missing preview stops the gate without assuming approval or claiming a confirmed rejection.

### Upgrade notes

- No project document migration is needed. Disapprove permanently deletes the submitted temporary HTML and its ezreview feedback history; retain a separate copy of any original visual deliverable.
- To roll back, install v2.3.0 or check out tag `v2.3.0`.

## [2.3.0] - 2026-10-17

### Added

- Every rendered Mermaid diagram in document review, including work-item diagrams, has a Full screen control. The same SVG expands in place with Fit width, Fit all, 100%, and zoom controls. Escape or the exit button restores the review. When browser fullscreen is unavailable, a page-level expanded view is used instead.

### Changed

- Review flowcharts now use the offline Mermaid 12.2.0 bundle with ELK layout. If ELK rendering fails, the browser retries with Dagre; if rendering still fails, it opens the original Mermaid source. Mermaid remains the only diagram source.
- Edge labels receive stable endpoint-based IDs so ezreview can locate comments on a relationship. The new bundle includes `elkjs` 0.9.3 under EPL-2.0, with its license and source location documented in `THIRD_PARTY_NOTICES.md`.

### Known limitations

- ELK can make large diagrams taller. On a narrow screen, Fit width may make text small; use 100% or zoom and scroll instead. Diagram annotations must be made after leaving native browser fullscreen because the ezreview comment composer is behind it.

### Upgrade notes

- Existing Mermaid documents need no migration. To roll back, install v2.2.1 or check out tag `v2.2.1`.

## [2.2.1] - 2026-10-15

### Changed

- One-time questions about `architecture.md`, architecture dependency tests, and missing lint or formatter tools now explain that a refusal stops automatic prompts. They also tell users how to request the option later. A direct request to create `architecture.md` runs the baseline pass without asking for confirmation again.

## [2.2.0] - 2026-10-15

### Added

- **Architecture views.** The new state document `architecture.md` describes how the system is built, as two views of the C4 model: Container and Component. A Plan holds an Architecture subsection when its change adds, removes, or replaces an element or a relationship in a view. Merge-back applies its Impact on Architecture map. For a new product, Roadmap Mode writes `architecture.md`. For an existing system without one, the first such change offers a baseline pass in the new `dev-plan-builder` Architecture Baseline Mode. The pass reads the build, deployment, and configuration files and the entry points of each module, not the whole code base. A refusal is recorded in `memory/agent-guideline.md`. After it, AIPilot asks again only when the user asks about the architecture or for an architecture document. Outside a Goal Wrap, it never runs the pass without the user's yes. `dev-builder` builds only what the views show, and `code-reviewer` uses them as the structure review lens.
- **Element types.** Each node label reads `<Type>: <name> (<technology>)`. Ten core types in four groups (Compute, Storage, Messaging, External) cover systems with or without cloud services, on any provider. A document declares any other type, with its group, in an Element Types table. Each link reads as a sentence, from the element that performs the action. `check-mermaid.js` checks the view headings, node types, subgraph titles, and link labels of every architecture view.
- **Code conventions.** When a project has no linter or formatter, AIPilot asks once whether to add one as a separate change in `BACKLOG.md`. When a Plan holds a Component view and the language has an architecture-test tool, AIPilot asks once whether to test the view's dependency rules. Both answers are recorded in `memory/decisions.md`. Changed lines add no new lint warning, even when CI allows warnings.
- **Code design.** Constitution §7 Code design names three design problems for new or changed code: mixed responsibilities, broken substitution, and a hard-wired external boundary. When the surrounding code consistently does the same thing, the project's way wins. `code-reviewer` reports a problem that causes a defect as P2, and any other as P3.
- **Test design.** Constitution §7 Test design stops duplicate tests. Before AIPilot adds a test, it looks for an existing test of the same behavior and extends it. Tests are split by behavior, not by method or branch. Several inputs of one behavior become one parameterized test. Each behavior is asserted once, at the lowest level that can prove it. The Execution Record gives each new test's reason: why no existing test covers its behavior. `code-reviewer` reports a break of these rules as P3. Existing duplicates stay unchanged, as cleanup candidates.

### Changed

- **Review page diagrams.** Typed nodes take the color of their group, from the page palette in both themes. A declared group takes the next free color. A legend under each architecture view names its colors. An architecture view also gets rounded nodes and a dashed system boundary. Each diagram keeps its natural size, so its text stays readable, and a wide one scrolls sideways. Printing still fits a wide diagram to the page. The page warns about labels that overlap or touch, and about a group with no free color. Flowcharts use Mermaid's default spacing.

## [2.1.2] - 2026-10-13

### Fixed

- The first row of every Plan Approach Decisions table is now green, because it lists the chosen candidate. Highlighting no longer depends on the wording of the Result cell, so every chosen solution is highlighted whoever chose it.
- A table whose separator row has a different column count than its header now renders as a table, with its first row green, instead of raw pipe text.

### Changed

- The Plan template says to list the selected candidate first.

## [2.1.1] - 2026-10-12

### Fixed

- Highlight the selected solution in green regardless of whether the user or the agent chose it. Unselected recommendations remain unhighlighted.
- Keep the Plan template's selected-result label consistent, and recognize existing user-selection labels in review tables.

## [2.1.0] - 2026-10-08

### Changed

- Acceptance criteria in the review page display the colored ID and concept anchor on their own line. The complete EARS condition and system response follow together, without table columns. Action-only criteria remain readable.
- New Plan Non-Goals use plain bullets without IDs, matching the Requirement's Out of scope list. Older `NG-n` items retain their IDs and still render.

### Fixed

- The review page's criteria and non-goal counts include the new layouts. Criterion reference previews still show the full criterion.

## [2.0.0] - 2026-10-07

### Upgrade notes

- Existing project documents keep working. Older `EC-n` edge cases, product non-goals numbered `NG-n`, Approach lines in Reuse Notes, and Plans without test tiers stay valid, and the review page still renders them.
- New and revised project documents are written in English, whatever the conversation language, and follow the fixed work-item structure below.
- Every change to an existing project now starts with the execution-mode question, not only a feature addition or a bug fix.
- New documents number requirement acceptance criteria `AC-n` instead of `R-n`. An existing document keeps its `R-n` IDs, also for the criteria that it adds later.

### Added

- **Approach Decisions and Approach Challenge.** A Plan opens with Approach Decisions: one table per choice, with each candidate's approach, strengths, weaknesses, and result, and a numbered list of premises. When evidence breaks a premise, or a better unlisted candidate appears, `dev-builder` raises an Approach Challenge instead of changing the Plan. A clean-context arbiter rules Keep, Switch, or Escalate in the new `dev-plan-builder` Arbitration Mode, with at most two rulings. Under a Goal Wrap, the arbiter rules only Keep or Switch, and the run continues.
- **Test tiers.** Each task runs its own Verify. Each story runs the fast tier (unit tests, lint, typecheck), or the full tier when the Plan marks it risky. The work-item closes with the full tier: the build and tests of every module the change touches. A change to a root build file builds the whole project. The tiers are discovered once from the CI configuration, confirmed, and recorded in `memory/decisions.md`. A slow fast tier is narrowed only by the toolchain's own selector.
- **Writing rules for project documents** (constitution §7). Documents follow a condensed ASD-STE100: one idea per sentence within a word limit, active voice, conditions before actions, one term per meaning, short noun clusters, vertical lists, and conclusion-first paragraphs. A word limit is met by splitting a sentence, never by dropping words, conditions, numbers, or hedges, and a rewrite adds no fact. Acceptance criteria use EARS, with one trigger and one result each.
- **Code naming rules** (constitution §7). Value names follow their role, with a head word chosen by what the value holds: booleans use an adjective or a predicate, collections a plural noun, and maps the `valuesByKey` form. Methods use a verb phrase, and boolean queries read as assertions. The rules choose words only; case and prefix stay with the language and the project. Names that a contract or a framework fixes stay as they are, and only `memory/agent-guideline.md` overrides the rules.
- **Workflow terms** (constitution §9). Each workflow word has one meaning, such as stop, ask, confirm, assumption, route and handoff, goal mode and Goal Wrap, stage, phase, unit, code review and browser review, the four report kinds, merge-back, and git merge. A test keeps retired synonyms, such as "halt" and a bare "merge", out of the skills.
- **UI request check.** A request about screens, components, or interactions is checked against the conventions of the project's platform and component library. A vague request becomes concrete options. A request that breaks a convention is challenged with its cost, and is followed only if the user still chooses it, as a recorded deliberate deviation. Going below WCAG 2.2 AA needs the user's explicit acceptance of the risk.
- **Mermaid diagrams.** Every diagram in a project document is a Mermaid flowchart in a safe subset: top-down, with Before above After and labels in double quotes. The new `check-mermaid.js` reports each line outside the subset, and any text diagram in the Quick Overview. The review page draws the diagrams with the bundled `mermaid@11.17.2`, inlined only into pages that have one. A diagram that Mermaid cannot parse opens its source instead.
- **Bug triage.** A reported bug with no work-item is triaged read-only: it is reproduced cheaply on a copy or test data, and the code, logs, and data are checked. It is then registered as a bug work-item with the observed facts, and only then diagnosed.

### Changed

- **Execution modes.** Gate 1 asks for the execution mode for any change to an existing project, including a refactor, and also when a stage is reached without the orchestrator. Mode (a), stop after each stage, is the recommendation. The answer lasts for the session and is named in every handoff; a session without one stops after each stage. Mode (b) asks its granularity, commit policy, and test tiers when it is chosen, so its one stop after the Plan asks only for the review offer and the confirmation. A granularity chosen while planning is not asked again before building.
- **Goal mode.** A Goal Wrap starts only on an explicit choice of goal mode; open-ended wording only triggers the offer. Once it starts, it asks nothing. Each unknown takes its recommended option and is recorded as an assumption, the design is inferred from the existing style, a skipped Story 0 is self-checked, and a bug found in passing is noted. It uses whole-work-item granularity with no reporting stops, and stops only for the blockers that Gate 1 lists. A route upstream that changes only what the run inferred continues. Its final report lists the assumptions, the unconfirmed designs, the overridden UI requests, the approach choices and challenges, and the bugs found in passing. A multi-phase wrap asks its commit policy (`branch` recommended) and Story 0 direction source once, derives each phase just in time, and runs in the current session when the runtime has no separate goal feature. A single-work-item wrap that outgrows one work-item continues as a multi-phase run. The rules moved to `dev-plan-builder/references/goal-wrap.md`.
- **Work-item structure.** Work-items have one fixed structure, with no empty or duplicate subsections. The Requirement always has Existing Context, Scope, Proposed Behavior, and Acceptance Criteria, in that order. Assumptions, Open Questions, Deferred Choices, and the Impact on Product-Spec map appear only when they have content. Scope holds plain In scope and Out of scope lists; the Out of scope items are the product non-goals, and `NG-n` now numbers only the Plan's implementation non-goals. Edge cases are "If … then" acceptance criteria. The Requirement has no Summary, Functional Requirements, or Implementation Notes. A change without a UI surface has no Design section. The Execution Record uses fixed entries, ending with a Completion entry.
- **Criterion IDs.** Requirement acceptance criteria are numbered `AC-n`, to match their Acceptance Criteria heading. Design acceptance criteria keep `D-n`. Older documents keep `R-n`, and the review page renders both, with `AC-n` in the requirement color.
- **Plan template.** Approach Decisions come first. Each story names its `Tests:` tier. Stop Conditions are a list, and a premise is never a Stop Condition. A task keeps its `— Verify:` on the same line. Non-Goals hold only implementation exclusions. A risk known at planning time becomes a task or a Verify that cites the criterion it protects. A Plan with no story layer lets its Exit Criteria replace `Done when:`. User Stories and Task Groups share one number sequence.
- **Questions.** Every question is multiple choice with a free-form escape, including every entry of the design question bank. A factual question lists the likely answers without a recommendation, and is asked only when code, documents, or logs cannot answer it. Every question a stage needs is asked before its deliverable is written; asking afterwards to confirm the agent's own decision does not count.
- **Stage-boundary review offer.** The offer comes after the stage's questions are answered and its report is shown. It recommends a browser review for a long deliverable or one that holds decisions the user has not seen. It may share one question with the confirmation, whose skip option reads "Skip review and continue to <next stage>". Declining a separate review offer is never a confirmation.
- **Routing.** "Route to X" means a handoff in the same run, which stops before changing a user-confirmed Requirement, Design, or Plan. After an upstream route, `dev-plan-builder` updates the Plan before building resumes. A bug found while another work-item is in progress is reported and asked about instead of interrupting that work.
- **Approach choices.** `dev-builder` explores every candidate that takes a different direction, up to 10. It drops any that is incorrect, out of scope, touches unrelated code, or weakens existing tests, and ranks the rest: reuse, smallest blast radius, consistency, simplicity, testability, reversibility, then runtime qualities. It checks deciding claims with probes and chooses itself, asking only for user-owned trade-offs such as a new dependency or a hard-to-reverse change. `code-reviewer` flags unrelated changes and weakened tests.
- **Diagnosis Mode.** The switch and the failed attempts are recorded first, and those attempts are reverted before reproducing. Probes leave project files untouched, the root cause is written before the fix, and a dead end stops for the user. The original failing check serves as the regression guard when it pins the defect.
- **Build–review loop.** After the findings of a round are fixed, the story's test tier runs again before the next code review. A disputed finding and a fix that keeps failing have separate two-round stops. Under `manual`, `dev-builder` and `code-reviewer` share one review anchor: the starting ref plus the files changed since the previous review.
- **Commits.** `branch` commits to `aipilot/<work-item slug>`, created from the current branch before the first commit and recorded in the Execution Record. A multi-phase Goal Wrap commits every phase to one `aipilot/<objective slug>` branch, so the user does one git merge. A project without a repository is not asked for a commit policy; its Plan records `manual`.
- **Phase escalation.** When a breakdown escalates to phases, the current work-item becomes phase 1 under its own filename. The later phases' items move to a "Deferred to later phases" list, which their work-items decompose from.
- **Spec and plan boundary.** The spec states the constraints that a mechanism must meet, and the plan chooses the mechanism. The interview doctrine gains a Product vs Plan Boundary and a Control provenance probe, and the Requirement's Deferred Choices hand `[plan]` and `[design]` choices to their stages.
- **Orchestrator and skills.** `workflow-orchestrator` is rewritten around Start, Route, five Gates, and Report. The cold start moved to `references/cold-start.md` and also runs on a natural-language start. Rules that several skills need live once in the constitution, and the skills point to it. All skill text is rewritten in condensed ASD-STE100, and a test fails on any sentence over 25 words.
- **Other workflow changes.** Story 0 reuses a mock that the Design section already chose. Whenever Story 0's stop is skipped, the builder self-checks the prototype against the Design section and the design spec. The Maintainability Scan also covers integration and trust boundaries. A lasting project preference stated in any stage reaches `note-keeper`, which finds the documents root on its own. The orchestrator reads `BACKLOG.md` at startup when deferred items may shape the next step. The version stamp is two fixed sentences.
- **Review page.** The page has a new design, and `render-review.js` keeps its command, `--title`, and `data-source-md`, so the ezreview flow is unchanged. Acceptance criteria form an EARS table, stories and approach decisions form cards, and references link to their definitions. Each ID and its concept anchor form one chip colored by type. Sections fold from their headings and open when ezreview scrolls to an annotation inside them. The page follows the ezreview theme setting, has no top bar, and loads no remote fonts. Raw HTML in the markdown is shown as text.

### Fixed

- A phase work-item with a UI surface always has a Design section. When `design-spec.md` already covers its screens, `dev-plan-builder` writes a reference-only Design section that names the `D-n` that apply, so the Plan cites them and the final code review checks them. Other phases go to `design-spec-builder` before breakdown. Before, the files disagreed on whether such a phase had no Design section or an empty one, and the design-spec criteria never reached the Plan. The constitution now also names `dev-plan-builder` as the writer of a phase-derived Requirement.
- Under the `branch` and `auto` commit policies, merge-back ends with one commit on the work-item's branch. It holds the Completion entry, the document updates, and the moved work-item, so one git merge carries the code and the documents together. Before, a single work-item left them uncommitted.
- An interrupted merge-back is detected only by a passed final code review, so a passed story review no longer triggers an early merge-back.
- Mode (b) no longer stops twice, and a refactor no longer loops between the orchestrator and `product-spec-builder`.
- Review renderer: list items keep their leading numbers, and nested lists stay well-formed. Plain bold words such as `**e2e**` and code blocks no longer become ID badges. Scope, Exit Criteria, and Stop Conditions boxes keep all of their items. An item with a nested list, or a `— Verify:` in a table cell or before a heading, keeps well-formed markup. A heading inside a quote or list no longer splits the page, and a UTF-8 BOM no longer hides the front matter. Long tables render about 20 times faster.
- Review renderer security: links and images that are not `http`, `https`, `mailto`, or relative show as plain text, so a `javascript:` link cannot act in the review page. Placeholder text quoted in a document no longer moves the Mermaid library into the page text.
- The review runtime defines `<this-skill>` as the `workflow-orchestrator` directory, whichever skill calls it.
- Git keeps the vendored files byte for byte and every other file in LF (`.gitattributes`), so the vendored-file checks pass in every clone, including Windows with `core.autocrlf=true`. The CI whitespace check skips the vendored files. Review cleanup deletes the scratchpad HTML with a Node one-liner that works in every shell.
- Release tooling: release-check accepts a real 2.0.0 version, and packaging checks the version it archives and leaves development files out of the archive.

### Removed

- ASCII architecture and platform status boards and mini-screen flow tracks from the review renderer; a text diagram now shows as its original code block.
- The converter that turned Mermaid flowcharts into a column map without arrows; the page now draws real Mermaid.
- The hidden source banner and the generated "Section 0" heading from review pages.

## [1.2.0] - 2026-08-23

### Added

- Canonical `Quick Overview` executive section for Work-Item documents, including concise summaries, before-and-after visual flows, comparison matrices, and milestone bullets.
- Enhanced deterministic review projection renderer featuring interactive mini-screen flow tracks, architecture and platform status boards, scope grids, and structured task badges.
- Interactive section collapse/expand controls with arrow-only toggles and global expand/minimize buttons in the review sidebar.
- Smart auto-expansion ensuring collapsed sections automatically open and navigate when focusing elements or clicking annotations from comment threads.

## [1.1.2] - 2026-07-27

### Changed

- Updated the vendored `ezreview` standalone runtime from `0.2.2` to `1.0.0`.

## [1.1.1] - 2026-07-23

### Changed

- Updated the vendored `ezreview` standalone runtime from `0.2.1` to `0.2.2`.
- Removed host-specific adapter documentation from the distributable plugin.

### Packaging

- Release preparation documents are kept locally and excluded from the Git
  package.

## [1.1.0] - 2026-07-21

### Added

- Task-scoped implementation self-review before verification.
- An implementation-only approach decision discipline for materially different
  implementation options, including Goal Wrap behavior and durable rationale.

### Changed

- Requirement and design acceptance criteria now use stable `R-n` and `D-n`
  identifiers that remain unchanged after downstream references exist.
- Plugin positioning now describes the workflow as document-driven and
  stage-gated, and obsolete workflow ownership references were removed.

## [1.0.0] - 2026-07-19

### Added

- First public release of the document-driven product development workflow.
- Product, design, planning, implementation, review, release, project-memory,
  workflow-orchestration, and Java backend skills.
- Claude Code, Codex, and Grok Build installation support.
- Deterministic browser-review rendering with vendored offline dependencies.

[Unreleased]: https://github.com/JililiDD/aipilot/compare/v2.15.0...HEAD
[2.15.1]: https://github.com/JililiDD/aipilot/compare/v2.15.0...v2.15.1
[2.15.0]: https://github.com/JililiDD/aipilot/compare/v2.14.1...v2.15.0
[2.14.1]: https://github.com/JililiDD/aipilot/compare/v2.14.0...v2.14.1
[2.14.0]: https://github.com/JililiDD/aipilot/compare/v2.13.0...v2.14.0
[2.13.0]: https://github.com/JililiDD/aipilot/compare/v2.12.1...v2.13.0
[2.12.1]: https://github.com/JililiDD/aipilot/compare/v2.12.0...v2.12.1
[2.12.0]: https://github.com/JililiDD/aipilot/compare/v2.11.0...v2.12.0
[2.11.0]: https://github.com/JililiDD/aipilot/compare/v2.10.2...v2.11.0
[2.10.2]: https://github.com/JililiDD/aipilot/compare/v2.10.1...v2.10.2
[2.10.1]: https://github.com/JililiDD/aipilot/compare/v2.10.0...v2.10.1
[2.10.0]: https://github.com/JililiDD/aipilot/compare/v2.9.1...v2.10.0
[2.9.1]: https://github.com/JililiDD/aipilot/compare/v2.9.0...v2.9.1
[2.9.0]: https://github.com/JililiDD/aipilot/compare/v2.8.0...v2.9.0
[2.8.0]: https://github.com/JililiDD/aipilot/compare/v2.7.0...v2.8.0
[2.7.0]: https://github.com/JililiDD/aipilot/compare/v2.6.0...v2.7.0
[2.6.0]: https://github.com/JililiDD/aipilot/compare/v2.5.0...v2.6.0
[2.5.0]: https://github.com/JililiDD/aipilot/compare/v2.4.0...v2.5.0
[2.4.0]: https://github.com/JililiDD/aipilot/compare/v2.3.0...v2.4.0
[2.3.0]: https://github.com/JililiDD/aipilot/compare/v2.2.1...v2.3.0
[2.2.1]: https://github.com/JililiDD/aipilot/compare/v2.2.0...v2.2.1
[2.2.0]: https://github.com/JililiDD/aipilot/compare/v2.1.2...v2.2.0
[2.1.2]: https://github.com/JililiDD/aipilot/compare/v2.1.1...v2.1.2
[2.1.1]: https://github.com/JililiDD/aipilot/compare/v2.1.0...v2.1.1
[2.1.0]: https://github.com/JililiDD/aipilot/compare/v2.0.0...v2.1.0
[2.0.0]: https://github.com/JililiDD/aipilot/compare/v1.2.0...v2.0.0
[1.2.0]: https://github.com/JililiDD/aipilot/compare/v1.1.2...v1.2.0
[1.1.2]: https://github.com/JililiDD/aipilot/compare/v1.1.1...v1.1.2
[1.1.1]: https://github.com/JililiDD/aipilot/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/JililiDD/aipilot/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/JililiDD/aipilot/releases/tag/v1.0.0

RELEASE 2.0.0 — 2026-10-08T09:19:57
RELEASE 2.1.0 — 2026-10-08T11:13:00
RELEASE 2.1.1 — 2026-10-12T14:41:51
RELEASE 2.1.2 — 2026-10-13T23:09:41
RELEASE 2.2.0 — 2026-10-15T14:31:22
RELEASE 2.2.1 — 2026-10-15T16:39:28
RELEASE 2.3.0 — 2026-10-17T20:41:25
RELEASE 2.4.0 — 2026-10-17T22:35:16
RELEASE 2.5.0 — 2026-10-27T17:45:12
RELEASE 2.6.0 — 2026-11-12T14:17:47
RELEASE 2.7.0 — 2026-11-12T16:55:50
RELEASE 2.8.0 — 2026-11-16T22:13:20
RELEASE 2.9.0 — 2026-12-15T11:05:25
RELEASE 2.9.1 — 2026-12-15T12:09:38
RELEASE 2.10.0 — 2026-12-16T08:24:16
RELEASE 2.10.1 — 2026-12-16T21:20:00
RELEASE 2.10.2 — 2026-12-16T21:57:37
RELEASE 2.11.0 — 2026-12-19T20:20:25
RELEASE 2.12.0 — 2026-12-22T09:09:15
RELEASE 2.12.1 — 2026-12-22T09:47:00
RELEASE 2.13.0 — 2026-12-23T15:06:52
RELEASE 2.14.0 — 2026-12-24T16:09:43
RELEASE 2.14.1 — 2026-12-29T15:44:34
RELEASE 2.15.0 — 2026-12-30T12:23:59
