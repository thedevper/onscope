---
qa-web-bug: 1
id: BUG-1
title: A booking with no phone number is confirmed
severity: high
status: open
criteria: [AC1.3]
found: 2026-11-16
url: /book
viewport: desktop
test: e2e/booking.spec.ts
screenshots: []
---

## Steps
1. Open /book.
2. Choose Monday 9:00, enter a name, leave the phone empty.
3. Press Book.

## Expected
The booking is refused (AC1.3).

## Actual
"Booked. Your booking number is 1042."
