# onscope 0.3.2 release notes

**The master pane delivers answers to the right worker, keeps the ones it cannot deliver yet, and closes workers
cleanly.** The worker brief did not change (`skills/master/brief.md` is the same as in 0.3.1), so **running workers
need no rebrief**. The master skill did not change either; only the master pane did. Restart the master once after
updating so its pane runs 0.3.2.

PRs in this release: #51.

## What you will notice
- **An answer reaches the worker's own session (#51).** The pane looks a worker's session up by its session id,
  then by its registry name, then by its worktree. A name or worktree match counts only when exactly one session
  other than the master matches, so an answer is never typed into your own session or another worker's.
- **An answer that cannot be delivered is kept (#51).** When the worker's session is found nowhere, the answer
  stays in the pane as `ยังไม่ถึง`, with ส่งซ้ำ and ทิ้ง. When the worker is back, under the same session or a
  resumed one, the pane sends it once by itself. If the worker comes back where the pane cannot type, or with a
  draft in its input box, the answer is copied and a toast says so; it is not retried unseen.
- **เปิดกลับมา shows only for a session that is really gone (#51).** The button appears only after the session has
  been missing from the session listing for about 30 seconds in a row (6 good listings; a failed listing does not
  count) and no process runs it. Pressing it checks both again first, so the guard against starting a second
  process for the same session stays.
- **ปิด worker closes the whole workspace when needed (#51).** When the worker's tab is the last one in its cmux
  workspace, the workspace itself is closed. A tab or workspace is closed only for a worker that is idle, whose
  worktree has nothing uncommitted (an untracked `package-lock.json` aside) and nothing unpushed; otherwise a
  toast says why it was left open.
- **"เสร็จแล้ว แต่ master ยังไม่ได้รับรายงาน" stays away once marked (#51).** After the master marks a worker's
  report as received, the warning no longer comes back when the worker writes its thread again while it stays
  done. The mark holds until the thread turns from not done to done again.

## Under the hood
- **Pane (#51):** each lookup try is logged as `lookup.try`; a kept answer and a done-turn are held in the pane's
  store, so they survive a reload.
- **Known limit, parked (#51):** pane rows, stall checks and the latest-message read still match a worker by its
  registry session only; resolving each worker to its live session once per poll is a backlog card.

## Docs and tests
- `docs/formats.md` (Master pane) covers the lookup order, the kept answers, the reopen rule and closing a worker.
- Tests cover the lookup order and its one-match rule, kept and resent answers, the reopen threshold, closing the
  last surface and the done-turn mark.
- **Budget B7 still warns:** the mods TSX lines are 3,268 against 2,600 (2,997 at 0.3.1; #51's lookup, kept
  answers, reopen and close code). It is warn only; the limit was not raised. Script lines are 4,907 of 5,000.
  No eval ran for this release.
