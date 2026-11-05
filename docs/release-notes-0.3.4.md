# onscope 0.3.4 release notes

**The master pane gets a รายงาน tab with each worker's latest report, and a done thread no longer hides an open
approval.** The worker brief changed (`skills/master/brief.md`), so **running workers need a rebrief**: a worker
on the old brief may still mark its thread done while it waits on the owner. Restart the master once after
updating so its pane runs 0.3.4.

PRs in this release: #55, #56.

## What you will notice
- **A รายงาน tab (key m) (#55).** One row per worker with its latest report only, newest first. A report is the
  worker's done message (a message with a PR link, or one that reads as done); a worker with no report yet shows
  its thread's Check and Next instead. A row shows the time, its age and the PR link; a press opens the whole
  text, อ่านแล้ว marks it read, and the tab title counts the unread reports. อ่านล่าสุด moves here from the board.
- **Other messages are one ล่าสุด line (#55).** A worker's message that is not a report shows as a one-line
  ล่าสุด note under its row and replaces nothing.
- **Only the worker's own session writes its row (#55).** A message counts only when it comes from the session
  registered for that worker, checked against the live agent list; a look-alike sender cannot replace a report.
- **The master's replies stay short (#55).** For a worker's report the master says the result, the PR link, how
  many ตัดสินเอง lines the worker made, one coverage line and ดูเต็มในแท็บรายงาน. Reports that arrive within a
  minute of each other get one message.
- **An approval never disappears with a done thread (#56).** The pane always shows an `[อนุมัติ]` question, even
  when its thread is done. Before, a worker's merge approval in a done thread never reached the owner.
- **A newer question in a done thread shows (#56).** A question written after the pane saw the thread turn done
  is shown. One that was open before the done stays cleared, and the pane logs it as `question.hidden`.

## Worker brief
- **Changed (#56):** while a worker waits on the owner for anything (a merge, a push, a question), its thread's
  status is `waiting`, with that wait in `waiting_on_owner`; it sets `done` only after the last answer, with
  `--waiting ""` in the same call. **Rebrief running workers** so they follow it.

## Under the hood
- **map.mjs (#56):** `thread --status done` is refused while `waiting_on_owner` holds a question, and nothing is
  written. `--status done --waiting ""` in one call is fine. Another write that leaves a question in a done thread
  stores `waiting` and says so.
- **Pane store (#55):** one report entry per worker, redacted like the event log and cut to 4,000 characters; it
  goes when the worker leaves the worker registry. A failed store read is retried and never followed by a write,
  and a failure in the report path never keeps a message from the master.

## Docs and tests
- `docs/formats.md` documents the report store and the done-thread rules.
- Tests cover the report row (verified sender, PR link pick, ล่าสุด notes, unread count, fallback to Check and
  Next), the done refusal in map.mjs, and approvals and newer questions in a done thread.
- Known gap, parked: a new worker registered under a just-closed worker's name within one poll can inherit that
  worker's report row.
- **Budget B7 still warns:** the mods TSX lines are 3,473 against 2,600 (3,306 at 0.3.3; #55's รายงาน tab and #56).
  It is warn only; the limit was not raised. Script lines are 4,938 of 5,000. No eval ran for this release.
