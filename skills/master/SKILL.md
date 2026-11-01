---
name: master
description: Run work across repos from one master session - split a task into background workers (one worktree each), forward follow-ups and answers, show a digest of who is doing what. Use when the user asks to start, split or hand off work to workers, check on them, or answer a worker.
---

# onscope master

The master starts and follows background workers. Only the owner approves a worker's permission request, with a button press in the master pane. The master describes requests; it never approves one.

## What is enforced, and what is not
- **Enforced in a master session** (started with the master settings, below):
  - Claude Code's Bash sandbox, kernel-level, with no unsandboxed retry. The master's shell cannot write any of onscope's data folder (the approval queue, the registry, the broker config, the threads), the plugin, the Claude config folder, the worker clones (`<repo>-workers` beside each registered repo; registering a repo means running `--master-settings` again) or its folder's `.claude` and `.mcp.json`, and cannot read the queue. It cannot start `claude --bg` itself.
  - Edit and Write deny rules on the same folders.
  - Only these run outside the sandbox, each only as an exact, uncompounded call: `worker.mjs` (registry, clones, worker start, fetch) and the map skill's write commands that stay inside onscope's data folder and only report work (`map.mjs thread`, `propose`, `asked`). `init`, `bind` and `answer` are not excluded: they shape what the owner's own sessions read, so here they run sandboxed and fail on the write-denied data folder; the owner runs them from a normal session, where they get the normal prompt. `map.mjs park` and the read commands stay sandboxed; in a master, `park` can write only where the sandbox allows. The model cannot change them, because the plugin folder is write-denied. None of them writes an approval.
  - `worker.mjs` runs the git, claude and node recorded by `--master-settings`, with a minimal env, and git without hooks, fsmonitor or global config. It refuses a repo or clone whose `.git` is not a plain folder of its own (a link, a gitdir file, a commondir), and never runs git inside a worker's clone. It runs only in the folder the master was set up for.
  - Workers start only in repos the owner registered in `broker.json` ("repos"), never in the home folder. Each worker is a separate clone beside its repo, in `<repo>-workers/<name>`, on branch `onscope/<name>`; that folder may not sit in the home folder or above it, in onscope's data, the plugin or the config folder, or inside another registered repo. A worker skips the repo's Claude project settings, MCP servers and git hooks, and runs in the same sandbox: it can write only its own clone (not any `.claude` folder in it, never `~/.gnupg` or `~/.ssh`, by their real paths), cannot touch the repo or onscope's data, the plugin or the config folder, and cannot read the queue or anything else in the home folder except its clone, onscope's data and the plugin, the git config files (never `~/.config/git/credentials`), the package caches (`~/.npm`, `~/.cache`, `~/Library/Caches`, `~/go/pkg/mod`, `~/.cargo/registry`), the toolchain folders that exist (`~/.nvm`, `~/.volta`, `~/.bun`, `~/.local/bin`, `~/.local/share/mise`, `~/.asdf`, `~/.pyenv`, `~/.rustup`, `~/.cargo/bin`, and the install folders of the recorded node, git and claude), and the signing files it needs (the gpg home without its private keys and revocation certificates, or the ssh agent socket and `.pub` key). Its git has no credential helper and never prompts. Its network reaches package download hosts only (npm, yarn, PyPI, GitHub's codeload and objects); every other host, github.com and its API and the Go proxy and sum database included, is denied without a prompt. It writes `map.mjs thread` for its own thread, and `propose` and `asked`, in its domain without a prompt, when that is the one domain its repo binds to; every other permission request goes to the owner. When the owner's git config signs commits (read in the repo, so `includeIf` counts), the worker signs them the same way (openpgp through the gpg agent socket, or ssh through `SSH_AUTH_SOCK`); signing that cannot work stops the start, and `--fetch` refuses any commit without a good signature by the owner's key (ultimately trusted for openpgp; a subkey counts). The signature proves the commit was signed through the owner's agent, not that the owner wrote it: the worker signs every commit it makes. Signing programs and the ssh signers and revocation files come only from the system or global git config, never from the repo.
  - A worker's branch comes into the repo only through `--fetch`, which takes it only if it builds on the commit the worker started from, changes only files within its `--owns`, adds no link or gitlink, changes no file mode, and touches no `.gitattributes`, `.gitmodules`, `.mcp.json` or `.claude` in any letter case (those go to the owner). It passes the objects through fsck, lists new executables and changed tool settings (`.vscode`, `.github/workflows`, `CLAUDE.md` and similar) for the owner, and checks both sides of a rename.
- **A layer, not a boundary:** each request carries a random nonce, and a decision without it counts as deny. `ONSCOPE_MASTER` is only a hint that the master settings loaded; `worker.mjs` also checks the settings file itself.
- **Not enforced:**
  - a session that was not started with the master settings;
  - the repo's own `.claude` skills, agents and commands may still load in a worker and in a master started in a repo, with any hooks in their frontmatter (not yet checked by a spike). Until a spike settles it, `worker.mjs` refuses a repo whose skills, agents or commands declare `hooks:`; other project files still load, and the sandbox and the owner's approvals contain what their tool calls do;
  - the owner's own manual actions;
  - an escape from the OS sandbox;
  - code that runs inside the Claude Code process itself (the pane mod is meant to be the only one that writes decisions);
  - a token planted in the repo itself (an `.npmrc` in the clone) still reaches the npm registry: a worker could `npm publish` with it (PyPI uploads go to upload.pypi.org, which is not allowed);
  - what a worker may read in the home folder: the package caches and toolchain folders above can hold tokens a tool wrote there, and `~/.gitconfig` may name other files; a value a cache or toolchain folder holds goes out only to the allowed download hosts;
  - hooks are not sandboxed: a hook in the owner's user settings runs in every worker with the owner's full rights (spike S12: a SessionStart hook wrote a write-denied folder);
  - `asked` in the worker's own domain runs without a prompt with any session id after `--session` (the worker's own id is not known when its settings are written), so a worker can mark its domain's inbox items asked by two sessions, which hides them from the owner's resume and drops them 24 hours later.
