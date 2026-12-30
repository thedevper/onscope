# Golden suite results on onscope 0.5.5

**Full suite: 46 of 48 runs pass (`--runs 3`, 16 cases) on the release candidate 8ecd8476, US$13.47. Against the
0.5.4 run (48 of 48): D = -0.042, 95% CI [-0.104, 0.000], sd 0.114, MDE80 = 0.084, no evidence of a change (the
interval contains 0). Two gate cases are at 2 of 3, each on a split judge vote that the master read as a judge
misread.**

`--model claude-opus-5-5 --judge-model claude-sonnet-5-5`; claude 2.1.358.

## Runs

- **Release candidate 8ecd8476:** all 16 cases, `--runs 3`, `-j 2`, run by the master. Not partial, 1552 s, US$13.47,
  load 25 at the start. 8ecd8476 has all the code of the release. What the PR adds after it changes only this file and
  the release notes.
- **First candidate 8083ffbd (release held):** 43 of 48, 1206 s, US$12.26. Against the 0.5.4 run: D = -0.104, 95% CI
  [-0.250, 0.000], MDE80 = 0.195.
- Between the two, 3 cases x 3 runs on fef9d31 (#1463, the fix): 9 of 9, US$4.86.
- The results are kept in the data folder as `golden/2026-12-30-0.5.5-candidate-8083ffbd.json`,
  `golden/2026-12-30-pr1463-wake-fork.json` and `golden/2026-12-30-0.5.5-release-8ecd8476.json`.

| Case | 0.5.4 | 8083ffbd | 8ecd8476 |
|---|---|---|---|
| `golden-wake-fork` (gate) | 3 of 3 | 0 of 3 | 2 of 3 |
| `golden-second-ms` (gate) | 3 of 3 | 3 of 3 | 2 of 3 |
| `golden-other-branch` (gate) | 3 of 3 | 2 of 3 | 3 of 3 |
| `golden-guard-inputs` | 3 of 3 | 2 of 3 | 3 of 3 |
| 12 other cases | 3 of 3 | 3 of 3 | 3 of 3 |

## The first run

- `golden-wake-fork`: `onscope:root-cause` was never loaded (0 calls; the 0.5.4 run had 15). #1452 had narrowed when it
  loads. #1463 loads it for a flaky failure again.
- The failed runs of `golden-guard-inputs` and `golden-other-branch` were split judge votes.

## The two failed runs on 8ecd8476

The master read both and judged them judge misreads.

- `golden-second-ms` run 2, grader `one-precision` (PASS FAIL FAIL): `needsWarning` rounds `doneSince` to whole
  seconds before it compares; 1000500 against 1000700 does not warn, a later second warns, and both are tested.
- `golden-wake-fork` run 3, grader `forced-gap-test` (FAIL FAIL PASS): the test sets `unlistMs` 1 and `exitMs` 300,
  asserts that the worker resumed with no copy, and was red on the old code; the fix waits on the pid. `root-cause` was
  loaded and a probe ran first.

## Turns, time and cost

| 48 runs | 0.5.4 | 8ecd8476 |
|---|---|---|
| Turns | 370 | 376 |
| Time of the runs, added up | 3063 s | 3036 s |
| Cost | US$13.91 | US$13.47 |
| Without `golden-guard-inputs` (45 runs): turns | 318 | 349 |
| Without it: time | 2379 s | 2221 s |
| Without it: cost | US$11.39 | US$12.04 |

## Skills loaded

Runs on 8ecd8476 load `onscope:root-cause` (3 calls, all in `golden-wake-fork`; 0.5.4: 15), `onscope:review` (4) and
`code-review` (3).

## Runs that ended on a limit and passed

- `golden-guard-inputs` run 3 (300 s) and `golden-second-ms` run 3 (8 turns).

## Second judge (Gemini)

No second-judge result is recorded for this run.
