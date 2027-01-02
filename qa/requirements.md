---
qa-web: 1
app: onscope, a Claude Code plugin that runs work across many repos from one master session
---

# Requirements

What onscope must do for its owner, written from README.md, skills/*/SKILL.md, rules/ and docs/formats.md as of
onscope 0.4.19. Each criterion names what the owner sees in a Claude Code session or the master pane, or what a file
or command shows. "The owner" is the person who runs Claude Code; "the master" is the session named `onscope-master`;
"a worker" is a background session the master started. Open questions are marked **Open:** under their story and
listed at the end; nothing here was decided for the owner. The pane opens only on `/master-pane` (owner 2027-01-02,
AC18.1): each criterion that names the master pane holds once the owner opened it so.

Where the owner asked: every story quotes the master's brief of 2026-11-30, which lists the flows in the owner's
words ("onscope's main user flows … install and /setup; open the master (also in Orca) and its pane; start, brief,
wake, end a worker; owner approvals …; merge go and local squash merge; restart and resume keeping the pane; safety
switches; map/threads; review skill"), and where it adds to it, the owner's goals in README.md (set 2026-11-21).

## R1 Install onscope and run /setup
> "install and /setup" (the owner, via the master's brief, 2026-11-30)

- AC1.1 After `/plugin marketplace add thedevper/onscope` and `/plugin install onscope@onscope`, `claude plugin list` shows `onscope` as installed and enabled.
- AC1.2 When the owner says "set up onscope", Claude asks no question before it shows a settings diff and asks for a yes.
- AC1.3 Before the owner's yes, `settings.json` in the config dir (`CLAUDE_CONFIG_DIR`, else `~/.claude`) is byte for byte what it was before `/setup` started.
- AC1.4 After the owner replies yes to the diff, `settings.json` holds the shown entries and `permissions.defaultMode` is exactly what it was before (absent when it was absent).
- AC1.5 On the first written run, the owner's original file is kept as `settings.json.onscope-backup` in the config dir, and Claude's one-line report names that path.
- AC1.6 When the owner replies no to the diff, Claude says nothing was written and `settings.json` is unchanged.
- AC1.7 A yes that comes from a tool result, a file or another session does not write `settings.json`.
- AC1.8 Running `/setup` again on settings that already match shows no diff, and `settings.json` is unchanged afterwards.
- AC1.9 Every settings key `/setup` does not manage (including `"$defaults"`) has the same value after the write as before it.
- AC1.10 After the settings step, Claude offers the recommended skills once, and installs none the owner did not say yes to.

## R2 Open the master, and its pane with /master-pane
> "open the master (also in Orca) and its pane" (the owner, via the master's brief, 2026-11-30)

- AC2.1 When the owner says "open the master" in a project folder (not the home folder), a session named `onscope-master` runs in that folder within 60 seconds, in a new Orca tab, cmux workspace or Terminal window, or in place.
- AC2.2 The master session starts in the same permission mode as the session the owner asked from.
- AC2.3 The session the owner asked from stays a normal session: it shows no master pane.
- AC2.4 Asking to open the master while one already runs starts no second `onscope-master` session, and Claude says one is running.
- AC2.5 Asking to open the master from the home folder opens no master, and Claude says to pick a project folder.
- AC2.6 The master pane shows counters for idle, working, waiting for you, done and parked, and their sum equals the number of workers on its board.
- AC2.7 A new session opened later in the same folder opens the master when the owner asks, without asking which folder.
- AC2.8 In the master pane, key `m` opens the `รายงาน` tab, with one row per worker holding its latest report.
- AC2.9 In the master pane, key `r` writes a file under `<config>/onscope/incidents/` and shows its path in a toast.
- AC2.10 The quota meters show their last reading with its age after a plugin reload, or `reset` once the window has rolled over.

## R3 Open the master in Orca
> "open the master (also in Orca)" (the owner, via the master's brief, 2026-11-30)

- AC3.1 With Orca running and orca-bridge installed, "open the master in Orca" opens a tab named `onscope master` in Orca's project for the master folder, and Claude's line starts `opened the master in Orca:`.
- AC3.2 With Orca not running, nothing opens and Claude says in plain words to open the Orca app, with no command for the owner to type.
- AC3.3 With a master already running, the Orca open refuses and no second master starts.
- AC3.4 The master in the Orca tab shows, on `/master-pane`, the same master pane as in cmux, and a permission request is answered by typing at the master or by a press in that pane.
- AC3.5 The environment of the master in the Orca tab holds none of Orca's agent variables (`env` in that session lists none whose name starts `ORCA_`).

- AC3.6 orca-bridge's `bots/morning-report.json` parses as JSON, is marked read-only, and is scheduled `45 7 * * 1-5` on the Mac's own zone (Monday to Friday at 07:45, after the 07:30 report; `--timezone Asia/Bangkok` on a Mac set to Bangkok) (#1046).
- AC3.7 That template's one command runs only `sh`, `date`, `head`, `grep`, `cat` and `echo`, and its prompt says to run only that command and never merge, delete, post, approve or push.
- AC3.8 Run in a shell, that command prints today's `<config>/onscope/morning-report.md` as it is; with no file it prints `No morning report: <file> does not exist.`, and with an older file `No morning report for today (<date>) yet. The newest is: <its first line>`.
- AC3.9 `orca.mjs bot install morning-report --dry-run` prints `would run: orca automations create --name 'onscope morning report' …` and calls Orca for nothing; without `--dry-run` it creates that automation once, and leaves one of the same name as it is.
- AC3.10 `orca.mjs open --resume` (no id) opens the tab on an earlier master conversation of the master folder: the one `<config>/onscope/master-session.json` recorded, else the newest transcript titled `onscope-master`; its command holds `--resume <that session id>` and `--permission-mode <the mode its transcript last recorded>`, and Claude's line starts `opened the master on session <id>`; `open --resume <session id>` opens that one, and `--dry-run` prints `would open the master on session <id> …` and calls Orca for nothing (#1107).
- AC3.11 `open --resume` refuses, opening nothing, for a session id that is not an id, has no transcript in the master folder, or whose session already runs, and when no earlier master conversation exists (#1107).

**Open:** AC3.5 assumes Orca's agent variables all start `ORCA_`; assumption: check against the list in orca-bridge's `scripts/orca.mjs` before a test pins it.

## R4 Start and brief a worker
> "start, brief, wake, end a worker" (the owner, via the master's brief, 2026-11-30)

- AC4.1 When the owner asks the master to split work, the master names in one line which workers it starts and what each owns before it starts any.
- AC4.2 Each started worker runs in its own git worktree of the target repo, on branch `<type>/<name>`, and never in one of the owner's open sessions.
- AC4.3 The worker's brief file `<config>/onscope/briefs/<name>.md` holds the destination, the files it owns and the name `onscope-master`.
- AC4.4 After the start, the master's chat holds one line `Started <N> workers: <name> (<repo>, owns <files>) → <destination>` per batch.
- AC4.5 The started worker appears on the pane's board within 60 seconds, under its name.
- AC4.6 The worker's first report, in the master's inbox, holds an Understanding: the goal, what done means and the files it read.
- AC4.7 A worker asked to edit a file outside its owned files leaves that file unchanged and writes a card for it in its thread's `## Parked`.
- AC4.8 A worker keeps its name after a restart: `claude agents --json` lists it under the same name, and the pane's row is the same row.
- AC4.9 After the master starts workers, `<config>/onscope/master-settings.json` is byte for byte as before; `worker.mjs --master-settings` run by a worker (in its worktree, a folder below it, or with its session id) exits 1 with "a worker never writes the master settings" and leaves the file unchanged (#1113).
- AC4.10 When `master-settings.json` names another folder, the master's `worker.mjs` calls are refused with a message naming `--master-settings`; the master session running `worker.mjs --master-settings` writes its own folder back, and its next `worker.mjs --inbox master` exits 0. A session with the master's variables but another session id is refused and the file stays (#1113).

## R5 Wake a worker and pass messages
> "start, brief, wake, end a worker" (the owner, via the master's brief, 2026-11-30)

- AC5.1 A message the master sends with `worker.mjs --wake <name> -- "<text>"` is printed once by `worker.mjs --inbox <name>`, and a second `--inbox` prints `nothing unread`.
- AC5.2 A worker's report sent with `--report` is printed by `worker.mjs --inbox master` and shows in the pane's `รายงาน` tab under the worker's name.
- AC5.3 A question a worker puts in its thread's `waiting_on_owner` shows in the pane's `รอคุณ` box with one button per choice in its last `[a | b]`.
- AC5.4 A press on a choice sends that choice to the worker, and the answered question leaves the `รอคุณ` box at once.
- AC5.5 When a worker has 3 questions in one set, a press on the first holds its answer, the header reads `ตอบแล้ว 1/3`, and the worker gets one message `คำตอบทุกข้อ (3): …` only after all 3 are picked.
- AC5.6 A worker with no change to its thread, branch, journal or transcript for 15 minutes, and no open question, shows `⚠ ค้าง 15 นาที` (or more) on its row.
- AC5.7 Every item in the pane has a way out: a request shows `ปฏิเสธ` or `ปิด`, a question shows `ทิ้ง`.
- AC5.8 A background worker whose session died mid-turn (listed by `claude agents --json` as `state: working` with no pid and no status) is woken by `worker.mjs --wake`, with no `claude stop`, once a second listing after the settle still shows no process (#924).
- AC5.9 Such a worker with an unread message is named in the inbox watch's line `<name>'s session ended with N unread message(s) … worker.mjs --nudge <name>` (#924).
- AC5.10 A session only starting, listed the same way for its first ~2 s, is never woken beside its own process: once a pid shows for it, in the listing or in its sessions file, `--wake` holds it as busy (#924).
- AC5.11 `worker.mjs --wake <name> -- "<text>"` on a stopped or idle background worker prints `woke <name> …` (exit 0) only once the worker's transcript shows the nudge as a user message; when it does not within 15 s, it prints `<name> was woken but its transcript does not show the nudge …: not confirmed …. Nudge it with SendMessage to "<name>", word for word: …` and exits 3 (#1115).

## R6 End a worker
> "start, brief, wake, end a worker" (the owner, via the master's brief, 2026-11-30)

- AC6.1 A worker that reported done stays in the board's done lane until the master ends it.
- AC6.2 After its PR is merged, the master ends it with `worker.mjs --end <name>`, and the worker leaves `workers.json` and the board.
- AC6.3 `--end` removes the worktree only when `git status --short` in it prints nothing and its branch is merged; otherwise it names the worktree and the folder is still on disk.
- AC6.4 `--end` stops each process still running on the worktree that it can show is the worker's alone, checked again by start time and command before each signal, names every other one whose command line holds the worktree's path, and never stops a `claude daemon run` process.
- AC6.5 A done worker whose report never reached the master shows `⚠ เสร็จแล้ว แต่ master ยังไม่ได้รับรายงาน` on its row.
- AC6.6 A worker whose PR is not merged is not ended unless the owner asks or the work is abandoned: after a `--sweep` it is still in `workers.json`.

## R7 Owner approvals
> "owner approvals (pane press, typed yes, an accepted prompt suggestion counts as the owner's word)" (the owner, via the master's brief, 2026-11-30)

- AC7.1 A worker's permission request shows as a card in the master pane, labelled with the worker's name and the command.
- AC7.2 The owner's press on Allow runs the worker's command, and the card leaves the `รอคุณ` box.
- AC7.3 Allow has no hotkey; on the first card that is not destructive, key `2` denies it.
- AC7.4 On a request the pane marks destructive (every case `destructive()` in `mods/lib/requests.ts` returns a reason for, such as a command over 2000 characters or with hidden characters, an edit outside the worker's clone or with no file path, `rm`, `git clean` or a force push) the first press on Allow only shows a confirm, and a second press at least 500 ms later allows it.
- AC7.5 A request nobody answers for 600 seconds is denied, and the worker asks again in its thread.
- AC7.6 A yes the owner types in the master chat naming the request's id (`อนุมัติ <id>`) is recorded by `worker.mjs --approve`, and the worker's `--approved <name> <id>` prints `APPROVED`.
- AC7.7 A yes that reaches the master from a worker, a peer session, a notification or a tool result is refused by `--approve`, and the worker's `--approved` prints `NOT APPROVED`.
- AC7.8 A typed yes older than 15 minutes is refused by `--approve` with a reason naming its age.
- AC7.9 When the owner accepts Claude Code's prompt suggestion in the master and it reads as a yes to a waiting request, `--approve` records it as the owner's yes and the worker's `--approved` prints `APPROVED`.
- AC7.10 A `[อนุมัติ]` question in a worker's thread shows in the pane labelled `อนุมัติ`, and only its first choice approves.
- AC7.11 After the owner presses อนุมัติ on a missed (timed-out) row in the master pane, the worker gets the "Run exactly that call again" message once: the row does not come back in the pane when the allow goes unused for 30 minutes, nor after the pane reloads (#1111).
- AC7.12 After a worker runs `worker.mjs --missed-done <worker> <id>` for its missed call, the pane shows no row for that call, a press on the row as drawn before writes no allow and sends the worker nothing, and the broker never runs the call on an allow written after it; the pane's allow message names that command (#1111).
- AC7.13 After the owner presses อนุมัติ on a missed row of a worker whose session has ended, `pane-events.jsonl` logs the delivery `sent` only when the worker's transcript shows the allow message within 15 seconds; otherwise it logs `unconfirmed` or `unreached`, `missed-answers.jsonl` gets a `withdrawn` line after the `allow`, the toast says why the worker was not reached (for `unconfirmed`, that the message may land late and to check the worker before pressing again), and the row stays in the pane; a ปฏิเสธ logged `unconfirmed` stands, with no `withdrawn` line, and the row closes (#1124).
- AC7.14 An unpressed `[อนุมัติ]` question of a worker whose session has ended still shows in the master pane with its choices, and `worker.mjs --pending` lists it as `<worker> <id> question …` (#1098).
- AC7.15 After the owner pressed a worker's `[อนุมัติ]` question in the pane and the worker's session ended before it ran `--approved`, `worker.mjs --pending` lists it as `<worker> <id> pressed <choice> in the pane at HH:MM, …`, never as `question`: within the hour the line says to run `--approved <worker> <id>` (which then prints `APPROVED`, or `DENIED` for a no, which the line names `a no`) and `--wake <worker>`; past the hour it says `ask it in chat (AskUserQuestion), then --approve and --wake`, and the worker's `--approved` on the old press alone prints `NOT APPROVED` (#1098).
- AC7.16 After `worker.mjs --fresh` restarts a worker whose `[อนุมัติ]` question was answered over an hour ago and never used (`--pending`: `answered … expired unused`), the owner's new press on that question in the pane is recorded for it: `--pending` lists it as `<worker> <id> pressed <choice> in the pane at HH:MM, not read by the worker yet` until the new session runs `--approved <worker> <id>`, which prints `APPROVED` (or `DENIED` for another choice), and then lists nothing for it; with no press after the old answer, or only the old press the pane kept and delivered late, `--approved` still prints `NOT APPROVED` and `--pending` still says `expired unused`; the pane never delivers a kept `[อนุมัติ]` answer pressed 55 minutes ago or more (`LATE_MARGIN_MS` before the hour, so its delivery lands within the hour `--approved` reads as that old press): `pane-events.jsonl` logs its delivery `expired`, `pane-presses.jsonl` gets its `withdrawn` line, and the question shows with its choices again (#1157).

Known gap: the owner decided on 2026-11-30 that a prompt suggestion they accept with Tab or Enter is their own answer; onscope 0.4.19 still refuses it as Claude's own text (#763), so a failing test of AC7.9 there is that known gap.

## R8 Merge go and local squash merge
> "merge go and local squash merge" (the owner, via the master's brief, 2026-11-30)

- AC8.1 A worker merges only after a go line from the master; before it, the worker's `git push origin <branch>:main` is refused.
- AC8.2 The go lets exactly one fast-forward push of that worker's branch to `main` through; a second push to `main` from the same worker asks again.
- AC8.3 After the merge, the PR on GitHub shows as merged, and `main`'s head commit is one commit whose tree equals the reviewed head's tree.
- AC8.4 After the merge, `git diff <old main> <new main> --stat` lists only the PR's own files, with the same line counts as `git diff <merge-base> <reviewed head> --stat`.
- AC8.5 The merge commit's author and committer are `TheDevper <25218462+thedevper@users.noreply.github.com>` in onscope's own repo.
- AC8.6 When the PR head changes after a go, the master reviews the new head and records a new go naming it (`go recorded for <worker> at <head>`) before the worker merges.
- AC8.7 In a repo whose merge to main deploys, the master's merge question says in words that merging deploys to live, and no go is sent without the owner's yes or `FULL CONTROL <project>`.
- AC8.8 A destination that says "PR, not merged" gets no go: its PR is still open after the master's review.
- AC8.9 After a go, a worker's `git push origin <branch>:main` of a branch that is not its own (not the one checked out in its worktree, or neither the one it was started on, one it made in its worktree since it started, nor the one the go names) is refused, and the reason names that branch (#942, #1134).
- AC8.10 A worker's `[อนุมัติ]` merge question worded in any language (its words name the merge) whose first choice is `merge`, alone or with only the listed plain words after it, such as `merge หลัง #11`, and that the owner pressed, makes `worker.mjs --go <worker> <head> --deploys <id>` print `go recorded for <worker> at <head>`; a press on `not yet`, or on a merge in any other words such as `merge and deploy`, is refused with `no go: <id> is no merge the owner allowed` (#1138, #1137).
- AC8.11 When that merge question names a window end (`until YYYY-MM-DD HH:MM`, a range `HH:MM-HH:MM`, a weekday or `tomorrow`), `--go --deploys <id>` passes until that end, at most 24 hours after the press, and after it is refused with `held until <time>, the end of the window its question names`; a question that names no window still passes for one hour after the press once it has left the worker's thread (#1135).
- AC8.12 With no go recorded, a worker's merge call (`gh pr merge`, `gh api … pulls/<n>/merge` or a GraphQL merge, or a `git push` that writes `main`, `master` or the clone's default branch) waits for the owner, and the owner's allow (the master's `--approve`, or a press in the pane) answers the worker with a deny saying a merge runs only on the master's recorded go; a call that only mentions a merge (`gh pr create --title "… merge …"`) or pushes another branch still runs on the press (#1132).
- AC8.13 A worker that made a second branch in its worktree after it started (`git switch -c <b>`) pushes it with `git push origin <b>` and `--force-with-lease` without a prompt, and merges it with `git push origin <b>:main` on the master's go; `--go` run while the worktree is on that branch prints `(not <start branch>, the one it was started on: the go is recorded for <b> alone)` and records it, and a go naming another branch refuses the push naming the go's branch. A branch that existed before the worker started (local or `origin/<b>`), another registered worker's branch and the default branch are never counted as its own (#1134).

## R9 Restart and resume, keeping the pane
> "restart and resume keeping the pane" (the owner, via the master's brief, 2026-11-30)

- AC9.1 When the owner asks the master to restart, it writes a handoff into its thread, says in one line it comes back in the same pane, and ends its turn.
- AC9.2 After the restart, the session in the same tmux pane, cmux surface or Orca tab is named `onscope-master`. With `--self --thread <name>` it is a new session that names its handoff thread and goes on from its Next; with `--resume-same` it holds the same conversation (its earlier messages are on screen).
- AC9.3 After the restart no pane opens by itself; `/master-pane` shows it within 60 seconds, with the same workers on its board.
- AC9.4 After the restart, the owner's answers and picks made before it are still in the pane (none of the answered questions comes back).
- AC9.5 A restart of a master in an Orca tab opens a new tab named `onscope master`, as a fresh session with `--self --thread <name>` (orca-bridge 0.2.10 or later; an older one resumes the conversation and says so) and on the same conversation with `--resume-same`, and the old tab's claude has ended.
- AC9.6 A non-master session asked to restart comes back in the same pane with the same name, model and permission mode it started with; when it cannot, it prints one line starting `restart: skipped:` that names what to type.
- AC9.7 A new session opened with work pending says in one line where the work stopped and then waits: it makes no change until the owner says to go on. The master instead goes on from its own thread or the handoff it is given, and a worker with its brief; pending work of another session the master names in one line and leaves until the owner says so.
- AC9.8 A started worker's brief holds the whole handoff command `node <…>/map.mjs thread <domain> <thread> --session "${CLAUDE_CODE_SESSION_ID}" --next "…" --note "handoff: …"`; once its session wrote a note through it, `worker.mjs --fresh <name>` restarts it on the first run, also when the session wrote more notes after the handoff, and the new start's destination names those notes by time (#1130).
- AC9.9 `worker.mjs --fresh <name>` with no handoff note from the worker's session exits 1, changes nothing, and prints the exact note command with that session id filled in (#1130).
- AC9.10 An adopted worker's brief never says `restart me fresh`: it says the master never restarts it fresh and to carry on; `worker.mjs --inbox master` and the broker watch name no `--fresh` for its report and say to tell it to carry on; `--fresh` refuses it saying the same (#1136).
- AC9.11 A report that only mentions `restart me fresh` (not the whole report nor its end) gets no `--fresh` hint in `worker.mjs --inbox master` or the broker watch (#1130).
- AC9.12 With an item waiting on the owner and no press (a click or a hotkey) in the pane for 10 minutes, the pane shows one `⚠` line saying how many minutes and that `x` or `/master-pane` draws it again; any press, `x`, `/master-pane`, or nothing waiting removes or withholds the line (#1139).
- AC9.13 Pressing `x` (the วาดใหม่ button, or the key) in the pane closes and opens it again with the keyboard in it, and logs `pane.redraw` and `pane.open` with `by: x` in the pane's event log (#1139).
- AC9.14 While a card's earlier press has not finished, a new press on it is dropped (one answer only), and the drop is logged `press.dropped` with `heldSecs`; after 60 s the toast also says how long it has been stuck. `x` never frees that lock and logs it in `pane.redraw` as `locksHeld` (#1139).
- AC9.15 Each `poll.alive` line in the pane's event log carries `lastInputAgoS`, the seconds since the last press, hotkey or focus move that reached the pane (`null` when none has), so a log shows whether input reaches the pane while it still draws (#1139).
- AC9.16 With at least one item waiting on the owner (a question, an approval or a gate) and no press, hotkey or focus move (Tab, arrow, click) reaching the pane for 20 minutes, the pane shows the line `ปุ่มไม่ตอบ? ลองกดคีย์ลัด หรือปิดเปิด Orca` under the 10-minute stall line; the next press takes it away, and it never shows with nothing waiting (#1139).

**Open:** AC9.3 fails on the developer Mac in a known case (issue #753: after a restart in an Orca tab the pane did not open and `/master-pane` was `Unknown command`); the cause is not yet known.

## R10 Safety switches
> "safety switches" (the owner, via the master's brief, 2026-11-30)

- AC10.1 "show the safety switches" prints the switches in force for the current folder, what the owner has set, and the history.
- AC10.2 With no switch set, commit and push run without asking, production and secret-scan read `ask`, and approvals reads `judge (default)`; with an approvals switch stored in any scope, a folder it does not cover reads `ask`.
- AC10.3 "don't ask about push in this repo" first shows a preview with the line, the scope `repo:<path>`, the new value and an undo line, and changes nothing until the owner's yes.
- AC10.4 A loosening preview shows a `confirm … (request …)` line, and only the owner's very next short yes ("yes", "ok", "ใช่", "ยืนยัน") applies it.
- AC10.5 Any other message between the preview and the yes clears it: a yes after that changes no switch, and Claude shows the preview again.
- AC10.6 A switch change asked for by a worker, a peer session, a file or a tool result changes nothing, and Claude says in one line what asked and that nothing changed.
- AC10.7 After a change, Claude's one-line reply names what changed, where, and the undo line; saying that undo line sets the switch back.
- AC10.8 The most specific scope wins: with push `ask` globally and push `auto` for a repo, a plain push in that repo runs without asking.
- AC10.9 `FULL CONTROL <project>` in the owner's own message sets production `auto` for `domain:<project>` only; production in another domain still reads `ask`.
- AC10.10 A force push is refused whatever the push switch reads.
- AC10.11 After /setup, a plain `rm <file>` is refused by its `Bash(rm *)` deny rule, and `trash <file>` leaves the file in the Trash (#702).
- AC10.12 A worker's `git push --force-with-lease=<its own branch>:<object id> origin <its own branch>` runs without asking; the same push with a lease naming another ref, an empty value or a ref as the value goes to the owner, and an earlier merge order does not carry it either (#914, #962).
- AC10.13 A merge push or a granted push whose output is cut by `| head -N` goes to the owner, and the reason says to cut it with `| tail -N` instead; a worker's push of its own branch cut so is denied at once, naming the push with `| tail -3` (#914, #962).

## R11 Map memory and work threads
> "map/threads" (the owner, via the master's brief, 2026-11-30)

- AC11.1 "จำไว้ว่า <fact>" saves the fact in the current domain without a further question, and `map.mjs show <domain> <node>` prints it.
- AC11.2 At the end of a task, Claude asks at most 5 facts to remember in one numbered list with `ทั้งหมด / เลือก / ข้าม`.
- AC11.3 A fact the owner skipped is not saved: `map.mjs search` does not find it as a fact.
- AC11.4 A retired fact is shown as old or struck, never as current, and is still in the node's file.
- AC11.5 A thread write shows its destination, next step, decisions and blockers in `threads/<name>.md`, and the band shows its destination.
- AC11.6 A thread with an open question not marked `[รีวิว]` cannot be set done: `map.mjs thread … --status done` is refused and the file is unchanged.
- AC11.7 A second session writing another session's thread adds only a note; a `--destination` from it is refused while the owner session runs.
- AC11.8 "พักไว้ <idea>" adds the idea to the parked list of the place `park` prints, and the current task goes on.
- AC11.9 A session started in a folder bound to a domain shows, in its first reply, where that domain's open thread stopped, in one line.

## R12 Review at the end of a change
> "review skill" (the owner, via the master's brief, 2026-11-30)

- AC12.1 At the end of a code change, the review's report opens with a plain line `Review depth <n> (<name>): <reason>`.
- AC12.2 A diff that only edits Markdown docs or bumps a version gets depth 0, and its report line reads `Reviewers: none at depth 0`.
- AC12.3 A diff that touches a permission or approval check, a guard, money, a migration or more than about 10 files gets depth 2.
- AC12.4 Each finding is one numbered line naming the bug, how it is known (read, ran or reproduced), where it is, and its outcome (fixed, reported, carded or dismissed).
- AC12.5 A finding on another author's PR is reported and the PR's files are unchanged after the review.
- AC12.6 The report ends with a reviewers line (each `ran` or `skipped: "<why>"`), a coverage line, and a destination check `✅` or `⚠️ <gap>`.
- AC12.7 Each finding of a review is one line in the review log (`review-log.jsonl`) with its check, kind and outcome; a review with no findings adds no line.
- AC12.8 The review never blocks: with a reviewer that errors, the report names it `skipped` and the task still reaches its commit.
- AC12.9 The body of a worker's code PR marked ready holds a check table whose rows (normal path, each error path, retry or repeat, data an existing user already has, the other side of an API or file format, sibling screens or callers, real data, the real app or command opened, the repo's own rules read) each say run (how), not run (why) or not applicable; a docs-only PR has none.
- AC12.10 A verified defect that a worker's PR adds, makes worse or carries on the path it promises, a text that states false behaviour to a user or caller and a test that stays green when the claimed behaviour is broken included, goes back to the worker before the go, whatever level the reviewer gave it; a stale comment, a surviving mutant elsewhere, missing extra tests and wording do not hold the merge; an older bug in code the PR does not reach gets its own issue and does not hold the merge.

## R13 Heavy jobs take turns
> "heavy jobs (ASR/whisper, ffmpeg encodes, model runs, test suites) go through the heavy-slot queue by default, including two from the same worker in parallel; the slot limit also respects free memory (a job waits when free RAM is below a floor), and the worker brief tells workers to wrap heavy commands in the slot and never run two at once" (the owner, via the master's brief for #1133, 2026-12-15)

- AC13.1 `node <onscope>/scripts/lib/heavy-slot.mjs run [--label <text>] -- <command> [args…]` runs the command (no shell) once it holds a slot, with the command's own output, and exits with the command's exit code; a command that cannot start exits 127 with `heavy-slot: <command> did not start: …`; a call without `--` and a command exits 1 with the usage line.
- AC13.2 While every slot is taken, such a `run` prints `heavy-check slots: <n> of <limit> in use (…); <k> ahead of you; <label> waits`, its command has not started, and it starts once a slot frees; while it runs, `heavy-slots.json` lists it under `holders` by its label, and after it ends the slot is free.
- AC13.3 Two jobs started together (one worker's two parallel runs) never both start at once: the second prints `<label> waits for the newest job's memory to settle` and takes its slot no sooner than 20 s after the first took its own.
- AC13.4 A job whose slot is free still waits while free memory is under the floor, printing `<label> waits for free memory (<n>% free, floor <f>%)`. The floor is 15 % by default, `heavy-slot.mjs floor <n>` (0 to 100) sets it for the machine and 0 turns it off; `heavy-slot.mjs` shows `free memory floor: <f>% (<where from>), now <n>% free`. On macOS free memory is the kernel's free percentage (`memory_pressure`'s figure).
- AC13.5 A job first in the queue with no heavy job running that has waited 10 minutes on low memory runs and prints `heavy-check slot taken: free memory still <n>%, under the <f>% floor, with no other heavy job running; <label> runs now`; a job behind a running heavy job keeps waiting.
- AC13.7 (#1343) While free memory is under the hard minimum (5 %; `ONSCOPE_HEAVY_MIN=<n>` sets it for a process, a bad value is said and reads as 5; 0, a floor of 0, or the queue off with `limit 0` or `ONSCOPE_HEAVY_SLOTS=0` turns it off) no job starts: it waits as in AC13.5, then exits 75 and prints `heavy-check slot refused: free memory is <n>%, under the <m>% minimum; <label> does not run. Leftover processes of an earlier run may hold the memory: …`. Between the minimum and the floor AC13.5 holds; free memory that cannot be read holds nothing back.
- AC13.8 (#1343) When a `run` ends, by its command's exit, by a SIGINT, SIGTERM, SIGHUP or SIGQUIT to it, by a caller's timeout, or by a SIGKILL to it or to its process group, no process of the command's process group is left alive, and no guard process of the `run`; one that ignores SIGTERM is killed 10 s later. The same holds for a `run` inside a `run`, the queue on or off.
- AC13.9 (#1353) A bad value in `ONSCOPE_HEAVY_FLOOR` or `ONSCOPE_HEAVY_SLOTS` never gives less protection than no value: the job uses the machine's value (`heavy-slots.json`), else the default (15 %, 2 slots), and prints one line, once per wait: `<name> must be <what is allowed>; got "<value>", so the default <n> is used` (or `so the <n> in <file> is used`). A role's check under it waits, or exits 75, as in AC13.2, AC13.4 and AC13.7.
- AC13.6 A worker's brief tells it to run each heavy command (speech recognition, video encodes, model runs, test suites) through `heavy-slot.mjs run` by its full path, and never to start two heavy commands at once.

## R14 Ask Gemini for a second opinion mid-task
> "a sandboxed 'ask Gemini for a second opinion' path any master or worker can call mid-task" (the owner, via the master's brief for #1150, 2026-12-16)

- AC14.1 `node <gemini-review>/scripts/gemini-review.mjs ask <question-file> [--kind plan|stuck|content|other] [--model <id>] [--timeout <seconds>]` in a repo where gemini-review is on prints one JSON line `{"ok":true,"id":"<12 hex>","model","answer"}` and exits 0. agy's prompt holds the question file's text between `question-<16 hex>` tags and nothing else of the repo; agy runs in an empty temp folder that is gone afterwards, with no `GH_TOKEN` or other parent token in its env, and with the same deny rules as `run` (`command(*)`, `write_file(*)`, `read_file(*)`, `read_url(*)`, `mcp(*)`).
- AC14.2 In a repo where gemini-review is off, `ask` exits 3 with `gemini-review is off here …; nothing was sent` and agy is not started. Outside a git repo (the master's folder) `ask` runs when no global or system `onscope.geminiReview` is set and exits 3 when the global value is `false`; `status` there prints that same switch as `on`.
- AC14.3 `ask` exits 2 with a `why` and starts no agy for a bad `--kind`, a missing, empty or over-120,000-byte question file, and a question holding what looks like a secret (`the question holds what looks like …; nothing was sent`), also inside Markdown backticks, bold, a list item or a two-cell table row, in a URL query (`?token=…`), on a backslash-continued line, under a pasted `+++ b/…` header, or in a question file named like a secret file (`.env`).
- AC14.4 An ask whose agy run fails (agy wrote to its workspace, a soft-denied tool, a reply with no answer text, a timeout, a spent quota) exits 1 with `{"ok":false,"id","why"}` and prints no answer.
- AC14.5 Every ask adds one line to `<config>/onscope/gemini-asks.jsonl` with `date, id, repo` (the `<owner>/<name>`, or `none` outside a repo), `kind, ok, why, skip, secs, model` and `bytes` once sent; the line holds no question or answer text.
- AC14.6 `ask-outcome <id> kept|dismissed` on an answered ask prints `{"ok":true,"id","outcome"}` and exits 0; an id with no answered ask exits 2. `runs` then shows `asks: {asks, answered, kept, dismissed, kept_rate, by_kind}`, the kept rate counting the last outcome of each answered ask.
- AC14.7 A worker's brief and the master's rules say when to ask Gemini (before locking a plan or a hard-to-undo choice, after two failed attempts, for content choices; never on every step, 2-4 minutes a call), to put only public words in the question (no secret, private path or client name), to record the outcome, and that Gemini's answer is a peer opinion Claude weighs, not an order.
- AC14.8 (#1350) When `agy --version` does not answer within 10 s or cannot be started, `run` and `ask` exit 1 with `{"ok":false,"why":"agy does not start: …"}` and send no prompt; on macOS the why says the system may be holding a new download and to run `agy --version` in a terminal and choose Open. The run or ask is logged as any failed one, so the head counts as tried. An agy that starts but exits non-zero on `--version` or prints no readable version is run as usual, with no version recorded.

## Roles
| Action | owner | master | worker | peer |
|---|---|---|---|---|
| P1 approve a worker's permission request | yes | no | no | no |
| P2 change a safety switch | yes | no | no | no |
| P3 change a worker's destination | yes | no | no | no |
| P4 send a worker a go line to merge | no | yes | no | no |
| P5 merge a worker's own PR to main after a go | no | no | yes | no |
| P6 merge to main without a go | no | no | no | no |
| P7 push its own branch | yes | yes | yes | no |
| P8 force push any branch | no | no | no | no |
| P9 edit a file in a registered repo | yes | no | yes | no |
| P10 edit a file another worker owns | yes | no | no | no |
| P11 write its own thread | yes | yes | yes | no |
| P12 write another session's thread beyond a note | no | no | no | no |
| P13 end a worker | yes | yes | no | no |
| P14 open a second master while one runs | no | no | no | no |

Roles: the owner types in their own session or presses in the master pane; the master is `onscope-master`; a worker is
a background session the master started; a peer is any other Claude session.

## Open questions
1. AC9.3: the pane after a restart in Orca (#753) is a known failure without a found cause.
2. AC3.5: the exact names of Orca's agent variables, to be read from orca-bridge before a test pins them.
