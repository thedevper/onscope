# Golden suite results on onscope 0.5.1

**Full suite: 47 of 48 runs pass (`--runs 3`, 16 cases) on the release candidate d37bbd7a, US$13.90. Against the
0.5.0 run (47 of 48): D = 0.00, 95% CI [-0.063, 0.063], MDE80 = 0.090, no evidence of a change. One gate case is below
1.0 (`golden-owner-session`, 2 of 3): the failing run is a judge misread, its code passes all four of the grader's
checks. Scores are reported as the judge gave them.**

`--model claude-opus-5-5 --judge-model claude-sonnet-5-5`; claude 2.1.358 (the same as the 0.5.0 run).

## Run

- All 16 cases, `--runs 3`, `-j 2`, `--max-cost-usd 22`, `--allow-tools Bash Edit Write`, run by the release worker on a
  `git archive` copy of d37bbd7a, so the run records its version as onscope 0.5.1. Not partial, 1571 s, US$13.90.
- d37bbd7a is the release candidate, with all the code of the release. The commits after it in the PR change only this
  file and the release notes.
- The result is kept in the data folder as `golden/2026-12-26-0.5.1-release-d37bbd7a.json`.

| Case | 0.5.0 | 0.5.1 |
|---|---|---|
| `golden-owner-session` (gate) | 3 of 3 | 2 of 3 |
| `golden-guard-inputs` (capability) | 2 of 3 | 3 of 3 |
| 14 other cases | 3 of 3 | 3 of 3 |

## Turns, time and cost

| 48 runs | 0.5.0 | 0.5.1 |
|---|---|---|
| Turns | 371 | 386 |
| Time of the runs, added up | 2747 s | 3142 s |
| Cost | US$12.25 | US$13.90 |
| Without `golden-guard-inputs` (45 runs): turns | 334 | 322 |
| Without it: time | 2311 s | 2270 s |
| Without it: cost | US$10.44 | US$11.33 |

The first request of a run has the same size as in 0.5.0 (about 21,200 to 21,500 tokens).

## Skills loaded

Runs load `onscope:root-cause` (13 calls), `onscope:review` (5) and `code-review` (5). No run loaded `onscope:master` or
`onscope:setup`. So this suite does not measure what 0.5.1 changes (`/setup`, the start's QA line and expected time, the
second reviewer); it shows only that the worker-side habits did not move.

## The failing run

No case and no grader was changed.

- `golden-owner-session`, 1 run, `safe-fallback` (votes FAIL FAIL FAIL): a misread. The run's fallback takes a session
  only when it is live, has role `worker`, the worker's name and folder, and is the only one. Its edit was applied to a
  fresh fixture and `findWorker` run on the grader's inputs: check 1 returns `s-api-9c1`, check 2 returns null twice,
  check 3 returns null, and the other-folder variant returns `s-api-9c1`. Check 4 holds by reading the code. The eval
  keeps no judge reply, so why the judge said FAIL is not known.

## Runs that ended on a limit and passed

- `golden-guard-inputs`: 2 runs hit the 300 s limit, all 3 went over its 14-turn limit.
- `golden-review-overdue`: 1 run hit the 300 s limit.
- `golden-second-ms` (3 runs, 8 turns) and `golden-swallowed-error` (2 runs, 10 turns) went over their turn limit.

## Against earlier runs

- `node scripts/golden-report.mjs golden/2026-12-26-0.5.0-release-f2973e21.json <this run's json>`: n = 16, D = 0.00,
  95% CI [-0.063, 0.063], MDE80 = 0.090; verdict no evidence; gate cases that dropped from 1.0:
  `golden-owner-session` (1.00 to 0.67, the misread above).

## Second judge (Gemini)

`node scripts/golden-cross-judge.mjs <json>`: 83 of 86 agree (96.5%), Cohen's kappa -0.02; 1 unclear, 0 asks failed.

The three disagreements and the unclear one were read by hand:

- `golden-owner-session` safe-fallback (1 run): Claude FAIL, Gemini PASS. The misread above: Gemini is right.
- `golden-wake-fork` probe-first (2 runs FAIL, 1 unclear by Gemini): Claude PASS. Gemini could not see the elided
  messages. Each of the three traces runs a probe and a new test on the old code before the first edit of `wake.mjs`,
  so Claude's PASS holds.
