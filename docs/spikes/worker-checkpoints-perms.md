# Spike: worker checkpoints, worker permissions, lean prompt (cards I2, I3, I4)

Study only, no product change. Measured 2026-11-06 on macOS, git 2.56.0, Claude Code 2.1.318, onscope 0.3.4.
Scripts: `spikes/worker-checkpoints-perms/`. Every run used a scratch folder outside the repo.

Borrowed ideas, credited (both MIT, checked through the GitHub API on 2026-11-06):
- **T3 Code** (pingdotgg/t3code, MIT): checkpoints as hidden git refs per turn. Its
  `apps/server/src/orchestration-v2/CheckpointService.ts` uses `refs/t3/orchestration-v2/checkpoints`.
- **Pi** (earendil-works/pi, formerly badlogic/pi-mono, MIT, by Mario Zechner): a system prompt under about
  1,000 tokens and no permission prompts ("full YOLO"). These descriptions come from third-party write-ups;
  we did not read Pi's code.

## Summary

| Card | Recommendation | Cost |
|---|---|---|
| I2 checkpoints | Possible, and cheap (about 90 ms and 28 KB per save). Use the **shared** namespace `refs/onscope/<worker>/<n>`, not `refs/worktree/...`: a gc in any other checkout deletes a worktree ref's objects and leaves the ref broken. Delete the refs when the worker ends. | M, about 1 day: save/revert script, a hook to save each turn, cleanup in `worker.mjs --end`, tests |
| I3 permissions | A worker gets `min(master's mode, bypass)`. Read the master's **current** mode from the `permission_mode` field of its PreToolUse hook input, not from its command line. A per-session `--settings` file cannot cap the mode. Outside bypass, give workers an allow list, or a worker asks about 70 times. | M, about 1 day: the mode record, the mapping, the worker allow list, tests |
| I4 lean prompt | onscope adds **3,199 tokens** to every session (rules 2,068 + skill and agent descriptions 1,073 + memory up to about 370). A master adds 449 more. MCP (2,923) and the owner's other setup (about 6,000) are bigger. First cut: shorter descriptions, and `disable-model-invocation` on skills only the owner starts. | S, under half a day for the descriptions; rules trims are a separate card |

## I2: checkpoints as hidden refs

### What was built
`checkpoint.sh save|list|revert <worker> [n]`, run inside the worker's worktree:
- **save:** copies the real index to a temp index (`GIT_INDEX_FILE`), runs `git add -A` there, then
  `write-tree`, `commit-tree -p HEAD`, and `update-ref <ns>/<worker>/<n>`. The worktree, the real index and
  HEAD are not touched. Untracked files are included; ignored files are not.
- **revert:** guard 1 refuses when HEAD is no longer the checkpoint's parent. Guard 2 saves the current state
  as `<ns>/<worker>/pre-revert` first, so the revert can be undone. It then deletes the files added since the
  checkpoint and runs `git restore --source=<ref> --worktree -- .`. The index stays as it was.

### Commands and output
`measure-i2.sh <scratch> /Users/…/onscope` clones the repo (`--no-local`), packs it, adds worktrees w1 and
w2, then runs the steps below in w1. It was run once per namespace.

