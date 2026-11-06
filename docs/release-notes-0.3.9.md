# onscope 0.3.9 release notes

**An answer now reaches a background worker whose process ended on a question, and each worker gets its own
thread.** Claude Code can keep listing a background session after its process has ended on a turn that asked the
owner; the pane read that as busy and held the answer for good. Now it wakes such a worker with nothing to stop.
And a worker started on a thread that the master or another live session holds took that thread over and
overwrote its destination; now the start refuses it, and a worker gets its own thread by default.
**The worker brief template did not change** since 0.3.7, so running workers need no rebrief. Restart the master
once after updating so its pane runs 0.3.9.

PRs in this release: #79, #80.

## What you will notice
- **Answers reach a worker that ended on a question (#79).** A background session listed with state `blocked`, no
  pid and no status has no process left, so the pane wakes it with `claude --resume <id> --bg` and no stop. It
  counts as off the listing for the waits and for the check after the wake, so a failed wake can be tried again
  and the one retry after a caught copy still runs. A blocked session that still runs (a pid, status `idle`) is
  stopped first as before; one with a pid and no status is held.
- **Each worker on its own thread (#80).** `--thread` is optional: without it a worker gets `thread:<name>`.
  A start or `--rethread` onto a thread whose owner is the master, a live master or any other live session is
  refused, as one for a live registered worker already was. The refusal is one line that names the holder and
  the way out.
- **`--parent <thread>` (#80)** links a worker to the larger thread its work belongs to. It is noted in the
  worker's thread and on its brief's Thread line, and kept for `--rebrief`; the parent's destination and Next
  stay its owner's. The master skill now starts each worker this way.

## Worker brief
- **Template unchanged** since 0.3.7 (`skills/master/brief.md`). A worker started with `--parent` shows the
  parent on its Thread line. No rebrief needed.

## Under the hood
- `docs/formats.md` states how an ended background session is read and woken (#79).
- New tests: the wake of an ended session, a live blocked one, and an ended one as no proof of a wake (#79); the
  start's refusals, the default thread and `--parent` (#80).

## Evals
- No eval ran for 0.3.9.

## Known gaps, parked
- Closing a worker whose process has already ended (state blocked, no pid) is refused, since it reads blocked
  rather than idle; carded (#79 review).
- The old terminal start (`"workerTerminal": true`), D2 step 2 and one shared test for the marker-name rule are
  still carded.
- **Budget B7 still warns:** script lines are 5,188 against 5,000 (5,146 at 0.3.8) and the mods TSX lines
  3,888 against 2,600 (3,880 at 0.3.8). It is warn only; no limit was raised.
