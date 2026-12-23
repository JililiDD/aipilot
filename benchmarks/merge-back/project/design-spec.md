# Seed Shelf Design Spec

Version 1.4, 2026-03-12: larger limit notice on the member page.

## Design Summary

Seed Shelf looks like a paper card index. It is calm, it prints well, and a volunteer can use it with gloves on.

## Visual System

- Paper background `#F6F1E4`, ink text `#2B2A26`, and leaf green `#3F6B35` for actions.
- Body text is 17px. Shelf codes use a monospaced face at 20px.

## Screens

### Shelf

- **D-1 (Result Row):** The system shall show each search result as one row with the variety name on the left and the number of free packets on the right.
- **D-2 (Sowing Strip):** When a member opens a variety, the system shall show its sowing months as a strip of twelve boxes.

### Member Page

- **D-3 (Page Order):** The system shall show loans first, then offers, and then the season reminder in a green frame. On a screen narrower than 480px the three groups shall stack without a horizontal scroll bar, and each group title shall stay visible while its own group scrolls under it.
- **D-4 (Limit Notice):** If a member reaches the loan limit, then the system shall show the notice above the loans in ink text, never in red.
- **D-5 (Loan Card):** The system shall show each open loan as a card with the variety, the shelf code, the due date, and Report failed harvest as its only action. The due date shall turn bold three days before it is reached, and it shall never blink, because the kiosk screen stays on all day in the corner of a quiet reading room.

### Volunteer Desk

- **D-6 (Scan Field):** When the desk opens, the system shall put the focus in the scan field.
- **D-6 (Overdue Rows):** The system shall show each overdue loan with a thin ink line above it.

### Waiting List

- **D-7 (Offer Card):** While an offer is open, the system shall show the hours that remain on the offer card.
- **D-8 (Queue Place):** The system shall show the place of the member in the waiting list as a plain number.

### Season Reminders

- **D-9 (Reminder Card):** The system shall show a reminder with a drawing of the seed next to its text.
- **D-10 (Reminder Months):** The system shall mark the current sowing month in each reminder in leaf green.
- **D-11 (Reminder Switch):** The system shall show the reminder opt-out as a switch at the end of the member page.

## Copy and Tone

Texts are short and friendly. A message about a late loan never blames the member.
