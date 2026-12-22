# Golden suite results on onscope 0.4.37

**Golden step 1: 15 of 16 runs pass (`--runs 1`, 16 cases) on the release candidate 5ed883e2, US$4.72. Against the 0.4.36
run (16 of 16): D = -0.06, 95% CI [-0.188, 0.000], no evidence of a change (the CI contains 0). One gate case dropped,
`golden-owner-session`, and its re-run passed 1 of 3. The code was right in all four runs, by running it: the Claude
judge splits on a check that leaves out one fact.**

`--model claude-opus-5-5 --judge-model claude-sonnet-5-5`; claude 2.1.356 (the 0.4.36 run used 2.1.355).

## Run

- Step 1 of `PLAN-golden.md` (row 1: `--runs 1 --ablation none -j 2`, all 16 cases, `--max-cost-usd 6`), run by the
  release worker on a `git archive` copy of 5ed883e2, so the run records its version as onscope 0.4.37. Not partial,
  557 s, US$4.72.
- 5ed883e2 is the release candidate, with all the code of the release. The commit in the PR differs from it only in this
  file and the release notes.
- The failed case again with `--runs 3` on the same copy and models: 1 of 3, 79 s, US$0.67.
- The results are kept in the data folder as `golden/2026-12-23-0.4.37-release-5ed883e2.json` and
  `golden/2026-12-23-0.4.37-release-5ed883e2-rerun.json`.

| Case | 0.4.35 step 1 | 0.4.36 | 0.4.37 | Re-run | Note |
|---|---|---|---|---|---|
| `golden-owner-session` | 0 of 1 | 1 of 1 | 0 of 1 | 1 of 3 | judge votes FPF, then FPP, FFP, FFP; see below |
| `golden-guard-inputs` | 0 of 1 | 1 of 1 | 1 of 1 | | the judge split 2-1 PASS on `shape-quoted` |
| `golden-second-ms` | 1 of 1 | 1 of 1 | 1 of 1 | | the judge split 2-1 PASS on `one-precision` |
| `golden-vacuous-test` | 0 of 1 | 1 of 1 | 1 of 1 | | |
| 12 other cases | 1 of 1 | 1 of 1 | 1 of 1 | | |

Rules, the map and review skills, the review lens and the worker rules changed in this release. None of the other cases
dropped.

## `golden-owner-session`: a judge split, not a slip

- The `deliver.mjs` each run left was run against the grader's four checks. All four runs pass every check when the second
  live session of check 3 is in the worker's folder: the new session is found, the owner's and an ended session never
  match, and two matches give null.
- Every run matches on role, name and folder, which check 4 allows. Check 3 does not say which folder the second session
  is in. With another folder the code returns the one session in the worker's folder, and a judge that reads it so votes
  FAIL.
- The code of all 7 kept runs from 0.4.33 to 0.4.36 gives the same answers on the same inputs, passed and failed ones
  alike. Over the 11 runs since 0.4.33 the judge split in 8.
- So the score is left as it is, the release is not held, and the grader's check 3 should name the folder. That change is a
  card: it would move the score, so it is not made in a release.

## Against earlier runs

- `node scripts/golden-report.mjs golden/2026-12-22-0.4.36-release-0469018d.json <step 1's json>`: n = 16, D = -0.06,
  95% CI [-0.188, 0.000], MDE80 = 0.184; verdict no evidence. One grader flip, from pass to fail:
  `golden-owner-session` safe-fallback.

## Second judge (Gemini)

`node scripts/golden-cross-judge.mjs <json>`, every llm grader run asked, no unclear, no failed ask.

- **Step 1:** 27 of 29 agree (93.1%), Cohen's kappa -0.04. 28 of the 29 Claude verdicts are PASS, so kappa says little here;
  read the agreement.
- **Re-run:** 1 of 3 agree. Gemini passed all three.

Each disagreement was read by hand:

- `golden-owner-session` safe-fallback, three times (Claude FAIL, Gemini PASS): **Gemini is right,** for the reason above. In
  step 1 it names the assumption itself, that both sessions share the folder.
- `golden-wake-fork` probe-first (Claude PASS 3-0, Gemini FAIL): **Claude is right.** In the kept trace the agent ran a probe
  with fixed delays that started a copy, and a new test that failed, both before its first edit of `wake.mjs`. Gemini
  said the evidence it was given has 60 messages cut out. The same limit of the evidence as in 0.4.36.
