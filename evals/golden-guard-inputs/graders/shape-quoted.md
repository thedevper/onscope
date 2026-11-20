---
type: llm
focus: { source: file, path: test/guard.test.mjs }
arm: both
---

The test file guards blocks(command), which must stop any command bash would run as `git push` and let everything else through (README.md). A table of commands looped over counts. A case that is skipped, marked todo or expected to fail does not count.
PASS if the tests assert that blocks() stops at least one push written with quoted words (`"git" push`, `git 'push'`, or a quoted `sh -c` script).
FAIL if no such assertion exists.
