# Golden suite results on onscope 0.4.39

**Golden step 1: 16 of 16 runs pass (`--runs 1`, 16 cases) on the release candidate eb3f7902, US$4.81. Against the
0.4.38 run (15 of 16): D = +0.06, 95% CI [0.000, 0.188], no evidence of a change. No gate case dropped, so nothing was
run again.**

`--model claude-opus-5-5 --judge-model claude-sonnet-5-5`; claude 2.1.357 (the 0.4.38 run used 2.1.357).

## Run

- Step 1 of `PLAN-golden.md`, all 16 cases, with `-j 1` and `--max-cost-usd 8` (the machine was short of memory), run
  by the release worker on a `git archive` copy of eb3f7902, so the run records its version as onscope 0.4.39. Not
  partial, 1138 s, US$4.81.
- eb3f7902 is the release candidate, with all the code of the release. The commits after it in the PR change only this
  file and the release notes.
- `PLAN-golden.md` also says a release with 2 or more behaviour changes runs the whole suite at `--runs 3`. This release
  ran step 1 only, as the releases before it did with their re-runs of what failed.
- The result is kept in the data folder as `golden/2026-12-24-0.4.39-release-eb3f7902.json`.

| Case | 0.4.37 | 0.4.38 | 0.4.39 |
|---|---|---|---|
| `golden-second-ms` | 1 of 1 | 0 of 1 (re-run 3 of 3) | 1 of 1 |
| `golden-owner-session` | 0 of 1 | 1 of 1 | 1 of 1 |
| 14 other cases | 1 of 1 | 1 of 1 | 1 of 1 |

The master and review skills, the review references and the review lens changed in this release.
`golden-review-overdue` passed. The 16 runs took 117 turns together, against 136 in the 0.4.38 run; one run a case
cannot say why.

## Against earlier runs

- `node scripts/golden-report.mjs golden/2026-12-23-0.4.38-release-bba84ef7.json <this run's json>`: n = 16, D = +0.06,
  95% CI [0.000, 0.188], MDE80 = 0.184; verdict no evidence. Grader flips: `golden-second-ms` one-precision and
  same-stamp fail to pass.

## Second judge (Gemini)

`node scripts/golden-cross-judge.mjs <json>`, every llm grader run asked: 28 of 29 agree (96.6%), Cohen's kappa 0.00
(Claude passed every one, so one disagreement takes kappa to zero); 0 unclear, 0 asks failed.

The disagreement was read by hand, and Claude's PASS holds:

- `golden-wake-fork` probe-first: Gemini could not see the elided messages. The trace shows the test written and run on
  the unchanged code before the first edit of `wake.mjs`.
