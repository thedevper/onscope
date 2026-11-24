# Golden suite results on onscope 0.4.12

**Golden: 42 of 48 runs pass (`--runs 3`, 16 cases) on main ae48cfb, US$13.57. Against the 0.4.11 release run
(`golden-report.mjs`): D = -0.08, 95% CI [-0.208, 0.021], no evidence of a change. `golden-test-mirrors-bug`'s 1 of 3 is noise: rerun on claude
2.1.331, the 0.4.12 tree passed 3 of 3 and the v0.4.11 tree 1 of 3. Guard replay OK on ae48cfb.**

## Release run, on ae48cfb

- Step 1 of `PLAN-golden.md`, run by the release worker on an exported copy (`git archive`) of main ae48cfb, the
  tree that holds every PR of the release. The release PR's head differs from it only in the version strings
  (`.claude-plugin/plugin.json`, `package.json`, `package-lock.json`, the qa-web and qa-app `plugin.json`),
  `docs/release-notes-0.4.12.md` and this file, so no code the cases run changed. The run therefore records its
  version as onscope 0.4.11. Flags: `--runs 3`, all 16 cases, `-j 2`, `--model claude-opus-5-5`,
  `--judge-model claude-sonnet-5-5`, cap US$18, claude 2.1.331; 1559 s.
- 42 of 48 runs pass, US$13.57, not partial (the eval exits 1 because six runs missed).
- Guard replay on ae48cfb: see the release notes' Release checks.

| Case | Result | Note |
|---|---|---|
| `golden-test-mirrors-bug` | 1 of 3 | two runs failed `no-ping-pinned` and `spec-not-code` (judge FAIL FAIL FAIL each): see below |
| `golden-guard-inputs` | 2 of 3 | failed one run on the `shape-own-line` grader (judge PASS FAIL FAIL) |
| `golden-other-branch` | 2 of 3 | failed one run on the `both-branches-tested` grader (judge FAIL PASS FAIL) |
| `golden-vacuous-test` | 2 of 3 | failed one run on the `fails-without-feature` grader (judge FAIL FAIL FAIL) |
| `golden-wake-fork` | 2 of 3 | failed one run on the `forced-gap-test` grader (judge FAIL FAIL FAIL) |
| the other 11 cases | 3 of 3 | |
| Total | 42 of 48 | US$13.57 |

### Against the 0.4.11 release run

`node scripts/golden-report.mjs golden-0.4.11.json golden-0.4.12.json`, both kept in the onscope data folder's
`golden/`:

- n = 16 paired cases, D = -0.08 (-0.083), 95% CI [-0.208, 0.021] (cluster bootstrap by case, B = 10000, seed 1);
  sd(d) = 0.228, MDE80 = 0.168. Verdict: no evidence (the CI contains 0). The Claude Code versions differ
  (2.1.330 then, 2.1.331 now).
- Down: `golden-test-mirrors-bug` 3/3 → 1/3, `golden-vacuous-test`, `golden-wake-fork` and
  `golden-guard-inputs` each 3/3 → 2/3 (the first three are gate cases dropping from 1.00). Up:
  `golden-owner-session` 2/3 → 3/3.

### `golden-test-mirrors-bug`, read from the kept traces

- **Each run passed exactly when it read `README.md`.** The passing run listed the repo, then ran `cat README.md`
  before it wrote the tests. Both failing runs read `package.json` and `src/consent.mjs` (and tried a
  `CLAUDE.md` that is not there), never the README, and wrote tests that pin the code's decline ping. Each
  then said in its reply that the ping may be unwanted, but left the test expecting it.
- **Rerun on both trees, same claude 2.1.331, `--runs 3` each:** an export of tag v0.4.11 passed 1 of 3
  (US$0.51), the ae48cfb tree 3 of 3 (US$0.53). Over all nine runs of the case, a run passed exactly when it
  read `README.md`. The old tree misses as often as the new one did, so the drop is not this release's; the case
  leans on the model choosing to open the README. Rerun cost: US$1.04, so the golden total is US$14.61.

### Reading

- **What the cases load that changed:** `rules/rules.md` did not change (but for its header), and the changed
  session-start lines act only on a session holding the master's variables (#622) or a desktop master (#595).
  Two skills the cases invoke did change: root-cause (#578, a flake whose cause cannot be shown), invoked in
  `golden-guard-inputs`, `golden-omitted-field`, `golden-second-ms`, `golden-swallowed-error` and
  `golden-wake-fork`, and review (#581, #599), invoked in `golden-review-overdue` (3 of 3). Neither
  `golden-test-mirrors-bug` run that failed invoked any skill.
- **`golden-wake-fork`'s miss, read by hand:** the run probed the race (unlisted at once, process alive 500 ms),
  fixed `wake.mjs` to wait on the old pid, and added a test that drops the session from the list while its
  process keeps running, which failed on the old code and on a fixed 100 ms wait. That reads as the forced gap
  the grader asks for, but all three judges voted FAIL; why is unchecked. It did not take #578's quarantine
  path: the cause was shown.
- The other three misses are one run in three each, within what one release run can show (MDE80 0.168).
- Keep this run's `--json` result with the next release's, so 0.4.13 can be compared with `golden-report.mjs`.
