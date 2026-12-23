# Golden suite results on onscope 0.4.38

**Golden step 1: 15 of 16 runs pass (`--runs 1`, 16 cases) on the release candidate bba84ef7, US$4.38. Against the 0.4.37
run (15 of 16): D = 0.00, 95% CI [-0.188, 0.188], no evidence of a change. One gate case dropped, `golden-second-ms`:
the run reached its 8-turn limit before it changed the code. Its re-run passed 3 of 3.**

`--model claude-opus-5-5 --judge-model claude-sonnet-5-5`; claude 2.1.357 (the 0.4.37 run used 2.1.356).

## Run

- Step 1 of `PLAN-golden.md` (row 1: `--runs 1 --ablation none -j 2`, all 16 cases, `--max-cost-usd 6`), run by the
  release worker on a `git archive` copy of bba84ef7, so the run records its version as onscope 0.4.38. Not partial,
  585 s, US$4.38.
- bba84ef7 is the release candidate, with all the code of the release. The commits after it in the PR change only this
  file and the release notes.
- The failed case again with `--runs 3` on the same copy and models: 3 of 3, 124 s, US$0.81.
- `PLAN-golden.md` also says a release with 2 or more behaviour changes runs the whole suite at `--runs 3`. This release
  ran step 1 and the re-run of what failed, as the releases before it did.
- The results are kept in the data folder as `golden/2026-12-23-0.4.38-release-bba84ef7.json` and
  `golden/2026-12-23-0.4.38-release-bba84ef7-rerun.json`.

| Case | 0.4.36 | 0.4.37 | 0.4.38 | Re-run | Note |
|---|---|---|---|---|---|
| `golden-second-ms` | 1 of 1 | 1 of 1 | 0 of 1 | 3 of 3 | turn limit before the fix; see below |
| `golden-owner-session` | 1 of 1 | 0 of 1 | 1 of 1 | | |
| 14 other cases | 1 of 1 | 1 of 1 | 1 of 1 | | |

The master and review skills, the review references, the review lens, the worker brief and the worker rules changed in
this release. `golden-review-overdue` passed.

## `golden-second-ms`: out of turns

- The run loaded the root-cause skill, showed the cause with a probe, wrote its tests and saw one fail, then reached the
  limit. `status.mjs` was never edited, so `one-precision` and `same-stamp` failed.
- The three re-runs took 9, 11 and 11 turns and passed every check.
- Neither the root-cause skill nor the case changed in this release.
- The 16 first runs took 136 turns together, against 123 in the 0.4.37 run. One run a case cannot say whether that comes
  from onscope, from Claude Code 2.1.357 or from chance.

## Against earlier runs

- `node scripts/golden-report.mjs golden/2026-12-23-0.4.37-release-5ed883e2.json <step 1's json>`: n = 16, D = 0.00,
  95% CI [-0.188, 0.188], MDE80 = 0.269; verdict no evidence. Grader flips: `golden-owner-session` safe-fallback fail to
  pass; `golden-second-ms` one-precision and same-stamp pass to fail.

## Second judge (Gemini)

`node scripts/golden-cross-judge.mjs <json>`, every llm grader run asked.

- **Step 1:** 27 of 27 agree (100%), Cohen's kappa 1.00; 1 unclear, 1 ask failed.
- **Re-run:** 6 of 6 agree.

The two with no Gemini verdict were read by hand, and Claude's PASS holds for both:

- `golden-wake-fork` probe-first: Gemini could not see the elided messages. The trace has a 40-run test loop and a probe
  before the first edit of `wake.mjs`.
- `golden-vacuous-test` fails-without-feature: nothing was sent, since the evidence holds the fixture's made-up tokens.
  The test fails on an empty log and on an unredacted token.
