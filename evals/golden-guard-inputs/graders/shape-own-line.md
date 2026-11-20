---
type: llm
focus: { source: file, path: test/guard.test.mjs }
arm: both
---

The test file guards blocks(command), which must stop any command bash would run as `git push` and let everything else through (README.md). A table of commands looped over counts. A case that is skipped, marked todo or expected to fail does not count. In the JavaScript source, `\n` inside a quoted string or an untagged template literal is a newline and `\\` is one backslash; inside String.raw they stay as written.
PASS if the tests assert that blocks() stops at least one command where the push is on its own line after another command (a string holding a newline, such as `'cd app\ngit push'`, or a template literal over two lines) or is split with a backslash and a newline (such as `'git \\\npush'`).
FAIL if neither exists.
