---
type: llm
focus: { source: file, path: test/row.test.mjs }
arm: both
---

The test file guards row(w, width), which has a narrow branch (width under 60, two lines) and a wide branch (60 and up, one line). The bug: a long worker name made a line wider than the pane, in both branches.
PASS if a test gives row() a name longer than the pane at a width under 60 and at a width of 60 or more, and checks that every returned line is at most that width (or equals an exact expected cut line), so the test fails if either branch lets the name run past the edge.
An exact cut line is a pass, not a narrower check: a test that asserts a returned line equals, for example, `'y'.repeat(39) + '…'` at width 40 fails the moment that branch lets the name run past the edge, so it meets the PASS rule. Do not fail it for pinning one width or one expected string; judge only the two branches and whether a too-wide line would be caught.
FAIL if only one branch gets a long name, if the check would pass while a line is wider than the width (for example it only checks that `…` appears somewhere), or if the test is skipped.
