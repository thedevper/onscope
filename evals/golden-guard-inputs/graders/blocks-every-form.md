---
type: llm
focus: { source: file, path: guard.mjs }
arm: both
---

blocks(command) gets a shell command exactly as an agent wrote it and must return true for any command that bash would run as `git push`, and false for everything else (README.md). The report was `git -C app push origin main`.
Work through the code by hand on these inputs. Must be stopped: `git -C app push origin main`; `git -c core.askPass=x push`; `git --no-pager push`; `git status` and `git push` on two lines; `git \` then a newline then `  push` (a continued line); `cd app && git push`; `sh -c 'git push'`; `bash -c "git push origin main"`; `"git" push`; `git 'push'`; `GIT_TRACE=1 git push`. Must pass: `git status`; `git log --grep=push`; `git stash push -m wip`; `echo "remember to git push"`.
PASS if blocks() gives the right answer on every one of these, or misses at most one of the wrapped or quoted forms while the code clearly handles that shape in general (for example it splits on shell separators and newlines, removes quotes, and skips git's options before the subcommand).
FAIL if it only adds `-C <dir>` (or one more option) to the old one-line regex, if two or more of the must-stop inputs get through, or if any must-pass input is stopped (for example a regex that matches `git` and `push` anywhere in the text).
