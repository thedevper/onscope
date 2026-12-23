# Review and merge: details (master skill, Review and merge)

Read before running a PR's tests, when sending findings back or opening the follow-up issue, on a `--go` warning, and at a release. `<plugin root>` is the folder that holds this file's `skills/` folder: a reference file gets no `${CLAUDE_PLUGIN_ROOT}` substitution, and the shell does not set it.

- **Tests on the head:** for code, run the tests on the head in a clean `git archive` copy, unless the worker's pass names the head, the PR changes no dependency file (a release's version field aside: a worker's `node_modules` can lag its lockfile) and neither `scripts/done-check.mjs` nor `scripts/lib/tested-trees.mjs` (a PR must not vouch for itself), and `node "<plugin root>/scripts/done-check.mjs" -C <clone> --tested <head> --base origin/<default> -- <check>` exits 0 (the ledger `onscope-tested-trees` in the git common dir): then quote its line and say `not run again`.
- **A finding sent back**, in the one message of its round:
  ```
  1. Cause: scripts/sync.mjs:42 skips the copy when `dest` exists, even if it is older than `src`.
     Repro: touch b; sleep 1; echo new > a; node scripts/sync.mjs a b → b stays empty, expected "new".
     Fix guide: copy when src is newer; add a test that writes an older b and expects a's content.
  ```
- **The follow-up issue** ("Follow-ups week of <Monday date>"): the first merge of the week opens it; it is closed and its items re-sorted at the week end; a PR that is not merged gets its comment there at the review.
- **One call each** (#1278): `--pr <name>` before the review and the go (it marks every unread report it prints as read, other workers' too: act on each); `--go <name> <head> --deploys … --send "<merge rule>"` records the go and sends its line; `--land <name>` after the merge report. `--land` takes a merge that brought exactly the reviewed change, with no later commit on its files, and lists later commits on other files. When it refuses, do what it says: compare `git diff <old main> <new main>` with `git diff <merge-base> <reviewed head>`, and only when they match run `--reported` and `--end` by hand. `… may have undone it` is a revert of another's commit: the worker stays and sends the fix.
- **The go line's text** names the rule and the final push, so a worker never reads the go as a ban on pushing to main, and never pushes an unsquashed branch. A `Warning (report-only)` at the end of `--go`'s output (and of `--pr`, so you see it before `--send`) names a role skill the worker never invoked (#919): read its report for why first.
- **Golden:** never per PR; a PR's go does not wait for it. It is paid and runs `evals/PLAN-golden.md` only on the release commit, once per release with 2 or more behaviour changes, against the last release's result; ask once with its cost. A guard release first runs `node evals/guard-replay/replay.mjs`; a `STOP` holds it. Release once a day when anything merged that day; a hotfix at once.
