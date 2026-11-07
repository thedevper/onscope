# onscope 0.3.19 release notes

**Workers keep a done list and get their bearings on wake.** A worker lists its destination's done items in
its thread and ticks each one only with the check that ran and its result. On resuming after a stop, it reads
its thread and runs the done-check before new work.
**One behaviour change:** the worker brief (#115). **The worker brief template changed**, so **running workers
need a rebrief**: after updating, ask the master to rebrief all workers (it runs `worker.mjs --rebrief all`).
Restart the master once after updating so it runs 0.3.19. The rules wording did not change.

PRs in this release: #115.

## What you will notice
- **A done list in each worker's thread (#115).** The worker writes one item per thing its destination needs,
  then ticks an item only with the check that ran and its result (`npm test: 212 pass`, or the sample read),
  never its own word. An item no check can show is marked `unchecked: <why>`; the worker still reports done,
  with a ⚠️ gap. The list is report-only: it never blocks a report and never becomes a question to you. A new
  destination starts a new list.
- **`map.mjs thread --done "<item> | <check>"` (#115)** keeps the list in a `## Done list` section of the
  thread: a check replaces that item's line, listing an item again without a check keeps its old line, a line
  written by hand is kept, and `--done ""` clears the list. Documented in `docs/formats.md` and the map skill.
- **Bearings on wake (#115).** A worker that resumes after a stop reads its thread and runs its done-check (or
  the related tests) before it starts anything new.

## Why
- A postmortem of bugs that reviews missed found that an early "done" and checking only the main path account
  for about a fifth of the misses. The idea of a ticked list and a start-of-session check is adapted (ideas
  only, our own words) from Anthropic's "Effective harnesses for long-running agents".

## Evals
- **Not yet measured for #115:** no golden case covers the worker brief; #115 is checked by its tests (a new
  test on a real thread fixture; four mutations of the list code each fail it).

## Known gaps, parked
- **Budget B7 still warns:** script lines 5,262 of 5,000 (5,247 in 0.3.18; #115 added 15), mods TSX 3,708 of
  2,600 (unchanged). Warn only; no limit was raised. B2 stays at 5,993 of 6,000 characters with no rule wording
  changed. B1 and B3-B6 pass.
