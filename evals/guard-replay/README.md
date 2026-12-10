# Guard replay

Before a release that changes a guard (secret-scan, or the safety checks of the
safety-confirm flow), the master replays the real Bash commands of the last 7 days through the new
guards and reads what they would block. A guard that blocks a read-only command is a release stopper.

It is not a `claude plugin eval` case: it costs nothing, runs offline and needs no model.

## How the master runs it

From a checkout of the release candidate (the release branch, or a `git archive` of its commit), so the
guards replayed are the ones about to ship:

```
node evals/guard-replay/replay.mjs            # last 7 days, 8 hooks at a time
node evals/guard-replay/replay.mjs --days 14 --jobs 4
node evals/guard-replay/replay.mjs --json     # the same, as JSON
```

`--projects <dir>` reads another transcript folder (default `<config>/projects`). Seven days of one
heavy machine (12,000 commands) take about 90 seconds.

Run it outside the master's sandbox when the sandbox hides `~/.claude/projects` or the repos the
commands ran in; it only reads them.

## What it prints

- One line per guard, answer and reason, with its count. The answers: `block` (a deny, or the hook
  exiting 2), `ask` (a permission prompt), `warn` (a message only, as in bypassPermissions)
  and `error` (the hook itself failed, counted as a block). A plain `rm` is no guard's to count:
  the rm-to-Trash rewrite is gone (#702), and Claude Code's own rm approval and the `Bash(rm *)` deny
  rule decide it. Paths, numbers and quoted text are taken out of a reason so
  like answers group.
- Every blocked command, with its time, permission mode and the guard's reason. `[READ-ONLY]` marks a
  read-only one; `[folder gone]` marks one whose folder no longer exists. Lines holding a credential
  shape are withheld (`scripts/lib/redact.mjs`).
- `OK` or `STOP` at the end.

## Counting one guard's answers

A PR that changes a guard states the replay's counts for it with this command, so anyone can run it
again (#713 item 3). It prints the secret scan's answers by kind (`ask`, `block`, `warn`, `error`) over
the same days:

```
node evals/guard-replay/replay.mjs --json | node -e 'let t="";process.stdin.on("data",(d)=>(t+=d)).on("end",()=>{const n={};for(const[k,v]of Object.entries(JSON.parse(t).counts)){const[g,kind]=k.split("\t");if(g==="secret-scan")n[kind]=(n[kind]??0)+v}console.log(n)})'
```

Since #711 the scan reads vendor shapes only, so there is no vendor or heuristic split to count; the
reason column of the plain report names what each answer found.

## The threshold

**Read-only commands blocked: 0.** Any other number exits 1 and prints `STOP`: the guard change is not
released as it is. Fix the guard (or, if the command is not read-only after all, the classifier in
`replay.mjs`, with a test) and run it again. The hooks answer by permission mode (bypassPermissions
turns some denies into warnings, and some denies happen only there), and a subagent's transcript records
no mode, so its lines are replayed as default mode. A read-only command a hook lets through in its
recorded mode is therefore asked again in the other one (default, or bypassPermissions); if that blocks,
it is a stopper too, listed with "blocks in … mode". An `ask` is no stopper: the owner still answers it.

When main itself is not at 0, the release candidate's number is read against main's: a stopper main
already has is a known guard bug with its own card, not this release's; a new one stops the release.

The other counts have no threshold. Compare them with the replay of the last release: a jump in
`block` or `ask` for a guard, or a new reason, is read before the release, line by line.

A read-only command is one whose every simple command (sh -c, eval and shell here-documents opened
up) runs a program known to only read: `ls`, `cat`, `grep`, `rg`, `sed` without `-i`, `-f` or a `w`/`e`
command, `find` without `-delete` or `-exec`, `git status`/`log`/`diff`/`show` and the other read
subcommands (no `--output`), `git branch`/`tag`/`config` with list or get flags only, `gh pr view` and
the other read verbs, `gh api` without a method or fields (a GraphQL query that is no mutation), and so
on, with no output redirect except to `/dev/null`. Shell syntax that runs nothing itself (`for x in …`, `case $x in`, a case pattern, `esac`,
`done`, `fi`) does not count against it; the commands inside the loop still do. An unknown program is
never read-only, so a stopper is a sure one. A blocked command whose
folder is gone is listed but is no stopper: its git reads fail for reasons that say nothing about
the guard. Its folder is the recorded one, or the one its first command, a top-level `cd <path>` or
`git -C <path>`, names: the guards read that folder as it is now. A path built at run time (`$`, a
glob) or `cd -` is not judged, so such a line counts as before.

## What it runs, and what it does not

- secret-scan runs as the hook itself (`scripts/secret-scan.mjs`), one process per command, fed the
  hook input the session would have sent: the command, its recorded folder and the session's permission
  mode at that point. It runs only for a line its own `gitActions` reads as a git commit or push (the
  hook returns at once on any other).
- The safety checks run from the mod's own code (`mods/safety-guard.tsx`, types stripped by
  node), in the mod's order, the first deny answering: a nested claude that skips permissions, a
  `safety.mjs` that is not an onscope plugin's own, then a switch-file write and an interpreter's tree
  delete. The order is copied from the
  mod's Bash handler; when that handler changes, change `modCheck()` with it. The mod accepts only its
  own plugin root's `safety.mjs`; the replay accepts any installed onscope plugin's, since a transcript
  names the version that session ran. A nested claude while a switch change waits for the owner's yes is left
  out: that depends on a live pending file, not on the command.
- The hooks get `CLAUDE_CONFIG_DIR` set to a scratch copy of `settings.json` and the onscope switch
  files, so the owner's switches count and nothing in the real config folder is written; the copy is
  removed at the end. The guards read git (log, diff, status) and files; they write nothing and send
  nothing.
- Each command meets its folder as it is now, not as it was: a commit's staged files or a branch's
  commits may have changed since. That is the price of replaying offline; the read-only stopper does
  not depend on it. Likewise a call to an older plugin version's `safety.mjs` whose folder layout has
  since changed is blocked by the safety check now; read such a line before counting it.

## Results

Each run's counts go into the release PR's body, so the next release has a number to compare with. The
onscope repo is meant to be public, so the PR gets the counts and the reasons in general words only: no
command line, folder, project, repo or host name (a reason that names a send's target keeps it, as
`to <owner>/<repo>`; write it as "to another account's repo"). The blocked list stays on the machine.
