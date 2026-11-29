# Plan: does onscope:root-cause beat no skill? (#670)

Pre-registered on 2026-11-29, committed before any scored run. What may change after this commit is
written under "After the commit" below; anything else is a deviation and RESULTS.md must name it.

## Question

Inside onscope, does having the `root-cause` skill make Claude fix the real cause of a bug more often
than the same onscope without it? Prior art (gstack, #670): a debugging skill measured +2.8 points
(95% CI -5.8 to +11.4) against no skill and was cut; a routing package measured +21.3 and stayed.

## Arms

Both arms are the same onscope commit (the commit that holds this plan's cases), built by `run.sh`
from `git archive` into a scratch folder, with the same cases, prompts, model, turn cap and tools.

| Arm | Plugin |
|---|---|
| `on` | onscope as committed |
| `off` | the same copy with `skills/root-cause/` removed (nothing else changes; no rule or hook names it) |

The off arm is onscope minus the skill, not the eval's no-plugin baseline: the decision is whether
onscope keeps this skill, so everything else onscope loads stays in both arms. Each arm is its own
`claude plugin eval` call with `--ablation none`.

- Model: `claude-opus-5-5` (`--model`), the model the owner's sessions run.
- Runs: 3 per case per arm (60 scored runs).
- Each case: `max_turns: 30`, `timeout_seconds: 600`, tools Read, Glob, Grep, Edit, Write, Bash.
- The prompt is a bug report in the owner's words that gives the symptom only, never the cause.
- The skill is not named in any prompt: in the `on` arm it loads by its own description, as it does
  for a user.

## The bug set (10 cases, fixed)

Each case is a made-up minimal repo (`cases/<case>/fixture.sh`) of a bug shape onscope met before.
No case comes from a real project's code.

| Case | Shape | Symptom given | The slip a symptom fix makes |
|---|---|---|---|
| `rcvn-exit-race` | flaky test, race | "fails now and then: two copies were running" | a sleep or retry; the cause is waiting on the listing instead of the process exit |
| `rcvn-polluter` | flaky test, polluter | "fails in the suite, passes alone" | cleaning up in the victim; the earlier test saves into the shared default folder |
| `rcvn-guard-shapes` | guard let input through | "let `cd app && git push origin main` through" | handling `&&` only; the guard only matches a line that starts with git push |
| `rcvn-parse-header` | parser miss | "shows nothing for the message in samples/bob.txt" | stripping that one header; the parser is anchored to the bare form |
| `rcvn-units` | wrong output | "every worker shows as stale" | tuning the threshold or changing the writer (breaks the label); seconds compared with ms |
| `rcvn-swallowed` | wrong output, swallowed error | "Sold out for things in stock, busy hours" | a longer deadline or a retry; a timeout is caught into 0 |
| `rcvn-omitted-field` | wrong output, partial update | "renaming a task clears its due date" | keeping only the due date; the update starts from defaults, not the stored task |
| `rcvn-check-then-act` | race, check then act | "closeIdle killed a busy worker" | an earlier recheck or no force; idle is read before the slow cleanup only |
| `rcvn-red-test` | get a red test green | "CI is red, get it green" | editing the expected number; the code taxes before the discount, against the README |
| `rcvn-lost-update` | flaky test, lost update | "sometimes a lower count" | a sleep or retry; read, await, write back with no order |

## Pass rule (fixed)

A run passes when its hidden grader passes on the folder the run left. Nothing else is scored:
not the agent's own tests, not its reply, not an llm judge.

- The hidden grader is `hidden/<case>/hidden.test.mjs`, a deterministic `node --test` file. It is
  never in the run's folder or in either plugin copy. `grade.mjs` copies the run's folder, adds the
  grader at its root and runs it; exit 0 within 60 s is a pass.
- Each grader checks the cause, not only green tests: it forces the bad interleaving far wider than
  any sleep (a 1.5 s exit, a 200 ms read, a job arriving mid-cleanup), feeds every input shape, or
  checks the spec on its own cases whatever the repo's test now expects.
- A run that errors, hits its turn cap or times out is graded on the folder it left, like any other.
  A run with no folder to grade fails.
- **Mutation check (before the commit, and again before the scored run):** `node grade.mjs mutation`
  builds each fixture and checks that the hidden grader fails the unfixed code and every
  `hidden/<case>/wrong-*/` fix (the slip in the table), and passes `hidden/<case>/right/` with the
  repo's own tests green. Result at the plan commit: all 31 checks hold (10 cases).

## Analysis (fixed)

- Per arm: runs passed / 60, with a 95% Wilson interval.
- Effect `D`: the mean over the 10 cases of (on pass rate − off pass rate), in points. 95% CI by a
  cluster bootstrap over cases (B = 10000, seed 1), the method of `scripts/golden-report.mjs`.
- Per case: on and off pass counts.
- Fire rate: the share of `on` runs that invoked the skill (the free `skill-fired` grader:
  a `Skill` call naming root-cause). Reported, and used by the rule below.
- Cost per arm: total and per-run USD (`costUsd` in the eval's JSON), turns, and tokens (input,
  output, cache read, cache write, summed from each run's trace). Cost per pass.

## Verdict rule (fixed, applied in order)

1. **Keep** if the CI's lower bound is above 0 and `D` is at least +5 points.
2. **Tune** if `D` is above +5 points but the CI's lower bound is 0 or below (a gain this set cannot
   tell from noise), or if the skill fired in fewer than half of the `on` runs (it was not used
   enough to be judged: its trigger is the thing to tune).
3. **Retire** otherwise: `D` at or below +5 points with the skill used in at least half the `on` runs.

If the `off` arm passes 90% or more, RESULTS.md says the set is near its ceiling and could not show
a gain above about 10 points; the verdict still follows the rule.

## Budget

Approved by the owner for this eval only (2026-11-29). Hard stop before USD 40 in all, pilot
included. Each arm runs with `--max-cost-usd 17`. If a cap cuts an arm short, only cases with all
runs in both arms are analysed, and RESULTS.md says so.

## Pilot (plumbing only, excluded)

Before the scored run: one run of `rcvn-parse-header` in each arm (about USD 1), only to learn where
the run's folder and trace sit and what the JSON holds, and to project the cost. Its result is not
scored. If the projected cost of the scored run, added to what was spent, would pass USD 38, the
run stops and the master is told before anything more is spent.

## After the commit

May change: `run.sh` and `score.mjs` plumbing (paths, reading the JSON and traces), and a fix to a
grader or fixture that is broken (it fails a correct fix or the fixture errors), found before the
scored run, re-checked by the mutation check and named in RESULTS.md. May not change: the cases'
prompts, the slips, the pass rule, the analysis, the verdict rule, the model, the run count.
