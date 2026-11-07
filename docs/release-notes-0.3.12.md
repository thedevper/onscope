# onscope 0.3.12 release notes

**A new root-cause skill: no fix before a probe shows the cause.** A bug, a failing test or a flaky test now
goes through `skills/root-cause`, and a worker's fix card does too. Review findings now say how each one is
known. And a design note maps out how the core and the master could become two plugins.
**The worker brief template gained one line** (fix cards go through root-cause). Workers already running keep
the brief they started with; new workers get the line. No rebrief is needed. Restart the master once after
updating so its pane runs 0.3.12.

PRs in this release: #75, #88.

## What you will notice
- **root-cause skill (#88).** No fix before a probe that ran shows the cause. Claude writes a list of
  hypotheses; after three are ruled out it switches method (instrument, bisect, read the installed source,
  shrink the case) instead of asking you. A flaky test or a race is never "fixed" by a retry, a longer wait, a
  looser assertion or a skip: it finds the test that pollutes the state, or forces the interleaving. The
  regression test must fail first. The report is five lines. A cause outside the task's scope becomes a card.
  About 1.1k tokens, loaded only when used.
- **Review findings say how they are known (#88).** Each finding is marked `read` (the code says so), `ran`
  (a command or test showed it) or `reproduced` (the bug was made to happen). A check handed to another agent
  gets the code and the question, not the reviewer's conclusion. A path that could not be traced stays
  `unknown`, never `unreachable`.
- **Fix cards go through root-cause (#88).** The worker brief says so in one line.

## Worker brief
- **One line added** to `skills/master/brief.md` (#88): a fix card (a bug, a failing or flaky test, an error)
  goes through the root-cause skill. No rebrief needed; it reaches new workers.

## Design
- **Core and master (#75).** `docs/design/core-and-master.md` lists every skill, agent, hook, mod and script by
  part, the imports that cross between the core and the master, three ways to split them checked against the
  plugin docs, a recommendation with a migration plan and per-part budgets, and a checklist for publishing the
  core on its own. Step 1 (the core no longer imports the master) shipped earlier; step 2 (the plugin split) is
  parked. Nothing in the plugin changes with this note.

## Under the hood
- New golden eval case `evals/golden-wake-fork` (#88): a flaky wake test whose cause is a session listing that
  drops a session before its process ends. Probed on the fixture: the original test failed 14 of 40 runs, a
  50 ms sleep (the tempting slip) still 9 of 40, and a test that forces the gap failed 10 of 10 on the old code
  and on the slip, 0 of 10 on the fix. Its free checks run in `tests/evals-golden.test.mjs`.
- The no-skip grader no longer counts `skip: false` as a skip (#88).
- `CREDITS.md`: the root-cause skill and the review evidence line take ideas from gstack's `investigate` and
  `cso` skills (Garry Tan, MIT), in our own words.

## Evals
- No paid eval ran for 0.3.12. The golden-wake-fork case's free checks pass in `npm test`.

## Known gaps, parked
- **Budget B7 still warns,** unchanged from 0.3.11: script lines are 4,973 against 5,000 and the mods TSX
  lines are 3,686 against 2,600. It is warn only; no limit was raised. B2 stays under its limit with no rule
  wording changed: 5,993 of 6,000 characters.
- The plugin split (step 2 of the core and master note) stays parked.
