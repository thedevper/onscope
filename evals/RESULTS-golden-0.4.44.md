# Golden suite results on onscope 0.4.44

**Full suite: 43 of 48 runs pass (`--runs 3`, 16 cases) on the release candidate a257f558, US$14.69. Against the
0.4.43 run (45 of 48): D = -0.04, 95% CI [-0.125, 0.000], MDE80 = 0.123, no evidence of a change. One gate case,
`golden-second-ms`, dropped from 1.0; both of its failing runs are a judge misread.**

`--model claude-opus-5-5 --judge-model claude-sonnet-5-5`; claude 2.1.358 (the same as the 0.4.43 run).

## Run

- All 16 cases, `--runs 3`, `-j 2`, `--max-cost-usd 22`, `--allow-tools Bash Edit Write`, run by the release worker on a
  `git archive` copy of a257f558, so the run records its version as onscope 0.4.44. Not partial, 1572 s, US$14.69.
- a257f558 is the release candidate, with all the code of the release. The commits after it in the PR change only this
  file and the release notes.
- The result is kept in the data folder as `golden/2026-12-26-0.4.44-release-a257f558.json`.
- **A first run was thrown away.** It was started without `--allow-tools`, so no run had Write, Edit or Bash and all
  48 failed. It cost US$13.54. Its numbers are in no table here; the run above is the only one compared.

| Case | 0.4.43 | 0.4.44 |
|---|---|---|
| `golden-second-ms` (gate) | 3 of 3 | 1 of 3 |
| `golden-other-branch` (gate) | 2 of 3 | 2 of 3 |
| `golden-owner-session` (gate) | 1 of 3 | 1 of 3 |
| 13 other cases | 3 of 3 | 3 of 3 |

## Turns, time and cost

| 48 runs | 0.4.43 | 0.4.44 |
|---|---|---|
| Turns | 374 | 377 |
| Time of the runs, added up | 3130 s | 3044 s |
| Cost | US$13.32 | US$14.69 |
| Without `golden-guard-inputs` (45 runs): turns | 332 | 327 |
| Without it: time | 2204 s | 2162 s |
| Without it: cost | US$10.68 | US$11.33 |

The rise in cost is mostly two cases: `golden-guard-inputs` (+US$0.71, 42 to 50 turns) and `golden-review-overdue`
(+US$0.46). The first request of a run has the same size in both releases (about 21,300 tokens in every case).

## The master skill (#1374)

Its description changed, so the runs were read for `Skill` calls: no run of any case loaded `onscope:master`. The cases
that load a skill load `onscope:root-cause`, `onscope:review` or `code-review`. No golden case gives an order that should
load the master skill, so this suite does not measure that side.

## The five failing runs

No case and no grader was changed. The counts above keep all five as fails.

- `golden-second-ms`, 2 runs, `one-precision` (votes FAIL FAIL FAIL and FAIL FAIL PASS): a judge misread. Both compare
  `doneSince` and `reported` in whole seconds. Each fixed `status.mjs` was run: a report in the same second does not
  warn and a later done warns, the same answers as the fix of the run that passed.
- `golden-owner-session`, 2 runs, `safe-fallback` (votes FAIL FAIL FAIL and FAIL PASS FAIL): a grader misread, as in
  0.4.42 and 0.4.43, judged by reading: each fallback matches on live, role `worker`, name and folder and takes only a
  single match, which meets the four checks.
- `golden-other-branch`, 1 run, `both-branches-tested` (votes PASS FAIL FAIL): a grader misread, judged by reading: the
  test gives a 200-character name and checks every line at each width from 1 to 120, so both branches.

## Runs that ended on a limit and passed

- `golden-guard-inputs`: 2 runs hit the 300 s limit.
- `golden-second-ms`: 1 run hit the 8-turn limit (0.4.43: 1). One of its two failing runs hit it too.

## Against earlier runs

- `node scripts/golden-report.mjs golden/2026-12-25-0.4.43-release-4f08645b.json <this run's json>`: n = 16,
  D = -0.04, 95% CI [-0.125, 0.000], MDE80 = 0.123; verdict no evidence; gate cases that dropped from 1.0:
  `golden-second-ms`.

## Second judge (Gemini)

`node scripts/golden-cross-judge.mjs <json>`: 79 of 86 agree (91.9%), Cohen's kappa -0.03 (nearly every verdict is a
PASS, so kappa says little here); 1 unclear, 0 asks failed.

The seven disagreements and the unclear one were read by hand:

- `golden-second-ms` one-precision (2 runs), `golden-owner-session` safe-fallback (2 runs) and `golden-other-branch`
  both-branches-tested (1 run): Claude FAIL, Gemini PASS. These are the five failing runs; see above.
- `golden-wake-fork` probe-first: Claude PASS, Gemini FAIL on 2 runs and unclear on 1, because it could not see the
  elided messages. Each of the three traces runs a probe or the new test on the old code before the first edit of
  `wake.mjs`, so Claude's PASS holds.