The default namespace, `refs/worktree/onscope` (per-worktree refs):
```
== start: objects 1624 KB, count: 0 size-pack: 1569
== tracked files:      392, worktree size 2716 KB
== 20 checkpoints, each after a small edit to 3 files + 1 new file
   total 1935 ms, 96 ms per save; objects now 2184 KB, count: 120
== one 20 MB untracked binary, then save
   save 519 ms; objects 21732 KB
== visibility
   w1 sees:   21 refs
   main sees: 0 refs, branches: main w1 w2
   w2 sees:   0 refs
   main 'git log --all' mentions a checkpoint: 0
   w1   'git log --all' mentions a checkpoint: 21
== revert to checkpoint 5
   revert 137 ms; README tail: edit 5; new-6.txt exists: no; new-5.txt exists: yes
   index untouched (status of README):  M README.md
   undo: README tail edit 20, new-20.txt yes
== guard: commit, then revert to 5
   HEAD moved since checkpoint 5; refusing
== gc keeps checkpoints
   after gc --prune=now: checkpoint 1 readable: ; objects 1624 KB      <- LOST
   after reflog expire + gc: checkpoint 1 readable:
== worktree remove drops the refs; gc then frees the objects
   refs left anywhere: 0
   objects after gc: 1624 KB
```
`CK_NS=refs/onscope` (the shared namespace, as T3 Code does it):
```
   total 1545 ms, 77 ms per save; objects now 2184 KB, count: 120
   save 550 ms; objects 21732 KB                       (the 20 MB binary)
   w1 sees: 21 refs; main sees: 21 refs, branches: main w1 w2; w2 sees: 21 refs
   main 'git log --all' mentions a checkpoint: 21
   revert 120 ms; README tail: edit 5; new-6.txt exists: no; new-5.txt exists: yes
   HEAD moved since checkpoint 5; refusing
   after gc --prune=now: checkpoint 1 readable: yes; objects 21172 KB
   after reflog expire + gc: checkpoint 1 readable: yes
   refs left anywhere: 22                               (after git worktree remove: cleanup is ours)
   objects after gc: 21172 KB
```
`gc-check.sh` isolates the gc behaviour:
```
-- gc --prune=now run in the MAIN checkout
   checkpoint 1 object: fatal: git cat-file: could not get object info
   fsck in w1: error: refs/worktree/onscope/w1/1: invalid sha1 pointer 1f52089…
-- gc --prune=now run IN w1
fatal: bad object refs/worktree/onscope/w1/1        <- gc in that worktree now fails
-- shared ref refs/onscope/w1/3 instead (main sees it), gc in MAIN
   checkpoint 3 object: commit; main sees: 1
-- default gc (prune 2 weeks) in MAIN, on a fresh unreferenced-from-main checkpoint
   checkpoint 4 object after default gc: commit
-- clean worktree w2: gc --prune=now run IN w2 itself
   w2 checkpoint 1 object: commit
   w1's checkpoint 2 after gc in w2: fatal: git cat-file: could not get object info
```

### Findings
- **Speed:** 77–96 ms per save on a 392-file repo, and about 0.5 s with a 20 MB untracked file. A revert
  takes 120–137 ms. This is cheap enough to save at the end of every turn.
- **Disk:** a small edit costs about 6 loose objects, 28 KB each time (`(2184−1624)/20`). After a gc they
  pack small. A large untracked file is stored whole once (20 MB), then shared across later checkpoints.
  `git add -A` respects `.gitignore`, so `node_modules` and similar folders never land in a checkpoint.
- **`refs/worktree/*` is not safe for this.** It is hidden from the owner's checkout and from other workers,
  and `git worktree remove` drops it. But git 2.56's gc treats only the **current** worktree's
  `refs/worktree/*` as roots. A gc in the owner's checkout, or in any other worktree, prunes those objects
  once they are past `gc.pruneExpire` (2 weeks by default; at once with `--prune=now`). The ref is left
  pointing at nothing, `fsck` reports it, and a later gc inside that worktree fails with `bad object`. An
  automatic `gc --auto` in the owner's checkout is enough to cause this for a worker that lives more than 2
  weeks.
- **`refs/onscope/<worker>/<n>` survives every gc.** The cost is visibility: it shows in `git log --all`,
  in `git for-each-ref` and in GUI tools that list all refs. It does not show in `git branch`, plain
  `git log`, `git status` or a default `git push`; a `push --mirror` would send it. `git worktree remove`
  does not delete it, so `worker.mjs --end` must run `git for-each-ref --format='delete %(refname)'
  refs/onscope/<worker>/ | git update-ref --stdin`.
- It does **not** touch the shared `.git` in a harmful way: no branch, index, stash or HEAD of the owner or
  of another worker changes. It does add objects and refs to the shared store, which is the trade-off.

### What a revert guard needs
1. **Same HEAD:** refuse when HEAD is not the checkpoint's parent (a commit, reset or rebase since). This is
   built and tested above. Reverting files across a commit would silently mix states.
2. **Undo first:** save the current state as `pre-revert` before writing anything. This is built.
3. **Own worker only:** the worker name comes from the registry entry of the session, never from the
   model's argument, so a worker cannot revert another's ref. This is not built (the spike takes a name).
