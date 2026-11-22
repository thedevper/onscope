# onscope 0.4.9 release notes

**A restart any session can run itself, a log of each skill run, an optional invest plugin, a po-pm that works out
product and business direction first, scans that stop fewer harmless commands and fail closed when they crash, one
press that carries a worker's real push, and an `--end` that takes a squash-merged worktree and its `tmp/`.**
Plans without `/restart` now get `/reload-plugins` and a restart Claude runs in tmux or cmux. An async hook logs
each Skill run with its correction and error signals. The egress scan now blocks when it errors, like the secret
scan. Both scans skip a fake fixture, an `sk-` slug and a command that cannot commit, push or send. The new invest
plugin is optional and onscope core never reads it.

onscope's own behaviour changes in these places:
- the rules and the session start (`rules/rules.md` rule 1, `scripts/session-start.mjs`: #508) and the master pane
  toast (`mods/master-pane.tsx`: #508, #515);
- a new restart skill and script (`skills/restart/SKILL.md`, `skills/master/scripts/restart.mjs`: #515);
- the hooks (`hooks/hooks.json`): a new async PostToolUse hook on the Skill tool (`scripts/skill-usage.mjs`,
  `scripts/lib/skill-usage.mjs`: #517); the egress scan's entry gets an sh wrapper and `onFailure: block` (#526);
  both scans' wrappers start node only for a command that could commit, push or send (#536), and scan the whole input when they cannot read the command (#543);
- the secret and egress scans (`scripts/secret-scan.mjs`, `scripts/egress-scan.mjs`, `scripts/lib/redact.mjs`:
  #536);
- the broker (`scripts/broker.mjs`: #535), the master's worker command and worktrees
  (`skills/master/scripts/worker.mjs`, `skills/master/scripts/lib/worktrees.mjs`: #514, #535), the master skill
  (`skills/master/SKILL.md`: #514, #535) and the formats doc (`docs/formats.md`: #517);
- the review skill reads the skill-usage log when it self-tunes (`skills/review/SKILL.md`: #517);
- the budget check (`scripts/budget-check.mjs`: #517, B4 12 → 13 entries, blocking stays 3);
- qa-web (`plugins/qa-web/templates/qa-web-ui.spec.mjs`, `plugins/qa-web/scripts/qa.mjs`: #509), po-pm
  (`plugins/po-pm/**`: #532) and the new invest plugin (`plugins/invest/**`: #530, #533). Each PR adds tests of its
  own.

**The worker brief changed only for po-pm workers:** `skills/master/brief.md` is the same as in 0.4.8 and
`worker.mjs` writes no new brief text, but #532 added a Direction review question to `plugins/po-pm/onscope-role.json`
and changed `plugins/po-pm/onscope-role.md`, which `roleBrief()` writes into a `--role po-pm` worker's brief. So
run `--rebrief` for each running po-pm worker; every other worker needs none. What changes for a worker comes from outside its brief: the
broker now passes more push shapes on one press (#535), and the scans stop fewer commands (#536). One hook was added
(the skill-usage PostToolUse hook, #517); none was removed. The qa-web UI spec goes to version 5 (#509), so a run on a
project on spec 4 stops and says to run `qa.mjs init --refresh`.

Plugin versions: onscope 0.4.9, qa-web 0.4.4, po-pm 0.1.1, invest 0.1.0 (new). dev-app (0.1.1), dev-backend (0.1.3),
dev-web (0.1.3), dev-ops (0.1.3), qa-backend (0.1.0), qa-app (0.1.0) and ux-ui (0.1.0) keep their versions.

PRs in this release: #508, #509, #514, #515, #517, #526, #530, #532, #533, #535, #536, #543.

## What you will notice

### Restart and reload on every plan (#508, #515)
- **The update notice says `/reload-plugins`,** which loads an installed or updated plugin on every plan, where
  `/restart` needs a Pro, Max or Ultra plan. On a load error it says to ask Claude to restart; in the master it says
  to ask Claude to restart the master, since `/exit` and a plain `claude --continue` drop its settings and name
  (#508, closes #507).
- **Any session restarts itself in tmux or cmux:** `restart.mjs --session [--dry-run]` respawns this session's tmux
  pane, or types the resume line into its cmux surface, on the same folder and conversation, with its name, model,
  permission mode and settings. When it cannot, it refuses and gives the one line to type. A new restart skill says
  when to run it. The update notice and the master pane's toast say "restart" where they said `/restart` (#515,
  closes #511).

### Skill-usage log (#517)
- **One line per Skill run** goes to `<onscope data>/skill-usage.jsonl` (mode 0600): time, session, skill, plugin
  version, repo folder name, tool use id and transcript path. `node scripts/skill-usage.mjs summary --since <date>`
  prints runs, correction and tool-error rates, and versions per skill. A correction is a typed prompt among the next
  two that reads as one. A tool error is an `is_error` result before the run ends. The review skill reads the log as
  evidence when it self-tunes; no skill text changes from it (#517, closes #516).

### Scans (#526, #536, #543)
- **The egress scan fails closed:** since Claude Code 2.1.329 an erroring PreToolUse hook no longer refuses a Code
  Mode script's tool call; only `onFailure: block` does. The egress entry now runs through an sh wrapper with it,
  like the secret scan. With no node, it asks only for a command that names `gh`, `curl`, `wget`, `read`,
  `mapfile`, `printf`, a `\u` escape or a shell expansion (`$(`, a backtick, `<(`, `>(`); in bypassPermissions it
  warns instead of asking (#526, closes #519; the list and the warning from #536).
- **Fewer false stops:** the secret scan passes a hand-typed fake fixture value and a lower-case kebab-case `sk-`
  slug. Weak real passwords and real keys still stop. Both sh wrappers read the hook's command field and start node
  only for a call that could commit, push or send. The no-node fallback reads the command, not the whole hook JSON,
  and in bypassPermissions it warns instead of asking (#536, closes #518, #513, #527).
- **A command the wrappers cannot read is scanned, not skipped:** `sed -n` exits 0 when nothing matches, so the
  `|| cmd=$input` fallback never ran, and an input whose command field the pattern could not read (a renamed key,
  a non-string value, pretty-printed JSON) let the call through with neither scan run. Both wrappers now take the
  whole input when they read no command, so the gate errs toward running the scan (#543, closes #541).

### The master: pushes, `--end` and peers (#514, #535)
- **One `[อนุมัติ]` press carries the push a worker really runs:** output cut with `2>&1 | tail -N`, `-q`, an
  absolute `cd <worktree> &&` or `git -C <worktree>`, and the re-ask of an expired push. Any other chain still asks,
  and so do a redirect to a file, force, a relative cd, `..`, a folder whose real path leaves the worktree, and a tab,
  double space or non-ASCII space (#535, closes #529).
- **`--end` takes a worker's own `tmp/`:** an untracked or ignored top-level `tmp/` with no tracked file or repo
  inside goes to the Trash before the plain `git worktree remove`. A failed trash, or no `trash` command, keeps the
  worktree and puts its lock back. A remove that fails after the trash also keeps the worktree, and says its `tmp/`
  is already in the Trash (#535, closes #510).
- **An idle or input-waiting worker is not woken** by a new worker's Tell line in the same repo. The start names it
  and says to add the line to the next message sent to it (#535, closes #512).
- **`--end` and `--adopt` take a squash- or rebase-merged branch whose files main edited again,** as `--sweep` does,
  through one shared `unmerged()`. A branch that reverted its own landed work is no longer read as merged (#514).

### qa-web 0.4.4 (#509)
- **The UI spec template goes to version 5,** so a project on spec 4, which kept the old `settle()` that waits on a
  closed page, is told to run `qa.mjs init --refresh`. The refresh keeps the old file under `.qa-web/old/v4/` (#509).

### po-pm 0.1.1 (#532)
- **A Direction step before the roadmap:** when the ask is where a project can go, a business model or a roadmap
  with no chosen direction, po-pm writes 2 to 4 product and business options (users, problem, revenue model), a
  competitor and price survey, legal and data-licence limits, the cheapest test per option and one recommendation in
  `docs/product/strategy.md`. `pm.mjs economics` computes revenue, contribution, LTV, LTV:CAC, payback, break-even
  and market customers from sourced inputs and flags weak unit economics. Later steps are renumbered 3 to 8 (#532,
  closes #528).

### invest 0.1.0, new and optional (#530, #533)
- **A separate plugin for personal investing analysis that never trades:** the invest skill (no orders, numbers from
  code, facts apart from views, a bear case always) and the calls skill (confidence, resolution date and kill
  criteria before the event; Brier score and BSS against a base rate), a bear-case agent, `outcome.mjs` for
  money-weighted return against buy-and-hold, and hooks that list calls due at session start and stop private words
  in web searches and broker or trading API hosts. `--role invest` works. onscope core neither reads nor depends on
  it (#530).
- **The calls file is committed through the vault's save command** when it sits in a git vault with `save` set, so a
  save that refuses uncommitted edits no longer refuses every later note (#533, closes #531).

## Why
- **Plans:** Team and Enterprise users had no `/restart` to load an update (#507, #511).
- **Evidence:** the review's self-tune had no per-skill record of corrections and errors (#516).
- **Fail-open:** a crashing egress scan let a Code Mode send through (#519), and a scan wrapper that could not read the command field skipped the scan (#541).
- **False stops:** fake fixtures, slugs and commands that send nothing were stopped or slowed by the scans (#513,
  #518, #527).
- **Extra asks and wakes:** a worker's real push needed a second press (#529), `tmp/` kept merged worktrees (#510),
  and a new worker woke idle peers (#512).
- **Stale specs:** spec-4 qa-web projects never got the #503 `settle()` fix.
- **New work:** product direction before a roadmap (#528), and an investing plugin kept apart from core.

## After updating
1. Update the onscope marketplace, then the onscope plugin on each Mac; update qa-web and po-pm where installed.
   invest is new: install it only where it is wanted. The other role plugins have no update.
2. Run `/reload-plugins` (or ask Claude to restart), so the new hooks, the restart skill and the master skill load.
3. In the master, run `worker.mjs --rebrief <name>` for each running `--role po-pm` worker; no other worker needs
   one. A qa-web run on a spec-4 project stops and says to run `qa.mjs init --refresh`; run it there.

## Release checks
- `npm test` (node and mod suites) on 0291aaa, the release tree but for this section: 1546 node and 519 mod tests pass, 0 fail; the PR names the run on its head.
- Guard replay on 0291aaa: 41499 Bash commands from the last 7 days (18619 read-only), "OK: no read-only command blocked", exit 0. On main b5358e5 before #543 it was 41103 commands, OK.
- Golden: run by the master on the release commit before the tag.
