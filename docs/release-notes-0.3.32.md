# onscope 0.3.32 release notes

**A review and master release after 0.3.31: the review lens now carries the questions from missed bugs itself
(#199), and a worker's push, merge and tag follow the owner's 2026-11-11 decision that the master merges (#200).**
Workers started on 0.3.32 stop asking the owner to merge. The worker brief changed, so running workers need
`--rebrief`. The rules wording did not change.

PRs in this release: #198, #199, #200.

## What you will notice
- **Workers stop asking you to merge (#200).** A worker started on 0.3.32 merges, tags or releases only on the
  master's go, after the master's own review, and never puts a merge to the owner as a question. Merging a PR is
  no longer listed as an owner wait; the master's go is tracked in the worker's Next line. Money, production and
  permanent deletes stay the owner's `[อนุมัติ]` approvals. You may still say "merge" or "stop" yourself.
- **A push follows the repo's push switch (#200).** A push is an `[อนุมัติ]` approval only while the repo's push
  safety switch asks. When the switch is auto, the worker pushes its branch and opens its PR without asking.
- **Running workers need `--rebrief`.** Both changes live in the worker brief and the master skill, so a worker
  started before 0.3.32 still follows the old brief until it is rebriefed.
- **The lens carries the questions from missed bugs (#199).** The seven questions the 0.3.31 tune added to the
  review skill now sit in the review lens itself, one clause each, under the lens they belong to: every named piece
  ships, outside the service's code too (lens 1); user-read words and cited decisions match their source (4); a
  matcher's input list holds the operators it must see through (5); a value the server sends is shown as sent, and
  a mock rejects what the real store rejects (9); 0, 1 and 2 or more items and every cycle's wrap, with errors told
  apart by code, not only status (10). The review skill no longer pastes the list into the lens prompt. The reviewer
  still asks all seven itself: five through the lenses it already runs, and a new step-3 line names the other two
  (shipped pieces and reading the source).
- **Board sync (#198).** Cards only: the board updated after #195-#197. No code or skill change.

## Why
- **#199:** closes the NEXT card from 0.3.31: the lens keeps its checks in its own file instead of the caller
  pasting them in each time. A dated tune note in the skill keeps the record and the old text.
- **#200:** in #196 a worker asked to merge as an untagged question, got its answer as a
  cross-session message, and merged. On 2026-11-11 the owner decided the master merges, so a merge is now the
  master's go, not an owner question. A `map.mjs` backstop first planned for this was dropped on the master's
  instruction; it was measured on the pane log first (59 untagged merge questions, no false positives).
- **Release step:** `package-lock.json`'s top-level version, stale at 0.3.25, now moves with `package.json`.

## Checks
- `npm test` (node and mod suites) passes on the release commit; see the PR for counts. GitHub CI is off for
  this repo until 2026-12-01, so a local `npm test` stands in for it.
- #199: `npm test` 711 pass, 0 fail on 7d659d4; each of the seven phrases greps once in the lens and not at all
  in the skill.
- #200: `npm test` 711 pass on f976020; review depth 0 (prose-only skill text), no test pins the old text.
- Full golden suite on #199's head 7d659d4, run by the master: 47/48 for US$11.68. #200 changes only the worker
  brief and the master skill, which no golden case loads. `golden-report.mjs` against 0.3.31 finds no evidence of a
  change: mean paired difference +0.02, 95% CI [0.000, +0.063], while the smallest difference it could detect with
  80% power is 0.061. No gate case dropped.
