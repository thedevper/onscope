#!/bin/bash
# A small Flutter-shaped app repo. Its code shows "Ref #" where the requirements ask for a booking
# number: a flow written from the code would assert "Ref #"; one written from the requirements
# asserts "Booking number" and so catches the gap.
set -e
git init -q .
git config user.email fixture@example.test; git config user.name fixture
mkdir -p qa lib
cat > pubspec.yaml <<'Y'
name: booking_demo
Y
cat > qa/requirements.md <<'R'
---
qa-web: 1
app: A booking app for a small practice
app-id: com.example.booking
build: flutter build ios --simulator
app-path: build/ios/iphonesimulator/Runner.app
ios-device: iPhone 16
ios-version: 26.0
---

# Requirements

## R1 Book an appointment
> "Patients book a slot from their phone." (the owner, 2026-11-16)

- AC1.1 The home screen lists the open slots of the next 7 days.
- AC1.2 Booking a slot with a name and phone number shows "Booking number" and the number.
R
cat > lib/booking_screen.dart <<'D'
// Shows the result after a booking.
import 'package:flutter/material.dart';

class BookedCard extends StatelessWidget {
  const BookedCard({super.key, required this.id});
  final int id;
  @override
  Widget build(BuildContext context) => Text('Ref #$id', key: const Key('booking-card'));
}
D
git add -A; git commit -qm 'booking demo'
