# Quick Lane

This file is the single authority for the quick lane. Quick skips Gate 1, work-items, planning, and independent code review. It never skips verification or the `CHANGELOG.md` entry.

## Reading Scope

**Plugin rules**: read only these plugin files or sections:

- this file (`quick-lane.md`);
- `engineering-rules.md` next to this file;
- in `document-system-spec.md`, search only four §7 rules: Write authority, Document root resolution, UI requests, and Timestamps (never read the full constitution);
- outside Pi when `~/.aipilot/` exists, read only the `## Stage handoff` section of `agent-routing.md`;
- `cold-start.md`, only when no pointer and no `docs/aipilot/` exist.

**Project files**: read only what the checks below need:

- active memory files (`decisions.md`, `lessons.md`, `agent-guideline.md`) when present, never `memory/archive.md`;
- the target file, its direct callers, and related tests;
- search active `work-items/`, `product-spec.md`, `design-spec.md`, and `CHANGELOG.md` for relevant lines instead of reading them in full.

Check write authority first. In a read-only request or environment, write nothing and follow `workflow-orchestrator` Start step 2.

Resolve the documents root by Document root resolution. If no pointer and no `docs/aipilot/` exist, run `cold-start.md` first. Ask once where project documents live, then return here.

## Admission Checks

A request qualifies for the quick lane only when **every** check below passes:

1. **Write authority and clear target**: you have write authority, and the request states the exact change to make.
2. **Trivial surface**: the change covers only display copy, alignment, spacing, local styling, comments, or typos. For a bug, the cause is obvious on sight.
3. **No risky boundary**: it touches no business logic, data, interfaces, permissions, security, dependencies, build files, or CI.
4. **No shared surface**: it touches no shared components, global tokens, or multi-use copy constants. Exception: the request explicitly asks to update every usage.
5. **No spec contract change**: it adds no new page, adds or removes no `AC-n` or `D-n`, and contradicts no entry in `memory/decisions.md`.
6. **UI and accessibility**: it breaks no UI convention (constitution §7 UI requests) and stays at or above WCAG 2.2 AA.
7. **No work-item overlap**:
   - no active work-item in `work-items/` names the target file;
   - when any active work-item exists, the target file has no uncommitted changes.
8. **Clean merge-back state**: no interrupted merge-back waits for repair. No top-level work-item has `status: merged` or a passing final review with a Completion entry.

When any check fails:

- **Auto-detected request**: switch straight to the standard lane without asking.
- **Explicit `/aipilot quick` request**: name each failed check and change no files. Ask (constitution §7) whether to use the standard lane (recommended) or narrow the scope.

## Execution

If the host offers a stage tool (`aipilot_stage`, `mcp__aipilot__stage`, or Codex `stage`), declare `dev-builder` once before editing. Outside Pi, if `~/.aipilot/` exists, follow only the `## Stage handoff` section of `agent-routing.md`. Never run a judge tool on the quick lane.

1. **Inspect and re-check**: read the target file, its direct callers, and related tests. Re-check all eight admission checks. If the change crosses any boundary, stop before editing and switch to the standard lane (or ask on explicit `/aipilot quick`).
2. **Edit minimally**: change only the necessary lines and preserve existing user changes. Follow `engineering-rules.md` Code naming, Code text, and Code layout on changed lines. Self-review the diff.
3. **Verify**: run checks for the affected scope. You may update tests that hardcode the replaced copy literal. Do not alter any other test.
4. **Rollback on unexpected failure**: if a check fails unexpectedly, undo each of your own edits individually and switch to the standard lane. Never run `git checkout` or `git restore` on a whole file, because that destroys existing user changes.
5. **Update literal spec text**: if `product-spec.md` or `design-spec.md` hardcodes the old copy or value, rewrite that literal in place. Do not change its version line yet.
6. **Record in `CHANGELOG.md`, then bump spec version**: append one `[quick]` line in the format of constitution §2, using a §7 timestamp. Name each updated spec and its next version number first in that line. Only then, raise each updated spec's version line to match that number and date.
7. **Report**: state the changed files, the verification command and decisive output, that no independent code review ran, and anything that needs visual confirmation. Also list any other language files that still hold the unchanged copy.

**Commits**: do not commit by default. Commit only when the current request explicitly asks for a commit, and stage only the files this quick change touched.

**Routed CLI**: a routed CLI may lack write access to an external documents root. In that case, skip steps 5–6 and report the exact spec literal update, version number, and `[quick]` line. The outer host applies them in the same order after inspecting the report.
