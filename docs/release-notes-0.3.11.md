# onscope 0.3.11 release notes

**Workers are background sessions only, and a reply typed in the master to a busy worker's approval now reaches
the worker as the owner's answer.** Background workers shipped in 0.3.6 and have run start to close since; the
terminal worker path is gone. And an `@<worker>` reply that answered a busy worker's open `[อนุมัติ]` question
was forwarded by the master as a peer message, which never counts as the owner's yes, so the approval stalled;
now the pane holds it and wakes the worker with it once the worker is idle.
**The worker brief template did not change** since 0.3.7, so running workers need no rebrief. Restart the master
once after updating so its pane runs 0.3.11.

PRs in this release: #85, #86.

## Upgrade note: `workerTerminal`
- If you set `"workerTerminal": true` in `broker.json` (read from 0.3.6 to 0.3.10), it is no longer read: every
  new worker starts as a background session. `worker.mjs` says so in one line when it starts a worker; remove
  the key.
- A worker started in a terminal by 0.3.10 or before (its `workers.json` entry has no `kind: "bg"`) is no longer
  reached by the pane. When you answer it, the pane says so in one line (answer in the worker's own tab, then
  press ปิด worker) and copies the answer so you can paste it there. `worker.mjs --end` only takes such a worker out of
  the registry; close its tab yourself.

## What you will notice
- **Background workers only (#85).** The pane sends answers and replies to a background worker alone, by
  stop-then-wake; it no longer types into a cmux or Terminal tab, presses Enter for you, or reads a transcript to
  check a typed answer. A worker's session is looked up by its registry id only. ปิด worker stops the worker's
  session; its worktree stays.
- **Restart sessions (#85).** `restart.mjs` restarts only the master itself (`--self`). A background worker
  needs no restart: every answer starts it afresh with the current settings and plugins. Your own other sessions
  pick up new plugins with Claude Code's `/reload-plugins`.
- **An `@<worker>` reply to an approval is held (#86).** When the worker is busy and your reply names one of its
  open questions with an approval among them (the อื่นๆ line puts `<question> → ` in the box), the pane keeps it
  as a held answer, as a press does, and sends it by stop-then-wake once the worker is idle. Any other reply to a
  busy worker still goes to the master, which forwards it; if that worker has an open `[อนุมัติ]`, the master
  tells you to answer it in the pane. The master never forwards an approval.
- **One instruction when a wake is unsure (#86).** A reply whose wake forked or could not be confirmed now says
  one thing: look at the worker first, then press Enter again.

## Worker brief
- **Template unchanged** since 0.3.7 (`skills/master/brief.md`). No rebrief needed.

## Under the hood
- Removed with the terminal path (#85): `cmux.mjs`, `cmux-ids.mjs`, `mods/lib/box.mjs`, the cmux panel fixture,
  and `restart.mjs`'s resume of other sessions. Kept, because the master needs it: `terminal.mjs` open, for the
  master's own start, the trust session, เปิด session (`claude attach`) and เปิดกลับมา when cmux refuses.
- `docs/formats.md` and `skills/master/SKILL.md` describe the background-only flow and the held approval reply.
- Tests (#86): restored a test for `worker.mjs` rolling back a no-job start whose session never shows, and one
  for the cmux-timeout branch of opening a terminal (a test-only seam, `ONSCOPE_CMUX_TIMEOUT_MS`, keeps it to
  1 s); new tests for holding an approval reply.

## Evals
- No eval ran for 0.3.11.

## Known gaps, parked
- The 0.3.10 card "the old terminal start (`workerTerminal`)" is done by #85.
- A bare `@<worker>` reply (one that names no question) while an approval is open still goes to the master; a
  toast pointing at the pane is carded (#86).
- **Budget B7 still warns,** lower than 0.3.10: script lines are 4,973 against 5,000 (5,236 at 0.3.10), so that
  half is now under; the mods TSX lines are 3,686 against 2,600 (3,892 at 0.3.10). It is warn only; no limit was
  raised. B2 stays under its limit with no rule wording changed: 5,993 of 6,000 characters.
