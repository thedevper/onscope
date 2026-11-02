---
name: master
description: Run work across repos from one master session - hand work to worker sessions in each repo's folder, pass the owner's answers, show who does what. Use when the user asks to start, split or hand off work, check on or answer workers, and in a master session for any change to a registered repo.
---

# onscope master

In a master session (started with the master settings) the SessionStart hook adds `rules/master.md` and the repos registered for workers: there, every change to a mapped or registered repo goes to a worker, whatever its size; anything else the master does itself or offers to register.

**A worker is an ordinary Claude Code session in the repo's own folder** (owner's model, 2026-11-02): the folder a map domain binds or `broker.json` registers. The master gives it the work; the worker's questions come back to the master pane, and the owner's pressed answer goes straight to the worker, which carries on. Workers run like the owner's own sessions (bypassPermissions, no sandbox), commit on `onscope/<name>`, push the branch and open a PR themselves; a push still follows the owner's switch.

## What is enforced, and what is not
- **Enforced:** `worker.mjs` starts workers only from a master session (its settings file must be exactly what onscope generates, its cwd the recorded one), only in a folder a map domain binds or `broker.json` registers, never in the home folder; names are unique; the master, a busy session and an existing worker are never taken as a worker.
- **Approvals:** a worker's permission request (only rules that still ask in bypass, such as a push) goes to the master pane; only the owner's press there decides. Each request carries a random nonce, and a decision without it counts as deny. The master never approves one.
- **Not enforced:** what a worker does in its folder is what any of the owner's bypass sessions could do. It shares the folder with the owner's own uncommitted work; the brief tells it never to stash, reset or `add -A` over it, which is a rule it follows, not a wall.

## Become the master
If this session is not a master yet (`worker.mjs` refuses with "not an onscope master session"), run once, from the folder the master will work in (not the home folder):
```
node ${CLAUDE_PLUGIN_ROOT}/skills/master/scripts/worker.mjs --master-settings --open
```
It writes the master settings and starts the master for the owner in a new cmux workspace (else a Terminal window). Tell the owner in one line where it opened; this session stays a normal one. Only when it says it could not open one, show the printed start line and ask the owner to run it in that folder.
To add a repo for workers, bind it to a map domain (map skill), or add its real path to `"repos"` in onscope's `broker.json`.

## Start workers
1. **Split on your own** (owner decision). One worker per repo or per disjoint set of files; two workers never own the same file. Give each a destination in the owner's words and a short name (`api-refunds`).
2. **Pick the thread.** The domain's thread for this work if the map has one; otherwise a new one. Every worker gets one domain and one thread.
3. **Start each one** with its own call, using the exact `<worker command>` that `--master-settings` printed (node path, then script path):
   ```
   <worker command> --repo <repo folder> --name <name> --domain <domain> --thread <thread> --destination "<destination>" --type <feat|fix|hotfix|release|chore> --owns "<files>" --master "${CLAUDE_SESSION_ID}"
   ```
   - `--type` is the kind of work (onscope git skill): `feat` (default), `fix`, `hotfix`, `release` or `chore`. The branch is `<type>/<name>`, so the name is a short kebab about the work (`refund-api`), not about the worker.
   - It writes the brief to `D/briefs/<name>.md` and registers the worker.
   - If an idle session is already open in that folder, it becomes the worker: the output names it, and you send it the line the output gives with SendMessage, at once.
   - Otherwise it opens a new session there in a new cmux workspace named `<name>`, which reads its brief and starts on its own. A repo that already has a worker gets the new one in its own git worktree (`claude --worktree`).
   - `--dry-run` prints the plan and starts nothing. On a non-zero exit, report the message as it is and do not retry that worker. If it says the folder is not trusted yet, ask the owner to accept the trust dialog in that workspace once, then start again.
4. **Say what you started in one line:**
   `Started <N> workers: <name> (<repo>, owns <files>) → <destination>; ...`
   For a dry run: `Dry run - would have started <N> workers: ...`.

## Follow up
- **Forward** the owner's follow-ups to a worker with SendMessage, in the owner's words.
- **Questions** sit in the worker's thread `waiting_on_owner`, every open one, and show in the pane with their choices; a press types the choice in the worker's own session and sends it there (a message from the master is a peer's, and a worker rightly will not take it as the owner's answer). When the owner answers you in words instead, tell them to press the choice in the pane, or to type `@<worker> <answer>` in the master (the pane sends it into the worker's session). ไม่ทำ closes a question for good; เก็บไว้ทีหลัง parks it as a backlog card. A finished worker gets ปิด worker in the pane's ว่าง box (it also closes the worker's cmux tab).
- **Digest** on request: `claude agents --json` (state) merged with each worker's thread (destination, status, next, waiting on owner). One line per worker.
- **Liveness:** never report a worker as running without a fresh check of its state and its last change, read now.
- **Stalled** (the pane marks the row `⚠ ค้าง N นาที`): send one nudge with SendMessage, "you have stopped; report or continue". If it is marked again, tell the owner; do not nudge again.
- **Approvals:** say what is waiting and tell the owner to press Allow or Deny in the pane. Never approve, and never tell a worker to approve itself.
- **Done:** a worker reports done with its PR link. Run onscope's review skill on the PR's diff, tell the owner the result and the link, then `<worker command> --end <name>`. The session stays open as the owner's own.
