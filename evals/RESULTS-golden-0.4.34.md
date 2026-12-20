# Golden suite results on onscope 0.4.34

**Golden step 1: 16 of 16 runs pass (`--runs 1`, 16 cases) on the release PR head e082c0a, US$4.28. No gate case
dropped against the 0.4.33 run: D = 0.00, 95% CI [0.000, 0.000], no evidence of a change.**

`--model claude-opus-5-5 --judge-model claude-sonnet-5-5`; claude 2.1.353 (the 0.4.33 run used 2.1.352).

## Run

- Step 1 of `PLAN-golden.md` (row 1: `--runs 1 --ablation none -j 2`, all 16 cases, `--max-cost-usd 10`), run by the
  master on a `git archive` copy of the release PR head e082c0a, so the run records its version as onscope 0.4.34.
- Not partial, exit 0. 527 s. Cost US$4.28 (cap US$10, one run, no step 2, no rerun).
- The result is kept in the data folder as `golden/2026-12-20-0.4.34-release-e082c0a.json`.

| Case | Result | Note |
|---|---|---|
| all 16 cases | 1 of 1 | same as the 0.4.33 run |

## Against the 0.4.33 run

`node scripts/golden-report.mjs golden/2026-12-18-0.4.33-release-2172bfe9.json <this json>`: n = 16, D = 0.00,
95% CI [0.000, 0.000], MDE80 = 0.000; verdict no evidence (the CI contains 0); gate cases that dropped from 1.0:
none; grader flips: none. The Claude Code versions differ (2.1.352 vs 2.1.353).
