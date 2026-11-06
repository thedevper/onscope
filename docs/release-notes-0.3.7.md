# onscope 0.3.7 release notes

**A busy background worker now gets the owner's answer at once.** In 0.3.6 every answer to a busy background
worker was held for stop-then-wake, so a worker that asked and kept working could sit on an answer for many
minutes. Now an answer without an approval in it goes straight to the worker as a message from the master;
only an approval still waits for the worker to go idle. **The worker brief changed (#71, #73)**, so running
workers need a rebrief (the master runs `worker.mjs --rebrief all` and sends each worker the line it prints). Restart the master
once after updating so its pane runs 0.3.7.

PRs in this release: #69, #70, #71, #72, #73.

## What you will notice
- **Answers reach a busy worker at once (#73).** An answer with no approval in it is sent to a busy background
  worker right away as a cross-session message from the master, and the pane confirms it by finding it in the
  worker's transcript. An `[อนุมัติ]` answer still waits for stop-then-wake, since a message from another
  session never counts as the owner's approval.
- **Resend says why an answer waits (#73).** Pressing ส่งซ้ำ on a held answer shows since when and why it is
  held, instead of doing nothing.
- **One dismiss per item (#73).** A held answer offers one ยกเลิกคำตอบ; an answer already sent as a message
  offers ตอบใหม่ (a sent message cannot be taken back), never a second send. Before a held answer is sent, the
  worker's transcript is read from where it stood at the hold; an answer already there is marked delivered, not
  sent twice.
- **The worker brief names the skills that fit the repo (#71).** When it writes a brief, `worker.mjs` reads the
  repo's stack (root files, `package.json` dependencies, a migrations folder, app signs; in a monorepo also
  `apps/*`, `packages/*`, `services/*` and first-level folders with a manifest) and matches it against the
  recommend catalog and the skills and plugins installed and enabled for this user or repo. The brief then gets
  a "Skills that fit this repo" line naming only installed ones (plus run, for a repo with an app to launch) and
  a line to read a library's docs, or research it, before using an API the worker is unsure of. No line when
  nothing fits. `--rebrief` keeps it current.
- **A tester role for user-facing changes (#70).** The master skill describes a separate tester worker beside
  the implementer when a change touches a flow, a UI or an API contract. The tester writes flow tests from the
  owner's words, never from the implementer's code, and reports a bug as an expected-to-fail test; the
  implementer may only lift those expected-fail marks once the code passes, never change, rename or delete a
  test. It is skipped for docs, releases, spikes and trivial changes, and the master asks first when the repo
  has no tests yet or the tests need a paid tool.

## Worker brief
- **Changed** since 0.3.6: the skills line (#71), and an answer may now arrive while the worker is busy as a
  message from its master, taken as the owner's pick but never as an approval (#73). Rebrief running workers.

## Under the hood
- **Real-data fixtures for the pane's parsers (#72).** `tests/fixtures/real/` holds redacted samples of the
  shapes the pane parses (a peer message, process listings, `claude agents --json`, session files, terminal
  panel listings, a thread with an open question set, the worker registry and pane events), with placeholder
  names, paths and ids that keep the links between files. Each parser gets one test on the real shape. The
  README says which command each sample came from and to refresh them when the shape changes.

## Docs
- **Review outcomes recounted (#69).** The README review stat now counts fixed, reported, carded, dismissed and
  missed from the review log, and `docs/integration-m5.md` is marked historical, pointing to `docs/formats.md`
  for the current log format.

## Evals
- No eval ran for 0.3.7.

## Known gaps, parked
- The old terminal start (`"workerTerminal": true`) is still here; its removal is carded and did not land in
  this release.
- Two follow-ups to #72 are carded: the same real-data case for `worker.mjs`, and a committed capture script.
- **Budget B7 still warns:** script lines are 5,151 against 5,000 (5,090 at 0.3.6) and the mods TSX lines 3,838
  against 2,600 (3,756 at 0.3.6). It is warn only; no limit was raised.
