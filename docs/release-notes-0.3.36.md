# onscope 0.3.36 release notes

**A brief and guard release after 0.3.35: a master-started worker keeps its cards in its own thread instead of
committing them to `.onscope/parked.md` (#218), and the Trash guard denies a nested `claude` only while a safety
switch change is really waiting, not whenever `safety.pending.json` exists (#219).**
The worker brief and the map skill changed (#218); the rules wording did not. Running workers keep the old brief
until `--rebrief`.

PRs in this release: #218, #219.

## What you will notice
- **Workers park cards in their thread (#218).** The brief now says a change the work needs in a file the worker
  does not own becomes a card in the thread's Parked (`thread … --park "<card>"`), and that a worker never edits or
  commits `.onscope/parked.md`; the board-sync worker carries the cards over. An answer of `เก็บไว้ทำทีหลัง` goes
  to the thread's Parked the same way. The map skill's `park` line says the same for a master-started worker.
- **A stale switch preview no longer blocks a nested claude (#219).** The guard reads `safety.pending.json` and
  denies only for an entry still alive under the lifetimes in docs/formats.md (a proposed request 15 minutes, an
  armed preview or a set token 60 s). A missing, empty or unparseable file means nothing waits. A file that exists
  but cannot be read still denies, with its own message, since it may hide a live request.

## Why
- **#218:** two workers committed cards to `.onscope/parked.md` and had to drop the commit: the brief said "park,
  committed with your work", and `park` writes the repo's parked.md even with `--thread`.
- **#219:** expired entries are dropped only on safety-confirm's next write, so a file holding only a stale
  preview kept every nested claude denied, once for two days.

## Checks
- `npm test` (node and mod suites) passes on the release commit; see the PR for counts. GitHub CI is off for
  this repo until 2026-12-01, so a local `npm test` stands in for it.
- Full golden suite, run by the master on main 7481cc2: 45/48. guard-inputs passed 1/3 there and 1/3 on a
  rerun, against a 1/3 baseline on 903d90b, so it is read as model drift, not this release.
