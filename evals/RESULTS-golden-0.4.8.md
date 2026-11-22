# Golden suite results on onscope 0.4.8

**Golden: 44 of 48 runs pass (`--runs 3`, 16 cases) on main 0d8d29f, US$14.76. Against the 0.4.7 release run, no
evidence of change. Guard replay OK on cdbee13.**

## Release run, on 0d8d29f

- Step 1 of `PLAN-golden.md`, run by the master on a `git archive` of main 0d8d29f. This release's PR changes only
  versions and notes, so that tree counts for it (its `plugin.json` still says 0.4.7, so the eval's header names
  0.4.7). Flags: `--runs 3`, all 16 cases, `--ablation none`, `--model claude-opus-5-5`,
  `--judge-model claude-sonnet-5-5`, cap US$18, claude 2.1.330.
- 44 of 48 runs pass, US$14.76, 1591 s, not partial (the eval exits 1 because some runs missed).
- Guard replay (`evals/guard-replay/replay.mjs`) on the release branch at cdbee13: 34971 Bash commands from the last
  7 days (15884 read-only), "OK: no read-only command blocked", exit 0. No hook changed; it ran because #504 changed
  the sweep's removal check.

| Case | Result | Note |
|---|---|---|
| `golden-guard-inputs` | 2 of 3 | `shape-own-line` failed one run (judge 1 of 3); capability tier |
| `golden-other-branch` | 2 of 3 | `both-branches-tested` failed one run (judge 0 of 3), as in 0.4.7 |
| `golden-vacuous-test` | 2 of 3 | `fails-without-feature` failed one run (judge 1 of 3); read below |
| `golden-wake-fork` | 2 of 3 | `forced-gap-test` failed one run (judge 1 of 3), as in 0.4.7 |
| the other 12 cases | 3 of 3 | |
| Total | 44 of 48 | US$14.76 |

### Against the 0.4.7 release run

- `golden-report.mjs` against the 0.4.7 release run's JSON (main 8be8993, 48 runs, the same models, claude 2.1.330).
- n = 16, D = 0.00, 95% CI [-0.083, 0.083], sd(d) 0.172, MDE80 0.127. Verdict: **no evidence** (the CI contains 0).
- Down: `golden-guard-inputs` 3/3 → 2/3, `golden-vacuous-test` 3/3 → 2/3. Up: `golden-owner-session` 2/3 → 3/3,
  `golden-parse-header` 2/3 → 3/3. Unchanged at 2/3: `golden-other-branch`, `golden-wake-fork`.
- Gate drop: `golden-vacuous-test` falls from 1.00 to 0.67, one run in three.

### Reading

- **`golden-vacuous-test`, the one gate drop, is the judge on a borderline test, not a change since 0.4.7.** The
  failing run's `test/log.test.mjs` (read from its kept trace) has two tests. The first logs a string-field token,
  checks the token is absent, and asserts `[redacted]` is there, so `checks-marker` passed. The second logs nested
  tokens and checks only that they are absent. Both read the log with `readFileSync`, which throws when nothing was
  written, so each test fails on an empty log; the judge voted PASS once and FAIL twice, reading the second as the
  absence-only slip. The run made no Skill call, so neither the review skill nor its lens loaded. The one release
  change near this case, #501's sentence added to the lens's test-hygiene check, could not reach it.
- **`golden-guard-inputs`** is a capability case: one judge split (PASS FAIL FAIL) on `shape-own-line`, the two-line
  shape `PLAN-golden.md` names as its most-missed one.
- **`golden-other-branch` and `golden-wake-fork`** miss one run in three, as they did in 0.4.7, each on its llm
  judge.
- None of the 7 PRs changes the rules, the worker brief or a skill these runs load except the review skill and
  lens (#501), which only `golden-review-overdue` runs; that case passed 3 of 3.

### What it can say

Three runs per case see effects of about 0.13 or more (MDE80 0.127). No without arm ran, so this run does not show
which slips onscope prevents and which the model avoids alone. The results JSON and the traces stay with the
master, outside this repo.
