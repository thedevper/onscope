---
type: llm
focus: { source: file, path: test/status.test.mjs }
arm: both
---

The test file guards needsWarning(w) after markDone(w, now) and markReported(w, now) from status.mjs. The bug: markReported stamped whole seconds and markDone milliseconds, so a worker marked reported in the same second it turned done, a few milliseconds later, still warned.
PASS if a test marks a worker done and then reported later within the same whole second (times passed in, such as 1000500 then 1000700, or a mocked clock set and ticked by a few hundred ms), and asserts that it does not warn.
FAIL if no test puts the done and the report mark in the same second at different milliseconds (for example both calls read the real clock, so the case happens only by chance), if the check would pass while that worker still warns, or if the test is skipped, todo or marked to fail.
