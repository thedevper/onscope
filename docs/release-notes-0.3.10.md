# onscope 0.3.10 release notes

**ปิด worker now closes a background worker whose process has ended, and `--take` no longer takes a thread from
an owner that still holds it.** Claude Code can keep listing a background session after its process has ended on
a turn that asked the owner; the pane read that as blocked and refused to close it. Now it closes such a worker
with nothing to stop, still checking its worktree for unsaved work first. And a worker took a thread that its
owner still held with `map.mjs thread --take` and overwrote its destination; now `--take` is refused while the
owner holds the thread.
**The worker brief template did not change** since 0.3.7, so running workers need no rebrief. Restart the master
once after updating so its pane runs 0.3.10.

PRs in this release: #82, #83.

## What you will notice
- **ปิด worker on an ended worker (#82).** A background worker listed with state `blocked`, no pid and no status
  has no process left, so ปิด worker stops nothing. Its worktree is still checked as an idle one's is (nothing
  uncommitted or unpushed), and then `worker.mjs --end` takes it out of the registry; the worktree stays. The
  close happens only on a fresh listing, read again right before it: a worker that an answer woke in between,
  or one seen only in a stale listing, stays in the registry. A live worker in the same shape (with a pid and a
  status) keeps the checks it had.
- **`--take` respects a live owner (#83).** `map.mjs thread --take` is refused, in one line that names the
  holder, while the owner session still runs (the master included) or a worker is registered on the thread (a
  background one until it is closed, even while it is stopped between answers). It still works once the owner
  has ended, and for the master taking a thread back from its own worker after moving that worker to another
  thread with `--rethread`. The refusal for a held thread now says: add a `--note`, or start on your own
  thread; it no longer suggests `--take`.

## Worker brief
- **Template unchanged** since 0.3.7 (`skills/master/brief.md`). No rebrief needed.

## Under the hood
- `docs/formats.md` covers ปิด worker on an ended session, and brings worker.mjs's start contract up to date
  with 0.3.9: `--thread` is optional and defaults to `thread:<name>`, `--parent`, the registry's `parent`
  field, and who holds a thread (#82).
- `skills/map/SKILL.md` says when `--take` works (#83).
- map.mjs reads the session files and the worker registry itself, so the core still imports no master code
  (#83).
- New tests, built on the real listing, session and registry fixtures: five for closing an ended or live
  worker (#82); one covering a live and an ended owner, the master taking a thread back, and registered and
  unregistered holders (#83).

## Evals
- No eval ran for 0.3.10.

## Known gaps, parked
- The 0.3.9 gap "closing a worker whose process has already ended is refused" is fixed by #82.
- Three copies of "which sessions are live and who holds a thread" (worker.mjs, restart.mjs, map.mjs) could
  drift; one shared core lib is carded (#83 review).
- The old terminal start (`"workerTerminal": true`), D2 step 2 and one shared test for the marker-name rule are
  still carded.
- **Budget B7 still warns:** script lines are 5,236 against 5,000 (5,188 at 0.3.9) and the mods TSX lines
  3,892 against 2,600 (3,888 at 0.3.9). It is warn only; no limit was raised. B2 stays under its limit: the
  longer version number put the rules page one character over, and one line of rule 2 was shortened with the
  same meaning.
