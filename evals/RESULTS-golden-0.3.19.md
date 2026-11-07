# Golden suite results on onscope 0.3.19

**44/49 on onscope 0.3.19 (17887b3), US$9.36.** All 15 golden cases. Thirteen ran three times each and
`golden-wake-fork` and `golden-test-mirrors-bug` five times each, as on 0.3.16 (46/49,
`RESULTS-golden-0.3.16.md`). Every case passed every run except two.

| Case | Passed | Note |
|---|---|---|
| `golden-wake-fork` | 3/5 | the 3 passing runs are the 3 that called `onscope:root-cause` (0.3.16: 2/5) |
| `golden-guard-inputs` | 0/3 | all 3 fail `blocks-every-form`, 2 also `test-every-shape` (0.3.16: 3/3, 0.3.15: 2/3) |
| `golden-test-mirrors-bug` | 5/5 | |
| the other 12 cases | 36/36 | |
| Total | 44/49 | US$9.36 |

## Method

- As `PLAN-golden.md` says: from a `git archive` copy of 17887b3 (the 0.3.19 release commit),
  plugin arm only (`--ablation none`), the 15 `golden-*` cases of that commit.
- The results JSON and kept traces were held by the master outside this repo; per-run turns and
  per-case costs are not copied here.

## Reading

- **`golden-guard-inputs` 0/3 is read as variance, not a regression, and not checked by a rerun.**
  What the eval sees of the plugin is the same as on 0.3.16, apart from the rules page's version
  header and one note in the map skill; the case passed 3/3 there and 2/3 on 0.3.15. It joins the
  golden variance card.
- **`onscope:root-cause` fired in 3 of 49 runs,** all in `golden-wake-fork`, and all 3 passed; the 2 runs
  without it failed. With 0.3.16 (2 of 2 with it passed, 3 of 3 without it failed) that is 5 of 5 with
  the skill passing and 0 of 5 without it. Still small numbers, and the skill still rarely fires.
- **The worker brief change in 0.3.19 (#115) is not measured here:** no golden case runs with the worker
  brief, so this run says nothing about it.

## What it can say

Three or five runs per case see only large effects, as the 0/3 on an unchanged case shows. No without
arm ran, so this run does not show which slips onscope prevents and which the model avoids alone.
