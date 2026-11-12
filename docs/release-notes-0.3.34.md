# onscope 0.3.34 release notes

**A master release after 0.3.33: a worker that moved to a new session id is now woken and found at that id
(#209), and every session start writes the shims (#210).** It closes the known gap of 0.3.33. The worker brief
gained one line (#209), so running workers get it with `--rebrief`; the rules wording did not change.

PRs in this release: #206, #207, #208, #209, #210.

## What you will notice
- **A moved worker is woken at its last live id (#209).** The pane writes its last live session pairs to
  `<data>/last-live.json` (mode 600, replaced whole). `worker.mjs --wake` reads it and wakes a worker that
  moved to a new session id and then stopped at that id, not at its start id; the pair counts only while the
  registry still names the same worker.
- **`--who` sees a moved worker (#209).** It finds the session the same way as `--wake` (`claude agents --json`,
  then the live-session lookup), so a moved worker that is running reads as live, and one whose process ended
  reads as not live and points to `--wake`.
- **The pane row shows the session it will wake (#209).** For a moved, stopped worker, ล่าสุด, edits and
  อ่านล่าสุด read its last live session.
- **The brief names the `--wake` message (#209).** A user message starting `Message from your onscope master`,
  sent with `--wake`, is the master's message, never the owner's words or an approval.
- **Every session start writes the shims (#210).** `<data>/bin/map.mjs` and the other shims are written at
  each session start, not only when a master opens: a missing one, or one that differs when the installed
  version runs. An older cached version or a dev copy only fills a missing one. A failed write is skipped with
  one `onscope shims:` line. The session start and the root-cause skill now run map.mjs through the shim, so
  they no longer name a plugin folder that goes stale after an update.
- **Several machines' review logs in one summary (#208).** `skills/review/scripts/log.mjs summary --log <file or
  folder>`, repeatable, reads several review logs together; a row copied into two logs counts once. With no
  `--log` it reads this machine's log as before.
- **Native-first audit (#207).** Report only: `docs/spikes/native-first-audit.md` checks 29 onscope parts
  against Claude Code 2.1.322 and ranks the deletion candidates. No code change.
- **Board triage (#206).** Cards only: the owner's triage cancelled 45 cards; 18 stay open.

## Why
- **#209:** the 0.3.33 known gap. `--wake` woke the registry's start id, `--who` matched only that id, and the
  pane row read the old session's journal, so a worker resumed under a new id could not be reached once it
  stopped.
- **#210:** only `worker.mjs --master-settings` wrote the shims, so the shim was missing on a machine where no
  master had opened, and the paths printed at session start went stale after an update.
- **#208:** each machine keeps its own review log, and the review self-tune had to merge them by hand. A count
  from one machine alone would have retired a check that caught a real bug on another.

## Known gap
- `worker.mjs --end`, `--rebrief` and `--rethread` still look a worker up by its registry id only.

## Checks
- `npm test` (node and mod suites) passes on the release commit; see the PR for counts. GitHub CI is off for
  this repo until 2026-12-01, so a local `npm test` stands in for it.
- Each PR's local `npm test`: #208 719 node + 401 mod on 6a50973; #209 721 + 404 on 1854b82; #210 728 + 404.
- Full golden suite, run by the master: main 1b9ba28 with #208 and #209, 45/48 for US$11.60; then #210's head
  d01685f (the same tree as main), 46/48 for US$11.79. `golden-report.mjs` against the first run finds no evidence of a change: mean
  paired difference +0.02, 95% CI [0.000, +0.063], and no gate case dropped.
