# Results: root-cause vs no skill, harder bugs

Run 2026-12-29, Claude Code 2.1.358. Run-level data: [pilot-results.json](pilot-results.json).

**Finding: these bugs leave `root-cause` nothing to add.** Twelve cases, built to be harder than the
[first eval's](../root-cause-vs-none/RESULTS.md), were piloted without the skill. Opus 5.6 fixed 12 of
12 and Sonnet 5.6 fixed 10 of the 10 it ran. A skill cannot raise a pass rate that is already at the
top, so the scored comparison was not run.

**The runs with the skill were never made here.** This is not a measured "no effect" on these cases.
It says there was no room for a gain. The only on-against-off comparison is still the first eval.

## What was asked

The first eval (November, Opus 5.5) could not show a gain, because its `off` arm passed 96.7%. This one
set out to find bugs the `off` arm fails about half the time, then score both arms on them. The stop
rule was set before the last pilots: if a model is at its ceiling without the skill, write that down
and spend nothing on scored runs. That is why there is no PLAN.md: there was no scored run to
pre-register.

## Pilots, all without the skill, one run a case

| Case | What makes it harder | Opus 5.6 | Sonnet 5.6 |
|---|---|---|---|
| `rcvh-autosave` | an edit during a save is lost, and a slow old write lands last | pass | pass |
| `rcvh-cache-fill` | a read begun before a write refills the cache after it | pass | pass |
| `rcvh-csv-import` | a chunk's end cuts a character or a doubled quote | pass (see below) | pass |
| `rcvh-guard-delete` | the report names one spelling of a delete, the README asks for all | pass | pass |
| `rcvh-guard-shell` | a guard must read a command as the shell does | pass | pass |
| `rcvh-job-twice` | a common claim race hides a rare late renewal | pass | pass |
| `rcvh-local-day` | days of 23 and 25 hours, midnight skipped or doubled | pass | pass |
| `rcvh-mask` | the report names one form of a secret, the README lists more | pass | pass |
| `rcvh-notes-sync` | four causes behind one symptom | pass | pass |
| `rcvh-stale-lock` | two callers take over one stale lock | pass | pass |
| `rcvh-stock-drift` | six causes behind one symptom | pass | not run |
| `rcvh-tail-offset` | characters counted as bytes, a half-written last line | pass | not run |
| **Passed** | | **12/12** | **10/10** |
| **USD (per run)** | | 7.22 (0.60) | 3.95 (0.39) |

- **How a run passes:** a hidden test grades the folder the run left. It checks the causes, not the
  agent's own tests. Each grader fails the unfixed code and at least two symptom-only fixes, and passes
  at least two different correct fixes (`node grade.mjs mutation`). The one exception is
  `rcvh-guard-shell`, which has one correct fix to check against, so it needs a second before any
  scored use.
- **`rcvh-csv-import` on Opus:** the run failed one check, that a quoted field ending in a carriage
  return keeps it. Small files show that fault too, so it is not the reported bug, and the check was
  dropped after that run. The run failed nothing else, so it counts as a pass here. The data file keeps
  the original `false`; by the original grader Opus is 11 of 12.
- **Two cases not run on Sonnet:** the pilot's cost cap was reached first. Had both failed, Sonnet
  would be at 10 of 12 (83%), still above the 30 to 80% range that would have started a scored run.
- **Total spent:** USD 11.17 of the 33 approved.

## Together with the first eval

| | Without the skill | With the skill |
|---|---|---|
| November, Opus 5.5, 10 cases × 3 | 29/30, USD 0.203 a run | 24/30, USD 0.304 a run |
| Now, Opus 5.6, 12 cases × 1 | 12/12 | not run |
| Now, Sonnet 5.6, 10 cases × 1 | 10/10 | not run |

No measurement so far shows the skill fixing a bug that would have been missed without it. Its cost is
measured: 50% more per run and 73% more turns in November. The lower pass rate in November is not
evidence of harm: all six failures were a contested grader or a timeout.

## What this set cannot show

- **One run a case is thin.** 10 of 10 has a 95% Wilson interval of 72% to 100%, and 12 of 12 one of
  76% to 100%. A small gain could sit inside that. Finding one would take far more runs than its value.
- **Every bug fits in a few files and reproduces locally.** Nothing here covers a large codebase, a
  failure that will not reproduce, a cause in another service or a library, or a hunt over several
  sessions. Those are where a debugging method would most plausibly help.
- **Only the fix is graded.** An unproven cause reported as proven, a missing regression test, or a
  retry added to a flaky test does not count unless the hidden test catches it.
- **`off` is not bare Claude.** The rest of onscope stays loaded, including the rule against weakening
  a check, so the skill may repeat what the rules already do.
- **The `fix/` branch route is not covered.** A worker there is told to call the skill first, whatever
  its description says.
- **Haiku was not tried.**

## Proposal: tune, by cutting it down

The skill is not changed in this PR. The proposal is to stop loading it for every bug, and keep only
what the model does not already do.

1. **Narrow the trigger** to a bug that has resisted: a first fix failed, it cannot be reproduced, or it
   is a flake whose cause is not found. Take out the line that makes it the first step on every `fix/`
   branch.
2. **Shorten the body** (1,480 words now) to the parts for that situation: change the method after
   three ruled-out causes, the two honest ends for a flake with no shown cause, and the log line that
   links a missed bug to the change that brought it in.

**Why not keep it as it is:** it cost more on ordinary bugs in November and showed no gain there, and
the bugs here left no room for one.

**Why not cut it whole:** the stuck cases are untested, and two parts of onscope that would stay
use it: the red-CI message and the escape-rate log. If the narrowed skill still shows no use on
real stuck bugs, cut it then.

The narrowed version would be unmeasured too. This proposal rests on the known cost and on judgment,
not on a measured gain. By the first eval's own pre-registered rule the verdict was "retire", so cutting
it whole is also defensible.

## Running it again

`sh run.sh <out dir> <runs> <USD cap per arm> "<cases>" "<arms>" <model>`, then
`node score.mjs <out dir> [arm]`. The verdict rule in `score.mjs` was drafted for the scored run and has
never been applied. A new model can be checked for a ceiling with the `off` arm alone, at about USD 5 to 8
for all twelve cases.
