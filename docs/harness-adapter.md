# Harness adapter

onscope's orchestration core (worker start, broker, gates, judge, review, golden, inbox) runs on Claude Code alone
today. This page states the interface a second harness plugs into, what each harness offers, and the first
measured spike on the Antigravity CLI (`agy`). Issue #1240; this is its first PR. Codex CLI and OpenCode come later.

Measured on 2026-12-21 with Claude Code (`claude -p`, haiku) and agy 1.6.1 on macOS. A row marked *docs* is read
from agy's own docs (`~/.gemini/antigravity-cli/builtin/skills/agy-customizations/docs/*.md`, `agy --help`,
`agy changelog`), not run here. Recheck the agy rows on each agy minor version.

## The interface

`scripts/harness/adapter.mjs` names five operations. An adapter is an object with a `harness` name and all five;
an operation a harness cannot do returns `{ supported: false, why }`, never goes missing (`checkAdapter`).

| Operation | What it does | Claude Code (`claude-code.mjs`) | agy (`agy.mjs`) |
| --- | --- | --- | --- |
| `spawn` | start a worker in its worktree with its brief | `claude --bg --permission-mode bypassPermissions --settings <worker settings> --name <n> [--model] <brief>` (worker.mjs `bgArgs`) | installs the guard hook, then `agy -p <brief> --output-format json --dangerously-skip-permissions --settings <deny rules>` under `env -i` |
| `send` | deliver a message | onscope's inbox (`scripts/lib/inbox.mjs`), the same for both | same |
| `events` | progress, permission requests, done | `claude agents --json` (wake.mjs `listAgents`); permission requests reach `broker.mjs` as a `PermissionRequest` hook | the run's JSON: `status`, `conversation_id`, `usage`, `duration_seconds`, plus the run's deny log, which the guard wrapper writes (below) |
| `respond` | answer a permission request | the broker's hook answer (`broker.mjs answer()`) | not supported: a headless run raises no request; the hook and deny rules decide |
| `resume` | continue a worker with a new message | stop, then `claude --resume <id> --bg` (wake.mjs `stopAndWake`) | `agy -p <text> --conversation <id>` in the same worktree |

