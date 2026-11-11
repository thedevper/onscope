# onscope 0.3.31 release notes

**A review release after 0.3.30: one change to the review skill (#196), from its first self-tune on the review
log of all machines.** The review now asks one question per pattern a passed review let through, and logs a missed
finding under the check that should have caught it. No check was retired and no depth moved. The worker brief and
the rules wording did not change, so no `--rebrief` is needed.

PRs in this release: #195, #196.

## What you will notice
- **Questions from missed bugs (#196).** Step 3 of the review skill has a new item, used at depths 1 and 2, with
  seven questions, one per pattern a passed review let through, each under the check it belongs to
  (`standing-questions`, `real-data-assumption`, `truthful-report`, `guards`, `destination`). The reviewer asks
  them itself and passes them to the lens in its prompt. They ask the review to: run the change on 0, 1 and 2 or
  more items and across the wrap of every cycle; tell errors apart by code, not only status; show a value the
  server sends as sent, never recomputed on the client; make a mock reject what the real store rejects, or run
  that path once on a real store, or call it unchecked; read the source behind any user-facing words or cited
  decision; put the operators a matcher must see through into its fuzz list; and check that every piece the
  destination names ships, including what sits outside the service's code.
- **A missed finding is logged under its check (#196).** Step 6 logs a `missed` finding under the check that
  should have caught it, and under `other` only when none fits, so the next tune can see which check let it pass.
- **Board sync (#195).** Cards only: the cards done in #192 and #193 closed, the index line updated, and the cards
  those threads parked added. No code or skill change.

## Why
- **#196:** the review self-tune ran on the combined review log since 2026-11-09: 77 reviews that logged a finding and 9 missed findings,
  all found after a review had passed. 6 of the 9 were logged `other` because no check fit them, so the log could
  not say which check to tune. Every check with a dismissed finding also had a real one, so none was retired. A
  dated tune note in the skill keeps the old text so it can be restored. The lens file is not changed here; a card
  folds the questions into it later.

## Checks
- `npm test` (node and mod suites) passes on the release commit; see the PR for counts. GitHub CI is off for
  this repo until 2026-12-01, so a local `npm test` stands in for it.
- #196: `npm test` 399 pass, 0 fail on its commit; review depth 0 (prose only), no findings.
- Full golden suite on main 9af4e33 (the release code), run by the master, 3 runs per case: 46/48 for US$12.03.
  `golden-report.mjs` against the 0.3.30 candidate finds no evidence of a change: mean paired difference +0.06,
  95% CI [0.000, +0.167], while the smallest difference it could detect with 80% power is 0.134. No gate case
  dropped. The case that checks an overdue review, golden-review-overdue, passed 3/3.
