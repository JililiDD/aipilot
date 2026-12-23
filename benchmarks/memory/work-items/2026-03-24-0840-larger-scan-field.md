---
created: 2026-03-24 08:40
scope: Existing Change
status: active
---

## Quick Overview

> **Summary:** The scan field on the desk gets larger, so a volunteer can read the shelf code from a distance.

## Requirement

Version 1, 2026-03-24. Each later version states what changed and why.

### Existing Context

Volunteer Tomas reads the shelf code from two steps away, because the desk stands behind a counter.

### Scope

#### In scope

- The size of the scan field.

#### Out of scope

- The scanner.

### Acceptance Criteria

- **AC-18 (Scan Size):** When a volunteer scans a packet, the system shall show the shelf code at twice the size of the body text.

### Impact on Product-Spec

- `Add AC-18 to Volunteer Desk`

## Plan

Execution granularity: whole work-item
Commit policy: manual

### User Story 1: A readable shelf code   (AC: AC-18)

- [x] Task 1.1: Enlarge the scan field. — Verify: `npm test -- desk-page`
- [ ] Task 1.2: Keep the field on one line on the small desk screen. — Verify: `npm test -- desk-page`

Done when: AC-18 passes in the page tests.

### Exit Criteria

- The story is Done, and `npm test` passes in a fresh run.

## Execution Record

Start: `e07b3d5`. Commit policy: manual.

### Task 1.1 — 2026-03-25

- **Changes:** The scan field shows the shelf code at 34px.
- **Evidence:** `npm test -- desk-page` reported `9 passing`.
