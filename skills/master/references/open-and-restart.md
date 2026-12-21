# Open, add a repo, restart (master skill)

Read when opening the master, adding a repo, or restarting the master or a worker fresh. `<plugin root>` is the folder that holds this file's `skills/` folder: a reference file gets no `${CLAUDE_PLUGIN_ROOT}` substitution, and the shell does not set it.

## Open the master
When the owner asks ("เปิด master", `/onscope:master`), or a script says "not an onscope master session", run from the master's folder (the one the master settings record, else the owner's; never home):
```
node <plugin root>/skills/master/scripts/worker.mjs --master-settings --open
```
It turns this session into the master in place where it can, else opens `onscope-master` in a new Orca tab, cmux workspace or Terminal window (`--tmux` for tmux). Tell the owner its first line and any `note:` in one line; on `restarting; this turn ends here:`, end the turn. Show a printed start line only when it started none. In Orca (a tab, a chat or an agent pane) `--open` only opens a new Orca tab: when Orca refuses, nothing else is opened (no cmux workspace, no Terminal window), except that an existing cmux local-tmux session named onscope-master is still used first (`openTmux` has no Orca check), and an Orca tab is not turned into the master in place. Never start a second master.

## Add a repo
Bind it in the map or add it to `"repos"` in `broker.json`, then run `<worker command> --trust <folder>`; if a trust dialog opens, tell the owner to accept it and quit. Never accept it for them.

## Restart a worker fresh
A worker whose report says `restart me fresh` (its context passed about 200k; the brief) wrote its handoff in its thread: run `<worker command> --fresh <name> [--model <haiku|sonnet|opus|fable|default>]` (`--inbox master` names it under such a report). Without `--model` the new session keeps the tier recorded in the entry; with it, the tier is checked like at a start (a bad one is refused before anything ends), recorded in the entry and used by the new session (#1185: a PR that went back twice restarts with `--model fable`). It checks that the worker is not mid-command, has nothing in `--pending`, has read its inbox and wrote a handoff note from its session (the note text starts `handoff:`, `handoff (<text>):`, e.g. `handoff (context 200k):`, or `handoff <text>:` with the colon ending a word; a note of an earlier session of the same name does not count; its last handoff passes although later notes of its own follow, #1130), then ends it (worktree kept) and starts it again with the same arguments, its destination plus `Resume from the handoff in thread:<name>.` and, when its session wrote notes after that handoff, a line naming them by time; a refusal says what to wait for (with no handoff, the exact note command for the worker, its session id filled in), and nothing changed. The hint comes only for the request form (`restart me fresh` as the report, or ending it). Not for a worker that passed 200k less than 30 minutes after its `started` in workers.json (#1217: ten restarts bought one step each): tell it to carry on (Claude Code compacts its context itself) and cut screenshots and big reads; the watch's line says so. An adopted worker (the owner's own open session) is never restarted fresh: its brief tells it to carry on, and the hints say so instead of naming `--fresh` (#1136).

## Restart the master
On the owner's ask, and by yourself once your context passes about 150k tokens (#956: a long master was 28% of four days' tokens). The onscope `restart` skill resumes the same conversation, so it shrinks nothing. Restart by yourself only at a quiet point (no question of yours open, no review, merge or push halfway) and tell the owner in one line. Then: write the handoff into the thread you hold (else `master-handoff`) in one `thread` call (`--next`, plus `--note "handoff: …"` for what runs, waits and was decided), say in one line it comes back in the same pane, and run last:
```
node <plugin root>/skills/master/scripts/restart.mjs --self --thread <name>
```
Pass its `note:` lines on; on `skipped`, do what it says (`--resume-same` carries the whole context over instead, the old way). Other sessions reload by the owner's `/reload-plugins`.
