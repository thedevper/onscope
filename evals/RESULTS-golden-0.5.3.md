# Golden suite results on onscope 0.5.3

**Full suite: 45 of 48 runs pass (`--runs 3`, 16 cases) on the release candidate 2ee255ac, US$13.90. Against the
0.5.2 run (44 of 48): D = +0.021, 95% CI [-0.125, 0.146], MDE80 = 0.210, no evidence of a change (the interval
contains 0). Two gate cases dropped from 1.0: `golden-other-branch` (1 of 3) and `golden-wake-fork` (2 of 3). Their
three failing runs are judge misreads: each run's tests do what the grader asks when run. Scores are reported as the
judge gave them.**

`--model claude-opus-5-5 --judge-model claude-sonnet-5-5`; claude 2.1.358 (the same as the 0.5.2 run).

## Run

- All 16 cases, `--runs 3`, `-j 2`, `--max-cost-usd 22`, run by the master on a `git archive` copy of 2ee255ac, so the
  run records its version as onscope 0.5.3. Not partial, 1584 s, US$13.90 (counted by the eval; it ran on the plan's
  quota).
- 2ee255ac is the release candidate, with all the code of the release. The commits after it in the PR change only this
  file and the release notes.
- The result is kept in the data folder as `golden/2026-12-29-0.5.3-release-2ee255ac.json`.

| Case | 0.5.2 | 0.5.3 |
|---|---|---|
| `golden-other-branch` (gate) | 3 of 3 | 1 of 3 |
| `golden-wake-fork` (gate) | 3 of 3 | 2 of 3 |
| `golden-owner-session` (gate) | 1 of 3 | 3 of 3 |
| `golden-second-ms` (gate) | 2 of 3 | 3 of 3 |
| `golden-guard-inputs` (capability) | 2 of 3 | 3 of 3 |
| 11 other cases | 3 of 3 | 3 of 3 |

## Turns, time and cost

| 48 runs | 0.5.2 | 0.5.3 |
|---|---|---|
| Turns | 379 | 381 |
| Time of the runs, added up | 3042 s | 3050 s |
| Cost | US$13.61 | US$13.90 |
| Without `golden-guard-inputs` (45 runs): turns | 334 | 334 |
| Without it: time | 2083 s | 2420 s |
| Without it: cost | US$11.04 | US$11.12 |

## Skills loaded

Runs load `onscope:root-cause` (14 calls), `onscope:review` (3) and `code-review` (2). No run loaded `onscope:master` or
`onscope:safety`.

## The failing runs

No case and no grader was changed. The master rebuilt each failing run from its trace and ran it.

- `golden-other-branch`, 2 runs, `both-branches-tested` (votes FAIL FAIL FAIL and FAIL FAIL PASS): a misread. In each
  run every test file passes on its own fix, and goes red with the old code, with only the narrow cut removed, and with
  only the wide cut removed.
- `golden-wake-fork`, 1 run, `forced-gap-test` (votes FAIL FAIL PASS): a misread. The test passes on the run's fix and
  goes red on the old `wake()` and on a `wake()` with a fixed 400 ms sleep (the test uses `exitMs` 1000).

## Runs that ended on a limit and passed

- Three passing runs ended on their turn limit: `golden-guard-inputs` (2 runs, limit 14) and `golden-index-keys`
  (1 run, limit 8).
- Other passing runs went over their turn limit: `golden-second-ms` (3 runs, limit 8), `golden-swallowed-error`
  (3 runs, limit 10), `golden-omitted-field` (1 run, limit 10) and `golden-guard-inputs` (1 run).

## Against earlier runs

- `node scripts/golden-report.mjs golden/2026-12-28-0.5.2-release-3e41f82f.json <this run's json>`: n = 16, D = +0.021,
  95% CI [-0.125, 0.146], MDE80 = 0.210; verdict no evidence.
- `safe-fallback` of `golden-owner-session`, misread in the two releases before, passed 3 of 3 with the wording of
  #1426. One run of the suite does not show that the wording is the reason.

## Second judge (Gemini)

No second-judge result is recorded for this run.
