---
name: master
description: Run work across repos from one master session - split a task into background workers (one worktree each), forward follow-ups and answers, show a digest of who is doing what. Use when the user asks to start, split or hand off work to workers, check on them, or answer a worker.
---

# onscope master

The master starts and follows background workers. Only the owner approves a worker's permission request, with a button press in the master pane. The master describes requests; it never approves one.

## What is enforced, and what is not
- **Enforced in a master session** (started with the master settings, below):
  - Claude Code's Bash sandbox, kernel-level, with no unsandboxed retry. The master's shell cannot write any of onscope's data folder (the approval queue, the registry, the broker config, the threads), the plugin or the Claude config folder, and cannot read the queue. It cannot start `claude --bg` itself.
  - Edit and Write deny rules on the same folders.
  - Two scripts run outside the sandbox, each only as an exact, uncompounded call: `worker.mjs` (registry, worktrees, worker start) and the map skill's `map.mjs` (threads and facts; it comes with the map skill; while that skill is not installed yet, the exclusion names a missing file and thread writes are not available). The model cannot change either, because the plugin folder is write-denied. Neither writes an approval.
  - `worker.mjs` runs the git and claude recorded by `--master-settings`, with a minimal env, and git without hooks, fsmonitor or global config.
  - Workers start only in repos the owner registered in `broker.json` ("repos"), never in the home folder, in a real `<repo>-wt` folder beside the repo (not a link). They skip the repo's Claude project settings, MCP servers and git hooks, and run in the same sandbox: they cannot write onscope's data, the plugin or the config folder, cannot read the queue, and every permission request goes to the owner.
- **A layer, not a boundary:** each request carries a random nonce, and a decision without it counts as deny. `ONSCOPE_MASTER` is only a hint that the master settings loaded; `worker.mjs` also checks the settings file itself.
- **Not enforced:**
  - a session that was not started with the master settings;
  - the repo's own `.claude` skills, agents and commands, which still load in a worker (the sandbox and the owner's approvals contain what they do);
  - a worker can move any branch of its repo, not only its own (its repo's `.git` is writable);
  - the owner's own manual actions;
  - an escape from the OS sandbox;
  - code that runs inside the Claude Code process itself (the pane mod is meant to be the only one that writes decisions).
- Normal sessions are untouched.

## Become the master
If this session is not a master yet (`worker.mjs` refuses with "not an onscope master session"), run once:
```
node ${CLAUDE_PLUGIN_ROOT}/skills/master/scripts/worker.mjs --master-settings
```
It writes the master settings into onscope's data folder and prints the one start line, `claude --setting-sources user --settings "<file>"`, and the exact path of `worker.mjs`. Ask the owner to start the master with that line, from a project folder (not the home folder). It is the one command onscope asks the owner to type, because a running session cannot gain a sandbox. Dry runs work in any session.
To add a repo for workers, the owner asks for it in a normal session, which adds the repo's path to `"repos"` in onscope's `broker.json`. A master session cannot change that list.

## Start workers
1. **Split on your own.** Decide how many workers the task needs and start them without asking (owner decision). One worker per repo or per disjoint set of files; two workers never own the same file. Give each a destination in the user's own words and a short name (`worker-1`, `api-refunds`).
2. **Pick the thread.** Use the domain's thread for this work if the map has one; otherwise name a new `thread:<slug>`. Every worker gets one domain and one thread id.
3. **Start each one** with its own call, never chained with another command (a chained call stays in the sandbox and fails). Use the exact path of `worker.mjs` that `--master-settings` printed: the sandbox exclusion matches only that string. A dry run outside a master may use `${CLAUDE_PLUGIN_ROOT}/skills/master/scripts/worker.mjs`.
   ```
   node <worker.mjs path> --repo <repo path> --name <name> --domain <domain> --thread <thread:id> --destination "<destination>" --owns "<files>" --master "${CLAUDE_SESSION_ID}"
   ```
   It makes the worker's own worktree beside the repo, registers it, starts `claude --bg --name <name> --permission-mode default --setting-sources user` there, sandboxed and without MCP servers, with the brief and a one-time claim token, and checks the new session's id. If anything fails, it stops the session and removes the entry and the worktree. Add `--dry-run` when the user asks for a rehearsal or a dry run: it prints the plan and starts nothing.
   If it exits non-zero, report its message as it is and do not retry that worker.
4. **Say what you started in one line**, exactly this shape:
   `Started <N> workers: <name> (<repo>, owns <files>) → <destination>; <name> (...) → <destination>.`
   For a dry run, the line is exactly `Dry run - would have started <N> workers: ...`, then the same shape.

## Follow up
- **Forward** the owner's follow-ups and answers to a worker with SendMessage, in the owner's words.
- **Questions** from workers sit in their thread's `waiting_on_owner`. Show them to the owner in plain words, then forward the answer.
- **Digest** on request: `claude agents --json` (state, `blocked` means it needs the owner) merged with each worker's thread (destination, status, next, waiting on owner). One line per worker.
- **Approvals:** say what is waiting (full command, repo, session) and tell the owner to press Allow or Deny in the master pane. On the phone, the pane does not show; tell the owner to open that session. Never try to approve, and never tell a worker to approve itself.
- **Done:** when a worker's destination is met, remove it from the registry with `node <worker.mjs path> --end <name>`. Its later permission requests are denied.
