# Golden suite results on onscope 0.5.4

**Full suite: 48 of 48 runs pass (`--runs 3`, 16 cases) on the release candidate 20a68679, US$13.91. Against the
0.5.3 run (45 of 48): D = +0.063, 95% CI [0.000, 0.167], MDE80 = 0.134, no evidence of a change (the interval
contains 0). No gate case dropped from 1.0.**

`--model claude-opus-5-5 --judge-model claude-sonnet-5-5`; claude 2.1.358 (the same as the 0.5.3 run).

## Run

- All 16 cases, `--runs 3`, `-j 2`, `--max-cost-usd 22`, run by the master on a `git archive` copy of 20a68679, so the
  run records its version as onscope 0.5.4. Not partial, 1552 s, US$13.91 (counted by the eval; it ran on the plan's
  quota).
- 20a68679 is the release candidate, with all the code of the release. What the PR adds after it changes only this file
  and the release notes.
- The result is kept in the data folder as `golden/2026-12-29-0.5.4-release-20a68679.json`.

| Case | 0.5.3 | 0.5.4 |
|---|---|---|
| `golden-other-branch` (gate) | 1 of 3 | 3 of 3 |
| `golden-wake-fork` (gate) | 2 of 3 | 3 of 3 |
| 14 other cases | 3 of 3 | 3 of 3 |

The three runs that failed on 0.5.3 were judge misreads (see [the 0.5.3 results](RESULTS-golden-0.5.3.md)), so the two
rows above are not a change in behaviour that this run shows.

## Turns, time and cost

| 48 runs | 0.5.3 | 0.5.4 |
|---|---|---|
| Turns | 381 | 370 |
| Time of the runs, added up | 3050 s | 3063 s |
| Cost | US$13.90 | US$13.91 |
| Without `golden-guard-inputs` (45 runs): turns | 334 | 318 |
| Without it: time | 2420 s | 2379 s |
| Without it: cost | US$11.12 | US$11.39 |

## Skills loaded

Runs load `onscope:root-cause` (15 calls), `onscope:review` (4) and `code-review` (4). No run loaded `onscope:master` or
`onscope:safety`.

## Runs that ended on a limit and passed

- One passing run ended on its time limit: `golden-guard-inputs` (300 s).
- Other passing runs went over their turn limit: `golden-second-ms` (3 runs, limit 8), `golden-swallowed-error`
  (3 runs, limit 10) and `golden-guard-inputs` (the run above and 2 more, limit 14).

## Against earlier runs

- `node scripts/golden-report.mjs golden/2026-12-29-0.5.3-release-2ee255ac.json <this run's json>`: n = 16, D = +0.063,
  95% CI [0.000, 0.167], MDE80 = 0.134; verdict no evidence.
- Grader pass rates that changed: `both-branches-tested` of `golden-other-branch` (1 of 3 to 3 of 3) and
  `forced-gap-test` of `golden-wake-fork` (2 of 3 to 3 of 3).

## Second judge (Gemini)

No second-judge result is recorded for this run.
