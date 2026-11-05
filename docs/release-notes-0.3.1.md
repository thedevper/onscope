# onscope 0.3.1 release notes

**The master survives a node upgrade, the review log counts what was real, and the master pane keeps its place.**
The worker brief did not change (`skills/master/brief.md` is the same as in 0.3.0), so **running workers need no
rebrief**. The master skill did change: restart the master once after updating so it loads 0.3.1 (its settings are
rewritten for the new version at its next session start, as before).

PRs in this release: #47, #48, #49.

## What you will notice
- **Tools are found on PATH when used, never recorded (#47).** The master settings no longer record full paths
  for node, git or claude; a script looks each one up on PATH when it needs it, and the pane runs them by bare
  name. A node upgrade that removes a versioned folder can no longer stop the master from starting workers.
- **A missing tool says what to install (#47).** One line, `ต้องติดตั้ง <tool>` with the install hint:
  `brew install node`, `brew install git`, or the official Claude Code install page. There is no fallback path.
- **Old master settings are migrated (#47).** Settings written before 0.3.1 that still hold `ONSCOPE_GIT`,
  `ONSCOPE_CLAUDE` or `ONSCOPE_NODE` are ignored with a note, and the master's session start rewrites the file
  without them (installed plugin only). `--master-settings` always writes it without them.
- **The waiting box (รอคุณ) is oldest first (#49).** Requests and questions are one list, ordered by arrival, and
  a new item comes in below, so the item you are reading keeps its place, its keys and its hotkeys. A worker that
  rewrites its questions does not move them; a question asked again after its answer landed comes in below.
- **Focus moves safely to the next question (#49).** After an answer lands, the focus goes to the next open
  question: the same worker's set first, then the oldest of the rest. It lands on the first choice, or on อื่นๆ for
  an `[อนุมัติ]` question or one with no choices, so a habitual Enter never approves anything or answers ไม่ทำ. It
  stays put when a send failed or you moved the focus yourself during the send.
- **The review log says what really happened (#48).** Two new outcomes: `reported` (a real finding told to the
  author of a change we do not own, such as the master's review of a worker's PR) and `carded` (real, outside the
  destination, made a backlog card). `summary` prints all five outcomes per check plus `real` = fixed + reported
  + carded. Older log lines read unchanged.

## Under the hood
- **One check stays on found tools (#47):** a tool found on PATH that is, or links to, a file inside the working
  folder is refused (a repo could plant its own `git` or `node`), node included; a working folder that is HOME,
  above it or `/` is not checked. The checks on recorded paths went with the recorded paths. A per-window terminal
  shim folder on PATH is skipped. `restart.mjs --self` passes the master's own PATH into the respawn line.
- **Review skill (#48):** a check is retired only when its `real` and `missed` counts are both 0. The master logs
  its findings on a worker's PR as `reported`, and the worker logs each one it then fixes as `missed`. A check
  named like a built-in object member is no longer lost by `summary`.
- **Pane (#49):** a question's keys come from its slot, so a set that loses a question keeps the others' keys;
  merge hints are drawn at the end of their item; each focus move is logged as `focus.next`.
- **Known limits (#49):** the first-seen order is held in memory, so a pane reload falls back to the threads'
  `waiting_at`; a question whose text a worker edits counts as new and moves to the bottom. Both are parked.

## Docs and tests
- `docs/formats.md` covers tools on PATH, the missing-tool line, older settings, the review log's outcomes and
  summary, and the pane's order and focus.
- Tests cover the PATH lookup and the working-folder check, settings migration, the restart line, the new
  review outcomes and summary, and the pane's order, slot keys and focus moves.
- **Budget B7 still warns:** the mods TSX lines are 2,997 against 2,600 (2,899 at 0.3.0; #49's ordering and focus
  code). It is warn only; the limit was not raised. Script lines are 4,907 of 5,000. No eval ran for this release.