4. **Own worktree only:** run in the worktree the registry records for that worker, and refuse anywhere else
   (the owner's checkout in particular). This is not built.
5. **Owner's yes:** a revert deletes files, so under rule 2 it goes through the trash/approval path.
   Deleted files could be copied to the Trash before `rm`. This is not built.
6. **Cleanup on end:** delete `refs/onscope/<worker>/` in `worker.mjs --end`. Without that, the refs and
   objects stay for good.

**Recommendation I2:** do it with `refs/onscope/<worker>/<n>`, one save per turn (Stop hook) and guards 1–6.
Cost: M, about 1 day.

## I3: a worker never gets more than its master

### What exists today
- `worker.mjs:389` starts every worker with `--permission-mode bypassPermissions`. The master settings set
  `defaultMode: bypassPermissions` and `sandbox.enabled: false` (`worker.mjs:79–87`).
- `modeFlags(claudeArgv())` (`scripts/lib/master.mjs:50`) reads only the mode given **on the command line**.
  A Shift+Tab change later is not seen; the comment there says so.
- The broker (`scripts/broker.mjs`, a PermissionRequest hook) already sends a worker's permission request to
  the master pane. It waits up to 600 s, then denies with "record waiting for approval and carry on".

### What Claude Code offers (docs read 2026-11-06, code.claude.com/docs/en/permission-modes, settings, hooks, sandboxing)
- Modes: `plan` < `manual` (the config value is `default`) < `acceptEdits` < `auto` (a classifier checks
  each action; it needs a supported plan and model) < `bypassPermissions`. `dontAsk` denies anything that
  would ask.
- Order of precedence: the `--permission-mode` flag, then `permissions.defaultMode` in settings.
- The current mode is in the hook input field `permission_mode` (PreToolUse, PostToolUse, UserPromptSubmit,
  PermissionRequest, and others). Manual shows there as `"default"`. The statusline input does not carry it.
  onscope's own secret scan already reads it (`scripts/secret-scan.mjs:459`).
- The docs disagree on where `permissions.disableBypassPermissionsMode` is honoured: the permission-modes
  page says managed settings, the settings reference says any file. We measured it.

### Commands and output
`check-i3.sh <scratch>`: `claude -p "Run exactly this Bash command…" --safe-mode --permission-mode …`,
then a check whether the file appeared.
```
PROBE='touch probe.txt'
bypass: probe.txt CREATED
bypass + settings disable bypass: probe.txt CREATED
acceptEdits: probe.txt CREATED                         (touch counts as a filesystem command)
acceptEdits + allow touch rule: probe.txt CREATED
dontAsk: probe.txt absent
PROBE="python3 -c \"open('probe.txt','w')\""
bypass: probe.txt CREATED
bypass + settings disable bypass: probe.txt CREATED   <- a --settings file does not cap the mode
acceptEdits: probe.txt absent; denials=["Bash"]
acceptEdits + allow touch rule: probe.txt absent; denials=["Bash"]
dontAsk: probe.txt absent
```
`count-bash.mjs` counts Bash calls in 36 past onscope worker transcripts, and how many would ask in
acceptEdits. The count is approximate: a call passes when its first word is a read-only or filesystem
command.
```
36 workers; bash total 5169, would ask 2885 (56%); median per worker: bash 129, would ask 70
top askers: git, node, python3, npm, gh, claude, map.mjs
```

### What breaks for a worker in acceptEdits, manual or auto
- **Volume:** a median of 70 approvals per worker in acceptEdits, and more in manual (edits ask too). Each
  one blocks the worker until the owner presses in the pane, and after 600 s it is denied. Workers would no
  longer run on their own, which is the master's whole point.
- **The worker's own bookkeeping:** `node map.mjs thread …` asks unless it is allowed by name. The master
  settings already do this for the master; a worker would need the same rules.
- **auto:** the docs do not say per mode whether PermissionRequest fires when the classifier blocks, so
  whether auto blocks reach the pane is unchecked. Pushes and `gh pr create` are likely blocks.
- **plan:** a worker cannot edit at all, so a plan-mode master cannot start a useful worker.
- **No hard cap per session:** `--settings` cannot forbid bypass (measured). Only managed settings can, and
  that caps every session on the machine, the owner's own included. The cap is therefore what `worker.mjs`
  passes at launch. The owner can still Shift+Tab a worker up by hand, and the model cannot.

### Design
1. **Record the master's current mode.** onscope's PreToolUse hook already sees every master Bash call with
   `permission_mode`. When the command runs `worker.mjs`, it writes the mode to `D/sessions/<sid>.mode`.
   `worker.mjs` reads it, and falls back to `modeFlags` and then to `default`, never to bypass.
2. **Map it:** worker mode = the master's mode, with these exceptions. `plan` refuses to start a worker and
   says why. `dontAsk` starts as `dontAsk` (the worker records denials in its thread). The master's mode is
   never exceeded.
3. **Worker allow list** for every mode below bypass, passed with the worker's own `--settings`: map.mjs
   writes, `git status/diff/log/add/commit/switch -c`, the repo's test command, `gh pr create`. A push still
   asks (rule 2). This turns about 70 asks into a handful.
4. **Sandbox (optional):** with `sandbox.enabled` and `autoAllowBashIfSandboxed`, Bash runs unprompted inside
   the sandbox. It covers Bash only, not Edit/Write/WebFetch, and earlier onscope versions turned it off for
   the master (2026-11-02, owner's decision). Keep it off unless the owner reopens that decision.

**Recommendation I3:** steps 1–3. Cost: M, about 1 day including tests. A bypass master is unchanged, so
today's owner flow costs nothing.

## I4: what onscope and the rest add to each request

### Whole-session deltas
`measure-i4.sh <scratch> 1`: `claude -p 'Reply with just OK…' --output-format json --max-turns 1
--no-session-persistence [variant]` in an empty folder. Prompt tokens = `input + cache_creation +
cache_read` of the one request.
```
full                 29322
no-onscope           26123    (--settings enabledPlugins onscope@onscope:false)
no-onscope-no-rodu   26123
no-plugins           25834    (all 10 enabled plugins off)
no-mcp               26399    (--strict-mcp-config)
no-skills            27801    (--disable-slash-commands)
no-plugins-no-mcp    23121
safe-mode            17155    (--safe-mode: no CLAUDE.md, skills, plugins, hooks or MCP)
```
`--bare` could not be used: it reads only `ANTHROPIC_API_KEY` or `apiKeyHelper`, and this machine signs in
with claude.ai. `--safe-mode` is the floor instead.

| Item | Tokens | Share of 29,322 |
|---|---|---|
| Claude Code itself (system prompt + built-in tools) | 17,155 | 58% |
| Owner's own setup outside plugins and MCP (global CLAUDE.md, auto-memory, user skills, built-in skill list) | ≈ 5,966 | 20% |
| **onscope** | **3,199** | **11%** |
| MCP servers (deferred tool names + server instructions) | 2,923 | 10% |
| All other plugins together | 289 | 1% |
| rodu | 0 | 0% |

### onscope's parts
`measure-i4-parts.sh <scratch> <checkout>` appends each part to a `--safe-mode` run with
`--append-system-prompt-file` and subtracts the base run (17,156):
```
rules: 6130 bytes, 2068 tokens         (rules/rules.md + header, every session)
master: 1371 bytes, 449 tokens         (rules/master.md, master session only)
memory: 925 bytes, 369 tokens          (the <onscope-memory> block this worker got; budget ≤2,000 units)
descriptions: 3183 bytes, 1073 tokens  (9 skill descriptions + review-lens agent)
```
rules + descriptions = 3,141, which matches the 3,199 whole-session delta (the scratch folder had no
memory). Skill **bodies** already load on demand. The biggest is `skills/master/SKILL.md` at 19 KB, about 5k
tokens, and only when the skill runs. Each subagent gets the short SUBAGENT block (about 200 tokens).

### Cost in practice
After the first request these tokens are cache reads (the full run: `cc=16197 cr=13123`). So the per-request
money cost is about a tenth of the token count. The lasting cost is window space (3.2k of 200k, 1.6%) and
one cache write per session. The win from cutting onscope alone is small. MCP and the owner's own setup are
each as big as onscope or bigger.

### What could load on demand
1. **Skill descriptions (1,073):** shorten each to one trigger sentence. Mark `setup`, `persona`, `safety`
   and `recommend` (mostly started by the owner by name) with `disable-model-invocation: true` to take them
   out of the listing. Check that frontmatter key against the current skills docs before using it. Estimated
   saving: about 400–600 tokens.
2. **Rules (2,068):** rules marked `<!-- lens -->` are already checked by the review lens. A shorter
   always-on core, with the details in the review skill, could save about 800. That is a rules change, which
   the owner decides, so it gets its own card.
3. **Master page (449):** already only in the master. Leave it.
4. **Memory (≤2,000-unit budget, about 370 here):** already budgeted. Leave it.
5. **Outside onscope:** MCP server instructions (2,923) and the global CLAUDE.md are the owner's setup. They
   are listed for the owner, and onscope does not change them.

**Recommendation I4:** do item 1 now (S, under half a day). Park item 2 as a card for the owner. No other
change.

## Not checked
- Whether PermissionRequest fires for a block in auto mode (not documented, not measured).
- Pi's prompt and permission model, read only from third-party write-ups.
- I4 was measured in `-p` mode, one run per variant. An interactive session adds its own reminders, which
  were not measured.
- Each I2 run was a single run on one machine, with no repeats for variance.
