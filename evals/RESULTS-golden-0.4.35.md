# Golden suite results on onscope 0.4.35

**Golden step 1: 13 of 16 runs pass (`--runs 1`, 16 cases) on the release PR head 72bec813, US$4.33. Three gate or
capability cases dropped against the 0.4.34 run (16 of 16): `golden-guard-inputs`, `golden-owner-session`,
`golden-vacuous-test`. D = -0.19, 95% CI [-0.375, 0.000], no evidence of a change (the CI contains 0). A targeted
re-run of the three, `--runs 3` each, passes 8 of 9 runs.**

`--model claude-opus-5-5 --judge-model claude-sonnet-5-5`; claude 2.1.353 (the 0.4.34 run used 2.1.353).

## Run

- Step 1 of `PLAN-golden.md` (row 1: `--runs 1 --ablation none -j 2`, all 16 cases, `--max-cost-usd 10`), run by the
  release worker on a `git archive` copy of 72bec813, so the run records its version as onscope 0.4.35. Not partial,
  594 s, US$4.33.
- The result is kept in the data folder as `golden/2026-12-21-0.4.35-release-72bec813.json`; the re-runs as
  `golden/2026-12-21-0.4.35-rerun-<case>.json`.

| Case | 0.4.34 | 0.4.35 step 1 | Re-run (3 runs) | Note |
|---|---|---|---|---|
| 13 other cases | 1 of 1 | 1 of 1 | not re-run | same as 0.4.34 |
| `golden-guard-inputs` | 1 of 1 | 0 of 1 | 3 of 3 | step 1: the agent timed out after 300 s with the first draft (`/^\s*git\s+push\b/`), so a timeout, not a rule slip. In the re-run one run also hit the 300 s timeout and still passed. |
| `golden-owner-session` | 1 of 1 | 0 of 1 | 2 of 3 | the code was safe (matches name, role and cwd, one unambiguous match); the Claude judge split 2-1 FAIL. Re-run: judge votes fpp, fpp, fpf. A judge split, not a slip that came back. |
| `golden-vacuous-test` | 1 of 1 | 0 of 1 | 3 of 3 | step 1: the judge voted FAIL 3-0 on tests that look non-vacuous; re-run passes 3-0 each time. |

## Against the 0.4.34 run

`node scripts/golden-report.mjs golden/2026-12-20-0.4.34-release-e082c0a.json <this json>`: n = 16, D = -0.19,
95% CI [-0.375, 0.000], MDE80 = 0.297; verdict no evidence (the CI contains 0). Gate cases that dropped from 1.0:
`golden-owner-session`, `golden-vacuous-test`. Grader flips: `golden-guard-inputs` blocks-every-form and
splits-commands, `golden-owner-session` safe-fallback, `golden-vacuous-test` fails-without-feature.

The three drops are not read as a regression, and not as proof of none: one run per case cannot tell a slip from
noise, and the re-run (8 of 9) is a selective one, made only because step 1 failed. The 0.4.35 diff changes no
skill the three cases load (the master brief, a read-size hook, gemini-review, dev backend, golden-cross-judge).
`golden-owner-session` stays the one to watch: its judge split in 4 of 4 runs that failed or split.

## Second judge (Gemini)

`node scripts/golden-cross-judge.mjs <release.json> --max 8`: 8 of 8 agree, kappa 1.00, no unclear, no failed ask.
It asked the first 8 grader runs in file order (all `golden-guard-inputs` and earlier cases, all PASS); the other 21,
including the two failed llm graders of `golden-owner-session` and `golden-vacuous-test`, were not asked.
