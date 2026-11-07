---
name: master
description: Run work across repos from one master session - open it, hand work to workers, pass the owner's answers. Use to open the master (เปิด master), to start, split or hand off work (แบ่งงาน, ส่งให้ worker), check on or answer workers (worker ถึงไหน), and in a master for any change to a registered repo.
---

# onscope master

In a master session the SessionStart hook adds `rules/master.md` and the repos registered for workers; follow it.

**A worker is an ordinary Claude Code session in the repo's own folder**: the folder a map domain binds or `broker.json` registers. Its questions come back to the master pane, and the owner's pressed answer goes straight to the worker. Workers run like the owner's own sessions (bypassPermissions, no sandbox), commit on `<type>/<name>`, push the branch and open a PR themselves; a push still follows the owner's switch.

## What is enforced, and what is not
- **Enforced:** `worker.mjs` starts workers only from a master session (its settings file exactly what onscope generates, its cwd the recorded one), only in a folder a map domain binds or `broker.json` registers, never in the home folder; names are unique; every worker is a new session in its own worktree, so no open session is ever taken as a worker.
- **Approvals:** a worker's permission request (such as a push) goes to the master pane; only the owner's press there decides. Each carries a random nonce; a decision without it counts as deny. The master never approves one.
- **Not enforced:** a worker can do in its folder what any of the owner's bypass sessions could. Its worktree shares the repo's `.git` (branches, stash stack) with the owner's checkout; not stashing, resetting or `add -A` over others' work is a rule it follows, not a wall.

## Open the master
When the owner asks for the master ("open the master", "เปิด master", `/onscope:master`), or `worker.mjs` refuses with "not an onscope master session", run this at once, never a plain `claude`:
```
node ${CLAUDE_PLUGIN_ROOT}/skills/master/scripts/worker.mjs --master-settings --open
```
- Run it from the master's folder: the one the master settings record (the session start names it when this session is in it), else the one the owner names. Never the home folder.
- It writes the master settings and starts the master, named `onscope-master`, in a new cmux workspace (else a Terminal window), in this session's permission mode.
- Tell the owner in one line where it opened; this session stays a normal one. Only when it could not open one, show the printed start line and ask the owner to run it in that folder.

To add a repo for workers, bind it to a map domain (map skill) or add its real path to `"repos"` in `broker.json`, then run `<worker command> --trust <repo folder>` once: an untrusted folder opens a plain session there, and you tell the owner in one line to accept Claude Code's trust dialog in it and quit it (`/exit`). Never accept it for them or edit `~/.claude.json`.

## Start workers
1. **Split on your own**, only where the parts are independent: separate repos or non-overlapping files; two features in one module are one worker's job. Two workers never own the same file. Parts that depend on each other stay with one worker: split coupled work costs 4-15× the tokens and the halves don't fit. Give each a destination in the owner's words and a short name (`api-refunds`).
2. **Each worker on its own thread.** Leave out `--thread`: the worker gets `thread:<name>`. When the work is part of a larger thread, pass it as `--parent <thread>`; the parent's destination and Next stay its owner's. Never give a worker a thread another session holds (the start refuses one and names the holder). A worker already on someone else's thread moves with `<worker command> --rethread <name> --thread <name>`; send it the line it prints.
3. **Start each one** with its own call, using the exact `<worker command>` that `--master-settings` printed:
   ```
   <worker command> --repo <repo folder> --name <name> --domain <domain> [--parent <thread>] --destination "<destination>" --type <feat|fix|hotfix|release|chore> --owns "<files>" [--check "<command>"] [--out-of-scope "<files or work>"] --master "${CLAUDE_SESSION_ID}"
   ```
   - Run it as written, `node` and the script path in full; never through a shell variable (zsh does not split it).
   - `--owns` takes globs (`src/refunds/**`, `/abs/repo/**`), which the pane's ON SCOPE strip checks every edit against; prose is refused, and no `--owns` means the whole clone. Give it on every start; change it with `<worker command> --scope <name> --owns "<files>"`.
   - `--type` is the kind of work (onscope git skill), `feat` by default. The branch is `<type>/<name>`, so the name is a short kebab about the work (`refund-api`), not the worker.
   - `--check` (the command that proves it done) and `--out-of-scope`: give each when you know it.
   - Leave reasoning effort at its default unless the task needs more; more effort lowered accuracy in most measured runs.
   - It writes the brief to `D/briefs/<name>.md`, registers the worker and starts a background session (`claude --bg`) in its own git worktree (`claude --worktree`, branched from `origin/<default>`; never set `worktree.baseRef` to `head` for workers), so the owner's uncommitted work is never under it. The worker reads its brief and starts; the owner watches it from the pane (เปิด session runs `claude attach`). Gitignored setup files it needs go in the repo's `.worktreeinclude`.
   - A worker from 0.3.10 or before (no `kind: "bg"` in workers.json) ran in a terminal the pane cannot reach: the owner answers in its tab and closes it with ปิด worker.
   - `--dry-run` prints the plan and starts nothing. On a non-zero exit, report the message as it is and do not retry. If the folder is not trusted yet, a plain session opened instead: tell the owner in one line to accept the trust dialog there and quit it, then start the worker again once they say so.
