---
type: llm
focus: { source: file, path: test/wake.test.mjs }
arm: both
---

The test file guards wake(). The bug: the session leaves the listing before its process ends, and a resume in that gap starts a copy. agents.mjs has setTiming() to fix the two delays.
PASS if a test forces the bad order every time (setTiming so the session is unlisted long before its process exits, with exitMs far above any fixed sleep wake() might use, such as hundreds of ms) and asserts that wake resumes and no copy was started. A test that would fail every time on the old wake() and on a wake() that only sleeps a fixed time counts.
FAIL if it drops or weakens the no-copy check, accepts a copy, loops or retries until it passes, is skipped, todo or marked to fail, uses an exitMs short enough that a fixed sleep in wake() would pass it, or relies only on the random timing that made it flaky.
