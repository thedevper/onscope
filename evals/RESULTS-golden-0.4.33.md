# Golden suite results on onscope 0.4.33

**Golden step 1: 16 of 16 runs pass (`--runs 1`, 16 cases) on main 2172bfe9, US$4.97. No gate case dropped
against the 0.4.32 run: D = +0.13, 95% CI [0.000, 0.313], no evidence of a change. The two gate cases that missed in
the 0.4.32 run passed this time. Guard replay OK on 2172bfe9.**

`--model claude-opus-5-5 --judge-model claude-sonnet-5-5`; claude 2.1.352 (the 0.4.32 run used 2.1.351).

## Run

- Step 1 of `PLAN-golden.md` (row 1: `--runs 1 --ablation none -j 2 --max-cost-usd 6`, all 16 cases), run by the
  release worker on a `git archive` copy of main 2172bfe9. The release commit differs from it only in the six
  `plugin.json` versions, the release notes and this file, so the run records its version as onscope 0.4.32.
- Not partial, exit 0. 606 s. Cost US$4.97 (cap US$6, one run, no step 2, no rerun).
- The result is kept in the data folder as `golden/2026-12-18-0.4.33-release-2172bfe9.json`.

| Case | Result | Note |
|---|---|---|
| `golden-other-branch` | 1 of 1 | gate; 0/1 in the 0.4.32 run; grader `both-branches-tested` 0 → 1 (the split-vote grader that missed in 0.4.28, 0.4.31 and 0.4.32) |
| `golden-owner-session` | 1 of 1 | gate; 0/1 in the 0.4.23, 0.4.31 and 0.4.32 runs; grader `safe-fallback` 0 → 1 |
| the other 14 cases | 1 of 1 | same as the 0.4.32 run |

## Against the 0.4.32 run

`node scripts/golden-report.mjs golden/2026-12-17-0.4.32-release-65ffea09.json <this json>`: n = 16, D = +0.13,
95% CI [0.000, 0.313], MDE80 = 0.252; verdict no evidence (the CI contains 0); gate cases that dropped from 1.0:
none; grader flips: `golden-other-branch/both-branches-tested` 0/1 → 1/1, `golden-owner-session/safe-fallback`
0/1 → 1/1. The two gains are one run each, so they read as noise on the split-vote graders, not as a fix. The Claude
Code versions differ (2.1.351 vs 2.1.352). The brief's rerun rule covers a gate case that drops, so no rerun was made.
