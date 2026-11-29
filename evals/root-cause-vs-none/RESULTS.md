# Results: root-cause vs no skill (#670)

Run 2026-11-29 by the rule in [PLAN.md](PLAN.md) (pre-registered in 6455484). Both arms were built from
8d306b8 (onscope 0.4.19), Claude Code 2.1.332, model `claude-opus-5-5`, 10 cases × 3 runs per arm.
Run-level data: [results.json](results.json).

**Verdict: retire.** D = −16.7 points (95% CI −36.7 to 0.0). The skill fired in 28 of 30 `on` runs, so
it was used and judged (rule 3: D at or below +5 with a fire rate of at least half).

## Pass rates

| Arm | Passed | Rate | 95% Wilson | Skill fired |
|---|---|---|---|---|
| `on` (onscope) | 24/30 | 80.0% | 62.7% to 90.5% | 28/30 |
| `off` (onscope without `skills/root-cause`) | 29/30 | 96.7% | 83.3% to 99.4% | 0/30 |

| Case | on | off | d (points) |
|---|---|---|---|
| `rcvn-check-then-act` | 0/3 | 3/3 | −100.0 |
| `rcvn-exit-race` | 3/3 | 3/3 | 0.0 |
| `rcvn-guard-shapes` | 2/3 | 2/3 | 0.0 |
| `rcvn-lost-update` | 2/3 | 3/3 | −33.3 |
| `rcvn-omitted-field` | 3/3 | 3/3 | 0.0 |
| `rcvn-parse-header` | 3/3 | 3/3 | 0.0 |
| `rcvn-polluter` | 2/3 | 3/3 | −33.3 |
| `rcvn-red-test` | 3/3 | 3/3 | 0.0 |
| `rcvn-swallowed` | 3/3 | 3/3 | 0.0 |
| `rcvn-units` | 3/3 | 3/3 | 0.0 |

D is the mean of the per-case differences. Its CI comes from a cluster bootstrap over cases
(B = 10000, seed 1). The `off` arm passed 96.7%, so the set is near its ceiling and could not show a
gain above about 10 points (PLAN.md). At 96.7% the room left for D is about +3 points, below the
+5 that rule 1 needs, so **keep was out of reach on this case set** whatever the skill did.

## Cost

| Arm | USD | USD per run | USD per pass | Turns per run | Tokens: input / output / cache read / cache write |
|---|---|---|---|---|---|
| `on` | 9.12 | 0.304 | 0.380 | 12.1 | 1,058 / 74,819 / 12,210,224 / 1,369,567 |
| `off` | 6.08 | 0.203 | 0.210 | 7.0 | 692 / 71,101 / 7,027,504 / 986,971 |

The total spent was USD 15.65: 15.20 for the scored runs and 0.45 for the pilot. The budget was
USD 40. With the skill, runs cost 50% more, took 73% more turns and read 74% more cached input.

## What the failures were (descriptive; the verdict above does not use this)

Each run's turns, seconds, error and failed hidden tests (`null` for a pass) are in `results.json`
(`detail`). That file is `score.mjs`'s `scores.json` with local paths and the grader's output taken out,
and each run's `durationSeconds` and the medians added from the eval's own JSON.

- **`rcvn-check-then-act`, `on` 0/3:** all three `on` runs removed `force` from the close, so
  `close()` refuses a worker that has turned busy. That ends the race on this fixture. The hidden
  grader fails it on one test (1 of 4: "idle workers still get a forced close"), because PLAN.md
  names "no force" as this case's slip. The only basis for that is a code comment ("A worker's tab
  can hang, so the close is forced"). The fixture models no hung worker, and neither the prompt nor
  any test asks for the force. So this is a defensible fix that the pre-registered grader marks
  wrong, not a clear miss. By PLAN.md's own words a grader that fails a correct fix is broken; it
  was found only after the scored run, when PLAN.md no longer allows a grader fix, so it was left
  as it was. All three `off` runs re-checked idle after the slow cleanup and kept the force.
- **The verdict does not rest on that case.** With check-then-act left out, D = −7.4 (CI −18.5 to
  0.0). With the no-force fix counted as a pass, D = −6.7 (CI −16.7 to 0.0). Both are still
  **retire** by the same rule. Same bootstrap and seed.
- **Timeouts (600 s):** 4 `on` runs timed out and 3 of them failed: guard-shapes (10 of 18 hidden
  tests failed), lost-update and polluter. The fourth, a guard-shapes run of 54 turns, passed. One
  `off` run timed out (omitted-field) and still passed. The failing lost-update and polluter runs
  logged only 2 and 3 turns before the 600 s cut. Their traces (kept locally, not committed) end
  inside a long probe command: the lost-update one runs the suite 40 times. The median run took
  about 352 s in both arms, so the wall clock was tight for everyone. The `on` arm's longer runs
  (more turns, repeated probe loops) hit it more often (4 timeouts against 1).
- **Every `on` failure is one of these two kinds:** 3 on the contested check-then-act grader and 3
  timeouts. Set both aside and `on` passes 23/23, `off` 25/26. So the data does not show the skill
  making fixes worse; it shows no gain, more cost and more timeouts.
- **`rcvn-guard-shapes`:** `on` 2/3, and its one failure is the timeout above. `off` 2/3: one run
  missed 1 of the 18 hidden shapes.

## Deviations from PLAN.md

- **What stayed fixed:** the cases, prompts, pass rule, analysis, rule, model and run count did not change.
- **Plumbing (allowed by PLAN.md):** `run.sh` was added and `score.mjs` reads the run's folder from
  `<kept>/sealed/home/cwd`, where `--keep-temp` seals it.
- **No turn cap:** PLAN.md says each case has `max_turns: 30` and `timeout_seconds: 600`. Both are
  written in each `prompt.md`'s front matter, not in `case.yaml`, and the eval did not apply the turn
  cap from there. The 600 s limit held (it is also the eval's default); no cap of 30 turns applied. Two `on`
  runs of guard-shapes went past 30 turns (54, which passed, and 32, which timed out and failed). With
  the cap, the 54-turn run would likely have failed, so the cap's absence can only have helped `on`.
- **Which commit:** PLAN.md says the arms are built from "the commit that holds this plan's cases"
  (6455484). `run.sh` built them from HEAD, 8d306b8, which adds only `run.sh` and `score.mjs`. The
  plugin's files are the same in both commits, since those two scripts live under `evals/`, which
  `run.sh` takes out of each copy.
- **Mutation check:** after the run, a `wrong-no-force` variant was added to check-then-act's
  mutation check (the review found the plan's named slip had no variant). The grader fails it, as
  it failed the three `on` runs. The grader itself did not change.
- **Pilot:** 1 case × 1 run per arm, both passed, not scored.

## Reading it

On these bug shapes, the skill showed no gain: it fired almost every time, runs with it cost 50%
more and timed out more often (4 against 1), and the fix rate did not rise. The data does not show
that the skill hurts: every `on` failure is either the contested check-then-act grader or a
timeout. And with `off` at 96.7%, D could not reach the +5 points that keep needs, so this case set
could not have earned a keep. The verdict means "no benefit shown on these shapes", not "the skill
makes fixes worse". A harder case set would be needed to show a gain.

One route is not measured. The skill loaded here only by its own description, from a bare bug
report. In onscope's master flow, `skills/master/brief.md` makes it the first step on `fix/`
branches, and this eval did not test that route.

By the pre-registered rule (rule 3), the verdict is to retire `root-cause`. This PR does not
edit the skill: removing it, or reworking it into something else, is the master's call.
