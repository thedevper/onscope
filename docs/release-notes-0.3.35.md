# onscope 0.3.35 release notes

**A master and guard release after 0.3.34: the master's self-restart now starts a fresh session with a handoff
note instead of resuming the old context (#215), `--end`, `--rebrief` and `--rethread` find a worker that moved
to a new session id (#214), and the Trash guard no longer denies a read-only interpreter here-document (#213).**
It closes the known gap of 0.3.34. The master skill changed (#215); the worker brief and the rules wording did
not, so running workers need no `--rebrief`.

PRs in this release: #213, #214, #215.

## What you will notice
- **The master restarts fresh (#215).** `restart.mjs --self --thread <name>` respawns the pane with the same
  start line, name and settings but no `--resume`, so the master comes back as a new session under a new id.
  Just before it, the master writes a handoff to a thread it owns (its Next, plus `handoff:` notes on what is
  running, what waits and the decisions since); restart.mjs refuses a thread this session does not own, or one
  with no `handoff:` note from it in the last 30 minutes. The fresh master is told at its start where the
  handoff is, takes the thread over and goes on from its Next without waiting for "ต่อ".
- **Workers follow the new master id (#215).** When the master starts under a new id, the `workers.json`
  entries whose `master` is the old id move to the new one, so a fresh restart keeps its workers. A worker's
  message to `onscope-master` reaches it by name.
- **`--resume-same` keeps the old way (#215).** It resumes the same id with the whole context. The line printed
  for the owner to type (outside tmux, or a pane that is not this master's) still resumes, since no handoff goes
  with it.
- **`--end`, `--rebrief` and `--rethread` find a moved worker (#214).** They find the running session the way
  `--who` and `--wake` do, so `--end` on a worker resumed under a new id stops that session instead of leaving it
  running unregistered. A moved id counts only in the worker's own worktree. When the session listing cannot be
  read, the registry id is looked up alone and the output says so.
- **The Trash guard reads a read-only here-document as read-only (#213).** A string in non-shell code (Python,
  Node and the like, outside calls that hand a string to a shell) counts as a delete only when it is a delete by
  itself. A `"?"` default or the word `rm` kept as data no longer reads as a delete. Argv lists for a process
  call (`create_subprocess_exec`, `posix_spawnp`, `Open3`, perl `open '-|'`, `proc_open`), pieces joined with
  `+` or kept in a variable, an rm fed by `xargs`, and built command names are still caught.
- **docs/formats.md documents `log.mjs summary --log` (#214)**, the several-machine review summary of #208.

## Why
- **#215:** on one machine the master was a fifth of all token use, with an average context of about 268k
  tokens carried into every request, because it was resumed all day. A fresh start is about 40k.
- **#214:** the 0.3.34 known gap. These three commands looked a worker up by its registry id only, so a worker
  resumed under a new id could not be ended, rebriefed or moved to another thread. The suspected stale-listing
  bug in the live-session lookup (an old id listed as ended next to a running new one) was probed live on Claude
  Code 2.1.323 and not reproduced; that card is closed with no change.
- **#213:** a read-only `python3 -I - <<'EOF'` that counted JSON lines was denied as a here-document that
  deletes: every quoted string in the code was read as a shell line.

## Known gap
- The first master restart after installing 0.3.35 still resumes the old context: the restart runs the copy
  installed at that moment. Restarts after it start fresh.

## Checks
- `npm test` (node and mod suites) passes on the release commit; see the PR for counts. GitHub CI is off for
  this repo until 2026-12-01, so a local `npm test` stands in for it.
- Full golden suite, run by the master: main 9fea22f with #213 and #214, 43/48 for US$12.12 (wake-fork 1/3 on
  that run, 3/3 on a rerun); then main 953ff11 with #215, 47/48 for US$11.72. `golden-report.mjs` finds no
  evidence of a change: mean paired difference +0.02, 95% CI [0.000, +0.063], and no gate case dropped.
