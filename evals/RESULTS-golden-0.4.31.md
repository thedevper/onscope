# Golden suite results on onscope 0.4.31

**Golden step 1: 14 of 16 runs pass (`--runs 1`, 16 cases) on main c998f55, US$4.43. A gate case dropped in that run: `golden-other-branch` 1/1 → 0/1 (grader `both-branches-tested`); a rerun at `--runs 3` passed 3 of 3 (US$0.65), so it is noise. No 0.4.30 baseline exists (no 0.4.30 result file in the data folder), so the comparison is against the 0.4.23 run: D = -0.06, 95% CI [-0.188, 0.000], no evidence of a change. Guard replay OK on c998f55.**

`--model claude-opus-5-5 --judge-model claude-sonnet-5-5`; claude 2.1.346 (the 0.4.23 run used 2.1.337).

## Run

- Step 1 of `PLAN-golden.md` (row 1: `--runs 1 --ablation none -j 2 --max-cost-usd 6`, all 16 cases), run by the
  release worker on a `git archive` copy of main c998f55. The release commit differs from it only in
  `.claude-plugin/plugin.json` and the release notes, so the run records its version as onscope 0.4.30.
- Not partial, exit 1 because two runs missed. Cost US$4.43.
- The result is kept in the data folder as `golden/2026-12-14-0.4.31-release-c998f55.json`.

| Case | Result | Note |
|---|---|---|
| `golden-other-branch` | 0 of 1 | gate; failed `both-branches-tested` (1/1 → 0/1). flaky in 0.4.28 too (1 → 0, then 3/3 on a rerun); rerun `--runs 3` on the same tree: 3 of 3, `both-branches-tested` 3/3, US$0.65 |
| `golden-owner-session` | 0 of 1 | gate; 0/1 in the 0.4.23 run too (judge votes split, a known flaky case) |
| `golden-guard-inputs` | 0 of 1 | capability tier; 0/1 before too; grader flips `shape-own-line` 0→1, `shape-quoted` 1→0 |
| the other 13 cases | 1 of 1 | |

## Against the 0.4.23 run

`node scripts/golden-report.mjs <0.4.23 json> <this json>`: n = 16, D = -0.06, 95% CI [-0.188, 0.000], MDE80 = 0.184;
verdict no evidence. The only gate case that dropped from 1.0 is `golden-other-branch`. Neither it nor
`golden-owner-session` and `golden-guard-inputs` were not rerun and their traces were not read. Total golden spend US$5.08 (4.43 + 0.65),
under the owner's US$6 cap.
