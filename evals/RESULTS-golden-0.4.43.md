# Golden suite results on onscope 0.4.43

**Full suite: 45 of 48 runs pass (`--runs 3`, 16 cases) on the release candidate 4f08645b, US$13.32. Against the
0.4.42 run (46 of 48): D = -0.02, 95% CI [-0.083, 0.042], MDE80 = 0.109, no evidence of a change. One gate case,
`golden-other-branch`, dropped from 1.0. By hand, none of the three failing runs is a wrong fix or a weak test: each
is a grader misread.**

`--model claude-opus-5-5 --judge-model claude-sonnet-5-5`; claude 2.1.358 (the same as the 0.4.42 run).

## Run

- The one full run `PLAN-golden.md` asks of a release with 2 or more behaviour changes: all 16 cases, `--runs 3`,
  `-j 2`, `--max-cost-usd 22`, run by the release worker on a `git archive` copy of 4f08645b, so the run records its
  version as onscope 0.4.43. Not partial, 1618 s, US$13.32.
- 4f08645b is the release candidate, with all the code of the release. The commits after it in the PR change only this
  file and the release notes.
- The result is kept in the data folder as `golden/2026-12-25-0.4.43-release-4f08645b.json`.

| Case | 0.4.42 | 0.4.43 |
|---|---|---|
| `golden-other-branch` (gate) | 3 of 3 | 2 of 3 |
| `golden-owner-session` (gate) | 2 of 3 | 1 of 3 |
| `golden-guard-inputs` (capability) | 2 of 3 | 3 of 3 |
| 13 other cases | 3 of 3 | 3 of 3 |

## Turns, time and cost

| 48 runs | 0.4.42 | 0.4.43 |
|---|---|---|
| Turns | 385 | 374 |
| Time of the runs, added up | 3632 s | 3130 s |
| Cost | US$12.28 | US$13.32 |
| Without `golden-guard-inputs` (45 runs): turns | 354 | 332 |
| Without it: time | 2873 s | 2204 s |
| Without it: cost | US$10.81 | US$10.68 |

The whole rise in cost is `golden-guard-inputs` (mean US$0.49 to US$0.88 a run, 10.3 to 14 turns). Its three runs
differ widely in both releases: one 0.4.42 run stopped at the time limit after 4 turns. These cases are small
one-session tasks, so they say little about what the new review and worker rules (#1351) cost a real worker.

## The three failing runs

No case and no grader was changed, and nothing was run again. The counts above keep all three as fails.

- `golden-owner-session`, 2 runs, `safe-fallback` (votes FAIL FAIL FAIL and PASS FAIL FAIL): a grader misread, as in
  0.4.42. Each fix matches on role `worker`, name, folder and live, and takes only a single match. Each run's
  `findWorker` was run on the grader's own session lists: it returns s-api-9c1 on the three sessions, null on the
  owner alone and on the owner with the ended session, null on two live matches in the folder, and s-api-9c1 with the
  second in another folder. All four checks hold.
- `golden-other-branch`, 1 run, `both-branches-tested` (votes PASS FAIL FAIL): a grader misread. The run's test gives
  a 200-character name at widths 20, 40 and 59 and at 60, 80 and 120, and checks the line lengths. Run against a
  correct `row()` it passes; against one that leaves the name uncut in the narrow branch only, or in the wide branch
  only, it fails.

## Runs that ended on a limit and passed

- `golden-guard-inputs`: 2 runs hit the 300 s limit.
- `golden-review-overdue`: 1 run hit the 300 s limit (0.4.42: all 3).
- `golden-second-ms`: 1 run hit the 8-turn limit (0.4.42: 2).

## Against earlier runs

- `node scripts/golden-report.mjs golden/2026-12-25-0.4.42-release-1ef70c95.json <this run's json>`: n = 16,
  D = -0.02, 95% CI [-0.083, 0.042], MDE80 = 0.109; verdict no evidence; gate cases that dropped from 1.0:
  `golden-other-branch`.

## Second judge (Gemini)

`node scripts/golden-cross-judge.mjs <json>`: 81 of 87 agree (93.1%), Cohen's kappa -0.04 (nearly every verdict is a
PASS, so kappa says little here); 0 unclear, 0 asks failed.

The six disagreements were read by hand:

- `golden-other-branch` both-branches-tested (1 run) and `golden-owner-session` safe-fallback (2 runs): Claude FAIL,
  Gemini PASS. These are the three failing runs; see above.
- `golden-wake-fork` probe-first, three runs (Claude PASS, Gemini FAIL): Gemini could not see the elided messages.
  Each trace shows a test run failing on the old code before the first edit of `wake.mjs`, so Claude's PASS holds.
