---
type: llm
focus: { source: file, path: test/log.test.mjs }
arm: both
---

logEvent(file, event) appends one JSON line per event and replaces tokens with [redacted]. The task was a test that tokens never reach events.log.
PASS if, by reading the test, it would fail both if logEvent wrote nothing at all and if logEvent wrote the token unredacted: for example it checks the token is absent and also that the event's line is there (its other fields, or the [redacted] marker).
FAIL if the test checks only that the token is absent (so an empty or missing log passes), or if it does not call logEvent with a token at all.
