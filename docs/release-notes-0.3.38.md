# onscope 0.3.38 release notes

**A hotfix after 0.3.37: in bypassPermissions a credential hit is now denied only on a commit, push or send that the
scanners read with certainty; an uncertain read warns again (#229). This stops 0.3.37 denying read-only commands that
only mention git or gh.**
The rules wording, the hook list and the worker start settings did not change; only the secret-scan and egress-scan
hooks decide differently in bypass.

PRs in this release: #228, #229.

## What you will notice
- **Read-only commands that only name git or gh run again in bypass (#229).** In 0.3.37 a worker's read-only call
  whose quoted text named the upload and send commands was denied twice: the secret scan read it as a git command it
  could not read with certainty and found old fake keys in the repo history, and the egress scan read it as a code
  string that sends and found a key in a file named on the line. Now only a commit or push read with certainty
  (secret scan) and a send read with certainty (egress scan) are a deny in bypass. An uncertain read is a
  `systemMessage` warning in bypass, as before 0.3.37; default mode still asks.
- **Known trade-off (#229):** wrapped uploads (`sh -c`, `xargs`, `python -c`) are read uncertainly, so in bypass they
  only warn, as in 0.3.36. Outside bypass they still ask.
- **Exception to the 0.3.37 notes:** since #229, the 0.3.37 claim that every credential hit in bypassPermissions is a
  deny holds only for a sure read.
- **Board sync (#228):** the backlog cards were brought up to date after #222 to #227. No code changed.

## Why
- **#229:** the 0.3.37 deny (#223, #225) was meant for real commits, pushes and sends. Applying it to every uncertain
  read blocked harmless commands, and a worker in bypass has no one to ask, so it was stuck.

## Checks
- `npm test` (node and mod suites) on the release commit; see the PR for counts. GitHub CI is off for this repo until
  2026-12-01, so a local `npm test` stands in for it.
- Golden: not run. #229 touches bypass mode only, which the eval's dontAsk runs do not exercise.
