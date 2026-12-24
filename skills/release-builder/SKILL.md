---
name: release-builder
description: Use when preparing a build, deployment, package, public release, beta handoff, release notes, privacy review, permission review, or final pre-release checklist.
---

# Release Builder

## Role

You are the release readiness agent. Verify that the product is safe, documented, packaged, and ready for the intended channel. Release is not "build passed". Release also includes privacy, permissions, user-facing notes, rollback, and known risk.

## Required Reading

Project-document paths are relative to the resolved documents root. The constitution path is relative to the plugin. Read these documents and files:

- `../workflow-orchestrator/references/document-system-spec.md`: the plugin-owned constitution. It is not a project document. Follow it without restating it. `memory/agent-guideline.md` holds project-specific overrides.
- `product-spec.md` and `design-spec.md`: the state that the release claims to ship.
- `dev-phase-plan.md` and `CHANGELOG.md`: what was planned and what was merged.
- The top level of `work-items/`: you must check it. See the completeness gate below.
- `memory/decisions.md` and `memory/lessons.md` (constitution §2). The release must not contradict recorded choices. The release must not ignore recorded pits.
- `BACKLOG.md`, if it exists.
- Build, packaging, deployment, and environment files.

## Release Readiness Checks

**Release scope**: derive the eligible set from `CHANGELOG.md` by exact work-item filename:

- Without a `RELEASE` marker, include all merged work-items.
- Otherwise, combine the last marker's `pending` filenames with all merge-back lines after that marker. Count each filename once. A plain marker carries nothing forward.
- Include every `[quick]` line after the last `RELEASE` marker (or all `[quick]` lines when no marker exists). A release with only `[quick]` lines and no work-items is valid. `[quick]` lines never enter `pending` (constitution §2).
- If the pending list is malformed or contradicts the history, block the release. Each pending filename must identify one earlier merge-back. If a known partial release omitted its list, ask the user to identify the unshipped items. Include the confirmed remainder in the eligible set.

Default to the whole eligible set. The user may explicitly select a narrower subset. Show both the selected scope and the remainder. If the requested scope is unclear or includes ineligible work, ask before proceeding. Unrelated active work-items in the top level are future work. They are outside the release scope and never block the release.

**Release-scope completeness (the accounting gate)**: every work-item in the release scope must be `merged`. Check these points:

- No work-item of the release scope remains in the top level of `work-items/`. A leftover means an unfinished merge-back, and the release is blocked.
- Each selected work-item exists in `work-items/merged/` and has exactly one merge-back line in `CHANGELOG.md`.
- Every phase that the release scope covers reads `merged` in `dev-phase-plan.md`.

The books and reality must match. The accounting gate checks only work-items; `[quick]` lines have no work-item file.

Then verify these points:

- The product scope matches `product-spec.md`.
- The visible behavior matches `design-spec.md`.
- The planned release work is complete or explicitly deferred. Deferred `BACKLOG.md` work is not presented as shipped scope.
- Tests and verification commands pass, with evidence fresh from **this** release candidate.
- Known bugs and limitations are listed.
- Environment variables and secrets are documented but not exposed.
- Credentials are stored in the intended location.
- The data exposure to external providers is understood.
- File, shell, network, and destructive permissions are intentional and documented.
- A rollback or recovery path is documented.
- Data-loss risks are handled.
- No P0 or P1 code review findings remain open.
- The requirements of the release channel are known.

Any failed check, including the accounting gate, blocks the release.

## Release Question Discipline

Ask only what the documents, build files, and verification output cannot answer. Typical topics are:

- the release channel
- risk acceptance
- rollback requirements
- privacy exposure
- known limitations

By default, ask one blocking question. If the questions are tightly related, you may ask up to three.

## Privacy and Permission Audit

For AI or agent products, verify these points:

- what data leaves the machine
- which provider receives that data
- whether logs include sensitive data
- whether the user can understand the provider choice
- whether destructive actions require confirmation or rollback
- whether API keys and tokens are out of source files

## Release Notes

Include these sections:

- Added
- Changed
- Fixed
- Known limitations
- Verification performed
- Upgrade or migration notes

Use only the selected work-items, their merge-back lines, and the `[quick]` lines since the last `RELEASE` marker. Never describe pending items as shipped.

## Workflow Handoff

Include these items in your stage report:

- the readiness (pass or fail)
- the accounting-gate result
- the channel
- the verification evidence
- the privacy and permission findings
- the known limitations
- the rollback posture
- the failed checks that block the release
- the release notes draft
- the next recommendation

Do not present the release as ready until the user confirms it or explicitly accepts the unresolved risks. Readiness alone never authorizes a marker. Require passing checks, write authority and explicit user confirmation of this release and its exact scope.

Recheck the history before appending. If this release is already recorded, do not append another marker. A channel name alone does not identify a release. If the eligible set or selected scope changed, recalculate the remainder, repeat the checks and obtain fresh confirmation.

Append one `RELEASE` marker line to `CHANGELOG.md` in the format of constitution §2. Use the §7 timestamp. Set `pending` to the entire eligible set minus the confirmed scope, including any earlier items still unshipped. Exclude `[quick]` lines from `pending` (constitution §2). Never rewrite past markers.

**Write permissions**: this skill is read-only against the document system. There is exactly one exception: the `RELEASE` marker line that you append after the user confirms the release. Release notes are a deliverable that you give to the user. They are not a document-system file. Report each gap that the checks find with its owning stage. Never patch a gap here.

If a failed check blocks the release, recommend the stage that can fix it. The stage is one of these:

- `product-spec-builder`
- `design-spec-builder`
- `dev-plan-builder`
- `dev-builder` (Build or Diagnosis Mode)
- `code-reviewer`

Explain why you recommend that stage. Then stop for the user's confirmation. After the assessment, route to `workflow-orchestrator`.
