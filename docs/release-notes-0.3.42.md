# onscope 0.3.42 release notes

**Every worker approval can now be answered from the master, and qa-web joins the marketplace.**
The worker brief (`skills/master/brief.md`) changed: after updating, run `worker.mjs --rebrief all` so running
workers get it. The hook list did not change. The rules page changed only its version header; `rules/master.md`
(master sessions only) changed.

PRs in this release: #249, #250, #251, #252, #253, #254, #255, #256.

## What you will notice
- **Approve from the master chat (#254).** `worker.mjs --pending` lists every broker request and `[อนุมัติ]`
  question with an id; `worker.mjs --approve <worker> <id> allow|deny` answers it. An allow needs the owner's own
  yes in the master's transcript (typed or queued, recent, naming the id or following the reply that showed only
  it); a worker's or peer's message, a notification or a tool result never approves. The worker checks
  `approvals.jsonl` (`--approved`), not the message, before it acts. Works over remote control too.
- **Pane answers reach their own session (#255).** An answer or approval pressed in the master pane now reaches an
  adopted worker's or a loose thread's live session as the owner's own prompt, through a single-use handover
  record that session's onscope takes. A session still on an older onscope does not take it: after 5 s the record
  is withdrawn and an approval is copied for you to paste (the toast says why), any other answer goes as a plain
  message. A closed adopted session is reopened with the answer as its first prompt. safety-confirm counts a yes
  delivered this way only with its line in `pane-deliveries.jsonl`.
- **Adopt an open session as a worker (#249).** `worker.mjs --adopt <session>` registers a session you name as a
  worker, with its own worktree and branch from the default branch; your checkout is never moved. `--bind` rebinds
  it after a `/clear`, `--end` gives it back. The pane shows adopted workers.
- **เปิด session closes its view when attach ends (#252)**, in cmux and in Terminal.app; ปิด worker also closes the
  cmux workspaces the pane opened for it.
- **Workers and the master never stop for a non-gate question (#256).** A question that is no rule 2 gate goes in
  `waiting_on_owner` as a review item; the worker takes its recommended choice at once (ตัดสินเอง) and carries on.
  Only a rule 2 gate waits, and only that step.
- **qa-web 0.1.0 (#253)**, a standalone QA plugin for web apps, is listed in the onscope marketplace: Playwright
  regression, screenshot and accessibility checks at desktop and mobile sizes, and exploratory QA against the
  requirements, posted as one PR comment that never blocks. It works without onscope. Install it with
  `/plugin install qa-web@onscope`.
- **CI (#250, #251):** the test workflow runs on a self-hosted runner, and master-open's `restart --self` tests run
  under a fake `claude`, so they pass outside a Claude session too.

## Why
- **#254, #255:** the owner works from the master, often over remote control, and cannot press a worker's pane or
  open its session. Every approval had to be answerable from the master itself.
- **#256:** over two weeks, workers sat idle a total of about 25 hours on questions that were no gate.

## After updating
1. Update the plugin on each Mac.
2. Run `worker.mjs --rebrief all` from the master, since the brief changed.
3. Restart sessions that should take pane handovers (adopted workers, loose threads); until then they fall back to
   the copy or plain message above.

## Checks
- Guard replay (safety-confirm changed) on a `git archive` of the release commit; counts in the release PR.
- `npm test` (node and mod suites) on the release commit; see the PR for counts.
- No golden run: since 0.3.41 no file a golden case loads changed (the rules page changed only its header; the
  review, git, safety and root-cause skills did not change). The guard replay covers safety-confirm.