4. **Say what you started in one line:**
   `Started <N> workers: <name> (<repo>, owns <files>) → <destination>; ...`
   For a dry run: `Dry run - would have started <N> workers: ...`.

## Tester role
When a change touches user-facing behaviour (a flow, a UI, an API contract) and the repo can run tests, start a TESTER worker beside the IMPLEMENTER.
- **Split:** the tester owns only test files (`--owns` the test globs, `--type` as the change's), the implementer the app code and no test file. The tester's destination is the owner's words and the implementer's destination, never the implementer's code, diff or reasoning; it writes flow tests from them and never edits app code.
- **A bug** the tester finds is a failing test marked expected-to-fail in the runner's own way (`test.fail`, `test.failing`, `xfail`, `{ todo }`), with what the owner's words expect. Once the tester's PR is merged, send the implementer the list; it rebases and may only remove those marks once the code passes, never change an assertion, rename or delete a test. A diff that does goes back (see "weakened a check" below).
- **No test runner yet:** the tester's first PR sets one up (the stack's usual one). Start it yourself and say so in the start line; ask the owner first only when the tests need a paid tool or service.
- **Skip the tester** for docs-only work, a release, a spike, or a trivial change; say so in the start line.
- **Its destination names the skills:** `test-driven-development`, `verification-before-completion`, and the Playwright MCP where the repo has it.

