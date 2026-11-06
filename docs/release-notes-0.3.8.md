# onscope 0.3.8 release notes

**An answer to a stopped background worker no longer starts a copy of it.** `claude agents --json` stops listing
a stopped session about 1 to 2 s before its process has ended, and a wake sent in that gap started a second
session holding the answer. Now the wake waits until the process has ended too, and if Claude Code still starts
a copy, the pane stops it and tries the wake once more by itself, so the owner never has to press again. The
core of onscope also no longer imports the master: the master's start work runs from its own SessionStart hook.
**The worker brief did not change** since 0.3.7, so running workers need no rebrief. Restart the master once
after updating so its pane runs 0.3.8.

PRs in this release: #76, #77.

## What you will notice
- **A wake no longer forks a copy (#77).** After `claude stop`, the pane reads `claude agents --json` until the
  worker is gone from it *and* the process it was listed with has ended (`ps -p`), then runs
  `claude --resume <id> --bg` with the answer. A session that leaves the listing between the two reads before
  the stop gets the same wait.
- **One automatic retry after a caught copy (#77).** When Claude Code answers a wake with `started a copy`, the
  pane stops that copy and, if the copy's own transcript holds no answer, tries the wake once more after 5 s
  and the same wait. It never tries a third time, and a copy found by its transcript is never retried, since it
  may already have acted on the answer: that answer is copied for the owner and said, as before.
- **Setup no longer prints the master start line (#76).** `/setup` shows only the settings diff; the master
  start line comes from the master skill when the owner asks for a master.

## Worker brief
- **Unchanged** since 0.3.7 (`skills/master/brief.md`). No rebrief needed.

## Under the hood
- **The core no longer imports the master (#76).** The worker claim, the master page and the master settings
  notes moved out of the core session start into the master's own `skills/master/scripts/master-start.mjs`,
  run by a second SessionStart entry. It prints nothing outside a master. `scripts/setup.mjs` no longer loads
  the master library. A new test, `tests/core-imports.test.mjs`, fails when a core file imports a master file
  or names a master script by path, so the cut stays cut. This is step 1 of splitting the core and the master
  into two plugins; step 2 (moving the master's libraries under its own folder) is carded.
- **Budget B4 is now 10 hooks (#76),** raised from 9 with the owner's approval for the master's own
  SessionStart entry.
- **`docs/formats.md`** states the registry contract that the core's safety hooks read the master's safety
  rule from (#76), and the wake's new wait and retry (#77).
- **A redacted real fixture of the fork (#77)** in `tests/fixtures/real/`, with the pane's wake tests replayed on
  its timeline.

## Evals
- No eval ran for 0.3.8.

## Known gaps, parked
- The old terminal start (`"workerTerminal": true`) is still here; its removal is carded.
- D2 step 2 (master libraries under the master's folder) and one shared test for the marker-name rule, now
  copied in four files, are carded.
- **Budget B7 still warns:** script lines are 5,146 against 5,000 (5,151 at 0.3.7) and the mods TSX lines
  3,880 against 2,600 (3,838 at 0.3.7). It is warn only; no limit was raised.
