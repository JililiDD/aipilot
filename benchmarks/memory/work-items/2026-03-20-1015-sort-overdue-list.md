---
created: 2026-03-20 10:15
scope: Existing Change
status: active
---

## Quick Overview

> **Summary:** The overdue list groups the loans by member, so a volunteer calls each member only once.

## Requirement

Version 1, 2026-03-20. Each later version states what changed and why.

### Existing Context

In one week, volunteer Ines called the same member four times, once for each overdue loan.

### Scope

#### In scope

- The overdue list on the volunteer desk.

#### Out of scope

- The due dates.

### Acceptance Criteria

- **AC-6 (Overdue):** While a loan is overdue, the system shall list it on the volunteer desk under its member, with the oldest due date first.

### Impact on Product-Spec

- `Rewrite AC-6 in Loans: the list is sorted by due date → the list is grouped by member, with the oldest due date first`

## Plan

Execution granularity: whole work-item
Commit policy: manual

### User Story 1: One call for each member   (AC: AC-6)

- [x] Task 1.1: Group the overdue query by member. — Verify: `npm test -- desk`
- [x] Task 1.2: Show the member name once above the loans. — Verify: `npm test -- desk-page`

Done when: AC-6 passes in the desk tests.

### Exit Criteria

- The story is Done, and `npm test` passes in a fresh run.

## Execution Record

Start: `c41e9a0`. Commit policy: manual.

### User Story 1 — 2026-03-23

- **Changes:** The overdue query and the desk page group the loans by member.
- **Evidence:** `npm test -- desk` reported `17 passing`.
- **Review:** Fresh `code-reviewer` run on User Story 1 against `c41e9a0`. Verdict: pass. No open findings.
