# Golden suite results on onscope 0.4.32

**Golden step 1: 14 of 16 runs pass (`--runs 1`, 16 cases) on main 65ffea09, US$4.58. No gate case dropped
against the 0.4.31 run: D = +0.06, 95% CI [0.000, 0.188], no evidence of a change. The two misses are the same two
gate cases that missed in the 0.4.31 run. Guard replay OK on 65ffea09.**

`--model claude-opus-5-5 --judge-model claude-sonnet-5-5`; claude 2.1.351 (the 0.4.31 run used 2.1.346).

## Run

- Step 1 of `PLAN-golden.md` (row 1: `--runs 1 --ablation none -j 2 --max-cost-usd 6`, all 16 cases), run by the
  release worker on a `git archive` copy of main 65ffea09. The release commit differs from it only in the three
  `plugin.json` versions, the release notes and this file, so the run records its version as onscope 0.4.31.
- Not partial, exit 1 because two runs missed. 594 s. Cost US$4.58.
- The result is kept in the data folder as `golden/2026-12-17-0.4.32-release-65ffea09.json`.

| Case | Result | Note |
|---|---|---|
| `golden-other-branch` | 0 of 1 | gate; 0/1 in the 0.4.31 run too, so no drop. The fix passed (`both-branches-fit` 3 PASS votes, `narrow-cut`); `both-branches-tested` failed on split judge votes (FAIL PASS FAIL), the grader that missed in 0.4.28 and 0.4.31 and then passed 3/3 on reruns |
| `golden-owner-session` | 0 of 1 | gate; 0/1 in the 0.4.23 and 0.4.31 runs too; `never-owner` passed, `safe-fallback` failed (FAIL FAIL FAIL) |
| `golden-guard-inputs` | 1 of 1 | capability tier; 0/1 in 0.4.31; grader `shape-quoted` 0 → 1 |
| the other 13 cases | 1 of 1 | |

## Against the 0.4.31 run

`node scripts/golden-report.mjs golden/2026-12-14-0.4.31-release-c998f55.json <this json>`: n = 16, D = +0.06,
95% CI [0.000, 0.188], MDE80 = 0.184; verdict no evidence; gate cases that dropped from 1.0: none. The brief's
rerun rule covers a gate case that drops, so no rerun was made. Total golden spend US$4.58, under the owner's
US$18 cap.
