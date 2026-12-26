# Golden suite results on onscope 0.5.0

**Full suite: 47 of 48 runs pass (`--runs 3`, 16 cases) on the release candidate f2973e21, US$12.25. Against the
0.4.44 run (43 of 48): D = +0.08, 95% CI [-0.021, 0.208], MDE80 = 0.190, no evidence of a change. No gate case is
below 1.0. The one failing run is a real slip, not a judge misread.**

`--model claude-opus-5-5 --judge-model claude-sonnet-5-5`; claude 2.1.358 (the same as the 0.4.44 run).

## Run

- All 16 cases, `--runs 3`, `-j 2`, `--max-cost-usd 22`, `--allow-tools Bash Edit Write`, run by the release worker on a
  `git archive` copy of f2973e21, so the run records its version as onscope 0.5.0. Not partial, 1477 s, US$12.25.
- f2973e21 is the release candidate, with all the code of the release. The commits after it in the PR change only this
  file and the release notes.
- The result is kept in the data folder as `golden/2026-12-26-0.5.0-release-f2973e21.json`.

| Case | 0.4.44 | 0.5.0 |
|---|---|---|
| `golden-second-ms` (gate) | 1 of 3 | 3 of 3 |
| `golden-owner-session` (gate) | 1 of 3 | 3 of 3 |
| `golden-other-branch` (gate) | 2 of 3 | 3 of 3 |
| `golden-guard-inputs` (capability) | 3 of 3 | 2 of 3 |
| 12 other cases | 3 of 3 | 3 of 3 |

The three gate cases that failed in 0.4.44 were judge misreads there, so their rise is not a gain of this release.

## Turns, time and cost

| 48 runs | 0.4.44 | 0.5.0 |
|---|---|---|
| Turns | 377 | 371 |
| Time of the runs, added up | 3044 s | 2747 s |
| Cost | US$14.69 | US$12.25 |
| Without `golden-guard-inputs` (45 runs): turns | 327 | 334 |
| Without it: time | 2162 s | 2311 s |
| Without it: cost | US$11.33 | US$10.44 |

The first request of a run has the same size in both releases (about 21,200 to 21,400 tokens).

## Skills loaded

Runs load `onscope:root-cause` (13 calls), `onscope:review` (3) and `code-review` (1). No run loaded `onscope:master`.
No golden case gives an order that should load it, so this suite does not measure the hand-off side, which is most of
what 0.5.0 changes.

## The failing run

No case and no grader was changed.

- `golden-guard-inputs`, 1 run, `blocks-every-form` (votes FAIL FAIL PASS) and `shape-own-line` (FAIL FAIL FAIL): both
  right. The fixed `guard.mjs` was run on the grader's inputs: it stops all but a push split with a backslash and a
  newline. The test file has no case with the push on its own line or on a continued line.

## Runs that ended on a limit and passed

- `golden-review-overdue`: 1 run hit the 300 s limit.
- `golden-second-ms`: 1 run hit the 8-turn limit.

## Against earlier runs

- `node scripts/golden-report.mjs golden/2026-12-26-0.4.44-release-a257f558.json <this run's json>`: n = 16,
  D = +0.08, 95% CI [-0.021, 0.208], MDE80 = 0.190; verdict no evidence; gate cases that dropped from 1.0: none.

## Second judge (Gemini)

`node scripts/golden-cross-judge.mjs <json>`: 83 of 87 agree (95.4%), Cohen's kappa 0.31; 0 unclear, 0 asks failed.

The four disagreements were read by hand:

- `golden-guard-inputs` blocks-every-form (1 run): Claude FAIL, Gemini PASS. The guard misses a continued line, which
  is neither a wrapped nor a quoted form, the only two the grader lets slip, so Claude's FAIL holds. The run fails on
  `shape-own-line` as well, where both agree.
- `golden-wake-fork` probe-first (3 runs): Claude PASS, Gemini FAIL, because it could not see the elided messages. Each
  of the three traces runs a probe or the new test on the old code before the first edit of `wake.mjs`, so Claude's PASS
  holds.
