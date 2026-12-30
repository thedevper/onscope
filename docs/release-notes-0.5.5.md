# onscope 0.5.5 release notes

**Guards stop less harmless work, a merge question for a PR that already ended is withdrawn, and `root-cause` loads only
for a flaky failure or a bug that resisted.**
7 commits since v0.5.4, each one a merged PR (#1446 #1448 #1451 #1452 #1455 #1459 #1463). Issues closed: #1454 #1457.

**What users notice**
- **Python edits are no longer stopped as kills (#1448).** A `python3 -c` or here-document program that only reads or
  edits files, on a line that names `pkill` or `killall`, is read by Python's own parser (never run) and passes when it
  is shown to be safe. Everything else is refused as before.
- **A guard that could not run is tried once more (#1448).** This covers a `node` that fails to start, for the secret
  scan, the kill guard and the here-document guard. A second failure refuses the call with one plain line. A slow secret
  scan has more time (55 s) and no longer asks git the same questions again.
- **A stale merge question goes away (#1455).** When a PR was merged or closed elsewhere, the PR watch withdraws the
  worker's plain merge question for it and tells the worker and the master. A question in other words stays, and is said
  stale once.
- **`root-cause` loads less often (#1452, #1463).** First for a flaky failure (fails now and then, a race, a timing
  bug), even when the cause looks clear from reading, and for a bug that resisted: a first fix failed, or it cannot be
  reproduced. Not as the first step of an ordinary bug that reproduces. The skill is about half as long.
- **The `rm` rule is said before the first refusal (#1446).** Where a `Bash(rm *)` deny rule holds, a session, a worker
  and a subagent are told that a Bash call holding `rm` is refused whole.
- **The review lens runs fewer commands the delete guard refuses (#1459).** A probe that names a delete is written as a
  file and then run, and no probe runs a recursive delete itself. This is an instruction to the reviewer, not a change
  to the guard.

**Not tried:** no eval measures the narrowed `root-cause` skill on the bugs it no longer loads for. The `rm` line was
not seen in a live session on a machine with the rule. No agent run was made with the new review lens instruction
(#1459).

**Known limits**
- The kill guard does not read a script that the same line writes and runs. #1448 adds three such forms for a python3
  script. `node -e` code on a line that names a kill tool is still refused.
- A merge question with a time window, "after #N", a head commit or other added words is not withdrawn (#1455). A
  question asked after its PR ended waits about 30 minutes.
- The delete guard does not read a here-document that `cat` pipes into an interpreter (#1460).
- The skill description no longer names guard or filter bugs, so such a task may not load `root-cause`.
- The eval of harder bugs (#1451) found nothing for `root-cause` to add: without it Opus 5.6 fixed 12 of 12 and Sonnet
  5.6 the 10 of 10 it ran. The skill never ran there, so this is not a measured zero.
- One test of the PR watch failed once in a local run of #1463 and passed in the later runs (#1464).
- The limits in the [0.5.4 notes](release-notes-0.5.4.md) still hold.

## Changes

### Approvals and safety
- #1448: fewer false refusals by the kill guard, one retry for a guard that could not run, and a refused credential in
  bypass mode now says how to write a value invented for a test.
- #1446: the `rm` rule is said at the start of a session and of a subagent.

### Review and master
- #1455: the PR watch withdraws a merge question whose PR ended.
- #1459: how the review lens writes a probe that names a delete.

### Skills and evals
- #1452: `root-cause` loads only for a bug that resisted.
- #1463: it loads first for a flaky failure again, which #1452 had stopped.
- #1451: the second `root-cause` eval, on harder bugs.

## Upgrade
1. Update onscope.
2. Run `/reload-plugins` or restart each open session. A session does not use the update before that. Restart the
   master once.
3. A running worker keeps its old brief until `node <onscope>/skills/master/scripts/worker.mjs --rebrief all` or a
   `--fresh` restart.

Plugin versions: onscope 0.5.5, dev-ops 0.1.8, dev 0.2.9, gemini-review 0.5.7, invest 0.1.0, media 0.1.2,
orca-bridge 0.2.11, product 0.2.2, qa 0.5.5. Only onscope changed since 0.5.4.

## Release checks
- Guard replay: OK, no read-only command blocked.
- Tests on the release tree: CI passed all parts on 8ecd8476 (run 52730928250); what comes after it changes only these
  notes and the golden results file. See the PR for the check on the final head.
- Golden: 46 of 48 (0.5.4: 48 of 48), no evidence of a change. Two gate cases are at 2 of 3 on split judge votes read as
  judge misreads. A first run, before #1463, gave 43 of 48 and held the release (`golden-wake-fork` 0 of 3); see
  `evals/RESULTS-golden-0.5.5.md`.
