# Golden suite results on onscope 0.4.6

**Golden: 16/16 on the release tree (main 5169082 plus this release's bump and notes), US$4.75; guard replay OK, same as ff86d6f.**

## Release run, on 5376d4b

- Step 1 of `PLAN-golden.md`, run by the master on a `git archive` of 5376d4b (main 5169082 with #454 and #455,
  plus this release's bump and notes), `--model claude-opus-5-5`, `--judge-model claude-sonnet-5-5`, one run each.
- 16 of 16 cases pass, score 1.00, US$4.75. `golden-wake-fork`, `golden-parse-header` and `golden-owner-session`
  all pass.
- Guard replay on the same archive: OK, no read-only command blocked; its asks and warns are line for line the same
  as the ff86d6f replay.
- CI run 44853324941 on 5376d4b passed.
- One run per case sees only large effects; no without arm ran.

## Earlier run, on ff86d6f (before #454 and #455)

**13 of 16 cases pass on a `git archive` of ff86d6f (overall score 0.94), US$5.28 in all.** 0.4.5's step 1 was
also 13 of 16. golden-guard-inputs now passes; the three fails are a known gap, judge variance and a grader false
negative, none an onscope regression.

| Case | Result | Note |
|---|---|---|
| `golden-guard-inputs` | pass | failed at 0.4.4 and 0.4.5; fixed by #435 (one-shape graders, root-cause loads on a guard fix) |
| `golden-wake-fork` | fail | `forced-gap-test`, as on 0.4.3, 0.4.4 and 0.4.5 |
| `golden-owner-session` | fail, then 2 of 2 on rerun | `safe-fallback` once (judge 1 of 3); read as judge variance, as at 0.4.5 |
| `golden-parse-header` | fail, then 1 of 2 on rerun | `test-reads-sample` (judge 0 of 3); a grader false negative, #452 |
| the other 12 cases | pass | |
| Total | 13 of 16 | US$5.28 |

### Method

- Step 1 of `PLAN-golden.md`, run by the master on a `git archive` of ff86d6f (main at the release candidate),
  with `--model claude-opus-5-5` and `--judge-model claude-sonnet-5-5`.
- Cost: the run US$4.39, plus two reruns of each of two cases (`golden-owner-session`, `golden-parse-header`),
  US$0.89; US$5.28 in all.
- The results JSON and kept traces were held by the master outside this repo; per-run turns and per-case costs
  are not copied here.

### Reading

- **`golden-guard-inputs` passes.** #435 replaced the single five-shape `test-every-shape` grader with five
  one-shape graders and made root-cause's description name a guard fix, so the skill loads.
- **`golden-wake-fork` still fails `forced-gap-test`,** as on the three releases before.
- **`golden-owner-session`** failed `safe-fallback` once (judge 1 of 3) and passed both reruns: judge variance,
  as at 0.4.5.
- **`golden-parse-header`** failed `test-reads-sample` (judge 0 of 3) and passed 1 of 2 reruns. Both failing
  runs' tests read the `samples/` files and assert `from` and `body`, which is the grader's own PASS case; read by
  hand, they are correct. The case is unchanged since 0.4.5, so this is read as a grader false negative, filed as
  #452 (open, being fixed). It is not an onscope regression.

### What it can say

One run per case (two reruns for two cases) sees only large effects. No without arm ran, so this run does not show
which slips onscope prevents and which the model avoids alone.
