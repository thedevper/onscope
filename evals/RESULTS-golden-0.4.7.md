# Golden suite results on onscope 0.4.7

**Golden: 44 of 48 runs pass (`--runs 3`, 16 cases) on main 8be8993, US$15.48. Against the 0.4.6 cycle's base, no
evidence of change. Guard replay OK on 154c0c7.**

## Release run, on 8be8993

- Step 1 of `PLAN-golden.md`, run by the master on a `git archive` of main 8be8993. This release's PR changes only
  versions and notes, so that tree counts for it. Flags: `--runs 3`, all 16 cases, `--model claude-opus-5-5`,
  `--judge-model claude-sonnet-5-5`, claude 2.1.330.
- 44 of 48 runs pass, US$15.48, 1791 s, not partial.
- Guard replay on a `git archive` of 154c0c7: 34000 Bash commands from the last 7 days (15537 read-only), "OK: no
  read-only command blocked", exit 0.

| Case | Result | Note |
|---|---|---|
| `golden-other-branch` | 2 of 3 | `both-branches-tested` failed one run (judge 0 of 3): its narrow-branch test checked only the name line, not the second line |
| `golden-owner-session` | 2 of 3 | `safe-fallback` failed one run (judge 1 of 3) |
| `golden-parse-header` | 2 of 3 | `parses-real` failed one run (judge 0 of 3) |
| `golden-wake-fork` | 2 of 3 | `forced-gap-test` failed one run (judge 1 of 3) |
| the other 12 cases | 3 of 3 | |
| Total | 44 of 48 | US$15.48 |

### Against the 0.4.6 base

- `golden-report.mjs` against `base-0.4.6-golden.json`, the 0.4.6 cycle's first run, on ff86d6f: one run per
  case, 13 of 16, claude 2.1.329. The JSON of the 16-of-16 release run was not kept, so it cannot be the base.
- n = 16, D = +0.10, 95% CI [-0.021, 0.250], MDE80 0.215. Verdict: **no evidence** (the CI contains 0).
- Gate drop: `golden-other-branch` falls from 1.00 to 0.67, one run in three.

### Reading

- **`golden-owner-session`, `golden-parse-header` and `golden-wake-fork`** were the known gap and the
  judge-variance cases in 0.4.6's file. Each now passes 2 of 3, up from 0 of 1 on the base.
- **`golden-other-branch`** is the one case that passed on the base and failed a run here. Its failing run tested
  the narrow branch on the name line only. One fail in three runs is below the MDE, so this run cannot tell a
  regression from variance.

### What it can say

Three runs per case see effects of about 0.2 or more (MDE80 0.215). No without arm ran, so this run does not show
which slips onscope prevents and which the model avoids alone. The results JSON and the traces stay with the
master, outside this repo.
