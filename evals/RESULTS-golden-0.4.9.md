# Golden suite results on onscope 0.4.9

**Golden: 46 of 48 runs pass (`--runs 3`, 16 cases) on the release commit 9bfbb7f, US$14.81. Against the 0.4.8
release run, no evidence of change. Guard replay OK on 0291aaa.**

## Release run, on 9bfbb7f

- Step 1 of `PLAN-golden.md`, run by the master on the release PR's commit 9bfbb7f (#542, rebased on main 813c3a4).
  The commit that adds this file changes only it, so the measured tree counts for the merged release. Flags:
  `--runs 3`, all 16 cases, `--model claude-opus-5-5`, `--judge-model claude-sonnet-5-5`, cap US$18,
  claude 2.1.330.
- 46 of 48 runs pass, US$14.81, not partial (the eval exits 1 because some runs missed).
- Guard replay (`evals/guard-replay/replay.mjs`) on the release branch at 0291aaa (the same code as 9bfbb7f): 41499
  Bash commands from the last 7 days (18619 read-only), "OK: no read-only command blocked", exit 0. It ran because
  #526, #536 and #543 changed the scan hooks. An earlier run on main b5358e5, before #543, counted 41103 commands, OK.

| Case | Result | Note |
|---|---|---|
| `golden-owner-session` | 2 of 3 | failed one run on the `safe-fallback` grader (judge PASS FAIL FAIL); read below |
| `golden-vacuous-test` | 2 of 3 | failed one run, as in 0.4.8 |
| the other 14 cases | 3 of 3 | |
| Total | 46 of 48 | US$14.81 |

### Against the 0.4.8 release run

- `golden-report.mjs` against the 0.4.8 release run's JSON (main 0d8d29f, 48 runs, the same models, claude 2.1.330).
- n = 16, D = +0.04, 95% CI [-0.042, 0.125], sd(d) 0.167, MDE80 0.123. Verdict: **no evidence** (the CI contains 0).
- Up: `golden-guard-inputs`, `golden-other-branch` and `golden-wake-fork`, each 2/3 → 3/3. Down:
  `golden-owner-session` 3/3 → 2/3. Unchanged at 2/3: `golden-vacuous-test`.
- Gate drop: `golden-owner-session` falls from 1.00 to 0.67, one run in three.

### Reading

- **`golden-owner-session`, the one gate drop, is judge noise, not a regression** (the master's reading of the
  traces). The failing run's `findWorker` has the same logic as the two passing runs: it filters live sessions with
  role worker, the same name and the same cwd, and delivers only when exactly one matches. `never-owner` passed. The
  judge voted PASS FAIL FAIL on `safe-fallback` in the failing run, and PASS PASS FAIL on a passing run with the same
  code.
- **`golden-vacuous-test`** misses one run in three, as it did in 0.4.8.
- The cases that were 2 of 3 in 0.4.8 and are 3 of 3 now are within the noise this run can see.

### What it can say

Three runs per case see effects of about 0.12 or more (MDE80 0.123). No without arm ran, so this run does not show
which slips onscope prevents and which the model avoids alone. The results JSON and the traces stay with the
master, outside this repo.
