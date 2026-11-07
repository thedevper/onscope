# Golden suite results, 2026-11-07

**33/33 on onscope 0.3.13 (c700320), US$6.21.** Every run of every case avoided its slip, the
same result as the 0.3.5 baseline (`PLAN-golden.md`: 30/30 once one grader false negative was
read by hand). This run has one more case than the baseline: `golden-wake-fork`, added on
2026-11-07, which passed all three of its runs.

This is the "before" score for the next release with a behaviour change: the master's release step
runs the suite before and after a rules, skill or brief change (#97).

| Step | Runs | Passed | Cost |
|---|---|---|---|
| 1 (`--runs 1`) | 11 | 11 | US$2.12 |
| 2 (`--runs 2`) | 22 | 22 | US$4.09 |
| Total | 33 | 33 | US$6.21 |

## Method

- Run as `PLAN-golden.md` says: from a `git archive` copy of c700320 (the 0.3.13 release commit),
  plugin arm only (`--ablation none`), the 11 `golden-*` cases, step 1 one run each and step 2 two
  runs each after step 1's traces were read.
- The total stays inside the plan's estimate (US$5–10) and under its proposed cap (US$11).
- The results JSON and kept traces were held by the master outside this repo; per-run turns and
  per-case costs are not copied here.

## What it can say

Three runs per case see only large effects. A pass on every run means the current setup still
avoids each slip in the suite; it says nothing about slips outside it. No without arm ran, so this
run does not show which slips onscope prevents and which the model avoids alone.
