<p align="center">
  <img src="assets/logo.png" alt="AIPilot logo" width="180">
</p>

<h1 align="center">AIPilot</h1>

<p align="center">
  A document-driven, stage-gated product development workflow for coding agents.
</p>

<p align="center">
  <img alt="Release 2.15.0" src="https://img.shields.io/badge/release-2.15.0-12B5EA">
  <img alt="MIT license" src="https://img.shields.io/badge/license-MIT-0B1537">
  <img alt="Claude Code, Codex, and Pi" src="https://img.shields.io/badge/agents-Claude%20Code%20%7C%20Codex%20%7C%20Pi-F7B32B">
</p>

<p align="center">
  English | <a href="documents/README_zh-CN.md">中文</a> | <a href="documents/README_ja-JP.md">日本語</a> | <a href="documents/README_es-ES.md">Español</a>
</p>

AIPilot is a suite of specialized workflow skills for AI coding agents that automates and structures daily software development. It turns product work into an inspectable, stage-gated process: defining requirements, making design decisions, creating executable plans, implementing changes, reviewing results, and merging approved updates back into project documentation. Starting from a single entry point, AIPilot automatically inspects project state and routes work to the right skill.

Paired with [ezreview](https://github.com/JililiDD/ezreview), AIPilot renders Markdown documents as interactive HTML pages for in-browser review. You can annotate specific headings, paragraphs, and interface elements directly in your browser; AIPilot applies your feedback to the Markdown source, reloads the HTML preview, and continues the review until approval or rejection of this version. Rejection stops the workflow and prompts you for the next instruction.

## Install AIPilot

### Claude Code

```bash
claude plugin marketplace add JililiDD/aipilot
claude plugin install aipilot@aipilot
```

### Codex

```bash
codex plugin marketplace add JililiDD/aipilot
codex plugin add aipilot@aipilot
```

### Pi (1.10+)

```bash
pi install git:github.com/JililiDD/aipilot@v2.15.0
```

To try a local checkout without installing it, run `pi -e /absolute/path/to/aipilot` in your project. Restart Pi or run `/reload` after installation.

## Choose agents and models (optional)

**Pi is not required.** In Manual mode, use the host's own model picker, such as `/model` in Claude Code. AIPilot keeps your model assignments but does not use them for routing. Simple uses one main model for the workflow, or the current host if none is set. Advanced lets you override the main model per stage. All three modes keep independent reviews and the same approval gates.

| Command | Effect |
|---|---|
| `/aipilot-config` | Choose a routing mode, its scope and any model assignments. |
| `/aipilot-config manual` | Turn off automatic model routing without deleting saved assignments. |
| `/aipilot-config simple` | Use one main agent without deleting any overrides. |
| `/aipilot-config advanced` | Restore per-stage choices, including reviewer and arbiter. |
| `/aipilot-config status` | Show effective settings without changing them. |

**Claude Code:** type `/aipilot-config`. With the Claude Code mod enabled, the form opens directly, without a model turn. **Codex:** use `$aipilot-config` instead, including for shortcuts. Check the project path shown in the form. The last page sets the thinking level of every model that the chosen scope keeps or newly sets, starting from the saved level. Cancel before the final confirmation to keep your settings.

The host starts the bundled `aipilot` MCP server locally over standard input and output. No browser, network port or separate terminal is needed. The server and router need Node.js 18+ on `PATH`; use a supported LTS version. Opening the form and showing the result can use model quota. The server handles the choices, validation and saving without asking a model between pages. After the first use, the form shows the last known models at once and refreshes them in the background. Saving checks new choices against the refreshed list.

Outside Pi, available models come from signed-in CLI catalogs, not a fixed list. Claude Code, Codex and Antigravity (`agy`) use their own credentials. Catalogs can be stale and do not guarantee quota. Hosts without the form tool, such as Antigravity, use choices presented by the workflow orchestrator.

**Context when switching models:**

- With the Claude Code mod enabled, the orchestrator declares the main stage. The next model request uses that stage's Claude model in the same session. This lasts until the next declaration or the end of the turn. On continuation the orchestrator declares the stage again. Claude Code may retain the turn's original effort level.
- In Codex, the `stage` tool keeps the thread when the active model and any requested effort match. Otherwise it forks the thread, so the stage sees the whole conversation and returns a report and file changes. Codex's own `/model` also switches in place, with full context.
- **Experimental, off by default:** in the Codex terminal UI, turn on **Codex TUI model switch** in `$aipilot-config` to switch in the same thread instead of forking. The current turn ends with an `AIPilot →` line. AIPilot then starts one turn on the stage model and restores your default model and effort for later turns. If the turn is interrupted, you send or queue another message, or settings change, AIPilot cancels the switch. It does not retry. This uses Codex's experimental shared app-server interface. The first call asks you to allow the tool.
- Claude Code without the mod uses a fork for same-provider switches.
- A fork inherits prior conversation, but only its report and file changes return to the parent. The experimental `codex-session` interface switches models between turns in a separate controller-owned thread, not your open terminal session.
- Another provider or a missing session ID gets only a scoped handoff. Reviews and arbitration always start fresh.
- In Claude Code and Codex, `judge` requests the configured model and effort and waits up to 30 minutes. The host returns the report to the builder for fixes, verification and another review without a separate review prompt. Host permissions and shorter host timeouts still apply. Without a configured model, the host uses a fresh judge.

The CLI may access project files under its own permissions. Project settings override global settings and stay under `~/.aipilot/`, outside the checkout. See [configuration and handoffs](skills/workflow-orchestrator/references/agent-routing.md).

**In Pi:** the native picker uses Pi's available models, with scoped models first. Choose **Save and use** to activate the selection. In Manual mode, use Pi's `/model` to leave `aipilot/auto` if it is still selected. Advanced mode selects `aipilot/auto` and switches models after each `aipilot_stage` call in one session. With `pi-subagents`, tagged judge calls use fresh context. Each provider may receive session history, code and tool results. Review project overrides first.

Pi keeps its own settings in `~/.pi/agent/aipilot.json` and trusted projects' `.pi/aipilot.json`. Run `/reload` after manual edits. Across Claude Code, Codex, and Pi, mode shortcuts target the project by default; append `--global` (for example, `/aipilot-config manual --global`) to switch the global mode.

## Use one entry point

You don't need to pick a skill manually. The `workflow-orchestrator` reads the current project state, recovers interrupted bookkeeping, and automatically routes work to the right skill for each stage.

Start or resume work using a slash command or natural language prompt:

```text
/aipilot Build a TODO list app
```
*or*
```text
/aipilot quick Align the settings title left
```
*or*
```text
Use AIPilot to build a TODO list app.
```

In **Codex**, pick AIPilot from the plugin list or start with `Aipilot: Workflow Orchestrator` (or describe the change in natural language; Codex does not use `/aipilot` slash commands).

AIPilot routes every new request into one of three lanes:

| Lane | When | Stages | Code review | Record |
| --- | --- | --- | --- | --- |
| **Quick** | Trivial, bounded changes that pass every check in [`quick-lane.md`](skills/workflow-orchestrator/references/quick-lane.md) | change → verify | none | one `[quick]` line in `docs/aipilot/CHANGELOG.md` |
| **Standard** | Any other bounded change | requirement → (design) → plan → build ⇄ review → merge-back | yes | one work-item |
| **Project** | A new product, or a verification dependency | roadmap, then Standard for each phase | yes | a roadmap and one work-item per phase |

**Quick fits** isolated changes to display copy, alignment, spacing, local styling, comments, typos, or an obvious local bug. It **never** covers business logic, shared components or global tokens, new pages, or spec contract changes. A multi-use copy constant is allowed only when the request explicitly asks to change every usage. `/aipilot quick <request>` (or asking for a quick change in Codex) requests the quick lane without waiving any check: if a check fails on an explicit quick request, AIPilot names the failed check, changes no files, and asks whether to switch to Standard (recommended) or narrow the scope. On an auto-detected request, a failed check falls straight back to Standard. If an unexpected verification check fails, AIPilot undoes its own edits individually and reruns the check. If it passes without the edits, AIPilot keeps them undone and switches to Standard; if it still fails, AIPilot restores its edits and reports the pre-existing failure.

For UI changes in Standard or Project, AIPilot runs `design-spec-builder` only when the change alters `design-spec.md`, touches an uncovered screen, or has `[design]` deferred choices. Otherwise, `dev-plan-builder` writes a reference-only Design section citing existing `D-n` criteria.

```mermaid
flowchart LR
    Entry["/aipilot"] --> Orchestrator["workflow-orchestrator"]
    Orchestrator --> Requirement["product-spec-builder"]
    Requirement --> Design["design-spec-builder"]
    Design --> Plan["dev-plan-builder"]
    Plan --> Build["dev-builder"]
    Build --> Review["code-reviewer"]
    Review --> Merge["merge back"]
    Review -->|Findings| Build
```

- **Smart stage routing:** Non-UI tasks (such as backend or CLI work) automatically skip `design-spec-builder`. `release-builder` runs only on request (such as before packaging, deployment, or a release); it includes `[quick]` entries since the last release in release notes and supports quick-only releases.
- **Human-in-the-loop gates:** By default, AIPilot pauses at stage boundaries so you can review each document before the next stage starts.

## Choose how often AIPilot stops

For a Standard or Project change to an existing project (not Quick), AIPilot asks once up front in a single intake batch for the execution mode, reporting granularity (not applicable under (c)), commit policy (skipped without Git), and test tiers (skipped when already recorded). The execution mode holds for the current session.

| Mode | What happens |
| --- | --- |
| **(a) Stop after each stage** (recommended) | AIPilot stops after the requirement, the design (when needed), and the plan, so you can review and confirm each one. If the plan adds a new page, it still asks once whether to keep the visual confirmation stop. |
| **(b) Stop once, after the plan** | AIPilot asks for your confirmation only once, after the plan. |
| **(c) Goal mode** | AIPilot runs to the end without questions. It records each unknown as an assumption, and its final report lists every assumption, inferred design, and bug found in passing. |

New products keep the existing default of (a) without an upfront intake batch. When resuming an existing work-item in a new session, AIPilot still confirms reporting granularity before building. In every mode, AIPilot fixes code review findings and reviews again without stopping to ask. Goal mode still stops for a blocker that only you can resolve, such as a destructive action or a defect it cannot reproduce. To run several roadmap phases in one go, ask AIPilot to do all remaining phases: it offers goal mode and starts only after you confirm.

The intake batch includes how to commit (never remembered across changes, and skipped in projects without Git):

- `manual` (recommended): AIPilot never commits; you check and commit the working tree.
- `branch`: AIPilot commits on an `aipilot/<work-item>` branch, including the final document updates, and you do the git merge.
- `auto`: AIPilot commits on the current branch after each passing code review.

Quick changes skip this intake batch and never commit by default. They commit only when the current request explicitly asks for a commit (for example, `/aipilot quick Align the settings title left, and commit`), and the commit holds only the edits of that quick change, never your earlier uncommitted work.

## Review documents in HTML with ezreview (optional)

AIPilot pairs with [ezreview](https://github.com/JililiDD/ezreview) to provide an interactive browser-based review loop for product specs, design specs, plans, and UI prototypes.

1. **Zero-token rendering:** AIPilot converts Markdown to temporary HTML with [marked](https://github.com/markedjs/marked) without consuming API tokens. Bundled [Mermaid](https://github.com/mermaid-js/mermaid) uses its local ELK layout for flowcharts, with Dagre as a render-failure fallback. Mermaid remains the diagram source. Each rendered diagram offers full-screen viewing, fit-to-width, fit-all, and zoom controls; exit full screen to add an `ezreview` annotation.
2. **In-browser annotation:** `ezreview` opens the page with annotation tools, letting you attach comments to specific headings, paragraphs, or interface elements.
3. **Automated updates:** AIPilot applies your feedback directly to the Markdown source, replies to annotations, and reloads the HTML preview for another pass.
4. **Decision & cleanup:** Approve ends the review successfully. Disapprove rejects only the current preview: AIPilot stops, preserves the Markdown or original visual deliverable, and asks what you want next. It never advances the workflow or rolls back source files on rejection. ezreview deletes the temporary reviewed HTML and its feedback history.

## Know what each skill does

The workflow orchestrator automatically selects these skills based on project state, but you can also invoke any skill directly when needed.

| Skill | Responsibility |
| --- | --- |
| [`workflow-orchestrator`](skills/workflow-orchestrator/SKILL.md) | Orchestrates workflow stages, tracks project state, manages confirmation gates, and merges approved work |
| [`product-spec-builder`](skills/product-spec-builder/SKILL.md) | Clarifies requirements, scope, behavior, data boundaries, and acceptance criteria through structured interviews |
| [`design-spec-builder`](skills/design-spec-builder/SKILL.md) | Translates visual direction into concrete layout, typography, component interaction, and design decisions |
| [`dev-plan-builder`](skills/dev-plan-builder/SKILL.md) | Builds executable phase roadmaps with ordered tasks, reuse strategies, and verification test plans |
| [`dev-builder`](skills/dev-builder/SKILL.md) | Implements approved plans, collects execution evidence, and diagnoses root causes on test/build failures |
| [`code-reviewer`](skills/code-reviewer/SKILL.md) | Conducts fresh-context code reviews against product specs, design guidelines, implementation plans, and tests |
| [`release-builder`](skills/release-builder/SKILL.md) | Verifies packaging, permissions, privacy compliance, release notes (including `[quick]` entries and quick-only releases), and deployment readiness |
| [`note-keeper`](skills/note-keeper/SKILL.md) | Records architectural decisions, discovered pitfalls, and project guidelines into persistent memory |

Two companion command skills, [`aipilot-config`](skills/aipilot-config/SKILL.md) and [`aipilot-habits`](skills/aipilot-habits/SKILL.md), handle model routing settings and personal habit learning.

## Keep project memory between conversations

AIPilot stores durable context in project documents. The workflow orchestrator reads the active memory files when a later session starts. They hold only what still applies and what no spec states.

### `memory/decisions.md` records choices that shape future work

Use `memory/decisions.md` for technical or architectural choices that constrain future implementation and are not already clear in the product or design specs. Examples include a service boundary, persistence strategy, authentication model, transaction boundary, or a decision that changes the product's long-term design direction.

When the project replaces a decision, the old entry moves to the archive, and the new one takes its place.

### `memory/lessons.md` records constraints and pitfalls

Use `memory/lessons.md` for facts discovered through implementation, diagnosis, or integration work. Examples include a third-party API limitation, an undocumented SDK behavior, a build-system trap, a platform permission requirement, or a repository convention that future work must respect.

Lessons prevent later sessions from rediscovering the same failure through another round of debugging.

### `memory/agent-guideline.md` records workflow improvements

Use `memory/agent-guideline.md` for project-specific instructions about how AIPilot should plan, question, stop, review, or report work. These rules change the workflow for this project without changing AIPilot for every repository.

If the workflow has a defect, tell AIPilot what should change and make the intent durable. For example:

```text
For this project, always show API contract changes before writing the implementation plan. Remember this as a workflow rule.
```

### `memory/archive.md` keeps the entries that no longer apply

An entry leaves the three files above when a new one replaces it, or when merge-back finds that the specs now state it. Its original text moves to `memory/archive.md` with the date and the reason. If only a part still applies, that part stays active. AIPilot does not read the archive as guidance. It opens the archive only to trace a decision, or before it tries a rejected approach again.

AIPilot asks you when two entries contradict each other and it is unclear which one holds. It also asks once before it archives an older entry that only looks like a repeat of the specs.

## Let AIPilot learn your habits (optional)

AIPilot can learn how you like to work from the messages that you type in Pi, Claude Code and Codex. The three hosts share the same habits. Manual mode is the default: AIPilot does not read your messages until you start learning.

- **What it learns:** how products should look and behave, how the agent should work with you, and how code should be written.
- **Manual mode (default):** saved habits apply, but AIPilot learns only when you start it.
- **Automatic mode:** in Claude Code, AIPilot learns when a session ends, from any number of new messages. In all three hosts, it also checks when a session starts, and learns from at least 10 new messages. Pi repeats this check every 10 prompts. You can change the number.
- **First run:** unless you give a number, it reads the saved sessions of all projects in all three hosts.
- **How it learns:** a model reads your new messages, and up to 100 earlier ones to notice repeated requests. A second, short question removes rules that fit only one product. Then AIPilot shows what it learned, updated or deleted. In Pi and in automatic mode, this runs in the background. If you replace or close the Pi session before it finishes, the next run continues. In Claude Code and Codex, **Learn now** reports after at most 45 seconds and finishes a longer run in the background.
- **Which model learns:** your main AIPilot model. In Claude Code and Codex, AIPilot uses the default model of that host when your main model runs elsewhere, is not set, or the mode is Manual.
- **How it forgets:** when you reverse a preference, AIPilot updates or deletes the habit. You can restore a deleted habit while it is on the list of deleted habits.
- **Where it applies:** in every new session, with or without the AIPilot workflow, and in AIPilot reviews. Your current request and the project's rules come first. A habit never authorizes an action or weakens a safeguard.

Open `/aipilot-habits` in Pi or Claude Code, or `$aipilot-habits` in Codex. The command has no options. Its menu holds every action:

| Menu | Action |
|---|---|
| View all habits and reasons | Show every habit with the reason why AIPilot learned it, by category. |
| Delete a habit | Pick a habit, read its reason and confirm. |
| Restore a deleted habit | Pick a deleted habit and confirm. |
| Learn now | Learn from new messages, the last 50, 100 or 300, all messages, or another number. |
| Settings | Change the mode and the limits below. |

| Setting | Default | Choices |
|---|---|---|
| Mode | Manual | Automatic, Manual, Off |
| New messages before automatic learning | 10 | 10, 20, 30, 50 |
| Most habits in use | 30 | 30, 50, 100 |
| Most deleted habits to keep | 50 | 20, 50, 100 |

- **Off** stops learning and applying habits. Saved habits remain. AIPilot never learns from messages that you send while habits are off.
- When the list is full and a new habit finds no room, AIPilot tells you. Delete a habit or raise the limit.
- A longer list adds text to every session, and an agent follows a short list more reliably.
- With the Claude Code mod enabled, the menu opens directly, without a model turn. Without forms, as in print mode, the command shows the habits only.

**Codex:** plugin hooks run only after you trust them. Open `/hooks` and trust the AIPilot `SessionStart` hook. Codex can ask again after an update.

Claude Code and Codex need Node.js 18+ on `PATH`. Habits stay in `~/.aipilot/habits.json`, outside your projects. See the [privacy policy](PRIVACY.md) for the data that the model receives.

## Choose where AIPilot stores project documents

The first AIPilot run initializes the project and asks where its documents should live. Accept `docs/aipilot/` to keep them inside the project, or provide any custom directory.

A custom directory can live inside or outside the repository. For an external documents root, AIPilot can create a project-named subfolder so several projects can share one parent directory. External documents don't travel with Git branches or repository clones, so choose that option only when separate storage is intentional.

AIPilot writes the resolved location into the project-root `AGENTS.md` under an `## AIPilot` heading. Later sessions read that pointer before opening project state. The default layout is:

```text
docs/aipilot/
├── product-spec.md
├── design-spec.md
├── architecture.md       # appears with the first architecture views
├── dev-phase-plan.md
├── CHANGELOG.md          # merge-back lines, [quick] lines, and release markers
├── BACKLOG.md            # optional deferred ideas, created on confirmation
├── memory/               # appears when the first memory is recorded
│   ├── decisions.md
│   ├── lessons.md
│   ├── agent-guideline.md
│   └── archive.md        # appears when the first entry is retired
├── design-assets/
└── work-items/
    ├── 2026-07-02-1432-cancel-running-jobs.md   # one file per active work-item
    └── merged/
```

Master specs describe the approved product state. An active work item owns the pending Requirement, Design, Plan, and Execution Record until review finishes. Merge-back keeps master specs current instead of growing them—rewriting changed criteria in place and removing obsolete behavior—while recording history in `CHANGELOG.md` and moving the completed work item into `work-items/merged/`. If all tasks of another work item are complete but it is not merged, AIPilot reminds you to finish its merge-back or abandon it.

Cold start creates `work-items/`, `work-items/merged/`, and `design-assets/`. The `memory/` directory remains lazy: the Skill that captures the first memory creates it together with the corresponding Markdown file and required headings.

## Third-party software

AIPilot vendors three open-source components for offline document review:

- [ezreview](https://github.com/JililiDD/ezreview) `1.0.1` opens reviewable HTML, returns element-anchored annotations, and supports Disapprove
- [marked](https://github.com/markedjs/marked) `18.0.6` renders Markdown without a runtime download
- [mermaid](https://github.com/mermaid-js/mermaid) `12.2.0` draws diagrams with bundled ELK layout; `elkjs` carries its separate EPL-2.0 license

See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) for source and license details.
