# onscope 0.3.20 release notes

**After updating, restart the master once before you start any worker, on every machine.** A worker start
now refuses until the master has recorded its own session id, and the master records it only when it starts
(#121). Until then the master can still talk to you, but it cannot start workers.

**Two security fixes and a new release flow.** The peer guard trusts only the master's recorded session id
(#121), and only confirmed safety switches become auto-mode allow rules (#120). The master now measures each
PR and releases in batches (#118). This is the first release made under that flow.
**The worker brief did not change**, so running workers need no rebrief. The rules wording did not change.

PRs in this release: #117, #118, #119, #120, #121.

## What you will notice
- **Restart the master first (#121).** At every start (a fresh start, a resume such as its own self-restart,
  and `/clear`) the master writes its session id to `master-session.json` in onscope's data folder. A worker
  start, and its dry run, is refused while that file is missing or names a different master.
- **The peer guard trusts only that id (#121).** A message reaches a worker as the master's only when it comes
  from the live session whose id is the recorded one. The old fallback, which trusted any session named
  `onscope-master` in the master's folder, is gone. With no recorded id, nobody counts as the master and
  messages are held, as before. Sessions the master starts do not record themselves.
- **Only confirmed switches become allow rules (#120).** When a safety line is set, `scripts/safety.mjs` writes
  auto-mode allow text, and reads the global value, only for switches that carry your yes, the same test
  `/safety` uses to show a switch as in force. A switch written by hand, or logged without your yes, no longer
  becomes an allow rule. An unconfirmed global value falls back to the default, and unconfirmed narrower
  switches no longer drop the global push ask rule. Both are stricter than before.
- **Measure per PR, release in batches (#118).** A PR that changes the rules, a skill or the brief gets the
  golden suite on its own head before it merges, compared with the last release's result. Merged PRs no longer
  wait for a tag. A release bundles them, at most one a day or about five PRs. A hotfix still goes out at once
  for data loss, security or a bug that blocks real work, and a release with two or more behaviour changes gets
  one more full golden run. Written in the master skill and `evals/PLAN-golden.md`; the 0.3.19 golden results
  are in `evals/RESULTS-golden-0.3.19.md`.
- **Credits and board (#117, #119).** `CREDITS.md` credits Anthropic's "Effective harnesses for long-running
  agents" for the done list and the bearings check (ideas only, our own words). The card board is in sync after
  0.3.19: cards done by merged PRs are ticked, every open card is tagged, and the two security fixes above were
  moved to NOW.

## Why
- **#121:** a session opened in the master's folder and named `onscope-master` could take the name-and-folder
  fallback while no master was running. A probe on the old code confirmed that such a session was trusted as
  the master.
- **#120:** a switch that `/safety` showed as ignored still became an auto-mode allow rule the next time its
  line was set.
- **#118:** one release per behaviour change held merged PRs back, and twice a PR merged before the open
  release was tagged.

## Evals
- **Golden not run for this release.** No golden case loads the master skill, `scripts/safety.mjs` or the peer
  guard, so a run would measure nothing these PRs changed. The last result is 0.3.19: 44/49.
- #120 and #121 are checked by new tests that fail on the old code (an unconfirmed or hand-written switch never
  becomes an allow rule; a same-name peer in the master's folder is blocked, with and without a running master).

## Known gaps, parked
- **Follow-ups to #120, carded:** if the marks file cannot be read, a later set removes confirmed rules and
  they do not come back once the file is repaired (the safe direction); a push allow rule the old code wrote
  for an unconfirmed global switch is never removed; allow text the old code mirrored from unconfirmed switches
  stays until that line is set again.
- **Budget B7 still warns:** script lines 5,306 of 5,000 (5,262 in 0.3.19; #120 and #121 added 44), mods TSX
  3,708 of 2,600 (unchanged). Warn only; no limit was raised. B2 stays at 5,993 of 6,000 characters with no rule
  wording changed. B1 and B3-B6 pass.
