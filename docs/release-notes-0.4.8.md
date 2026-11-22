# onscope 0.4.8 release notes

**A sweep that clears squash-merged worktrees, a master that wakes a stopped worker instead of starting a new one,
a broker watch that lasts its full 30 minutes, a review that stays in the PR's own repo, and a qa-web check that
names a browser that ended mid-check.** `worker.mjs --sweep` now counts a squash- or rebase-merged branch as merged
even when main edited its files again since. `--who` names `--wake` for every stopped background worker. The broker
watch passes Monitor's `timeout_ms` and ends just inside its cap. The review skill names the PR's repo in every read
and skips code-review outside it, and self-tuned from 105 reviews. Two flaky tests got fixed or made to explain
their failure.

onscope's own behaviour changes in these places:
- the master's worker command, worktrees and skill (`skills/master/scripts/worker.mjs`: #505;
  `skills/master/scripts/lib/worktrees.mjs`: #504; `skills/master/SKILL.md`: #502, #505), the broker
  (`scripts/broker.mjs`: #502) and the formats doc (`docs/formats.md`: #502, #505);
- the review skill and lens (`skills/review/SKILL.md`, `skills/review/references/`, `agents/review-lens.md`: #501);
- the qa-web plugin (`plugins/qa-web/templates/qa-web-ui.spec.mjs`, `plugins/qa-web/scripts/lib/report.mjs`: #503;
  `plugins/qa-web/scripts/qa.mjs`: #499);
- two flaky tests (`tests/check-timeout.test.mjs`: #498, which changed nothing else;
  `tests/qa-web/dry-run.test.mjs`: #499, #503). Each PR above adds tests of its own too.

No hook or guard of the replay changed; the guard replay below ran anyway, by the release's own ask, since the
sweep's removal check (#504) decides what is deleted. The worker
brief did not change (`skills/master/brief.md`), so running workers need no `--rebrief`. No hook was added or
removed. The qa-web UI spec's version stays 4 and the config's 3, so `init --refresh` does not rewrite a project's
spec: the new `settle()` (#503) reaches a project only through a fresh `init`.

Plugin versions: onscope 0.4.8, qa-web 0.4.3. dev-app (0.1.1), dev-backend (0.1.3), dev-web (0.1.3), dev-ops
(0.1.3), qa-backend (0.1.0), qa-app (0.1.0), po-pm (0.1.0) and ux-ui (0.1.0) keep their versions.

PRs in this release: #498, #499, #501, #502, #503, #504, #505.

## What you will notice

### The master: worktrees and stopped workers (#504, #505)
- **`--sweep` removes a squash- or rebase-merged worktree whose files main edited again since.** A branch counts as
  landed when merging it changes nothing in the default branch (`git merge-tree`), when each of its commits has a
  patch-equal one there (a rebase merge), or when its whole change is the patch of one commit there (a squash
  merge). A patch match counts only when that change still undoes cleanly on the default branch, so a later revert
  there, a local revert or extra work keeps the worktree. The branch always stays, and `--end` and `--adopt` judge as
  before (#504, closes #497).
- **`--who` names `--wake <name> -- "<message>"` for every bound background worker that stopped,** listed as ended
  or not listed at all, with the session id it will wake; `--bind <name>` for an unbound one. A worker that reported
  done and stopped takes its go line through `--wake`; the master no longer ends it and starts a second worker just
  to merge. The master skill names SendMessage's `No agent named … is reachable` as a `--wake` case (#505,
  closes #500).

### The master: the broker watch (#502)
- **Step 5 of the master skill passes Monitor `timeout_ms: 1800000`** and re-arms on `watch stopped` or Monitor's
  expiry notice; without it Monitor used its 5-minute default and the master re-armed the watch every 5 minutes for
  an empty queue. `broker.mjs --watch` now defaults to 1790 s, so its own `watch stopped` ends the stream before
  Monitor's kill (#502, closes #489).

### Review (#501)
- **The review skill names the repo in every PR or branch read** (`gh pr view/diff <n> -R <owner/repo>`,
  `-C <repo folder>`), and skips code-review when the session folder is another repo, running the manual pass on
  step 1's reads (#501, closes #491).
- **Self-tuned from 105 reviews** across the machines: step 4 fixes a defect the change ships, depth 2 is wider, and
  the lens and guard-input classes gained clauses worded from the misses; none retired (#501).

### qa-web 0.4.3 (#499, #503)
- **`settle()` in a newly written UI spec fails when the page closed or the browser ended,** naming the page and how
  it ended, instead of the next check failing with Playwright's `Target page, context or browser has been closed`,
  which read as a fault of the site. A wait that runs out on a live page is still no fault (#503).
- **The report carries each test's last stderr,** and the browser preflight writes its error message where it is
  read, not a debug line (#499, #503).

### Tests (#498, #499)
- **`check-timeout.test.mjs` reruns only a run the timeout killed before the fake runner's trap was set,** at most 5
  times; a check that reports a timed-out step passed still fails on its first run (#498, closes #495).
- **The qa-web dry-run status checks lead with the failed test's own error and how the browser ended** (#499,
  closes #492; the cause of the browser ending is unproven).

## Why
- **Disk:** the sweep kept clean, squash-merged worktrees whose files main had edited since (#497).
- **Extra workers:** a done worker that stopped read as unreachable, and the master started a second one to merge
  (#500).
- **Wakes:** the broker watch ran under Monitor's 5-minute default (#489).
- **Review:** a review run from another repo's folder read the wrong repo's diff (#491).
- **Flakes:** a check-timeout assertion failed under load (#495), and a qa-web dry-run failure named the wrong
  error (#492).

## After updating
1. Update the onscope marketplace, then the onscope plugin on each Mac; update qa-web where installed. The other
   role plugins have no update.
2. Run `/reload-plugins` or restart open sessions, so the master and review skills load the new text.
3. In the master, re-arm the broker watch with `timeout_ms: 1800000` (or restart the master), and run
   `worker.mjs --sweep --dry-run`, then `--sweep`, to clear squash-merged worktrees kept before #504.
4. No `--rebrief` and no `qa.mjs init --refresh` is needed.

## Release checks
- `npm test` (node and mod suites) on cdbee13: 1453 node and 519 mod tests pass, 0 fail.
- Guard replay, run although no hook changed, since #504 changed what the sweep deletes: on the release branch at
  cdbee13, over 34971 Bash commands from the last 7 days (15884 read-only): "OK: no read-only command blocked",
  exit 0.
- Golden `--runs 3` on a `git archive` of main 0d8d29f: 44/48, US$14.76, no evidence of change against the 0.4.7
  release run (`evals/RESULTS-golden-0.4.8.md`).
