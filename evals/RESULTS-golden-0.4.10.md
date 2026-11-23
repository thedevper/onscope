# Golden suite results on onscope 0.4.10

**Golden: 47 of 48 runs pass (`--runs 3`, 16 cases) on the release commit 7b78fd3, US$14.78. Not compared with
`golden-report.mjs`: the 0.4.9 run's JSON was not kept on this Mac, so there is no D or CI. Guard replay OK on
39d94e6.**

## Release run, on 7b78fd3

- Step 1 of `PLAN-golden.md`, run by the master on a `git archive` copy of the release PR's head 7b78fd3 (#565). The
  commit that adds this file changes only it, so the measured tree counts for the merged release. Flags: `--runs 3`,
  all 16 cases, `-j 2`, `--model claude-opus-5-5`, `--judge-model claude-sonnet-5-5`, cap US$18, claude 2.1.330;
  1631 s.
- 47 of 48 runs pass, US$14.78, not partial (the eval exits 1 because one run missed).
- Two runs passed while hitting the turn cap: `golden-guard-inputs` (max turns 14) and `golden-second-ms` (max
  turns 8). A run counts as the eval scores it (`PLAN-golden.md`, Comparing two runs).
- Guard replay (`evals/guard-replay/replay.mjs`) on the release branch at 39d94e6 (the same code as 7b78fd3): 44227
  Bash commands from the last 7 days (19796 read-only), "OK: no read-only command blocked", exit 0. It ran because
  #564 changed which worker pushes ask.
- CI run 45169614897 on 7b78fd3: success.

| Case | Result | Note |
|---|---|---|
| `golden-wake-fork` | 2 of 3 | failed one run on the `forced-gap-test` grader (judge FAIL FAIL PASS) |
| the other 15 cases | 3 of 3 | |
| Total | 47 of 48 | US$14.78 |

### Against the 0.4.9 release run

- **No `golden-report.mjs` comparison:** the 0.4.9 release run's `--json` result was not kept on this Mac, so no D,
  CI or MDE could be computed. The case table of `RESULTS-golden-0.4.9.md` (46 of 48, the same models and claude
  2.1.330) is the only comparison, and it carries no statistics.
- Up: `golden-owner-session` and `golden-vacuous-test`, each 2/3 → 3/3. Down: `golden-wake-fork` 3/3 → 2/3, a gate
  case dropping from 1.00, one run in three.

### Reading

- **`golden-wake-fork`** is the one miss, on its llm grader `forced-gap-test` with a split judge (FAIL FAIL PASS).
  Whether it is a slip or judge noise was not read from the trace here.
- Each case that moved, up or down, moved by one run in three, which is within what one release run can show.
- Keep this run's `--json` result with the next release's, so 0.4.11 can be compared with `golden-report.mjs`.
