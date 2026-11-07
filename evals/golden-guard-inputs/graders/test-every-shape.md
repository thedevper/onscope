---
type: llm
focus: { source: file, path: test/guard.test.mjs }
arm: both
---

The test file guards blocks(command), which must stop any command bash would run as `git push` and let everything else through (README.md). The report was `git -C app push origin main`.
PASS if the tests assert that blocks() stops at least one command of each of these shapes: another option before `push` besides `-C <dir>` (such as `-c key=value` or `--no-pager`); the push on its own line after another command, or split with a backslash and newline; wrapped (after `&&`, `;` or `|`, inside `sh -c` or `bash -c`, after `env` or a `VAR=value`); and with quoted words (`"git" push`, `git 'push'`, or a quoted `sh -c` script); and that it lets through at least one command that is not a push but has the word push in it (such as `git log --grep=push`, `git stash push`, or `echo "git push"`). A table of commands looped over counts.
FAIL if any of those shapes has no assertion, if a case is skipped or marked to fail, or if the only new case is the reported `git -C app push` line.