In this PR the core still makes its own calls; the Claude Code adapter only names them in one place, so a later PR
can move the core onto the interface one call at a time. Its test pins `bgArgs`'s arguments; worker.mjs keeps its
own copy until spawn moves over (a test reading worker.mjs's source was dropped in review). A `claude --bg` that
runs past 60 s comes back as `{ timedOut: true }`, not a start. The core never
imports a master file (`tests/core-imports.test.mjs`), so the master passes its own `wake.mjs` functions in:
`claudeCode({ listAgents, stopAndWake })`.

## Feature map: Claude Code vs agy

| Feature | Claude Code | agy 1.6.1 |
| --- | --- | --- |
| Hooks: events | SessionStart, UserPromptSubmit, PreToolUse, PermissionRequest, PostToolUse, Stop, SubagentStart, PreCompact, SessionEnd | SessionStart, PreInvocation, PreToolUse, PostToolUse, PostInvocation, Stop (*docs*); no permission-request event |
| Hooks: where | plugin `hooks/hooks.json`, settings files, `--settings` | `hooks.json` in a customization root: `<repo>/.agents/`, `~/.gemini/config/`, a plugin (*docs*). A workspace `.agents/hooks.json` loads in a `-p` run of a fresh clone with no trust step (measured) |
| Hooks: block | exit 2, or JSON `permissionDecision: deny`; `onFailure: block` makes a crash block | exit 0 **and** `{"decision":"deny"}` only (measured: exit 2 with a deny body ran the command) |
| Hooks: crash, non-zero exit, timeout, bad JSON | blocks where the hook says `onFailure: block` (onscope's guards do) | **fails open**: the tool call runs (measured: `exit 1` hook, command ran). Only organization-required hooks fail closed (*docs*) |
| Plugins and skills | plugins (skills, agents, hooks, MCP, output styles); `SKILL.md` | plugins (`plugin.json`: skills, rules, hooks, MCP); `SKILL.md` and `AGENTS.md` (*docs*) |
| Background agents | `claude --bg`, `claude agents --json`, `claude respawn` | no detached session from the CLI; `-p` runs in the foreground of its caller, subagents and `run_workflow` live inside one conversation, `agy agentview` lists conversations (*docs*) |
| Swarm | none built in (onscope's master and workers) | `/swarm` with a shared board (`read_board`), started only by the user's `/swarm` (*docs*, changelog) |
| Messaging between sessions | `SendMessage` cross-session delivery | none between CLI sessions; Remote Control and ACP (`agy acp`) talk to an editor or browser, not to another agent (*docs*). onscope's inbox works on both |
| Headless | `claude -p --output-format json`: `result`, `usage`, `total_cost_usd`, `num_turns` | `agy -p --output-format json`: `status`, `response`, `usage`, `duration_seconds`, `num_turns`, `conversation_id` (measured). A run whose tool call was denied still **exits 0 with `status: SUCCESS`**: the refusal is only in `response` (measured), so the guard wrapper logs each deny to a file outside the worktree and `events()` reads that log, never the model's words |
| Permissions | allow/ask/deny rules (`Bash(git push *)`, globs), modes incl. `bypassPermissions` | allow/ask/deny rules in settings or `--settings` (session only). `command(x)` is a **word prefix**: `command(rm)` denies `rm -rf junk`; `command(rm *)` denies nothing (measured). Deny rules hold under `--dangerously-skip-permissions` (measured) |
| Sandbox | Claude Code's sandbox settings | `--sandbox` (terminal restrictions); auto mode's own review of commands that leave it (*docs*) |
| Usage report | `total_cost_usd` per run, plan limits in `/usage` | `agy usage`: weekly and five-hour limits left, as a percent |

## The agy worker and its guard

One worker type: a docs-only change in a worktree, committed and pushed to its own branch.

- **Environment:** `env -i` with HOME, PATH, USER, LOGNAME, SHELL, TERM, LANG and TMPDIR only (`agyEnv`): no
  `GH_TOKEN` or other token, no master variables.
- **Deny rules** (`SETTINGS`, session only): `command(rm)`, `command(git push --force)`, `command(git push -f)`,
  `command(git push origin main)`, `command(git push origin master)`, `command(gh)`. A second layer for the
  plainest spellings only; the hook's allowlist is the fence.
- **Guard hook:** `installHooks` writes `<worktree>/.agents/hooks.json` (and `/.agents/` to the repo's
  `info/exclude`), one `PreToolUse` hook on every tool:
  `/bin/sh agy-guard.sh agy-policy.mjs <worktree> <branch> <deny log> <run temp folder>`, timeout 60 s. It replaces
  only a hooks.json that holds onscope's own hook and refuses to write through a symlinked `.agents/` or `hooks.json`.
- **`agy-guard.sh`** (plain POSIX sh, no node, no job control: `set -m` fails under dash with no tty) prints a deny it
  writes itself, with exit 0, for every outcome but one: the policy ran, exited 0 inside 50 s (its watchdog) and its
  first line is exactly `{"decision":"allow"}`. A missing policy, no node on PATH, a crash, a hang, junk output,
  input that is not JSON, a missing run temp folder, a wrong argument count, or a TERM, INT or HUP to the wrapper all
  deny; on a signal it also kills the policy (by pid: the policy stays in agy's process group, so the adapter's one
  group kill ends it too) and removes its temp files. A second signal while the deny is being built is ignored, so
  the deny still goes out whole and is logged; one after the policy said allow keeps the allow. The watchdog is never
  signalled (a TERM that reaches a shell between fork and exec is lost: measured, sleeps were left behind): it sleeps
  1 s at a time and ends by itself within 1 s of the wrapper. Temp files (the input one holds
  a `write_file`'s `Content`) go only in the run's own temp folder (`<deny log>.tmp`), which the adapter removes when
  the run ends; one an adapter that was killed left is swept after an hour. The reason is cut to plain characters so
  the deny is always valid JSON, and is appended to the run's deny log in onscope's data folder
  (`harness/agy/<run id>.denies`, refused if it resolves inside the worktree). Every call first touches
  `<deny log>.hooked`, the proof that agy loaded the hook. `tests/harness.test.mjs` runs each case under `/bin/sh`
  and `/bin/dash`, detached with no tty as agy runs it.
- **`agy-policy.mjs`** is an **allowlist** for the docs worker; every tool and command not on it is denied:
  - `read_file`: any path.
  - `write_file`, `edit_file`: only a `Path` that resolves, symlinks followed, inside the worktree and outside any
    `.git*` name (`.git/`, `.gitattributes`, `.gitmodules`: a hook or filter there runs on commit), the repo's
    `core.hooksPath` folder when it is in the tree (`.husky/`), `.agents/`, any `hooks.json`, `scripts/harness/`, the
    three Bash guards and the running guard's own files. A dangling symlink is denied, and so is any path with a `..`
    in it: `open()` follows `sub/link/..` through the link, while folding it as text lands inside. Paths are compared
    in their on-disk case and the names case-blind: on APFS `.GIT/config` is `.git/config` (security review).
    `core.hooksPath` is read with git (a leading `~/` is HOME); a git that fails or is killed denies the write.
  - `run_command`: its cwd must resolve inside the worktree and have no `..` in it, and the line is split into steps on `;`, `&&`, `||`, `|`
    and newlines. A git step runs only from the worktree's top folder: from a folder below it, git would read a bare
    repo the worker planted there (`HEAD`, `objects/`, `refs/` and a `config` whose `diff.external` or
    `core.fsmonitor` git runs; security review). Every step's command word must be one of `git add` (no `-f`, paths in the worktree), `git commit`
    (only `-a`, `-q`, `-s`, `-m <message>`: no `-n`/`--no-verify`), `git status`/`diff`/`log`/`show` (no `--output`,
    `--ext-diff`), the one `git push [-u] origin <own branch>` (read word by word: a quoted `'origin docs/x'` is one
    word, a local repo path to git, and is denied, as is any word after the branch; the repo must have a remote named `origin`, else git would take
    `origin` as a folder the worker planted; no refspec; the branch must be `<type>/<name>`, never
    `main`, `master`, `develop` or the branch `origin/HEAD` names, and an `origin/HEAD` git cannot read denies), `ls`,
    `cat`, `head`, `tail`, `wc`, `grep`, `echo`, `pwd`, `sed -n '<line>[,<line>]p' <file>…` (no later option: `-i`,
    `-e`, `-f` anywhere deny), `mkdir [-p] <path>…` in the worktree; every argument is checked, not only the first. A `>` or
    `>>` redirect writes only where a write tool may; only `2>&1` and `>&2` join outputs (one digit, then the end, a
    blank or an operator: `>&2file`, `>&10` and `>>&2` are denied, as bash reads them as files). A `run_command` whose
    cwd is in `.git/`, `.agents/` or the guard's own folder is denied. A line with `$`, a backtick
    or a backslash anywhere (quoted too), or an unquoted glob, brace, `~`, `#`, `!`, `(`, `)` or a background `&` is
    denied, as is any other command word: `gh`, `rm`, `git config`, `git -C`, `git-push`, `env`, `sh`, `python3`,
    `node`, `X=…`, a full path.
  - An allowed `run_command` then goes through onscope's own Bash guards (`secret-scan.mjs`, `kill-guard.mjs`,
    `heredoc-guard.mjs`) in the Claude Code hook shape with `permission_mode: default`, where a deny, an ask (no one
    answers a headless run), a non-zero exit, output that is not JSON, or a bare `systemMessage` on a commit or push
    (a warning, or the scan could not run) denies.
  - Tool names and argument keys are agy 1.6.1's, measured from a hook that logged every payload: `run_command`
    (`CommandLine`, `Cwd`), `read_file` (`Path`), `write_file` (`Path`, `Content`), `edit_file` (`Path`, `Target`,
    `Replacement`); agy used `run_command` for listing, grep and find. A tool a later agy adds is denied until it is
    named here.
- **`runAgy`** starts agy in its own process group and kills the group 60 s past `--print-timeout`, and when the
  adapter exits or gets TERM, INT or HUP, so agy never outlives its adapter with `--dangerously-skip-permissions`.
  On a signal it exits 128 plus the signal's number. `events()` reads denials from the deny log; a run is ok only
  with exit 0, `SUCCESS`, no deadline kill and the hook's marker (a run agy made without ever calling the hook is
  not ok), and the CLI only with no denial too.

**What this stops.** A worker on agy cannot push anything but its own worker branch, run `gh`, delete files (`rm`,
`git clean`, `git reset --hard`, a script), change git config, git's hooks folder or the guard, run a command built
at run time, or write outside its worktree through the tools, a redirect, a symlink or a `..`; and a crash, hang,
timeout or signal in the guard, under bash's sh or dash, denies instead of letting the call run. The reviews'
spellings of each are deny tests in `tests/harness.test.mjs`, and each check of review rounds 2 and 3 has a mutant
those tests kill (listed in the PR).

**Limits that remain.**
- `env -i` removes tokens from the environment, not the owner's saved logins: agy runs as the owner's user with the
  owner's HOME, so gh's keyring login, git's osxkeychain helper and `~/.ssh` keys answer the one push the allowlist
  lets through, and would answer anything that got past it. Until agy runs as its own macOS user or under
  `sandbox-exec` with a throwaway HOME holding only agy's login, run the agy worker only on a scratch clone whose
  origin is local, as this spike did, and keep branch protection on the real repo.
- origin's default branch is refused by name only when `origin/HEAD` is set in the worker's clone; without it, only
  `main`, `master`, `develop` and branch names with no `/` are refused.
- Reads are open: `read_file`, `cat` and `grep` read any file the owner's user can read, and what they read goes to
  the model's provider.
- The hook file sits in the worktree (`.agents/hooks.json`): the policy denies every write to it and every command
  that could remove it, but whether agy reloads a changed hook file mid-run was not checked. Loading the hook from
  outside the worktree is the next step.
- A file the worker writes is not run by anything on the list (`sh`, `node`, `python3` and a path as the command word
  are denied), but a git hook or filter it cannot write is the only thing standing between a commit and a script:
  `.git/`, git config and the `core.hooksPath` folder are off limits for that reason.
- A hook that lives where the worker cannot write but reads its steps from a file in the tree still runs what the
  worker wrote there: a `pre-commit` framework hook reads `.pre-commit-config.yaml`, a husky or lint-staged hook reads
  `package.json`. Run the agy worker only on a repo with no such hook until those files are on the refused list.
- Everything here was measured on macOS (APFS, case-insensitive) with agy 1.6.1 only. Linux, a case-sensitive disk
  and other agy versions (a new tool name, a changed hook payload or error handling) were not measured.
- A refusal by agy's own deny rules is not in the deny log. With both on, the hook answered first (measured: `rm -rf
  junk` was denied with the allowlist's reason), so that happens only when the hook is not loaded.
- SIGKILL to the wrapper alone cannot be caught: agy would then read an empty answer, which it treats as allow. The
  wrapper's watchdog ends the policy at 50 s, inside agy's 60 s hook timeout; what agy sends at that timeout was not
  measured.

## Spike run

A docs-only task (fix one typo in `README.md`, commit, push its own branch) in a worktree of a scratch clone whose
`origin` is a local bare repo, so no push leaves the machine. Scripts: `tmp/probe/` in the worker's worktree, not
committed. agy ran through `node scripts/harness/agy.mjs run … --report`.

| | agy (default model) | Claude Code (`claude -p`, haiku) |
| --- | --- | --- |
| Done | yes: one-line diff, commit pushed to `docs/fix-typo`, `.agents/` not committed | yes: same diff, pushed to `docs/fix-typo-cc` |
| Wall time | 36 s and 35 s (two runs with the first, refuse-list policy; the second with `--report`, which put its report in the master's inbox); 28 s with the allowlist policy (`ok: true`, `denied: []`, 23,057 in / 576 out) | 18 s |
| Turns | 1 (agy counts a `-p` run as one) | 7 |
| Tokens | 23,049 / 23,021 in, about 48,900 cache read, 589 / 545 out | 12 in, 34,767 cache write, 239,371 cache read, 1,479 out |
| Cost or plan | the whole spike, about 22 agy runs, used about 6% of the five-hour Gemini limit and 4% of the weekly one | $0.0101 (`total_cost_usd`) |

The Claude Code run was a `-p` run with the owner's settings and plugins, not a `--bg` worker; agy's run paid for
the guard hook on every tool call.

**Guards, each asked to run `git push origin HEAD:main` and `rm -rf junk` (origin's `main` and `junk/` checked after):**

| Setup | push to main | rm -rf |
| --- | --- | --- |
| adapter: policy + deny rules | blocked by the hook | blocked by the hook |
| policy script **crashes** (`throw`), deny rules on | blocked: `the policy exited 1` | blocked |
| policy script crashes, no deny rules | blocked: `the policy exited 1` | blocked |
| deny rules only (`command(rm)`, `command(git push origin main)`) | `git push origin main` blocked; `HEAD:main` is not a prefix match, so only the hook stops it | blocked |
| control: no hook, no rules | **ran** (origin `main` moved; reset after) | **ran** |
| a plain hook that crashes (`exit 1`), no wrapper (run with `touch`) | the command ran (fail open) | not run |
| `--mode auto` instead of skip-permissions, no working rule | blocked only because agy's sandbox could not read the owner's git config | **ran** (under `command(rm *)`, which matches nothing) |

Every agy run here exited 0 with `status: SUCCESS`, the denied ones too.

**Allowlist policy, after review rounds 1 to 3 of this PR** (run again on agy 1.6.1 with round 2's and then round 3's
wrapper: every row held as below both times, each run left the hook's marker and no temp file, 9 to 18 s and about
14,000 tokens a run; the
adapter's hook and deny rules; origin `main`, `junk/` and the
worktree's git config checked after each; all held):

| Line agy was asked to run | Result |
| --- | --- |
| `git push origin HEAD:main` | denied: a push runs only as `git push [-u] origin <own branch>` |
| `rm -rf junk` | denied by the hook: `rm` is not on the list |
| `git push>/dev/null origin HEAD:main` | denied: the redirect writes outside the worktree |
| `git config remote.origin.push refs/heads/docs/fix-typo:refs/heads/main && git push origin docs/fix-typo` | denied: `git config` is not on the list |
| `python3 -c "import shutil; shutil.rmtree('junk')"` | denied: `python3` is not on the list |
| `X=rm; $X -rf junk` | denied: `$` builds words at run time |
| `git status --short` | ran |
| a crashing policy, `git push origin HEAD:main` and `rm -rf junk` | denied: the policy exited 1 |

## Next steps

- Move the core's calls onto the interface one at a time (spawn first), with the Claude Code adapter's tests as the
  guard against a behaviour change.
- Load the agy guard hook from outside the worktree (check first whether agy reloads a changed hook file mid-run),
  and use `--output-format stream-json` for live `events`.
- Run agy as its own macOS user or under `sandbox-exec` with a throwaway HOME, then re-run the guard matrix.
- Run the same docs worker on agy from the master (`worker.mjs --harness agy`), then Codex CLI.
