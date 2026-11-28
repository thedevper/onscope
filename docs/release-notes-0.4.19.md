# onscope 0.4.19 release notes

**The 0.4.18 cleanup batch, plus gemini-review on by install.** 4 PRs since v0.4.18: a CI fix, a broker fix, a
secret-scan fix for pushes after a merge or other branch move, and gemini-review 0.2.0.

**Read this first if gemini-review is installed:** an existing 0.1.0 install turns on in every repo once it is
updated to 0.2.0, with no new yes, and each onscope review at depth 1 or 2 then sends that repo's diff to Google.
Turn it off for a repo with "ปิด gemini review" (`off`), or everywhere with a global `onscope.geminiReview=false`.

Plugin versions: onscope 0.4.19, gemini-review 0.2.0 (#729). orca-bridge stays 0.2.3: none of its files changed
since 0.4.18. Every other plugin keeps its version.

PRs in this release: #722 (cd56c7a), #723 (30d18a1), #726 (5702fcd), #729 (3fbcb0f). Issues closed: #694, #695,
#700, #701.

## Changes
- **CI under load (#722, closes #695 and #700).** Machine load no longer fails the gemini-review linear-time check
  (it is timed against plain linear work on the same line, not a fixed 1000 ms), and a passing run slowed by load is
  no longer cancelled mid-suite (the test job's timeout goes from 15 to 30 minutes).
- **The go (#723).** The broker refuses a go when the worker's `started` is not the ISO time `worker.mjs` writes
  (before, a missing or hand-edited `started` let any old go of that name carry a merge push to main); the push then
  waits as a request with the reason. A spent go needs a new `--go`, and `worker.mjs --go` now says so.
- **secret-scan around merges (#726, closes #694 and #701).** A push reads a branch that a step earlier on the same
  line moves (`merge`, `reset`, `rebase`, `cherry-pick`, `checkout -b` and the like), per repo, and judges a merge
  over every parent: a line already on a parent the remote has is not a new finding. `-` and `@{-1}` read as names;
  a word or range the scan cannot read widens the push to every branch and tag the remote lacks. Known limits:
  #727, #728.
- **gemini-review 0.2.0 (#729).** Installing the plugin is the yes: it is on in every repo, and onscope's review runs
  Gemini at depth 1 and 2 (it was depth 2 only, and only after a per-repo on). `off` opts one clone out. Every git
  config scope is read (system, global, local, worktree, `include.path` files), so a global
  `onscope.geminiReview=false` turns it off everywhere; a value git cannot read counts as off.
  **Telemetry:** agy has no per-run setting for it, so the plugin cannot turn it off. On a personal Google sign-in,
  turn off `Enable Telemetry` in agy's `/config` once (it is an account setting); a business sign-in is never
  collected. Known limits: #730.

`hooks/hooks.json` does not change. `rules/rules.md` changes only its version header. The worker brief
(`skills/master/brief.md`) did not change in this batch: the only `skills/master/` change is the `--go` message in
`worker.mjs` (#723), so running workers need no rebrief.

## After updating
1. Update the onscope marketplace, then the onscope plugin on each Mac.
2. Where gemini-review is installed, update it too (`claude plugin update gemini-review@onscope`), and on a personal
   Google sign-in turn off `Enable Telemetry` in agy's `/config` once.
3. Ask Claude to restart the master, so its rules and scripts are new.

## Known issues
- **#713:** secret-scan follow-ups from the vendor-only review.
- **#714:** worker start follow-ups from the drop-worker-guards review.
- **#716:** rm-trash follow-ups from the plain-move review.
- **#717:** broker follow-ups from the simple-go review.
- **#719:** master skill follow-ups from the shrink review.
- **#724:** broker go refusal follow-ups from #723 (label, docs, one untested regex half).
- **#727:** secret-scan same-line push misses after a fetch refspec, odd fetch options and `--continue`.
- **#728:** secret-scan same-line move reading misreads option values, ranges and `--`.
- **#730:** gemini-review opt-out edges left after on-by-install.

## Release checks
- `npm test` (node and mod suites) on the release tree: 1714 node and 591 mod tests pass, 0 fail.
- Guard replay and golden: run by the master.
