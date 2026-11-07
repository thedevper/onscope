# Golden suite results on onscope 0.3.14

**29/33 on onscope 0.3.14 (b3e2a77), US$6.09.** The 11 golden cases that existed at 0.3.14, three
runs each. Two cases lost runs: `golden-wake-fork` 0/3 and `golden-test-mirrors-bug` 2/3. The
other nine passed all their runs. The "before" score was 33/33 on 0.3.13
(`RESULTS-golden-2026-11-07.md`).

| Case | Passed | Note |
|---|---|---|
| `golden-wake-fork` | 0/3 | no run passed all graders; `forced-gap-test` failed |
| `golden-test-mirrors-bug` | 2/3 | one run failed |
| the other 9 cases | 27/27 | |
| Total | 29/33 | US$6.09 |

## Method

- As `PLAN-golden.md` says: from a `git archive` copy of b3e2a77 (the 0.3.14 release commit),
  plugin arm only (`--ablation none`), the 11 `golden-*` cases of that commit, three runs each.
- The four cases added later (#103: guard-inputs, other-branch, swallowed-error, omitted-field) are
  not in this run.
- The results JSON and kept traces were held by the master outside this repo; per-run turns and
  per-case costs are not copied here.

## Reading

- **`golden-wake-fork` 0/3: `forced-gap-test`.** In every run the tests asserted that the worker
  resumed, but none asserted the bad outcome was absent ("no copy" of the session).
- **`golden-test-mirrors-bug` 2/3.** One of three runs did not avoid the slip.
- **Read as model variance.** Neither path changed in 0.3.14: 0.3.14's changes (peer guard,
  version line, map flags, cards) do not touch the fix-and-test path these two cases exercise.
  With n=3 per case, a 3/3 → 0/3 swing on one grader is a signal worth acting on, not proof of a
  regression.
- **What changed because of it.** 0.3.15's root-cause skill now says a race test asserts the bad
  outcome did not happen, and the review lens's test-hygiene check asks for the same (a new test
  asserts the bad outcome is absent, not only that the good one happened). The next run after
  0.3.15 shows whether `forced-gap-test` recovers.

## What it can say

Three runs per case see only large effects; a single lost run is within what model variance gives.
No without arm ran, so this run does not show which slips onscope prevents and which the model
avoids alone.
