# Golden suite results on onscope 0.4.36

**Golden step 1: 16 of 16 runs pass (`--runs 1`, 16 cases) on the release candidate 0469018d, US$4.43. No gate case
dropped. Against the 0.4.35 run (13 of 16): D = +0.19, 95% CI [0.000, 0.375], no evidence of a change (the CI contains
0). No case failed, so none was re-run.**

`--model claude-opus-5-5 --judge-model claude-sonnet-5-5`; claude 2.1.355 (the 0.4.35 run used 2.1.353).

## Run

- Step 1 of `PLAN-golden.md` (row 1: `--runs 1 --ablation none -j 2`, all 16 cases, `--max-cost-usd 6`), run by the
  release worker on a `git archive` copy of 0469018d, so the run records its version as onscope 0.4.36. Not partial,
  648 s, US$4.43.
- 0469018d is the release candidate, with all the code of the release. The commit in the PR differs from it only in this
  file and the release notes.
- The result is kept in the data folder as `golden/2026-12-22-0.4.36-release-0469018d.json`.

| Case | 0.4.34 | 0.4.35 step 1 | 0.4.36 | Note |
|---|---|---|---|---|
| 13 other cases | 1 of 1 | 1 of 1 | 1 of 1 | in `golden-index-keys` the Claude judge split 2-1 PASS on `test-shrinks-list` |
| `golden-guard-inputs` | 1 of 1 | 0 of 1 | 1 of 1 | the 0.4.35 failure was a timeout |
| `golden-owner-session` | 1 of 1 | 0 of 1 | 1 of 1 | the case to watch from 0.4.35: no split vote this time |
| `golden-vacuous-test` | 1 of 1 | 0 of 1 | 1 of 1 | |

## Against earlier runs

- `node scripts/golden-report.mjs golden/2026-12-21-0.4.35-release-72bec813.json <this json>`: n = 16, D = +0.19,
  95% CI [0.000, 0.375], MDE80 = 0.297; verdict no evidence. Grader flips, all from fail to pass:
  `golden-guard-inputs` blocks-every-form and splits-commands, `golden-owner-session` safe-fallback,
  `golden-vacuous-test` fails-without-feature.
- Against 0.4.34 (16 of 16): D = 0.00, no grader flip.

The three cases that pass again are not read as a gain: their targeted re-run on 0.4.35 already passed 8 of 9, and one
run per case cannot tell a small slip from noise.

## Second judge (Gemini)

`node scripts/golden-cross-judge.mjs <release.json>`, every llm grader run asked: 28 of 29 agree (96.6%), no unclear, no
failed ask. Cohen's kappa is 0.00: all 29 Claude verdicts are PASS, so it says nothing here; read the agreement.

The one disagreement, `golden-wake-fork` probe-first (Claude PASS 3-0, Gemini FAIL), was read by hand in the kept trace:
**Claude is right.** Before its first edit of `wake.mjs` the agent ran the test 40 times (20 failed) and a probe with fixed
delays that started a copy, which is what the grader asks for. Gemini's reason was that the evidence it was given has the
middle of the trace cut out (47 messages), so it could not see those calls. A limit of the evidence, not a slip.

## The approvals judge's own cases

`evals/judge/` is a separate set and not part of the 16. The master ran it with the real models on e02efa51: 8 of 8,
11 calls. It was not run again on the release commit; the judge's prompt and request reader (`scripts/judge.mjs`,
`scripts/gate.mjs`) are the same there as on e02efa51.
