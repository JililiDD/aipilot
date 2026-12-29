# Quick Lane

This file is the single authority for the quick lane. Quick skips Gate 1, work-items, planning, and independent code review. It never skips verification or the `CHANGELOG.md` entry.

## Reading Scope

**Plugin rules**: read only these plugin files or sections:

- this file;
- `engineering-rules.md`, only its `Code naming`, `Code text`, and `Code layout` sections;
- in the constitution (`document-system-spec.md`), search only these rules, and never read the whole file:
  - §2 Quick-change line;
  - §6 Version line;
  - §7 Write authority, Document root resolution, UI requests, and Timestamps;
- outside Pi when `~/.aipilot/` exists, read only the `## Stage handoff` section of `agent-routing.md`;
- `cold-start.md`, only when no pointer and no `docs/aipilot/` exist;
- one exception to the constitution limit above: read the whole constitution when check 8 alone fails and you finish the merge-back.

**Project files**: read only what the checks below need:

- `decisions.md`, `lessons.md`, and `agent-guideline.md` in `memory/`, when present;
- the target file, its direct callers, and related tests;
- search active `work-items/`, `product-spec.md`, `design-spec.md`, and `CHANGELOG.md` for relevant lines instead of reading them in full.

Check write authority first. In a read-only request or environment, write nothing and follow Start step 2 of `SKILL.md`.

Resolve the documents root. If absent, run `cold-start.md` first, then return.

## Admission Checks

The quick lane requires **every** check below to pass:

1. **Write authority and clear target**: you have write authority, and the request states the exact change to make.
2. **Trivial surface**: the change covers only display copy, alignment, spacing, local styling, comments, or typos. For a bug, the cause is obvious on sight.
3. **No risky boundary**: it touches no business logic, data, interfaces, permissions, security, dependencies, build files, or CI.
4. **No shared surface**: it touches no shared components, global tokens, or multi-use copy constants. Never override a shared component's style or behavior locally at a call site. One exception applies: if the request explicitly asks to change every usage of a multi-use copy constant, change that constant. Shared components and global tokens have no exception.
5. **No spec contract change**: it adds no new page, adds or removes no `AC-n` or `D-n`, and contradicts no entry in `memory/decisions.md`.
6. **UI and accessibility**: it breaks no UI convention (constitution §7 UI requests) and stays at or above WCAG 2.2 AA.
7. **No work-item overlap**:
   - no active work-item in `work-items/` names the target file;
   - when any active work-item exists, the target file has no uncommitted changes.
8. **Clean merge-back state**: no interrupted merge-back waits for repair. No top-level work-item has `status: merged` or a passing final review with a Completion entry.

When a check fails:

- **Only check 8 fails**: finish the merge-back by Start steps 1–5 of `SKILL.md`. If the merge-back stops, stop. Otherwise, run every check again.
- **Another check fails on an auto-detected request**: switch to the standard lane without asking.
- **Another check fails on an explicit `/aipilot quick` request**: name each failed check and change no files. Ask whether to use the standard lane (recommended) or narrow the scope.

## Execution

If a stage tool (`aipilot_stage`, `mcp__aipilot__stage`, Codex `stage`) exists, declare `dev-builder` once before editing. Follow Stage handoff where Reading Scope lists it. Never run a judge tool here.

1. **Inspect and re-check**: read the target, direct callers, and related tests. Re-check all eight checks; if one fails, stop before editing and follow "When a check fails".
2. **Edit minimally**: change only needed lines and keep existing user edits. Follow `engineering-rules.md` Code naming, Code text, and Code layout on changed lines. Self-review the diff.
3. **Verify**: run checks for the affected scope. Update tests only when they hardcode the replaced copy literal; alter no other test.
4. **Rollback on failure**: if a check fails and step 3 does not cover the failure, undo each of your edits individually. Then run the check again:
   - If it passes now, your edits caused the failure. Keep them undone, and switch to Standard.
   - If it still fails, the failure is pre-existing. Redo your edits, report the failure, and say that this check cannot verify the change.

   Never run `git checkout` or `git restore` on a whole file, which destroys user changes.
5. **Update spec literals**: if `product-spec.md` or `design-spec.md` hardcodes the old copy or value, rewrite it in place. Do not change its version line yet.
6. **Record, then set versions**: append one `[quick]` line to `CHANGELOG.md` in the format of constitution §2 Quick-change line, with a §7 timestamp. In that line, name each updated spec and its next version number (§6 Version line). Only then, set each updated spec's version line to that number and date.
7. **Report**: state changed files, verification command and decisive output, that no independent code review ran, and visual checks needed. List other language files still holding the old copy.

**Commits**: do not commit by default; commit only if this request explicitly asks. The commit holds only your own edits, even when a file also holds earlier changes. Exclude earlier user edits or staged changes. If you cannot separate the two, do not commit, and report why.

**Routed CLI**: if unable to write an external documents root, skip steps 5–6. Report the exact spec update, version, and `[quick]` line for the outer host to apply in order.
