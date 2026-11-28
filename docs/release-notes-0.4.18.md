# onscope 0.4.18 release notes

**The owner's overhaul (2026-11-27): simple, fast, effective.** Guards that the logs showed never caught anything are
gone, a worker's own pushes run unasked, the go is a plain recorded message, and the master skill and worker brief
say only what the code does now. 9 PRs since v0.4.17; about 5,000 lines deleted and 1,000 added.

onscope's own behaviour changes in these places (each PR names the rest of its files):
- the guards (`scripts/egress-scan.mjs` deleted, `scripts/secret-scan.mjs`, `mods/rm-trash.tsx`,
  `scripts/delete-match.mjs`, `hooks/hooks.json`: #690, #706, #711, #712);
- workers and the broker (`skills/master/scripts/worker.mjs`, `scripts/broker.mjs`, `scripts/peer-guard.mjs` deleted,
  the worker sandbox deleted: #692, #710, #715);
- the master pane (`mods/master-pane.tsx`, `mods/lib/requests.ts`: #696, #706, #715);
- the master skill, the worker brief and the master rules (`skills/master/`, `rules/master.md`: #710, #715, #718).

`hooks/hooks.json` loses the egress-scan entry (#706). `rules/rules.md` changes only its version header. The worker
brief changed (#710, #715, #718), so running workers need a rebrief.

Plugin versions: onscope 0.4.18, orca-bridge 0.2.3 (its panel drops the deferred badge, since deferred requests are
gone: #715). onscope 0.4.18 works with orca-bridge 0.2.2 too; the restart through Orca still needs 0.2.2 or later.
Every other plugin keeps its version: none of their files changed since 0.4.17.

PRs in this release: #696 (f81a8d7), #692 (82df145), #706 (710d25e), #690 (09d17af), #711 (b497953), #710 (baaf3fb),
#712 (83ae39c), #715 (bb701c1), #718 (42324b7). Issues closed: #685, #688, #689.

## What is gone
- **The egress scan (#706).** About 19 denies and no real catch. Its hook entry, tests and the pane's "sends data out"
  rows went with it.
- **The peer guard, the master check and the worker sandbox (#710).** The peer guard blocked only sibling workers and
  the sandbox denied only legitimate writes. A stored `sandbox` switch is now ignored: the old switch does nothing.
- **`claude --worktree` for workers (#710).** `worker.mjs` makes `.claude/worktrees/<name>` itself (`git worktree add
  --no-track -b <type>/<name>`) and starts `claude --bg` there.
- **The go's nonce, tree match and hour window (#715).** A go is the master's go line plus `worker.mjs --go` on a real
  commit; the broker passes the worker's next `git push origin <branch>:main` when that go is unspent and the branch
  is a fast-forward of `origin/main`.
- **PR care's push, carried pushes, deferred requests and `--rerun` (#715).** An unanswered request is a plain deny
  after 600 s: the worker asks in its thread and carries on.
- **rm-trash's extras (#712).** No build/temp/cache real-remove exception (`rm -rf build` goes to the Trash too), no
  `$NAME` resolver, no glob-covers-root deny. The off switch, the safety-file and nested-claude denies, the far check
  for `$` paths and the native-guard check stay.

## What now runs unasked
- **A worker's own-branch plain and lease pushes (#715),** whatever the push switch says: `git push origin <its
  branch>` and `git push --force-with-lease origin <its branch>` of the branch checked out in its own worktree, in its
  own repo, not the default branch, with no `remote.origin.push` and no `push.followTags`.
- **A release line's tag push scans only what the tag reaches (#690, closes #688).** A line of `cd`, `git tag`, git
  reads, the gh token and `git push <remote> [tag] <name>` scans what the tag reaches and the remote lacks, not every
  local branch; a tag over a secret commit still stops.

## What still asks
- **The 4 gates:** money, a permanent delete, production without `FULL CONTROL <project>`, and sending outside the
  owner's repos.
- **secret-scan only on vendor token shapes (#711):** vendor token prefixes, private key headers, a JWT, a URL with
  `user:password@`, a Bearer token. The generic `key = value`, quoted-password and comment heuristics are gone. A scan
  id approved under the old scanner asks once more.

## Smaller fixes
- **A deferred note waits only while its request is open (f81a8d7, #696, closes #689).** Mostly moot now that #715
  removed deferred requests.
- **A dropped approval question stays visible (82df145, #692, closes #685).** `--pending` lists an `[อนุมัติ]` question
  a thread write took out, for an hour, as dropped and not approved.
- **The master skill, brief and rules shrink (#718, with #710 and #715).** Words since 0.4.17 (`wc -w`): SKILL.md
  10011 → 2367, brief.md 4036 → 2086, rules/master.md 1005 → 833.

## Limits the reviews found
- **Home-wide rm spellings (#716 item 4).** Spellings the old deny refused (a quoted HOME with a glob, sudo, a pipe
  after it, an extra flag letter) now run as written, outside the Trash move.
- **`--go` no longer fetches (#717 item 4).** It no longer refuses a head that lacks main; the broker's fast-forward
  check on the local `origin/main` ref and the remote's own refusal stay.
- **The go is spent when the broker lets the merge push through (#717 item 2).** A push the remote refuses needs a
  new `--go`.

## After updating
1. Update the onscope marketplace, then the onscope and orca-bridge plugins on each Mac.
2. Ask Claude to restart the master, so its rules, scripts and master pane are new.
3. Ask the master to rebrief running workers (`worker.mjs --rebrief all`): the brief changed.
4. The old sandbox switch no longer does anything; nothing to turn off.

## Known issues
- **#713:** secret-scan follow-ups from the vendor-only review.
- **#714:** worker start follow-ups from the drop-worker-guards review.
- **#716:** rm-trash follow-ups from the plain-move review.
- **#717:** broker follow-ups from the simple-go review.
- **#719:** master skill follow-ups from the shrink review.

## Release checks
- `npm test` (node and mod suites) on the release tree: 1702 node and 591 mod tests pass, 0 fail.
- Guard replay (`node evals/guard-replay/replay.mjs`), run by the master: OK, no read-only command blocked.
- Golden 0.4.18 vs 0.4.16, run by the master: no evidence of change (D -0.02, CI [-0.10, 0.06], 48 runs, US$13.34).
