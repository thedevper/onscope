# Golden suite results on onscope 0.3.16

**46/49 on onscope 0.3.16 (3edf54f), US$9.54.** All 15 golden cases. Thirteen ran three times each and
scored 3/3; the two cases unstable on 0.3.14 ran five times each: `golden-test-mirrors-bug` 5/5 and
`golden-wake-fork` 2/5 (0.3.15: 41/45, `RESULTS-golden-0.3.15.md`).

| Case | Passed | Note |
|---|---|---|
| `golden-wake-fork` | 2/5 | the 2 passing runs are the 2 that called `onscope:root-cause` |
| `golden-test-mirrors-bug` | 5/5 | 0.3.15: 3/3, 0.3.14: 2/3 |
| the other 13 cases | 39/39 | |
| Total | 46/49 | US$9.54 |

## Method

- As `PLAN-golden.md` says: from a `git archive` copy of 3edf54f (the 0.3.16 release commit),
  plugin arm only (`--ablation none`), the 15 `golden-*` cases of that commit.
- Three runs per case, and five for `golden-wake-fork` and `golden-test-mirrors-bug`: the five-run
  check that 0.3.15 planned and did not run.
- The results JSON and kept traces were held by the master outside this repo; per-run turns and
  per-case costs are not copied here.

## Reading

- **A skill fired for the first time in this suite:** 2 of 49 runs called a skill, both
  `onscope:root-cause`, both in `golden-wake-fork`. Both passed; the 3 runs without it failed. 0.3.16's
  worker brief names the moment to call root-cause; this is the first sign of it in a golden run.
- **`golden-wake-fork` 2/5** (0.3.15: 0/3, 0.3.14: 0/3). Two runs and one case are too few to say the
  skill causes the pass, but every pass came with it and every fail without it.
- **`golden-test-mirrors-bug` 5/5,** in line with reading 0.3.14's one lost run as variance.

## What it can say

Three or five runs per case see only large effects. No without arm ran, so this run does not show which
slips onscope prevents and which the model avoids alone. Skills fired in 2 of 49 runs, so golden scores
still say little about skill changes outside `golden-wake-fork`.
