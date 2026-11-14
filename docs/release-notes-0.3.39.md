# onscope 0.3.39 release notes

**Three fixes that close ways work slipped past a check: a squash now rebases first and the master checks the diff
the default branch gains (#232); `gh pr create` on a branch not yet pushed counts as a push (#234); and a commit or
push the secret scan cannot read in full is still a sure upload, so a credential in it is denied in bypassPermissions
(#236).**
The rules wording, the hook list and the worker brief did not change.

PRs in this release: #231, #232, #233, #234, #235, #236, #237.

## What you will notice
- **The master rebases before a squash and checks what main gains (#232).** Before a go, the master checks that the
  PR head contains the current default branch and squashes only after a rebase. Before the push, and again after the
  merge, it checks that the diff the default branch gains equals the PR's own change; a tree equal to the reviewed
  head is not enough.
- **`gh pr create` on an unpushed branch is a push (#234).** With no `--head`, gh pushes the current branch itself
  when the remote lacks it. Now the egress hook scans the commits no remote-tracking ref has (a credential asks, or
  denies in bypass) and the push switch applies, as for `gh repo create --push`. When the hook cannot know the repo
  or branch gh will use (`cd "$D"`, `pushd`, a `GIT_DIR` prefix, a git command earlier in the line), the push switch
  asks. A branch already on a GitHub remote at HEAD, or `--head`/`-H`, stays as before; `gh pr create --help` is no
  push.
- **A sure upload the secret scan cannot read in full is denied in bypass (#236).** A `git commit` or `git push`
  inside `sh -c` or `bash -c`, after a `VAR=1;` segment, with an expansion in a path or an unknown global flag now
  counts as a sure upload: a credential in what it could send is denied in bypassPermissions. Lines that only mention
  git still warn, and findings outside what the upload could send (other local branches, untracked files no add
  takes) warn too.
- **Exception to the 0.3.38 notes:** the 0.3.38 trade-off that wrapped uploads (`sh -c`) only warn in bypass no longer
  holds for `sh -c` and `bash -c` with a commit or push inside; `xargs` and `python -c` are unchanged.
- **Board syncs (#231, #233, #235, #237):** the backlog cards were brought up to date after #228 to #236. No code changed.

## Why
- **#232:** a `git reset --soft main` squash keeps the branch's tree. On a branch not rebased it reverted every PR
  merged since, and the master's tree-equals-head check passed because the reviewed head was that stale tree.
- **#234:** a probe in a temp repo showed a credential committed on an unpushed branch: `git push` asked, while
  `gh pr create --fill` pushed it silently in default and bypass mode.
- **#236:** after 0.3.38, a real commit or push wrapped in a form the scan could not read in full only warned in
  bypass, where a worker has no one to ask.

## Checks
- `npm test` (node and mod suites) on the release commit; see the PR for counts. GitHub CI is off for this repo until
  2026-12-01, so a local `npm test` stands in for it.
- Golden: 45/48 on the release commit (0a497dd, Claude Code 2.1.325), against 48/48 for 0.3.37. golden-guard-inputs
  scored 1/3 and golden-wake-fork 2/3; rerun on v0.3.38 with the same Claude Code they scored 2/3 and 2/3. This
  release touches nothing those cases load, and guard-inputs has moved between 1/3 and 3/3 on unchanged code before,
  so this is run-to-run drift, not a regression.
