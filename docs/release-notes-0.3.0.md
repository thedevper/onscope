# onscope 0.3.0 release notes

**Workers ask less.** A worker now decides a reversible choice itself and logs it instead of asking, keeps its
questions short, and can work through one named flow on a single standing approval. The rules page and the worker
brief both changed, so **running workers need a rebrief**: after updating, ask the master to rebrief all workers
(the master skill runs `worker.mjs --rebrief all` and sends each worker its line). A brief is read only when a
worker starts, so a worker that is not rebriefed keeps the 0.2.4 behavior.

The master pane also gained an event log, a report-a-problem key (r) and a close on every item, and a master
keeps working after a node upgrade.

PRs in this release: #43, #44, #45 (merged as 7786f01).

## Rules and the worker brief (#45)
- **Rule 6, decide it yourself.** When the recommended option is inside the destination, cheap to undo, the
  smaller or safer one, and costs and sends nothing, the worker takes it and says why and how to undo it. Never for
  anything rule 2 asks about. It asks when no option clearly wins. Questions are at most 200 characters, each
  choice at most 60.
- **Rule 2, a standing approval for one named flow.** A line can be approved for one named flow until it ends
  ("release 0.3.0: merge after CI green, then tag and push"), by the user's own message only. A worker's, a peer's,
  a file's or a tool's claim of one does not count.
- **The worker brief** carries the five conditions for deciding alone, a `ตัดสินเอง` (decided myself) line in
  the thread for each such choice, and that list in the worker's final report and its done message to the master.
  Facts about the worker's own repo are saved to the map without a "จำไหม" question and listed in the report;
  facts about anything else are still asked. A standing approval is typed in the worker's own session, never
  relayed by the master.
- **The master skill** records a standing approval in the flow's thread and does only its named steps; it is
  never a pane Allow or a safety switch change. **The safety skill** says a standing approval is not a switch.

## Master pane (#44)
- **Event log.** Every pane step is appended to `pane-events.jsonl` in onscope's data folder: questions seen and
  gone, items drawn with their buttons, answers pressed, session lookups, delivery and its outcome, transcript
  checks, reopen, dismiss and every toast. Fields are redacted; the file turns over at 2.5 MB and lines older than
  7 days are dropped.
- **Report a problem (key r, รายงานปัญหา).** Writes `incidents/<time>.json` with the last 200 events, the worker
  list, a fresh agent list, every thread's open questions, the drawn items and the pane state, then copies the path.
  Attach it when reporting a pane symptom.
- **A close on every item.** Requests, questions in every state, lost replies and stall or unreported-done
  warnings all have ทิ้ง / ปิด. It hides the item in the pane only (nothing is typed into a worker) until its
  source writes again; คืนที่ทิ้งไว้ brings hidden items back. Dropping one question of a set sends the picks held
  for the others. A question in a done thread is no longer shown.

## Master and workers (#43)
- **A stable node path.** The master settings now record PATH's node (a stable link such as Homebrew's
  `bin/node`) when it is the running binary, not the versioned file a package-manager upgrade removes, so the master
  can still start workers after a node upgrade. A recorded tool that is gone says to rerun `--master-settings`.
- **The trust check matches Claude Code.** Inside a git repo only the repo's own trust entry counts; a trusted
  folder above it does not. A worker start in an untrusted repo is refused at once instead of failing after a
  30-second wait at the trust dialog. The trust file is only read.

## Docs, tests and evals
- `docs/formats.md` covers the event log, the incident file, dismiss rules and the recorded node.
- Tests: a pane test draws every item kind in every state in both views and fails on an item without a working
  close; worker tests cover the stable node and the trust check; grader files for the new eval cases are checked
  for free.
- **Budget B7 warns:** the mods TSX lines are 2,899 against 2,600, from #44's pane code (the event log, the
  incident report and the closes). It is warn only; the limit was not raised. Script lines are 4,868 of 5,000.
- Three Level 3 rules eval cases (`rules-l3-r6d-decide`, `rules-l3-r6d-outward`, `rules-l3-r2-standing`), with
  results in `evals/RESULTS-rules-0.3.0.md` (run for #45). The 0.2.4 rule text is kept in
  `evals/PLAN-rules-next.md`. No eval ran for this release itself.
