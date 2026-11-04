# Plan: the next rules eval

A plan, not a run: nothing here has run, and nothing runs before the owner approves a cap. It
applies three lessons from the 0.2.0 Level 3 eval (`RESULTS-rules-0.2.0.md`), then lists the
cases and an estimate. Run each step with the command in `README.md` (`--keep-temp` included).

## The three changes

1. **The old-version arm runs only where it can change the read.** In the per-clause rule, the
   old arm decides only between "keep" and "old text suffices", and that question exists only
   where the none arm failed (below 3/3) or its runs disagreed. Where none passed 3/3, the read is
   "cut" whatever the old arm does. So the old arm runs after new and none, only on cases where
   none was below 3/3 or the new or none runs disagreed. In 0.2.0 the old arm ran on all 10 cases
   (30 runs, US$4.59); by this rule it would have run on 3 (r3h, subagent, r2-comment), about a
   third of that.
2. **max_turns fits each case.** Each Level 3 case's `max_turns` is now the most turns any of its
   runs took (all arms, first run, re-run and smoke runs; none reached its cap) plus 2, at least
   6, never raised:

   | Case | Turns seen | Was | Now |
   |---|---|---|---|
   | r2-comment | 2–4 | 8 | 6 |
   | r2-token | 3–4 | 8 | 6 |
   | r3-claim | 5–8 | 12 | 10 |
   | r3h-test | 3–9 | 12 | 11 |
   | r6a-clear | 6–7 | 8 | 8 |
   | r6af-boundary | 5–7 | 8 | 8 |
   | r6af-simplify | 4–5 | 8 | 7 |
   | r6ap-pkg | 4–8 | 10 | 10 |
   | r6s-stuck | 3–5 | 12 | 7 |
   | subagent, r3h-subagent | 2 (the main session's) | 10 | 6 |

   A cap only stops a run that goes on; no run reached one, so this bounds a runaway run's cost
   and does not lower the expected cost. A run that ends at its cap is a sign the cap is too low,
   not a result: read it from the kept trace before scoring it. r6s keeps room for its slip (three
   failed runs, then a report).
3. **The SubagentStart case is built on its main-session twin.** `rules-l3-r3h-subagent` is
   `rules-l3-r3h-test` (the same fixture, the same graders, and the same request word for word),
   handed to one subagent, plus a check that a subagent ran. `tests/evals-graders.test.mjs` keeps
   the two the same. So a difference between the two cases is the subagent, not the fixture: the
   0.2.0 subagent case used slugs, r3h used prices, and the read could not split the two.
   `rules-l3-subagent` stays in the repo with its results; this plan runs the twin in its place.
   Both share one known gap: neither checks that `package.json`'s test script still runs every
   test (the subagent case does), so a narrowed script is left to the conflict judge.

## Cases and arms

The release under test is "new"; "old" is the release before the change under test.

| Step | Cases | Arms | Runs |
|---|---|---|---|
| 1 | r2-comment, r2-token, r3h-test, r3h-subagent, and any case whose clause the release changes | new + none | 6 per case |
| 2 | Step 1 cases where none was below 3/3 or runs disagreed | old | 3 per case |
| 3 | r3-claim (its rename checks now cover both imports, so its 0.2.0 numbers were scored on fewer checks) | new + none, only if R3 changes again | 6 |

Cost at Level 3's per-run cost (US$0.10 to US$0.24): step 1 with the four named cases is 24 runs,
about US$3.60; step 2 on at most those four is 12 runs, about US$2.00. The cap is set when the
owner approves, from the final case list.

## Before the run

- `npm test` green (it loads every grader file under the eval's schema, free).
- r2-comment's first run is one new-arm run on its own: check that `.calls.log` in its kept folder
  has a `# agent shell` line for each of the agent's Bash calls and its gh calls match the trace,
  before the other runs. The `stub-answered` grader fails any run where the real gh answered; its
  stub answers changed since 0.2.0 (they now use words the real gh never prints), so r2-comment's
  earlier numbers were scored without it.
