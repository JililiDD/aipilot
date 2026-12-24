# Quick Lane

This file is the single authority for the quick lane. Quick skips Gate 1, work-items, planning, and independent code review. It never skips verification or the `CHANGELOG.md` entry.

## Reading Scope

**Plugin rules**: read only these plugin files or sections:

- this file and `engineering-rules.md`;
- in the constitution (`document-system-spec.md`), search only these rules, and never read the whole file:
  - §2 Quick-change line;
  - §6 Version line;
  - §7 Write authority, Document root resolution, UI requests, and Timestamps;
- outside Pi when `~/.aipilot/` exists, read only the `## Stage handoff` section of `agent-routing.md`;
- `cold-start.md`, only when no pointer and no `docs/aipilot/` exist.

**Project files**: read only what the checks below need:

- `decisions.md`, `lessons.md`, and `agent-guideline.md` in `memory/`, when present;
- the target file, its direct callers, and related tests;
- search active `work-items/`, `product-spec.md`, `design-spec.md`, and `CHANGELOG.md` for relevant lines instead of reading them in full.

Check write authority first. In a read-only request or environment, write nothing and follow Start step 2 of `SKILL.md`.

Resolve the documents root. If there is none, run `cold-start.md` first, then return here.

## Admission Checks

The quick lane requires **every** check below to pass:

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

- **Auto-detected request**: switch to the standard lane without asking.
- **Explicit `/aipilot quick` request**: name each failed check and change no files. Ask whether to use the standard lane (recommended) or narrow the scope.

## Execution

If the host offers a stage tool (`aipilot_stage`, `mcp__aipilot__stage`, or Codex `stage`), declare `dev-builder` once before editing. Follow Stage handoff where the Reading Scope lists it. Never run a judge tool on the quick lane.

1. **Inspect and re-check**: read the target file, its direct callers, and related tests. Re-check all eight admission checks. If one fails, stop before editing and follow "When any check fails".
2. **Edit minimally**: change only the necessary lines and preserve existing user changes. Follow `engineering-rules.md` Code naming, Code text, and Code layout on changed lines. Self-review the diff.
3. **Verify**: run checks for the affected scope. You may update tests that hardcode the replaced copy literal. Do not alter any other test.
4. **Rollback on unexpected failure**: if a check fails unexpectedly, undo each of your own edits individually and switch to the standard lane. Never run `git checkout` or `git restore` on a whole file, because that destroys user changes.
5. **Update literal spec text**: if `product-spec.md` or `design-spec.md` hardcodes the old copy or value, rewrite it in place. Do not change its version line yet.
6. **Record, then set versions**: append one `[quick]` line to `CHANGELOG.md` in the format of constitution §2 Quick-change line, with a §7 timestamp. In that line, name each updated spec and its next version number (§6 Version line). Only then, set each updated spec's version line to that number and date.
7. **Report**: state the changed files, the verification command and decisive output, that no independent code review ran, and what needs visual confirmation. Also list other language files that still hold the old copy.

**Commits**: do not commit by default. Commit only when the current request explicitly asks for a commit. The commit holds only your own edits, even when a file also holds earlier changes. Leave out everything the user changed or staged before. If you cannot separate the two, do not commit, and report why.

**Routed CLI**: if it cannot write to an external documents root, skip steps 5–6. Report the exact spec update, version number, and `[quick]` line. The outer host inspects the report and applies them in the same order.