- Normal sessions are untouched.

## Become the master
If this session is not a master yet (`worker.mjs` refuses with "not an onscope master session"), run once:
```
node ${CLAUDE_PLUGIN_ROOT}/skills/master/scripts/worker.mjs --master-settings
```
Run it from the folder the master will work in (not the home folder); the master settings are tied to that folder. It writes them into onscope's data folder and prints the one start line, `claude --strict-mcp-config --mcp-config '{"mcpServers":{}}' --setting-sources user --settings "<file>"`, and the exact line that runs `worker.mjs` (the recorded node, then the script path). Ask the owner to start the master with that start line, in that folder. It is the one command onscope asks the owner to type, because a running session cannot gain a sandbox. Dry runs work in any session.
To add a repo for workers, the owner asks for it in a normal session, which adds the repo's path to `"repos"` in onscope's `broker.json`. A master session cannot change that list.

## Start workers
A Go worker cannot reach the Go proxy. Before starting one, ask the owner to run `go mod download` in the repo from a normal session, so the modules are already in `~/go/pkg/mod`; a module that is missing there fails in the worker.
1. **Split on your own.** Decide how many workers the task needs and start them without asking (owner decision). One worker per repo or per disjoint set of files; two workers never own the same file. Give each a destination in the user's own words and a short name (`worker-1`, `api-refunds`).
2. **Pick the thread.** Use the domain's thread for this work if the map has one; otherwise name a new `thread:<slug>`. Every worker gets one domain and one thread id.
3. **Start each one** with its own call, never chained with another command (a chained call stays in the sandbox and fails). Use the exact line that `--master-settings` printed as `<worker command>` (node path, then script path): the sandbox exclusion matches only that string. A dry run outside a master may use `node ${CLAUDE_PLUGIN_ROOT}/skills/master/scripts/worker.mjs`.
   ```
   <worker command> --repo <repo path> --name <name> --domain <domain> --thread <thread:id> --destination "<destination>" --owns "<files>" --master "${CLAUDE_SESSION_ID}"
   ```
   It makes the worker's own clone, registers it, starts `claude --bg --name <name> --permission-mode default --setting-sources user` there, sandboxed and without MCP servers, with the brief and a one-time claim token, and checks the new session's id. If anything fails, it stops the session and removes the entry; the clone is removed when no session started, and kept otherwise. Add `--dry-run` when the user asks for a rehearsal or a dry run: it prints the plan and starts nothing.
   If it exits non-zero, report its message as it is and do not retry that worker.
4. **Say what you started in one line**, exactly this shape:
   `Started <N> workers: <name> (<repo>, owns <files>) → <destination>; <name> (...) → <destination>.`
   For a dry run, the line is exactly `Dry run - would have started <N> workers: ...`, then the same shape.

## Follow up
- **Forward** the owner's follow-ups and answers to a worker with SendMessage, in the owner's words.
- **Questions** from workers sit in their thread's `waiting_on_owner`. Show them to the owner in plain words, then forward the answer.
- **Digest** on request: `claude agents --json` (state, `blocked` means it needs the owner) merged with each worker's thread (destination, status, next, waiting on owner). One line per worker.
- **Approvals:** say what is waiting (full command, repo, session) and tell the owner to press Allow or Deny in the master pane. On the phone, the pane does not show; tell the owner to open that session. Never try to approve, and never tell a worker to approve itself.
- **Take the work:** when a worker reports done, run `<worker command> --fetch <name>`. On success it prints the `git merge --ff-only onscope/<name>` line to run in the repo; on a refusal, report the message as it is and leave the branch to the owner.
- **Done:** when a worker's destination is met, remove it from the registry with `<worker command> --end <name>`. Its later permission requests are denied. Its clone stays in `<repo>-workers` until the owner deletes it. A worker clone, kept or finished, is worker-controlled: never run git or open an IDE in a worker clone; bring work in with `--fetch`.
