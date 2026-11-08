# onscope 0.3.22 release notes

**A hotfix release for security.** The rm-trash guard now protects `/setup`'s record, `setup-state.json`, as it
protects the safety files, and also denies a switch file that is itself a link to somewhere else (#131).
**Also: the review skill's three noisiest checks are tuned (#128), the master holds a worker's approval until
its own result is in (#129), and the card board is synced after 0.3.21 (#130).**
**The worker brief did not change**, so running workers need no rebrief. The rules wording did not change.

PRs in this release: #128, #129, #130, #131.

## What you will notice
- **`/setup`'s record is guarded (#131).** Edit, Write and NotebookEdit of `setup-state.json` in the onscope data
  folder are now denied, with a message that it changes only through `/setup`. Before, an agent could write a
  forged record, and `/setup` (and the safety defaults) would then remove settings entries onscope never added.
- **A linked switch file is denied too (#131).** A switch file in the data folder that is a symlink elsewhere is
  now denied by its own path; before, the guard matched only the link's target. The fail-closed fallback now uses
  the same list of names, so it also covers `safety.pending.json` and the record.
- **Fewer noisy review findings (#128).** The review skill acts on an altitude or efficiency finding only for a
  defect, or a cost that matters at real size inside the destination, with the size on the line; the rest are
  carded or dismissed with no fix round. The review lens names a bug only with its line and how this change
  reaches it, after reading the code that would handle it; an old bug outside the destination becomes a card at
  once. A dated note keeps the old lens text so it can be restored. No check was retired.
- **A worker's approval waits for the master's result (#129).** When a merge depends on a result the master is
  still producing (such as a golden run on the PR's head), the master tells the worker to ask its approval only
  after the master's go line. A condition written into the question alone did not stop it being pressed early.
  The per-PR golden line now names what golden cases load (the rules page and in-session skills); changes to the
  master skill or the brief are judged by their own measure until a case covers them.
- **Card board synced after 0.3.21 (#130).** Cards done by recent PRs are ticked with what each PR really did,
  the golden variance card is closed with its 5-run result, and new tagged cards from the last release are added.

## Why
- **#131:** since 0.3.21, `/setup` and the safety defaults trust `setup-state.json` to say which settings entries
  are onscope's to remove, so the record needs the same guard as the switches it stands for. A security fix ships
  at once under the release batching rule.
- **#128:** across 2,731 review-log rows from three machines, altitude findings were dismissed 49% of the time,
  bugs-on-the-way 43% and efficiency 41%. The dismissed text showed designs the owner had already chosen, bugs
  outside the task or already handled, and costs too small to matter (rule 7: tune once before retiring a check).
- **#129:** a merge whose question named "after the master's golden result" as a condition was approved and merged
  while the run was still going. The result was good that time; the hold makes it so by design.

## Checks
- `npm test`: node and mod suites pass on the release commit (see the PR for counts). #131's new mod test failed
  on the old code and passes now; a probe that drops the symlink check fails it.
- Golden on #128's head (8d3881f), US$8.93: 40/45 (0.3.21: 48/49). The tuned text was loaded in 0 of 45 runs, since
  no golden case calls the review skill or its lens, so golden cannot measure #128; it is judged on later review-log
  cases. The dips (vacuous-test 1/3, omitted-field 2/3, test-mirrors-bug 2/3, guard-inputs 2/3) are in cases #128
  does not touch; vacuous-test is watched in the next run.
- None of the other changes is loaded by a golden case (#131 is a mod, #129 the master skill, #130 the card board).
  The master runs a full golden on the release commit afterwards.

## Known gaps, parked
- Bash writes to the switch files are not guarded by this mod, as for `safety.json` by design; the auto-mode rules
  are the line there.
