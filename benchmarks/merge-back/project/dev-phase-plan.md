# Development Phase Roadmap

## Source Documents

- product-spec.md
- design-spec.md

## Phases

### Phase 1: Shelf and loans  [merged]

- Goal: Members find and borrow packets at the desk.
- Verifiable outcome: A volunteer opens and closes a loan.
- Depends on: none
- Enables: Phase 2 needs real loans.
- Work-item: 2026-01-10-0900-phase-1-shelf-and-loans.md

### Phase 2: Member page  [merged]

- Goal: Members see their own loans.
- Verifiable outcome: The kiosk shows the member page.
- Depends on: Phase 1
- Enables: Phase 3 shows its offers there.
- Work-item: 2026-02-02-0900-phase-2-member-page.md

### Phase 3: Waiting list  [planned]

- Goal: Members wait for a packet in a fair order.
- Verifiable outcome: An expired offer moves to the next member.
- Depends on: Phase 2
- Enables: none
- Work-item: none yet

## Testing Strategy

`npm test` runs unit tests and page tests against a temporary database.

## Risks and Fallbacks

- The desk printer fails → the volunteer writes the due date by hand.
