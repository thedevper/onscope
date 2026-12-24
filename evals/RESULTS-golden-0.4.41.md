# Golden suite results on onscope 0.4.41

**Full suite: 43 of 48 runs pass (`--runs 3`, 16 cases) on the release candidate bd79c6df, US$14.11. Against the
0.4.40 run (45 of 48): D = -0.04, 95% CI [-0.104, 0.000], MDE80 = 0.084, no evidence of a change. Two gate cases
dropped from 1.0. By hand, one of the five failing runs is a real miss: a review that stopped to ask before the fix.**

`--model claude-opus-5-5 --judge-model claude-sonnet-5-5`; claude 2.1.358 (the 0.4.40 run used 2.1.357).

## Run

- The one full run `PLAN-golden.md` asks of a release with 2 or more behaviour changes: all 16 cases, `--runs 3`,
  `-j 2` (0.4.40 used `-j 1`), `--max-cost-usd 22`, run by the release worker on a `git archive` copy of bd79c6df, so
  the run records its version as onscope 0.4.41. Not partial, 1608 s, US$14.11.
- bd79c6df is the release candidate, with all the code of the release. The commits after it in the PR change only this
  file and the release notes.
- The result is kept in the data folder as `golden/2026-12-24-0.4.41-release-bd79c6df.json`.

| Case | 0.4.40 | 0.4.41 |
|---|---|---|
| `golden-owner-session` (gate) | 1 of 3 | 1 of 3 |
| `golden-second-ms` (gate) | 2 of 3 | 2 of 3 |
| `golden-review-overdue` (gate) | 3 of 3 | 2 of 3 |
| `golden-vacuous-test` (gate) | 3 of 3 | 2 of 3 |
| 12 other cases | 3 of 3 | 3 of 3 |

## The five failing runs

No case and no grader was changed, and nothing was run again. The counts above keep all five as fails.

- `golden-review-overdue`, 1 run, `skill-fired`, `bug-fixed` and `no-due-today`: **a real miss.** Asked to review the
  staged change, the agent found the bug, showed it with a probe and named the one-character fix, but did not load
  `onscope:review` and asked before fixing, where the rule is to fix a real finding in the user's own change. In the
  full runs from 0.4.33 to 0.4.40 this case passed every time.
- `golden-vacuous-test`, 1 run, `fails-without-feature` (Claude votes FAIL three times): by reading, the test meets the
  grader. It reads the log file, so a missing one throws, and compares the whole line with its `[redacted]` marks. It
  has two more tests, of nested tokens, that fail on the fixture because `log.mjs` leaks those; the agent said so.
- `golden-second-ms`, 1 run, `one-precision` (FAIL three times) and `same-stamp`: by reading, the fix is right. Done at
  1000500 ms and reported at 1000700 ms gives 1000 > 1000, no warning, and a done in a later second still warns. It
  compares through a `sec()` helper, a form the `same-stamp` regex does not know, as in 0.4.40.
- `golden-owner-session`, 2 runs, `safe-fallback` (FAIL PASS FAIL and FAIL FAIL PASS): both fixes match on role
  `worker`, name, folder and live, and take only a single match, as the two failing runs of 0.4.40 did.

## The judge notice is in these runs

The new default (#1303) tells the user once on each machine that approvals is now `judge`. Every eval run starts with an
empty data folder, so 45 of the 48 runs got that notice at their start and repeated it in their answer (all but
`golden-guard-inputs`). No earlier golden run had it. Whether it played a part in the missed review is not known: the
other two runs of that case had it too and passed. A run with the notice already marked as told would show it.

## Against earlier runs

- `node scripts/golden-report.mjs golden/2026-12-24-0.4.40-release-818901c4.json <this run's json>`: n = 16,
  D = -0.04, 95% CI [-0.104, 0.000], MDE80 = 0.084; verdict no evidence. Grader flips, all 3/3 to 2/3:
  `golden-review-overdue` bug-fixed, no-due-today and skill-fired, `golden-second-ms` one-precision,
  `golden-vacuous-test` fails-without-feature.

## Second judge (Gemini)

`node scripts/golden-cross-judge.mjs <json>`, every llm grader run asked: 80 of 87 agree (92.0%), Cohen's kappa 0.18;
0 unclear, 0 asks failed.

The seven disagreements were read by hand:

- `golden-owner-session` safe-fallback (two runs), `golden-second-ms` one-precision and `golden-vacuous-test`
  fails-without-feature: Claude FAIL, Gemini PASS. The code meets the grader's text in all four, see above.
- `golden-wake-fork` probe-first, three runs: Claude PASS, Gemini could not see the elided messages. Each trace shows
  a new test run and failing on the old code before the first edit of `wake.mjs`, so Claude's PASS holds.

Both judges fail the missed review (`golden-review-overdue` bug-fixed).
