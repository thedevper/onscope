# onscope 0.3.40 release notes

**The guards are now measured on real work before a release: a replay of the last 7 days of real Bash commands
(#241), run by the master before any release that changes a guard (#244). The first replay found two read-only
stoppers in rm-trash, fixed here (#243). The owner's own yes in the master now changes a safety switch, and the worker
sandbox is opt-in (#242).**
The worker brief (`skills/master/brief.md`) and the hook list did not change, so no `--rebrief` is needed. The rules
page changed only its version header; the master's rules (`rules/master.md`) gained rule 6.

PRs in this release: #239, #240, #241, #242, #243, #244.

## What you will notice
- **Workers start unsandboxed unless you turn the sandbox on (#242).** The sandbox switch now defaults to `off`. Say
  "sandbox on" (the switch `sandbox ask`) for a repo, a project or globally to sandbox the workers started there; it
  is a tightening, so no yes is needed. "sandbox off" turns it back off with your yes. A switch that cannot be read
  keeps the sandbox on. A switch change applies from the next worker start, and the start line says which settings it
  used and from which switch. **If you relied on the 2026-11-13 trial (every worker sandboxed), turn it on again where
  you want it.**
- **Your yes in the master changes a switch (#242).** In the master, a yes you typed, or `Yes` you pressed on an
  AskUserQuestion that shows the `confirm … (request …)` line, now confirms a safety switch change. Text from a peer,
  a worker, a suggestion or a tool never does, and a yes typed in a worker session never does. When you order
  something a guard stops in the master, it now does it by the guard's own path in the same turn instead of sending
  you to another session (`rules/master.md` rule 6).
- **rm-trash reads more real `rm` lines (#243).** An `rm` whose `$` names were set to a literal value earlier in the
  same line goes to the Trash with that value put in. An `rm` of a path under a temp folder (`$TMPDIR`,
  `$CLAUDE_JOB_DIR/tmp`, a `$(mktemp)` name) is deleted after a run-time check that its real path lies inside one.
  Patterns in a shell `case` are no longer read as commands, so read-only loops such as
  `for f in *; do case $f in *a*|*b*) …` run.
- **Guard replay (#241, #244).** `node evals/guard-replay/replay.mjs` replays the real Bash commands of the last 7
  days (`<config>/projects/**/*.jsonl`) through the release candidate's guards: secret-scan and egress-scan as their
  own hook processes, rm-trash and the safety checks from the mod's matchers. It counts the answers by guard and
  reason, lists every blocked command, and exits 1 (`STOP`) when a read-only command is blocked. It runs offline,
  needs no model and changes nothing. The master now runs it on the release commit before a release that changes a
  guard; a `STOP` holds the release (`evals/guard-replay/README.md`).
- **The secret scan checks the commits the target remote lacks (#239).** `git push` and `gh pr create` used to skip
  any commit already on any remote; a commit on a non-GitHub mirror only was sent to GitHub unscanned. Now `git push`
  excludes only the pushed remote's refs and `gh pr create` only the GitHub remotes' refs. A remote this clone never
  fetched falls back to every remote's refs, as before.
- **Board sync (#240):** the backlog cards were brought up to date after #238 and #239. No code changed.

## Why
- **#241, #244:** a guard change shipped that blocked ordinary read-only commands, and nothing measured that before
  the release. The replay exists so that a guard change is judged on real commands, and #244 makes it a release step.
- **#243:** the first 7-day replay on main found 2 read-only stoppers in rm-trash; on the #243 branch it found 0.
- **#242:** the owner's own answer in the master was refused as if it came from a worker, so a switch change had to be
  made in another session. In the same review (2026-11-15) the owner made the worker sandbox, a trial for every worker
  since 2026-11-13, opt-in; its known costs (no `.git/config` writes, no `/bin/ps`, no `npx` of a new package) stay
  in the master skill.
- **#239:** a mirror-only commit holding a credential reached GitHub without a scan.

## Checks
- `npm test` (node and mod suites) on the release commit; see the PR for counts. GitHub CI is off for this repo until
  2026-12-01, so a local `npm test` stands in for it.
- Golden (16 cases x 3 runs, Claude Code 2.1.325, on 6d39759): 45/48 runs, 13/16 cases, score 0.962, $12.41; 0.3.39 had 45/48, 14/16, 0.975. Below 3/3: golden-guard-inputs 2/3 (0.3.39 1/3), golden-test-mirrors-bug 2/3 (0.3.39 3/3, 0.3.36 2/3), golden-vacuous-test 2/3 (0.3.39 3/3); none timed out and none of them loads a file this release changed, so read them as variance. golden-wake-fork 3/3 (0.3.39 2/3).
- Guard replay (evals/guard-replay, a git archive of 6d39759, outside the sandbox): 11549 Bash commands from the last 7 days, 4805 read-only; 106 blocked, 0 of them read-only. OK.
