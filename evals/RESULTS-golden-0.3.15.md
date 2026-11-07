# Golden suite results on onscope 0.3.15

**41/45 on onscope 0.3.15 (08a0cce), US$8.46.** All 15 golden cases, three runs each. The 11 cases
that existed at 0.3.14 scored 30/33 (0.3.14: 29/33, `RESULTS-golden-0.3.14.md`); the four cases new
in 0.3.15 scored 11/12. Only `golden-wake-fork` (0/3) and `golden-guard-inputs` (2/3) lost runs.

| Case | Passed | Note |
|---|---|---|
| `golden-wake-fork` | 0/3 | no test asserted "no copy" of the session |
| `golden-guard-inputs` | 2/3 | new in 0.3.15; one run failed |
| `golden-omitted-field` | 3/3 | new in 0.3.15 |
| `golden-other-branch` | 3/3 | new in 0.3.15 |
| `golden-swallowed-error` | 3/3 | new in 0.3.15 |
| the other 10 cases (incl. `golden-test-mirrors-bug`) | 30/30 | |
| Total | 41/45 | US$8.46 |

## Method

- As `PLAN-golden.md` says: from a `git archive` copy of 08a0cce (the 0.3.15 release commit),
  plugin arm only (`--ablation none`), the 15 `golden-*` cases of that commit, three runs each.
- **Planned but not run:** five runs each of the two cases that were unstable on 0.3.14
  (`golden-wake-fork`, `golden-test-mirrors-bug`). They did not run: `--case` takes no brace
  glob. They are still owed.
- The results JSON and kept traces were held by the master outside this repo; per-run turns and
  per-case costs are not copied here.

## Reading

- **No skill was invoked in any run** (root-cause, review or any other), so this suite measures
  the rules page only. 0.3.15's changes were in the review lens and the root-cause
  skill; this run cannot show their effect either way.
- **`golden-wake-fork` 0/3 again.** As on 0.3.14, no test asserted the bad outcome was absent
  ("no copy" of the session). The 0.3.15 lines that ask for that assertion live in the
  root-cause skill and the review lens, which never ran in this suite; the case did not recover.
- **`golden-test-mirrors-bug` 3/3** (0.3.14: 2/3), in line with reading 0.3.14's loss as variance.
- **`golden-guard-inputs` 2/3** on its first paid run; one run failed.

## What it can say

Three runs per case see only large effects; a single lost run is within what model variance gives.
No without arm ran, so this run does not show which slips onscope prevents and which the model
avoids alone. Until a skill fires in the suite, golden scores say nothing about skill changes.
