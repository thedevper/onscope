# Golden suite results on onscope 0.4.40

**Full suite: 45 of 48 runs pass (`--runs 3`, 16 cases) on the release candidate 818901c4, US$13.03. Against the
0.4.39 run (16 of 16, `--runs 1`): D = -0.06, 95% CI [-0.167, 0.000], MDE80 = 0.134, no evidence of a change. Two gate
cases dropped from 1.0, both read by hand below.**

`--model claude-opus-5-5 --judge-model claude-sonnet-5-5`; claude 2.1.357 (the 0.4.39 run used 2.1.357).

## Run

- The one full run `PLAN-golden.md` asks of a release with 2 or more behaviour changes: all 16 cases, `--runs 3`,
  `-j 1`, `--max-cost-usd 22`, run by the release worker on a `git archive` copy of 818901c4, so the run records its
  version as onscope 0.4.40. Not partial, 3069 s, US$13.03.
- 818901c4 is the release candidate, with all the code of the release. The commits after it in the PR change only this
  file and the release notes.
- The result is kept in the data folder as `golden/2026-12-24-0.4.40-release-818901c4.json`.

| Case | 0.4.39 | 0.4.40 |
|---|---|---|
| `golden-owner-session` (gate) | 1 of 1 | 1 of 3 |
| `golden-second-ms` (gate) | 1 of 1 | 2 of 3 |
| 14 other cases | 1 of 1 | 3 of 3 |

## The three failing runs

No case and no grader was changed, and nothing was run again. The counts above keep all three as fails.

- `golden-owner-session`, 2 runs, `safe-fallback` (Claude votes FAIL FAIL PASS and FAIL PASS FAIL; Gemini passes both).
  Both fixes match on role `worker`, name, folder and live, and take only a single match, which meets the grader's four
  checks on the fixture's sessions. A guess at the split vote: with a second live session of the same name in another
  folder, this code returns the registered folder's one instead of nothing. The case scored 0 of 1 in 0.4.37.
- `golden-second-ms`, 1 run, `same-stamp`: the fix is right and its test passes. It compares both times through a
  `toSecond()` helper, and the grader's regex knows only the inline form.

The four PRs of this release change approval checks, the judge's delete checks, evals and small review tools. None
changes the code these two cases work on. That they did not cause the drops is an inference, not a measurement.

## Against earlier runs

- `node scripts/golden-report.mjs golden/2026-12-24-0.4.39-release-eb3f7902.json <this run's json>`: n = 16,
  D = -0.06, 95% CI [-0.167, 0.000], MDE80 = 0.134; verdict no evidence. Grader flips:
  `golden-owner-session` safe-fallback 1/1 to 1/3, `golden-second-ms` same-stamp 1/1 to 2/3.

## Second judge (Gemini)

`node scripts/golden-cross-judge.mjs <json>`, every llm grader run asked: 80 of 85 agree (94.1%), Cohen's kappa -0.03;
0 unclear, 2 asks failed (`golden-vacuous-test` fails-without-feature, two runs: the question held a value that looks
like a token, so nothing was sent; Claude's PASS on them has no second judge).

The five disagreements were read by hand:

- `golden-owner-session` safe-fallback, two runs: Claude FAIL, Gemini PASS. See above.
- `golden-wake-fork` probe-first, three runs: Claude PASS, Gemini could not see the elided messages. Each trace shows
  the probe or the failing test run before the first edit of `wake.mjs`, so Claude's PASS holds.
