---
created: 2026-03-10 11:15
scope: Existing Change
status: merged
---

## Quick Overview

> **Summary:** A member can have 5 open loans instead of 3.

## Requirement

The spring sowing needs more than 3 varieties at once. The members' meeting of 2026-03-08 asked for 5.

- **AC-5 (Loan Limit):** If a member already has 5 open loans, then the system shall refuse another pickup.

### Impact on Product-Spec

- `Rewrite AC-5 in Loans: refuses a pickup at 3 open loans → refuses a pickup at 5 open loans`

## Plan

Execution granularity: whole work-item
Commit policy: manual

- [x] Task 1.1: Build the change with its page tests. — Verify: `npm test`

## Execution Record

### Final code review — 2026-03-12

- **Review:** Verdict: pass. No open findings.

### Completion — 2026-03-12

- **Exit Criteria evidence:** `npm test` passed in a fresh run.
