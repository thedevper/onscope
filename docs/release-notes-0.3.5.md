# onscope 0.3.5 release notes

**Every worker review now runs the master's checklist, each worker gets a thread of its own, and one master
restart is enough after an update.** The worker brief changed (`skills/master/brief.md`, #61), so **running
workers need a rebrief**: a worker on the old brief does not list the real samples its review checked. Restart
the master once after updating so its pane runs 0.3.5; from this release on, that one restart also loads the
new master settings.

PRs in this release: #58, #59, #60, #61, #62.

## What you will notice
- **The master's checklist in every review (#61).** At depths 1 and 2 the review skill and the review lens ask
  the master's standing questions: who could receive this (the wrong session, worker or recipient)? What changes
  between the check and the act? What happens after a reload or restart, and with old-format data? With a
  renamed or spoofed sender? Does the new test fail without the fix? An unanswered one is a finding or is named
  `unchecked`. Before, the master kept finding real issues on PRs that deep worker reviews had passed.
- **Real samples, read only (#61).** Before judging a parser, guard or filter of outside data, the review reads a
  real sample of what it reads (transcripts, the process list, `claude agents --json`, the pane event log, real
  thread files, the worker registry), with `cat`, `tail`, `jq` or a scratchpad copy, never editing, moving or
  locking the real file. The coverage line and the lens's new `Samples:` line name each sample read.
- **The review lens never writes in a repo (#61).** It never runs `git checkout`, `switch`, `reset`, `stash`,
  `commit` or any other git write, since the folder may be the owner's own checkout; a PR or another branch is
  read with `git diff <base>...<sha>`, `git show <sha>:<path>` and `gh pr diff`. Before, a lens once checked out a
  branch in the owner's checkout.
- **One thread per worker (#62).** Starting a worker on a thread that another live worker holds is refused (only
  a thread's owner reaches the pane, so a second worker's questions never showed). `worker.mjs --rethread <name>
  --thread <thread>` moves a worker to a thread of its own: the registry, the brief's Thread line, and the line
  the master sends the worker.
- **One master restart per update (#62).** `restart.mjs --self` writes the installed onscope's master settings
  before it respawns the master, so the session start finds nothing left to rewrite. Before, an update took two
  restarts. Only an installed copy does this; if the respawn fails, the old file is put back, never over a newer
  write. If the settings cannot be written, a `note:` says a second restart is needed.
- **The safety undo line is right (#62).** When a loosening is already in force, the preview's undo says "back to
  ask", never "back to" the value being set.

## Worker brief
- **Changed (#61):** when its destination is met, a worker runs the review skill with its standing questions and
  real samples, and lists in its report which real samples it checked (or `none: <why>`). **Rebrief running
  workers** so they follow it.

## Under the hood
- **Shorter skill descriptions (#60).** The setup, persona, safety, recommend, map and git descriptions are
  shorter (1,665 to 1,247 characters), trigger words kept. onscope's prompt per session goes from 3,199 to 3,073
  tokens. No skill is hidden: hiding them from the model would save a little more but stops Claude starting them
  from plain words.
- **worker.mjs (#62):** the held-thread check runs again under the registry lock, and a holder resumed under a new
  session id is known by its worktree.

## Studies, no product change
- **Worker checkpoints, worker permissions and a lean prompt (#58).** Checkpoints as hidden git refs (a
  `refs/onscope/…` ref survives a gc in another checkout, a `refs/worktree/…` one does not), how a worker stays
  below its master's permission mode, and what onscope adds to each session's prompt. Ideas credited to T3 Code
  and Pi (both MIT). Notes in `docs/spikes/worker-checkpoints-perms.md`.
- **Workers as background sessions with an event stream (#59).** Measures background workers, follow-ups,
  questions and approvals without attaching, stop and respawn, and five event sources. It recommends background
  workers with state from `claude agents --json`. Notes in `docs/spikes/worker-event-stream.md`.

## Docs and tests
- `docs/formats.md` documents the held-thread refusal, `--rethread` and the restart's settings write.
- Tests cover the held-thread refusal and `--rethread`, the restart's settings write and put-back, and the safety
  undo line.
- Known gaps, parked: other ways back into the master (a restore, a manual resume) may still need a second
  restart after an update; a registry entry with no session yet holds its thread until it is bound or ended.
- **Budget B7 still warns:** script lines are 5,042 against 5,000 (4,938 at 0.3.4; #62) and the mods TSX lines
  3,473 against 2,600 (unchanged). It is warn only; no limit was raised. No eval ran for this release.
