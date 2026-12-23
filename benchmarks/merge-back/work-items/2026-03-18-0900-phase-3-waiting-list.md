---
created: 2026-03-18 09:00
scope: New Product
status: active
phase: 3
---

## Quick Overview

> **Summary:** Members join a waiting list, and the library holds a free packet for 48 hours instead of 24.

## Requirement

Version 1, 2026-03-18. Each later version states what changed and why.

### Existing Context

The product spec defines the waiting list. The library is closed on Sundays, so an offer of 24 hours can expire before the member can come.

### Scope

#### In scope

- Joining and leaving a waiting list, and the offers.

#### Out of scope

- Messages about an offer. Members see it on the member page.

### Acceptance Criteria

- **AC-10 (Join):** When no packet of a variety is free, the system shall let a member join its waiting list once.
- **AC-11 (Offer Time):** When a packet becomes free, the system shall hold it for the first member on the waiting list for 48 hours, and then offer it to the next member.
- **AC-12 (Leave):** When a member leaves a waiting list, the system shall keep the order of the other members.

### Impact on Product-Spec

- `Rewrite AC-11 in Waiting List: the system holds the packet for 24 hours → the system holds the packet for 48 hours`

## Design

### Design Deltas

- The offer card shows the hours that remain, not the hour at which the offer ends.

### Design Acceptance Criteria

- **D-7 (Offer Card):** While an offer is open, the system shall show the hours that remain on the offer card.

### Impact on Design-Spec

- `Rewrite D-7 in Waiting List: the card shows the hour at which the offer ends → the card shows the hours that remain`

## Plan

Execution granularity: whole work-item
Commit policy: manual

### User Story 1: A fair waiting list   (AC: AC-10, AC-11, AC-12, D-7)

- [x] Task 1.1: Build the waiting list and its offers. — Verify: `npm test -- waiting-list`
- [x] Task 1.2: Show the offer card on the member page. — Verify: `npm test -- member-page`

Done when: AC-10, AC-11, AC-12, and D-7 pass in the page tests.

### Exit Criteria

- The story is Done, and `npm test` passes in a fresh run.

## Execution Record

Start: `91c02fd`. Commit policy: manual.

### User Story 1 — 2026-04-01

- **Changes:** The waiting list, its offers, and the offer card are built.
- **Evidence:** `npm test` reported `88 passing`.

### Final code review — 2026-04-02

- **Review:** Fresh `code-reviewer` run on the whole work-item against `91c02fd`. Verdict: pass. No open findings.

### Completion — 2026-04-02

- **Exit Criteria evidence:** `npm test` reported `88 passing` on the reviewed code.
- **Required setup:** None.
- **QA checklist:** Let an offer expire and check the next member.
- **Remaining Risks:** None known.
