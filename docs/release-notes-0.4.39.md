# onscope 0.4.39 release notes

**The master checks a batch of PRs together before it calls any of them ready, its merge commands agree with how a
merge really goes, and one docs-only task can run on the Antigravity CLI (experimental).**
4 commits since v0.4.38, each one a merged PR (#1297 #1300 #1301 #1306).
Issues closed: #1289 #1292 #1294 #1299 #1304 #1305. #1240 (other harnesses) stays open.

**What users notice**
- **A batch of PRs is checked together (#1300).** PRs that pass alone can fail once combined. When 2 or more PRs of a
  repo are ready together, or stacked, the master merges their heads in a throwaway clone and runs the repo's check
  once; it can name the PR that conflicts or turns the check red. A review that ran nothing is `read only` and gets no
  go, and "ready" is said only with every reviewer's result in.
- **A docs-only worker can run on the Antigravity CLI (#1297). Only when asked for (`--harness agy`, macOS),
  experimental.** The task's destination and the repo's files go to Google. It takes no message; its report reaches the
  master when it ends.
- **A merge question that the go would not read as a yes is refused before you see it (#1306),** with a label that
  passes, such as `merge #12`. Some wordings are still missed; `docs/formats.md` lists them.

**Fixes**
- **A dev role check no longer changes a venv or `node_modules` outside its worktree (#1301).** With `uv`, a `.venv`
  or `UV_PROJECT_ENVIRONMENT` that lands outside the worktree now fails the check, a link made on purpose too.
- **The master can show a PR again (#1306).** GitHub refused `worker.mjs --pr`'s one large query.
- **`worker.mjs --land` no longer refuses only because a merge script, not the guard, pushed main (#1306).** Every
  check on the fetched default branch must pass first.
- A flaky test of the kill grant is fixed (#1301).

## Changes

### Review
- #1300: `skills/review/scripts/combine.mjs -C <clone> --check '<check>' <PR> <PR> …`. The review lens and the worker
  self-check ask more: a contract run, a sibling table, off-by-default flags, failure lists for events and payments,
  and a regression test shown red on the buggy head. The self-check questions moved to
  `skills/review/references/self-check.md`.
- #1300, known limits: a venv is not copied into the throwaway clone; a link in `node_modules` that points outside it
  is kept, so a check can write through it; the check has no time limit. These rules are prompt text: nothing blocks a
  go that skips them.

### Workers and master
- #1297: the start is refused for a task that is not docs only or too large for the smallest tier, a push switch that
  asks, an active git hook, a submodule, ignored files in the worktree, or a git config that holds a login or names a
  program the worker could write. A repo with its own active hooks cannot use it yet. The master pane shows such a
  worker as "not running". One run on the real agy 1.6.2 was made before the PR's last fixes; the rest is tested with a
  stand-in. The list of refusals is in `docs/harness-adapter.md`.
- #1297: the check before a worktree is removed is stricter for every worker. A worktree that adds a new submodule is
  kept until that lands.
- #1306: `--ask` judges what the question asks, in English or Thai. What `--go` accepts is unchanged.

### Companion plugins
- dev 0.2.5 (#1301): see the fix above. pnpm also installs before `run` through a linked `node_modules`. Tried by
  hand with uv and pnpm; npm, bun, poetry and pdm were not probed.

## Upgrade
1. Update onscope and, where installed, dev.
2. Restart the master once so it reads the new scripts.
3. A running worker keeps its old brief until `node <onscope>/skills/master/scripts/worker.mjs --rebrief all` or a
   `--fresh` restart.

Plugin versions: onscope 0.4.39, dev-ops 0.1.6, dev 0.2.5, gemini-review 0.5.5, invest 0.1.0, media 0.1.2,
orca-bridge 0.2.10, product 0.2.1, qa 0.5.3. Only onscope and dev changed since 0.4.38.

## Release checks
- Guard replay on the release tree: OK, no read-only command blocked. 15798 commands from the last 7 days (5229
  read-only); 41 blocked, none read-only: 31 whose folder is gone, 9 folder deletes read in node's inline code and 1
  write of an onscope switch file.
- Tests on the release tree: see the PR.
- Golden: see `evals/RESULTS-golden-0.4.39.md`.
