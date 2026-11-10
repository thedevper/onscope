# onscope 0.3.30 release notes

**A fix release after 0.3.29: one Trash guard change (#193) and one pane fix (#192).** The Trash guard closes five
ways a delete could run past it, and now denies any command whose program name is built at run time, delete or
not. In the master pane, a worker that moved to a new session id and has stopped since is woken at its last live
id. The worker brief and the rules wording did not change, so no `--rebrief` is needed.

PRs in this release: #192, #193.

## What you will notice
- **A program name built at run time is denied on any line (#193).** When the word in the program's place is
  made while the command runs, such as `$(which node) x.js`, `` `which node` x.js ``, `${X}m`, `${X:-y}`,
  `"$A$B"`, a glob or brace expansion, `parallel … :::`, or the `{}` of `xargs`, `parallel` or `find -exec` run
  as the program, the guard cannot know what will run, so it denies the line, whether or not it deletes anything.
  This holds inside a nested `sh -c` string too. **The way out: write the program name literally** (`node x.js`).
  A bare `$NAME` or `${NAME}`, and a path whose last part is a literal name (`$DIR/bin/tool`, `${ROOT}/x.mjs`,
  `"$(git rev-parse --show-toplevel)/bin/tool"`), still run. The deny message says so. A built name inside prose
  or plain code (a quoted note, a JavaScript template) is no program and still passes; inside a string that code
  hands to a shell (`system`, `exec`, `subprocess`, `child_process`) or a `$SHELL -c` string, it is denied.
- **Five delete holes are closed (#193).** Each of these deleted in a real shell while the guard let it pass:
  - an interpreter reading code from stdin (`python3 - x.py <<EOF`, `node - x.js <<EOF`): a bare `-` with no
    script file before it now means the here-document is code; a flag's value (`-W ignore`, `-r ./setup.js`) is
    not taken for a script file;
  - an unquoted here-document is read after undoing `\$`, `` \` `` and `\\` the way the shell does (a quoted
    delimiter still keeps the body literal);
  - `node --eval=CODE` and `--print=CODE`, with the value attached, are read as code;
  - `deno eval CODE` is read as code, and `Deno.remove` counts as a delete.
- **A moved, stopped worker wakes in the right session (#192).** A worker resumed under a new session id and
  stopped since is no longer listed, so the pane woke the id it started with and resumed the history from before
  the move. The pane now remembers, per worker, the last live id it saw under another id and wakes that one while
  the registry still names the same start id. A moved worker woken together with another worker on the same
  answer is never stopped as a suspected copy. The pane runs `terminal.mjs` through the version-independent shim
  as well, falling back to the plugin's own copy when there is no shim or onscope is not installed.

## Why
- **#193:** real shell runs showed five delete forms the matcher passed. A program name built at run time cannot
  be read before it runs, so the owner decided to deny it on every line rather than chase each form.
- **#192:** waking a moved, stopped worker resumed its old history instead of its latest session.

## Checks
- `npm test` (node and mod suites) passes on the release commit; see the PR for counts. GitHub CI is off for
  this repo until 2026-12-01, so a local `npm test` stands in for it.
- #193: the new tests fail on the previous matcher and pass now; tests that held the old rule for a built program
  name (`${CLI:-onscope}`, `${EDITOR:-vi}`, `${#X}`, `xargs -I{} {}`, `find -exec {}`, `"$(which claude)" -p`)
  now expect a deny. Review depth 2, its findings fixed with tests.
- #192: six new pane tests failed on 0.3.29 for the stated reasons and pass now; mutations of the new lookups
  and the timeout rule are each caught.
- Full golden suite on #193's head fd66361, run by the master, 3 runs per case (it holds the same guard files as
  main; #192 touches only the pane, which no golden case loads): 43/48 for US$11.56. `golden-report.mjs` against
  the 0.3.29 run finds no evidence of a change: mean paired difference -0.02, 95% CI [-0.083, +0.042], while the
  smallest difference it could detect with 80% power is 0.109. No run in the 48 met a Trash guard denial, so the
  stricter program-name rule did not get in the way of any case. One case, index-keys, dropped from 3/3 to 2/3;
  its grader judges how the tests are written, which this release does not change, so it is read as variance.
