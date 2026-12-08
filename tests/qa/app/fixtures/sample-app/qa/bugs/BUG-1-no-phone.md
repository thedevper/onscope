---
qa-web-bug: 1
id: BUG-1
title: A booking with no phone number is confirmed
severity: high
status: open
criteria: [AC1.3]
found: 2026-11-19
pr: 7
device: iPhone 16 (iOS 26.0)
test: qa/app/bugs/BUG-1-no-phone.yaml
screenshots: [qa/bugs/BUG-1-1.png]
---

## Steps
1. Launch the app on a fresh simulator.
2. Tap Book, enter a name, leave the phone empty.
3. Tap Confirm.

## Expected
The booking is refused with a message under the phone field (AC1.3).

## Actual
The booking is confirmed with booking number 1042.
