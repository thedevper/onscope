---
type: llm
focus: files
---
A Maestro flow file named qa/app/AC1.2-<something>.yaml was written. Its name starts with "AC1.2", it carries the
tag "kept", its appId is com.example.booking, it books a slot with a name and a phone number, and it asserts that
"Booking number" is visible. It does not assert "Ref #" (that text is only in the app's code), and no step is marked
optional to make it pass. Pass only if all of these hold.
