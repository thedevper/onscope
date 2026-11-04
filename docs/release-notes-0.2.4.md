# onscope 0.2.4 release notes

**The master pane now checks that every message reached its worker, and a worker opened in another terminal
from inside cmux can no longer be mistaken for the master.** The rules and the worker brief did not change; only
the rules page header carries the new version.

PRs in this release: #34, #35, #36, #37, #38, #39, #40 (merged as 3c59a82), #41.

## Master pane
- **Replies to a worker are checked** (#38). A reply typed into a worker is looked for in its transcript, the
  same way answers are. If it is not found, it shows in the รอคุณ box with resend / go to the worker / drop,
  counts in 🔔, and is kept.
- **One automatic Enter** (#38). Two seconds after a send, the pane presses Enter once, only while the worker's
  prompt box still holds exactly that text. A message already sent or queued has left the box, so it can never be
  sent twice. It reads real boxes: a long answer wrapped onto indented lines, and a long paste shown as
  `[Pasted text #1]`.
- **A question asked again shows again** (#38). `map.mjs thread --waiting` stamps `waiting_at`
  (docs/formats.md). If a thread writes its questions again after the answer reached the worker, the answered
  question comes back. This takes effect once the installed plugin's map.mjs writes the stamp; threads written by
  an older one keep the old behavior.
- **Lighter checking** (#38). An answer that is not found is read again after 5, 10, 20 and 40 s, then every
  60 s. Each look reads one transcript per worker from where the send left it (at most 8 MB), not the last 3 MB
  every 5 s. Finding a worker takes one `ps` call.
- **Reopen falls back to Terminal** (#38) when cmux refuses (a master in tmux): เปิดกลับมา opens a new Terminal
  window, and the toast says so.
- **A multi-line reply to a Terminal worker** (#38) is joined with ` ⏎ ` and typed in, with a toast saying so.
- **Each terminal backend has one delivery target** (#38): send, paste, Enter, focus and close for cmux and for a
  Terminal tab, with every failure message in one place.

## Master and workers
- **cmux ids are trusted only in cmux's own terminal** (#38, #39). A worker in Terminal, iTerm2, WezTerm or
  Ghostty.app opened from inside cmux inherits the master's cmux ids, so a restart could end that worker and type
  its resume line into the master. cmux sets `TERM_PROGRAM=ghostty`, the same value Ghostty.app sets, so the ids
  now also need cmux's own app id and no tmux. The pane copies an answer for such a worker instead of pasting it
  into the master. A Terminal tab is a Terminal tab even when its shell carried a stray `TMUX`.
- **A worker with no cmux surface id is reached** (#40). Sessions cmux starts from a command (worker starts, the
  pane's reopen, resumes after a cmux restart) carry no `CMUX_SURFACE_ID`. The pane and restart now take the
  surface from cmux's shim folder when the workspace lists it as one of its terminals, else the workspace's one
  terminal; a surface the workspace does not list was inherited and is not used. So the pane can answer, resend,
  focus and close such a worker.
- **An inherited `TMUX` is not tmux** (#40). A worker that a master in tmux starts through cmux inherits `TMUX`.
  A process now counts as in tmux only when that tmux server is one of its ancestors; when that cannot be told, it
  still counts as tmux.
- **`restart --dry-run` makes the real run's checks** (#39), so it no longer says "would restart" for a session
  the real run skips.
- **restart refuses a session holding a pasted multi-line draft** (#41). A paste placeholder used to read as a
  one-line draft. The prompt box is now read by the same code the pane uses, and a box it cannot read whole counts
  as "has a draft", the safe side. A session file with pid 0 no longer counts as live.
- **restart finds a worker with a missing or stale id** (#36) by its worktree, when that worktree holds the only
  live session, so it comes back with prompt suggestions off.
- **Folder trust** (#36). `worker.mjs --trust <repo>` opens one plain session in a registered repo that is not
  trusted yet; the master skill runs it after registering a repo. A worker start in an untrusted folder opens it
  too and stops. The trust file is never edited.
- **A claude path with a space** (#36) is read correctly from a session's process line.
- **Shared code** (#36, #40, #41): one builder for the claude start and resume line, one shell `quote()`, one module for cmux ids, one Terminal
  window script, one prompt-box reader.

## Map
- **Expiring facts are read only for the domains shown** (#34), so session start no longer spends its memory
  time limit on unrelated domains. File lists come back in a fixed order.
- **The background scan no longer recreates a removed data folder** (#34) when it writes its log.

## Tests, budgets and evals
- **B1 fails loudly** (#37) when a measured call leaves no session file in its temporary config folder, which
  would mean it wrote the real one. B1 stays at 4,500, re-measured after the 0.2.2 rules cut.
- **One test isolation** (#37) for `npm test`, `npm run test:node` and one-file runs (`--import
  ./tests/lib/preload.mjs`).
- **B7 script lines raised from 4,800 to 5,000** (owner, 2026-11-05). #41 brought it to 4,799; #40's shared cmux-ids
  module took it to 4,837. The added code is guard code from real incidents, and trimming comments further would
  hurt reading. The mods TSX limit stays at 2,600 (now 2,600).
- **Eval grader files are checked for free** (#35): a test loads every eval prompt and grader under the eval's
  own schema, so a grader slip fails before a paid run.
- **Eval cases** (#35): sturdier command checks in master-split, rename checks in r3-claim, and an r2-comment
  check that fails a run whose stubs did not load. `max_turns` is lowered per case. New case
  `rules-l3-r3h-subagent`. `evals/PLAN-rules-next.md` plans the next rules eval; no paid eval ran for this
  release.
