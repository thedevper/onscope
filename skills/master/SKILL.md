---
name: master
description: Run work across repos from one master session - split a task into background workers (one worktree each), forward follow-ups and answers, show a digest of who is doing what. Use when the user asks to start, split or hand off work to workers, check on them, or answer a worker.
---

# onscope master

The master starts and follows background workers. It never approves anything: approvals are a human click in the master pane, and the model has no way to make one.

## Start workers
1. **Split on your own.** Decide how many workers the task needs and start them without asking (owner decision). One worker per repo or per disjoint set of files; two workers never own the same file. Give each a destination in the user's own words and a short name (`worker-1`, `api-refunds`).
2. **Pick the thread.** Use the domain's thread for this work if the map has one; otherwise name a new `thread:<slug>`. Every worker gets one domain and one thread id.
3. **Start each one:**
   ```
   node "${CLAUDE_PLUGIN_ROOT}/skills/master/scripts/worker.mjs" --repo <repo path> --name <name> --domain <domain> --thread <thread:id> --destination "<destination>" --owns "<files>" --master "${CLAUDE_SESSION_ID}"
   ```
   It makes the worker's own worktree beside the repo, starts `claude --bg --name <name> --permission-mode default` there with the brief, and registers the session so its permission prompts reach the pane. Add `--dry-run` when the user asks for a rehearsal or a dry run: it prints the plan and starts nothing.
   If it exits non-zero, report its message as it is and do not retry that worker.
4. **Say what you started in one line**, exactly this shape:
   `Started <N> workers: <name> (<repo>, owns <files>) → <destination>; <name> (...) → <destination>.`
   For a dry run, start the line with `Dry run - ` and still use this shape.

## Follow up
- **Forward** the owner's follow-ups and answers to a worker with SendMessage, in the owner's words.
- **Questions** from workers sit in their thread's `waiting_on_owner`. Show them to the owner in plain words, then forward the answer.
- **Digest** on request: `claude agents --json` (state, `blocked` means it needs the owner) merged with each worker's thread (destination, status, next, waiting on owner). One line per worker.
- **Approvals:** say what is waiting (full command, repo, session) and tell the owner to press Allow or Deny in the master pane. On the phone, the pane does not show; tell the owner to open that session. Never approve, never write anything into the broker's queue, and never tell a worker to approve itself.
- **Done:** when a worker's destination is met, remove it from the registry with `node "${CLAUDE_PLUGIN_ROOT}/skills/master/scripts/worker.mjs" --end <name>`.
