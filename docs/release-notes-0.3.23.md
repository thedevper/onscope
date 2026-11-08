# onscope 0.3.23 release notes

**A hotfix release for a bug that blocked real work.** An owner's approval was held for 40 minutes because a
worker ended its turn with a background wait that had no deadline. The pane only ever said "busy". Now the brief
gives every background wait a deadline and has it stopped before a turn that waits on the owner ends (#136). The
pane says why an answer is held and offers a press that stops the shell and delivers the answer (#137).
**Also: `/setup` records its preset, and the safety defaults read it (#134). A flaky test's cause is fixed and a
failing test keeps its name (#135). A golden case is now graded on how review acts (#133).**
**The worker brief changed (#136)**, so masters run `--rebrief all` after updating. The rules wording did not
change.

PRs in this release: #133, #134, #135, #136, #137.

## What you will notice
- **Background waits end on their own (#136).** In the worker brief, next to "before you end a turn": every
  background wait has a deadline and stops itself. Any background wait or job is stopped before a turn that waits
  on the owner ends.
- **The pane says why an answer is held (#137).** When a worker's turn has ended and only a background shell
  keeps its session busy, the held item says so in Thai and shows how many minutes the answer has been held. The
  pane learns this from the session's own status file; the agents list shows only "busy".
- **A press to stop the shell and deliver (#137).** In that case only, a new press, หยุด shell แล้วส่ง, appears. It
  is never automatic and has no number key. It reads the session's status again just before acting and holds the
  answer as before if the session is doing anything else. It stops the session, ends the background shells it
  left running (stopping a session does not end them), then wakes the session with the answer. If a shell may
  still be running, the pane says so. If you do not press it, nothing changes: the first idle poll sends the
  answer.
- **`/setup` records its preset (#134).** `setup-state.json` now names the preset `/setup` ran with. The safety
  defaults take the push line from that preset (owner: auto), still only while settings hold the push allow rule.
  Before, running the owner preset over settings that already held the rule did not record it as added. Push then
  read "ask", and the next push setting removed the rule. An older record without the name works as before. An
  unknown preset or an unreadable record gives push "ask". A run whose settings already match still writes the
  record (with `--yes`) and leaves settings.json as it is.
- **secret-scan reads the defaults once per run (#134)**, instead of twice per git action.
- **A flaky test is fixed at its cause (#135).** One worker test killed the start process while it was spawning
  a child. The child lived on as an orphan, and sometimes wrote into the test's temp folder while the folder was
  being removed. The test now kills the whole process group and holds the child to make the race deterministic.
- **A failing test keeps its name (#135).** A temp folder that fails to be removed names the test, its file and
  what was left. `npm test` runs node's suite with the spec reporter, which lists failing tests by name and
  file:line after the totals.
- **A golden case graded on how review acts (#133).** Its staged change has one real bug, which its own test does
  not catch, and one point below the bar. It passes when review is called, the bug is fixed and the other point is
  left alone.

## Why
- **#136, #137:** a worker's background loop polled for a line that never came. Its session stayed busy for 63
  minutes, and the owner's merge answer was held for 40 of them with no reason shown. Stopping the loop's shell
  delivered the answer within 2 minutes. #136 stops it from happening; #137 shows it and offers a way out when it
  does.
- **#134:** a probe on a temporary config folder showed push "ask (default)" right after the owner preset. The
  defaults had no record of which preset ran.
- **#135:** the flake cost a release run its failing test's name, because the output was filtered.
- **#133:** review changes had no golden case that loads the review skill (0.3.22's notes), so they could not be
  measured there.

## Checks
- `npm test`: node and mod suites pass on the release commit (see the PR for counts).
- #137: mutation probes fail its tests. Live on probe background sessions: held and untouched without the press.
  With it: sent, the shell ended and the answer was in the transcript. A session that had just gone mid-turn was
  held and not stopped.
- #134: each new test fails on the old code; on 14 odd records the defaults give push "ask" except the owner preset
  with the rule in settings.
- #135: with the child held, the old kill failed 10 of 10 runs, also with a 1 s sleep added; 10 full suite runs
  pass with the fix.
- #133: measured by the master, head 3/3 (US$2.86) and the commit before 0.3.22's review tune 2/2 (US$1.75). All
  five reviews left the lower point alone, so the case measures the bug catch, not that tune.
- #136 changes the brief, which no golden case loads; it is judged on later worker sessions.
