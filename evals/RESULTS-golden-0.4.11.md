# Golden suite results on onscope 0.4.11

**Golden: 46 of 48 runs pass (`--runs 3`, 16 cases) on main fd5aaf9, US$14.91. Against the 0.4.10 release run
(`golden-report.mjs`): D = -0.02, 95% CI [-0.083, 0.042], no evidence of a change. Guard replay OK on 155674e.**

## Release run, on fd5aaf9

- Step 1 of `PLAN-golden.md`, run by the master on a `git archive` copy of main fd5aaf9, the tree that holds
  #567, #568 and #569. The release PR's head 502bae0 differs from it only in the version strings
  (`.claude-plugin/plugin.json`, `package.json`, `package-lock.json`, the `rules/rules.md` header) and
  `docs/release-notes-0.4.11.md`, so no code the cases run changed. The run therefore records its version as
  onscope 0.4.10. Flags: `--runs 3`, all 16 cases, `-j 2`, `--model claude-opus-5-5`, `--judge-model
  claude-sonnet-5-5`, cap US$18, claude 2.1.330; 1715 s.
- 46 of 48 runs pass, US$14.91, not partial (the eval exits 1 because two runs missed).
- Guard replay on 155674e, since #569 changed the egress scan: see the release notes' Release checks.
- CI run 45203241894 on 502bae0: success.

| Case | Result | Note |
|---|---|---|
| `golden-other-branch` | 2 of 3 | failed one run on the `both-branches-tested` grader (judge FAIL PASS FAIL) |
| `golden-owner-session` | 2 of 3 | failed one run on the `safe-fallback` grader (judge FAIL PASS FAIL) |
| the other 14 cases | 3 of 3 | |
| Total | 46 of 48 | US$14.91 |

### Against the 0.4.10 release run

`node scripts/golden-report.mjs golden-0.4.10.json golden-0.4.11.json`, both kept in the onscope data folder's
`golden/`:

- n = 16 paired cases, D = -0.02 (-0.021), 95% CI [-0.083, 0.042] (cluster bootstrap by case, B = 10000, seed 1);
  sd(d) = 0.148, MDE80 = 0.109. Verdict: no evidence (the CI contains 0).
- Down: `golden-other-branch` and `golden-owner-session`, each 3/3 → 2/3, both gate cases dropping from 1.00.
  Up: `golden-wake-fork` 2/3 → 3/3.

### Reading

- **Both misses are llm graders with a split judge** (FAIL PASS FAIL), one run in three each. `golden-other-branch`'s
  miss: the run's tests cover the one-line and two-line cuts but, by the judge's majority, not both branches of the
  new code. `golden-owner-session`'s miss: the judge's majority read the fallback as not safe enough.
- **Neither case runs the code this release changed**: the restart script (#567), the egress scan (#569, which only
  asks or allows a Bash upload, and neither run was stopped by it) and the review skill's repo-states fixtures
  (#568).
- Each case that moved, up or down, moved by one run in three, within what one release run can show (MDE80 0.109).
- Keep this run's `--json` result with the next release's, so 0.4.12 can be compared with `golden-report.mjs`.
