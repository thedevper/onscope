# Golden suite results on onscope 0.3.21

**48/49 on #126's head (634f555), US$10.30, the best result so far.** All 15 golden cases. Thirteen ran
three times each and `golden-wake-fork` and `golden-guard-inputs` five times each. #126 (the root-cause
skill's description) is the only change in 0.3.21 that a golden case can see, so this run measures it
alone; 0.3.21 adds no other change the suite loads.

| Case | Passed | Note |
|---|---|---|
| `golden-wake-fork` | 5/5 | all 5 called `onscope:root-cause` (pooled 0.3.16-0.3.20: 7/18) |
| `golden-guard-inputs` | 4/5 | the one fail is `blocks-every-form` (pooled 0.3.15-0.3.20: 8/14) |
| the other 13 cases | 39/39 | |
| Total | 48/49 | US$10.30 |

## Method

- Run by the master on 634f555 as `PLAN-golden.md` says, before #126 merged to main: the 15 `golden-*`
  cases of that commit, one `--case` each for the two cases run five times.
- The results JSON and kept traces were held by the master outside this repo; per-run turns and
  per-case costs are not copied here.

## Reading

- **`onscope:root-cause` fired in 14 of 49 runs** (0.3.19: 3 of 49): `golden-wake-fork` 5,
  `golden-omitted-field` 3, `golden-second-ms` 3, `golden-swallowed-error` 2, `golden-guard-inputs` 1.
  The description now opens with the kind of task (a bug to fix, a flaky test, a red test to get green)
  instead of the skill's method, and the skill now fires in cases other than wake-fork.
- **`golden-wake-fork` 5/5.** Before #126 the case passed 7 of 18 runs pooled over 0.3.16-0.3.20, and every
  passing run was one that called the skill. At a 7/18 rate, 5 passes out of 5 happen by chance about 1% of
  the time.
- **No case went down.** `golden-guard-inputs` 4/5 sits inside its pooled range (8/14 before); its fail is the
  same check that failed on 0.3.19 and 0.3.20.

## What it can say

Three or five runs per case see only large effects. The wake-fork result is one such effect; the other
cases' passes say only that nothing large broke. No without arm ran, so this run does not show which slips
onscope prevents and which the model avoids alone.