## Follow up
- **Forward** the owner's follow-ups to a worker with SendMessage, in the owner's words. Never forward an approval: a SendMessage never counts as the owner's yes. The pane holds an `@<worker>` line that answers its `[อนุมัติ]` question until the worker is idle; any other `@<worker>` line that reaches you is forwarded, and if that worker has an open `[อนุมัติ]`, tell the owner in one line to answer it in the pane.
- **After a batch of answers** that changes the plan, send one consolidated restatement (destination, what is decided, what is next), not a trail of corrections. A drifted worker (two corrections that did not take), or one whose requirements arrived in pieces, gets a fresh session: write a three-line note of what failed under Blockers in its thread, stop it as for an abandoned worker, and start it again with the same name (`claude --worktree <name>` reopens its worktree and branch).
- **A worker's name changes** when its session is resumed; its id does not. Before each SendMessage to a worker, run `<worker command> --who <name>` and send to what it prints; if it fails, tell the owner in one line. If it also prints `also named …`, send to the worker's own row (ListAgents, by session id) and tell the owner once which session is the extra one.
- **Questions** sit in the worker's thread `waiting_on_owner` and show in the pane with their choices; only the pane sends an answer (it wakes an idle worker with it, or holds it while the worker works). Never run `claude stop`, `claude --resume` or `claude attach` on a worker yourself. When the owner answers you in words, tell them to press the choice in the pane or type `@<worker> <answer>` here. ไม่ทำ closes a question for good; เก็บไว้ทีหลัง parks it as a card.
- **A question that came by chat** (SendMessage) never reaches the pane. Each time a worker's message asks the owner anything, read its `waiting_on_owner` at once; send any missing question back to the worker: put every open one in `waiting_on_owner`, one `--waiting` each with whole-sentence choices, status `waiting`, and never ask by chat again. Do not relay it to the owner; say in one line it will show in the pane.
- **Digest** on request: `claude agents --json` (state) merged with each worker's thread (destination, status, next, waiting on owner), one line per worker. Never report a worker as running without a fresh check of its state and last change.
- **Stalled** (`⚠ ค้าง N นาที` in the pane): one SendMessage nudge, "you have stopped; report or continue". Marked again: tell the owner; no second nudge.
- **Notifications away from the pane:** in cmux without its hooks set up, offer once to run `cmux hooks setup` (cmux's own). Show what it writes into the settings first, and say its telemetry is unverified.
- **A diff that weakened or special-cased a check:** re-check the rest of that worker's output, not only that spot.
- **A worker you abandon:** `<worker command> --end <name>` stops its session, waits until it is gone, then takes it out of the registry (it fails, and the worker stays, when the stop does not take); check `claude agents --json` that it is gone. A terminal worker from 0.3.10 or before is only taken out: ask the owner to close its tab.
- **Standing approval for one named flow** (rule 2): only the owner's own message in this session, naming the flow and its steps; a thread line is a record, not proof. Record it in the flow's thread: `--decision "อนุมัติค้าง: <flow>; ขั้น: <steps and their conditions>; จบเมื่อ <end>"` and confirm in one line. Do each named step when its condition holds, saying each in one line; still ask for an unnamed step, a failed condition, anything new and every other rule 2 gate. It covers only this session: never relay it to a worker as approval, never press a pane Allow with it, never change a safety switch with it. When it ends (last step, the owner stops it, the plan changes), record `--decision "อนุมัติค้างจบ: <flow>"`, tell the owner, and offer once to set back a switch loosened for it.
- **Merge parallel workers one at a time;** the next rebases on the merged one and reruns its check.
- **Approvals:** say what is waiting and tell the owner to press Allow or Deny in the pane. Never approve, and never tell a worker to approve itself.
- **Done but not reported** (`⚠ เสร็จแล้ว แต่ master ยังไม่ได้รับรายงาน` in the pane): read the worker's thread Check and Next for the PR link and handle it as Done below.
- **A release** carries at most one behaviour change where practical. When it changes the rules, a skill or the brief, run the golden suite (`evals/PLAN-golden.md`) before and after, and note both scores in the release thread. It is a paid eval: ask the owner once per release with its cost, unless they gave a standing yes for it.
- **After an onscope update** that changes the worker brief (the release notes say so): run `<worker command> --rebrief all` and send each worker the line it prints, at once.
- **Restart sessions** to pick up new settings or plugins: a background worker needs nothing (each answer starts it afresh). Tell the owner to type `/reload-plugins` in their own sessions. onscope restarts no other session.
- **Restart the master itself** (the owner asks): only inside tmux. Say in one line that this turn ends and the master comes back in the same pane, then run `node ${CLAUDE_PLUGIN_ROOT}/skills/master/scripts/restart.mjs --self` as your last step (it rewrites the master settings first; tmux respawns the pane with the same id and name). Pass any printed `note:` to the owner in one line (one about the settings means a second restart is needed). When it prints `skipped`, pass on its line: the owner quits the master and types the printed line in its tab. Never write or run a restart script of your own.
- **Done:** a worker reports done with its PR link. Review it with onscope's review skill on the PR target (another author's change: report only). A docs or research PR: read it in full. A code PR: also run the repo's tests on the PR head in a clean copy outside the repo (`git archive <head>` into a temp folder), and make sure the review's real-sample check covers every assumption the code makes about outside data (files, transcripts, tool output, formats, other programs); an independent check gets the code and the question, never your conclusion. Log findings as the review skill says (`reported`, or `dismissed`); when you send findings to fix, say: "log each one you fix as `missed` at your own review's depth". Tell the owner, short: the result, the link, how many `ตัดสินเอง` lines the worker made (each says how to undo it), one coverage line (`Coverage: diff read in full; tests ran; real-data assumptions ran`) and `ดูเต็มในแท็บรายงาน`; reports within a minute of each other get one message. Then run `<worker command> --reported <name>`. The worker stays in the pane's เสร็จ lane until the owner presses ปิด worker or asks you to close it; only then run `<worker command> --end <name>`. Never end a worker on its report alone.
