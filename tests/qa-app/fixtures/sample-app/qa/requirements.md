---
qa-web: 1
app: A booking app for a small practice
app-id: com.example.booking
build: echo built
ios-device: iPhone 16
ios-version: 26.0
---

# Requirements

## R1 Book an appointment
> "Patients book a slot from their phone." (the owner, 2026-11-16)

- AC1.1 The home screen lists the open slots of the next 7 days.
- AC1.2 Booking a slot with a name and phone number shows a booking number.
- AC1.3 A booking with no phone number is refused with a message under the phone field.

## Roles
| Action | staff | patient |
|---|---|---|
| P1 cancel any booking | yes | no |
