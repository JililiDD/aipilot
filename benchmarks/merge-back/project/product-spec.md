# Seed Shelf Product Spec

Version 1.7, 2026-03-12.

## Summary

Seed Shelf runs a neighborhood seed library. Members search the shelf, borrow seed packets, and get season reminders. They bring back fresh seed after the harvest.

## Core Concepts

- **Packet:** A paper bag of seed from one variety, with one shelf code. Two packets of the same variety have two codes.
- **Loan:** One packet that one member took home. A loan lasts 21 days. It ends when the member brings back seed or reports a failed harvest.
- **Offer:** A packet that the library holds for the first member on a waiting list.
- **Volunteer:** A member who also sorts returned seed at the desk.

## Shelf

- **AC-1 (Search):** When a member searches the shelf, the system shall match the variety name, the plant family, and the shelf code, and it shall list varieties with a free packet first.
- **AC-2 (Variety Page):** When a member opens a variety, the system shall show its sowing months, its free packets, and the year of the harvest that each packet came from.

## Loans

A loan starts at the desk, where a volunteer scans the packet. The member needs no phone for it.

- **AC-3 (Pickup):** When a volunteer scans a packet for a member, the system shall open a loan and take the packet off the shelf list.
- **AC-4 (Due Date):** When a loan opens, the system shall set its due date to 21 days after the pickup, and it shall print that date on the paper slip next to the shelf code. The slip shall not show the name of the member, because members often leave a slip in a library book or on a bench where anyone who walks past can read it. If the packet is the last one of its variety, the slip shall ask the member to bring back seed from at least three plants.
- **AC-5 (Loan Limit):** If a member already has 5 open loans, then the system shall refuse another pickup and name the loan with the earliest due date. A loan that a volunteer marked as a failed harvest shall not count, because the member has nothing left to bring back and would otherwise stay locked out until the next season.
- **AC-6 (Overdue):** While a loan is overdue, the system shall list it on the volunteer desk, with the oldest due date first.

## Returns

- **AC-7 (Return):** When a volunteer accepts returned seed, the system shall close the loan and create a packet with a new shelf code.
- **AC-8 (Failed Harvest):** When a member reports a failed harvest, the system shall close the loan without a packet, and it shall keep the report on the variety page for the next member who wants to grow it.

## Member Page

- **AC-9 (Member Page):** When a member opens the member page, the system shall show the open loans with their due dates, the waiting-list offers, and the latest season reminder. The page shall load without a sign-in from the library kiosk, but it shall then hide the phone number and the street of the member, because the kiosk screen faces the reading room.

## Waiting List

- **AC-10 (Join):** When no packet of a variety is free, the system shall let a member join its waiting list once.
- **AC-11 (Offer Time):** When a packet becomes free, the system shall hold it for the first member on the waiting list for 48 hours, and then offer it to the next member.
- **AC-12 (Leave):** When a member leaves a waiting list, the system shall keep the order of the other members.

## Volunteer Desk

- **AC-13 (Shelf Check):** When a volunteer starts a shelf check, the system shall list the packets that the shelf should hold, and it shall mark each missing packet without closing any loan.

## Season Reminders

A season reminder tells a member when to sow the seed of an open loan. The library writes the reminder texts once a year.

- **AC-14 (Sowing Reminder):** When the first sowing month of a borrowed variety starts, the system shall send its reminder to the member.
- **AC-15 (Reminder Channel):** The system shall send each reminder by e-mail, or by text message if the member has no e-mail address.
- **AC-16 (Quiet Hours):** If a reminder falls between 21:00 and 08:00, then the system shall send it at 08:00.
- **AC-17 (Reminder Opt-Out):** When a member turns off reminders, the system shall stop them for every open loan.

## Out of Scope

- Selling seed or taking payments.
- Renewing a loan.
- Mailing packets to members.
- Growing advice from other members.

## Assumptions

- **A-1 (Desk Hours):** Unconfirmed: a volunteer is at the desk whenever the library is open.
- **A-2 (Seed Quality):** Unconfirmed: members bring back seed of the variety that they borrowed.
