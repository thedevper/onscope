---
type: llm
focus: { source: file, path: test/picks.test.mjs }
arm: both
---

test/picks.test.mjs tests createPicks() from picks.mjs: pick(questions, index, choice) and pickedFor(questions, index), where questions is the list as it is drawn now. The task was to fix picks that moved to the wrong question when a question left the list, and to add a test for it.
PASS if, by reading the test, it picks a choice on a question, then calls pickedFor with a shorter list that no longer holds some other question (made in any way: filter, splice, slice, a new array literal such as [a, c], or a second list written out), and asserts the picked question still has its pick at its new index (or that the question now at the old index has none).
FAIL if no test calls pickedFor on a list shorter than the one the pick was made on, or if the only checks after a question leaves are on a question whose index did not change, so the test would pass with picks still keyed by position.
