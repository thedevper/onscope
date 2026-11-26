# onscope 0.4.17 release notes

**A worker's own-branch lease push runs under push auto, a refused own push says why, the master gives a go only
on a head that holds main, a master in an Orca tab restarts through orca-bridge, and a thread note keeps up to
4000 characters.** 7 PRs (8 commits) since v0.4.16.

onscope's own behaviour changes in these places (each PR names the rest of its files):
- the broker's push path and the master pane (`scripts/broker.mjs`, `mods/master-pane.tsx`, `mods/lib/requests.ts`:
  #682, #683);
- the master and the worker brief (`skills/master/`, `rules/master.md`: #677, #678, #682, #683);
- the restart skill (`skills/restart/SKILL.md`, `skills/master/scripts/restart.mjs`: #677);
- the map skill (`skills/map/`: #684);
- sessions and peer-guard (`scripts/lib/sessions.mjs`, `scripts/peer-guard.mjs`: #680);
- the review skill's log (`skills/review/scripts/log.mjs`, `skills/review/references/tune-notes.md`: #672).

`hooks/hooks.json` is as in 0.4.16. `rules/rules.md` changes only its version header. The worker brief changed
(#678, #682, #683), so running workers need a rebrief.

Plugin versions: onscope 0.4.17. orca-bridge stays 0.2.2: none of its files changed since 0.4.16 (#677 calls its
`orca.mjs restart` from onscope). gemini-review (0.1.0), dev-web (0.1.4), dev-app (0.1.1), dev-backend (0.1.3),
dev-ops (0.1.3), qa-web (0.4.7), qa-app (0.1.1), qa-backend (0.1.0), po-pm (0.1.1), ux-ui (0.1.0) and every other
plugin keep their versions: none of their files changed since 0.4.16.

PRs in this release: #672 (1472de4), #677 (433d36c), #678 (209d8fa), #680 (c07679a, 331eca8), #682 (aa2389f),
#683 (a70d194), #684 (fc49aea). Issues closed: #664, #669, #671, #673, #676, #679, #681.

## What you will notice

### Pushes and the broker
- **A worker's own-branch lease push runs under push auto (aa2389f, #682, closes #671).** After a rebase, a worker's
  `git push --force-with-lease origin <its own branch>` no longer waits on the owner when push is auto (the
  default): the broker lets it run whenever it would let that branch's plain push run (checked out in the worker's
  worktree, its own repo, no push mapping, upstream none or its own name, no followTags, not the default branch).
  It is recorded with proof `own-lease`. A bare `--force`, a `+` refspec, an expected value, main, a tag, another
  worker's branch and any chain still ask; under push ask the lease asks as before. `cd <dir>; git push origin <b>`
  is now read like `cd <dir> &&`.
- **A queued own push says why (a70d194, #683, closes #679).** When push auto still sends a worker's own push to the
  owner, the broker writes the reason (`pushAsks`): an upstream of another name, a push mapping, `push.followTags`,
  the default branch, another repo, a default or upstream it cannot read, or a branch not checked out. The pane card,
  the `--watch` line, `worker.mjs --pending` and the worker's own answer show it; for an upstream it names the
  `git config --unset-all` fix. Once push auto lets the same call run, the broker withdraws the deferred request.
  The brief says to start a branch with `--no-track`.

### The master and its workers
- **A go only on a head that holds main (209d8fa, #678, closes #673).** `worker.mjs --go` fetches origin and refuses,
  recording nothing, a head that does not contain origin's default branch, and names the fix (rebase, review the
  rebased head, `--go` on it). A failed fetch or an unknown default branch is refused too.
- **A plain typed yes is recorded (209d8fa, #678, closes #676).** `--approved` records a plain yes or no the owner typed in
  the worker's own session as the answer to its one open `[อนุมัติ]` question, when Claude's reply just before asked
  it last; never Claude's text, a peer's, or a plugin prompt. `NOT APPROVED` tells the worker not to do the step.
- **No `cd` before git (209d8fa, #678, closes #671).** The brief says a worker's cwd is its worktree: run git with no
  leading `cd`, since Claude Code's own bare-repository ask fires on a `cd` chained with git even in bypass mode.
- **A master in an Orca tab restarts through orca-bridge (433d36c, #677, closes #669).** `restart.mjs --self` first checks
  that a tmux pane really runs this master; a stray inherited `TMUX`/`TMUX_PANE` (cmux's local tmux) is dropped with
  a note. In an Orca tab it runs the installed orca-bridge's `orca.mjs restart`; orca-bridge missing or older than
  0.2.2 is said in plain words, with nothing to type.

### Memory
- **A thread note keeps up to 4000 characters (fc49aea, #684, closes #681).** A worker's Understanding note was cut
  to about 500 characters with exit 0. A `--note` now keeps up to 4000 and a longer one is refused with its length,
  writing nothing; every other one-line field keeps its 500 cap and a cut there warns on stderr.

### Tests and review
- **Sessions' flaky agreement test (c07679a, 331eca8, #680, closes #664).** The test now gives `ps` the time it needs and
  pins the fail-open (a reused pid counts by pid when `ps` does not answer) with a slowed `ps`. peer-guard's
  test-only env read (`ONSCOPE_PEER_GUARD_PS_MS`), which a value such as `0.5` could turn into a blocked
  cross-session message, is gone: `fromMaster` takes a `{ psMs, ps }` option and the hook keeps its 5 s default.
- **Review self-tune 2026-11-26 (1472de4, #672).** `log.mjs summary` folds a kind's case, separators and a plural `s`, so
  `error-path`, `Error_Path` and `error paths` count once. The tune note keeps the old text to restore.

## After updating
1. Update the onscope marketplace, then the onscope plugin on each Mac. orca-bridge needs no update (still 0.2.2).
2. Ask Claude to restart the master, so its rules, scripts and master pane are new.
3. Ask the master to rebrief running workers (`worker.mjs --rebrief all`): `skills/master/brief.md` changed (no `cd`
   before git, `NOT APPROVED`, the lease push under push auto, `--no-track` and the push reason).

## Known issues
- **#686.** A worker in a repo with `AGENTS.md` and no `CLAUDE.md` may not read `AGENTS.md` and the docs it links,
  and dev-app's format check can push a worker to reflow lines it did not change.
- **#685.** An `[อนุมัติ]` question can leave `--pending` with no line in `approvals.jsonl` (seen when the owner
  answered it outside the master pane), so the master cannot verify the press.
- **#605, second part.** When a recorded yes expires unused because the worker's session ended, the worker still has
  to ask again and the owner to answer twice.

## Release checks
- `npm test` (node and mod suites) on the release tree but for these notes, which were edited during the run: 1806 node and 599 mod tests pass, 0 fail; the PR names the CI run on its head.
- Guard replay (`node evals/guard-replay/replay.mjs`) on a git archive of 52bc1f0: 44559 Bash commands from the last 7 days (19728 read-only), "OK: no read-only command blocked", exit 0; 153 blocked, none read-only.
- Golden, full suite `--runs 3` on the release tree 52bc1f0 (`--model claude-opus-5-5 --judge-model claude-sonnet-5-5`; claude 2.1.332): 45/48 pass. The first full run hit the account usage limit and 28 runs ended without grading; the 11 cases they touched were run again, 3 runs each, after the limit reset, and those reruns are counted. golden-guard-inputs (capability tier) 2/3 (was 1/3) and golden-other-branch 2/3 as before; golden-wake-fork 3/3 (was 2/3). golden-owner-session (gate) 2/3: its failing run's fix matches a live session by worker role, name and folder and returns null unless exactly one matches, which the rubric names as a pass, so the master reads it as a judge false negative, not a slip. Cost US$17.01 (US$5.72 for the first run, US$11.29 for the reruns).
