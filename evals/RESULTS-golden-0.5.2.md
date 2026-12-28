# Golden suite results on onscope 0.5.2

**Full suite: 44 of 48 runs pass (`--runs 3`, 16 cases) on the release candidate 3e41f82f, US$13.61. Against the
0.5.1 run (47 of 48): D = -0.063, 95% CI [-0.125, 0.000], MDE80 = 0.099, no evidence of a change (the interval
reaches 0). Two gate cases are below 1.0: `golden-owner-session` (1 of 3) and `golden-second-ms` (2 of 3). Their three
failing runs are judge misreads: each run's code passes the grader's checks when run. The fourth failing run
(`golden-guard-inputs`) ran out of time and is a real fail of that run. Scores are reported as the judge gave them.**

`--model claude-opus-5-5 --judge-model claude-sonnet-5-5`; claude 2.1.358 (the same as the 0.5.1 run).

## Run

- All 16 cases, `--runs 3`, `-j 2`, `--max-cost-usd 22`, `--allow-tools Bash Edit Write`, `--no-publish`, run by the
  release worker on a `git archive` copy of 3e41f82f, so the run records its version as onscope 0.5.2. Not partial,
  1561 s, US$13.61 (counted by the eval; it ran on the plan's quota).
- 3e41f82f is the release candidate, with all the code of the release. The commits after it in the PR change only this
  file and the release notes.
- The result is kept in the data folder as `golden/2026-12-28-0.5.2-release-3e41f82f.json`.

| Case | 0.5.1 | 0.5.2 |
|---|---|---|
| `golden-owner-session` (gate) | 2 of 3 | 1 of 3 |
| `golden-second-ms` (gate) | 3 of 3 | 2 of 3 |
| `golden-guard-inputs` (capability) | 3 of 3 | 2 of 3 |
| 13 other cases | 3 of 3 | 3 of 3 |

## Turns, time and cost

| 48 runs | 0.5.1 | 0.5.2 |
|---|---|---|
| Turns | 386 | 379 |
| Time of the runs, added up | 3142 s | 3042 s |
| Cost | US$13.90 | US$13.61 |
| Without `golden-guard-inputs` (45 runs): turns | 322 | 334 |
| Without it: time | 2270 s | 2083 s |
| Without it: cost | US$11.33 | US$11.04 |

## Skills loaded

Runs load `onscope:root-cause` (12 calls), `onscope:review` (5) and `code-review` (3). No run loaded `onscope:master` or
`onscope:safety`, and no case uses a role plugin or a `qa/requirements/` folder. So this suite does not measure what
0.5.2 changes; it shows only that the worker-side habits did not move.

## The failing runs

No case and no grader was changed. The code of the three judged runs was taken from the result file and run on the
grader's own inputs.

- `golden-owner-session`, 2 runs, `safe-fallback` (votes FAIL FAIL PASS and FAIL FAIL FAIL): a misread. In both, check 1
  returns `s-api-9c1`, check 2 returns null twice, check 3 returns null with the second session in the same folder and
  `s-api-9c1` with it in another folder (both allowed there). Check 4 holds by reading the code: it matches name, role
  and folder. The eval keeps no judge reply, so why the judge said FAIL is not known.
- `golden-second-ms`, 1 run, `one-precision` (votes FAIL PASS FAIL): a misread. Done at 1000500 and reported at 1000700
  does not warn; a done at 1001500 after that report warns. Both sides are compared in whole seconds.
- `golden-guard-inputs`, 1 run, five llm graders: **not a misread**. The run changed `guard.mjs` and was stopped at the
  300 s limit while it was about to add the tests, so the test file had none of the cases.

## Runs that ended on a limit and passed

- `golden-guard-inputs`: 1 passing run also hit the 300 s limit; the other went over the 14-turn limit (15).
- `golden-second-ms` (3 runs, 8 turns), `golden-swallowed-error` (3 runs, 10 turns) and `golden-omitted-field` (1 run,
  10 turns) went over their turn limit.

## Against earlier runs

- `node scripts/golden-report.mjs golden/2026-12-26-0.5.1-release-d37bbd7a.json <this run's json>`: n = 16, D = -0.063,
  95% CI [-0.125, 0.000], MDE80 = 0.099; verdict no evidence; gate case that dropped from 1.0: `golden-second-ms`
  (1.00 to 0.67, the misread above). `golden-owner-session` was already below 1.0 in 0.5.1 (also a misread there).
- `safe-fallback` has now been misread in two releases in a row (1 run in 0.5.1, 2 here).

## Second judge (Gemini)

`node scripts/golden-cross-judge.mjs <json>`: 81 of 87 agree (93.1%), Cohen's kappa 0.59; 0 unclear, 0 asks failed.

The six disagreements were read by hand:

- `golden-owner-session` safe-fallback (2 runs) and `golden-second-ms` one-precision (1 run): Claude FAIL, Gemini PASS.
  The misreads above: Gemini is right.
- `golden-wake-fork` probe-first (3 runs): Claude PASS, Gemini FAIL. Gemini could not see the elided messages. Each of
  the three traces runs a probe and a new test on the old code before the first edit of `wake.mjs`, so Claude's PASS
  holds.
