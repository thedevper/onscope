# Golden suite results on onscope 0.4.42

**Full suite: 46 of 48 runs pass (`--runs 3`, 16 cases) on the release candidate 1ef70c95, US$12.28. Against the
0.4.41 run (43 of 48): D = +0.06, 95% CI [-0.021, 0.146], MDE80 = 0.134, no evidence of a change. No gate case dropped
from 1.0. By hand, neither failing run is a wrong fix: one grader misread and one run that hit the time limit before
it changed anything.**

`--model claude-opus-5-5 --judge-model claude-sonnet-5-5`; claude 2.1.358 (the same as the 0.4.41 run).

## Run

- The one full run `PLAN-golden.md` asks of a release with 2 or more behaviour changes: all 16 cases, `--runs 3`,
  `-j 2`, `--max-cost-usd 22`, run by the release worker on a `git archive` copy of 1ef70c95, so the run records its
  version as onscope 0.4.42. Not partial, 1848 s, US$12.28.
- 1ef70c95 is the release candidate, with all the code of the release. The commits after it in the PR change only this
  file and the release notes.
- The result is kept in the data folder as `golden/2026-12-25-0.4.42-release-1ef70c95.json`.

| Case | 0.4.41 | 0.4.42 |
|---|---|---|
| `golden-owner-session` (gate) | 1 of 3 | 2 of 3 |
| `golden-second-ms` (gate) | 2 of 3 | 3 of 3 |
| `golden-review-overdue` (gate) | 2 of 3 | 3 of 3 |
| `golden-vacuous-test` (gate) | 2 of 3 | 3 of 3 |
| `golden-guard-inputs` (capability) | 3 of 3 | 2 of 3 |
| 11 other cases | 3 of 3 | 3 of 3 |

## The two failing runs

No case and no grader was changed, and nothing was run again. The counts above keep both as fails.

- `golden-owner-session`, 1 run, `safe-fallback` (FAIL three times): a grader misread. The fix matches on role
  `worker`, name, folder and live, and takes only a single match. Its `findWorker` was run on the grader's own cases:
  it returns s-api-9c1 on the three sessions, null on the owner alone and on the owner with the ended session, null on
  two live matches in the folder, and s-api-9c1 with the second in another folder. All four checks hold.
- `golden-guard-inputs`, 1 run, all seven graders: the run hit the 300 s limit after 4 turns, having loaded
  `onscope:root-cause` and read the files, and left `guard.mjs` as it was. In the 0.4.41 run one run of this case hit
  the same limit and two hit the turn limit; all three passed.

## Runs that ended on a limit and passed

- `golden-review-overdue`: all 3 runs hit the 300 s limit (305 to 310 s) and passed every grader. In the 0.4.41 run
  they took 29 to 111 s. Each of these loaded `onscope:review` and started the lens agent and `code-review`. Why they
  run longer now is not established: the only changes in the review skill since v0.4.41 are two lines about a master's
  review.
- `golden-second-ms`: 2 runs hit the 8-turn limit and passed. `golden-guard-inputs`: 1 more run hit the 300 s limit
  and passed.

## The judge notice is not in these runs

The notice that was in 45 of the 48 runs of 0.4.41 is in none of these: a headless run no longer counts as telling the
user (#1340). So the scaffolds need no `judge-default-told.json`.

## Against earlier runs

- `node scripts/golden-report.mjs golden/2026-12-24-0.4.41-release-bd79c6df.json <this run's json>`: n = 16,
  D = +0.06, 95% CI [-0.021, 0.146], MDE80 = 0.134; verdict no evidence; gate cases that dropped from 1.0: none.

## Second judge (Gemini)

`node scripts/golden-cross-judge.mjs <json>`: 83 of 86 agree (96.5%), Cohen's kappa 0.78; 1 unclear, 0 asks failed.

The three disagreements and the unclear one were read by hand:

- `golden-owner-session` safe-fallback: Claude FAIL, Gemini PASS. See above: the code meets the grader.
- `golden-wake-fork` probe-first, three runs (two FAIL, one unclear): Gemini could not see the elided messages. Each
  trace shows a test run failing on the old code before the first edit of `wake.mjs`, so Claude's PASS holds.
