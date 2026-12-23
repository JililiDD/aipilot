---
created: 2026-04-13 14:20
scope: Existing Change
status: active
---

## Quick Overview

> **Summary:** Seed Shelf stops sending season reminders. The whole feature goes away.

| Before | After |
|---|---|
| Members get a reminder when a sowing month starts. | The library sends no reminders. |

## Requirement

Version 1, 2026-04-13. Each later version states what changed and why.

### Existing Context

Two of 230 members read the reminders last year. The library no longer has anyone who writes the texts.

### Scope

#### In scope

- Season reminders everywhere: the messages, the card and the switch on the member page, and the task of the night job.

#### Out of scope

- The sowing months on the variety page.
- The waiting-list offers.

### Proposed Behavior

1. Open the member page.
2. See the open loans and the waiting-list offers, and nothing about reminders.

### Acceptance Criteria

- **AC-9 (Member Page):** When a member opens the member page, the system shall show the open loans with their due dates and the waiting-list offers.

### Impact on Product-Spec

- Season Reminders: remove the feature and its criteria.
- Member Page: drop the reminder.

## Design

### Design Deltas

- The reminder card and the reminder switch go away.

### Design Acceptance Criteria

- **D-3 (Page Order):** The system shall show loans first, and then offers.

### Impact on Design-Spec

- Season Reminders: remove the section and its criteria.
- Member Page: drop the reminder group.

## Plan

Execution granularity: whole work-item
Commit policy: manual

### User Story 1: No more reminders   (AC: AC-9, D-3)

- [x] Task 1.1: Delete the reminder module, its texts, and its task in the night job. — Verify: `npm test`
- [x] Task 1.2: Remove the reminder card and the switch from the member page. — Verify: `npm test -- member-page`

Done when: AC-9 and D-3 pass in the page tests.

### Exit Criteria

- The story is Done, and `npm test` passes in a fresh run.

## Execution Record

Start: `a07d3e2`. Commit policy: manual.

### User Story 1 — 2026-04-14

- **Changes:** The reminder module, its texts, its night task, its card, and its switch are deleted.
- **Evidence:** `npm test` reported `81 passing`.

### Final code review — 2026-04-14

- **Review:** Fresh `code-reviewer` run on the whole work-item against `a07d3e2`. Verdict: pass. No open findings.

### Completion — 2026-04-14

- **Exit Criteria evidence:** `npm test` reported `81 passing` on the reviewed code.
- **Required setup:** None.
- **QA checklist:** Open the member page on the kiosk and on a phone.
- **Remaining Risks:** None known.
