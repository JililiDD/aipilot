---
created: 2026-03-09 13:30
scope: Existing Change
status: active
---

## Quick Overview

> **Summary:** A member can have 2 open loans instead of 3, so that popular varieties stay on the shelf.

| Before | After |
|---|---|
| The desk refuses a pickup at 3 open loans. | The desk refuses a pickup at 2 open loans. |

## Requirement

Version 1, 2026-03-09. Each later version states what changed and why.

### Existing Context

Three varieties had no free packet in February. Each of them was on loan to members with 3 open loans.

### Scope

#### In scope

- The number of open loans that a member can have.

#### Out of scope

- The loan period.
- The rule for failed harvests.

### Acceptance Criteria

- **AC-5 (Loan Limit):** If a member already has 2 open loans, then the system shall refuse another pickup and name the loan with the earliest due date.

### Impact on Product-Spec

- `Rewrite AC-5 in Loans: refuses a pickup at 3 open loans → refuses a pickup at 2 open loans`

## Plan

Execution granularity: whole work-item
Commit policy: manual

### User Story 1: Smaller loan limit   (AC: AC-5)

- [x] Task 1.1: Set the limit to 2 in the loan module. — Verify: `npm test -- loans`

Done when: AC-5 passes in the desk tests.

### Exit Criteria

- The story is Done, and `npm test` passes in a fresh run.

## Execution Record

Start: `7d5e1ab`. Commit policy: manual.

### User Story 1 — 2026-03-13

- **Changes:** The limit in the loan module is 2.
- **Evidence:** `npm test` reported `74 passing`.

### Final code review — 2026-03-13

- **Review:** Fresh `code-reviewer` run on the whole work-item against `7d5e1ab`. Verdict: pass. No open findings.

### Completion — 2026-03-13

- **Exit Criteria evidence:** `npm test` reported `74 passing` on the reviewed code.
- **Required setup:** None.
- **QA checklist:** Try a third pickup at the desk.
- **Remaining Risks:** None known.
