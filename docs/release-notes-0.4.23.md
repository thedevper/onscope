# onscope 0.4.23 release notes

**Sonnet workers, no more rm-to-Trash rewrite, and a broad guard and review sweep.** 52 commits since v0.4.22
(one of them a test commit pushed to main by mistake and one its revert, so 50 that change anything). The rm-trash
mod is removed: `rm` is now held by a `Bash(rm *)` deny rule that `/setup` writes. Workers start on Sonnet by
default, to cut token use. New: an `approvals auto` safety switch, a guard for the shell commands a skill runs as it
loads, and Gemini review 0.4.0, which skips far fewer runs.

**What changes for you**
- **rm-trash is gone (#702, #861).** `rm` is no longer rewritten into a move to the Trash. `/setup` writes the deny
  rule `Bash(rm *)`; an install whose `/setup` ran before gets it once at session start. Where no such deny is set,
  session start says so and names `mv` to `~/.Trash` (or `gio trash`) as the way to delete (#867). Its other checks
  live on as `mods/safety-guard.tsx`, which also refuses a folder tree deleted by an interpreter's inline code (#830).
- **Workers run on Sonnet by default (#956, #960).** The master starts every worker with `--model sonnet` and keeps
  its own model only for the riskiest rows (approvals and relays of your answers, guards on merge, push, deploy or
  delete, money, auth and secrets, SQL built from input, migrations, deletes of user data, processes and races, and
  a worker restarted after two review rounds). The second reviewer runs only on those rows; a worker's own
  `code-review` runs at `medium`; the master and workers restart fresh from a handoff past about 150k tokens of
  context. The estimated cut is about 46% of token cost (inferred, not measured); the master re-measures one week
  after the merge.
- **onscope needs Claude Code 2.1.332 or later** for the new skill shell guard (#772, below). An older version runs
  a skill's load-time commands unchecked and may warn about an unknown hook event.
- **qa-web asks once for `qa.mjs init --refresh`** in every repo with a generated config: its version goes 3 → 4
  (#930).

**Rules and the worker brief:** `rules/rules.md` changes only its version header. `rules/master.md` gains rule 10
(keep the context small) and the go's `--deploys`, the pane-down fallback with the worker's own choice labels, and
the second reviewer on the riskiest rows only. `skills/master/brief.md` gains push-as-you-go behind a draft PR,
editing with Edit and Write, the Checks block, fewer bigger calls, the fresh restart, a deploying merge's
`[อนุมัติ]`, and `onscope:git` for release workers. Restart the master and rebrief running workers after updating.

Plugin versions: onscope 0.4.23, gemini-review 0.4.0 (was 0.3.0), qa-web 0.4.8 (was 0.4.7), dev-ops 0.1.4 (was
0.1.3), dev-backend 0.1.4 (was 0.1.3), qa-cli 0.1.1 (was 0.1.0), ux-ui 0.1.1 (was 0.1.0), orca-bridge 0.2.4 (was 0.2.3;
its README's install line only). These are every plugin whose shipped files changed since v0.4.22; dev-app,
dev-web, invest, po-pm, qa-app and qa-backend did not change and keep their versions.

## Changes

### Safety and guards
- **rm-trash removed; guard sweep (#861: #702, #826, #830, #837).** The kill guard refuses a `pkill` or `killall`
  mention only where it runs as a command, but still refuses any mention inside code a program runs (an
  interpreter, `ssh`/`docker` back at this machine, unsafe forms of git, rg, find and others); harmless lines pass.
  The here-document guard refuses an inner same-word opener only when the body really ends early.
- **Guard follow-ups (#925: #867, #866, #845).** `ssh -o ProxyCommand`/`LocalCommand`/`KnownHostsCommand` and
  `mosh --ssh` are read as local commands; the interpreter-delete check reads only code, not a script's own
  arguments or printed text, and covers R, Ruby, Deno, fs-extra and rimraf library deletes; `bun run` and `deno run`
  read as Claude; the kill-guard test harness caps at 600 s.
- **Skill shell guard (#772, #848).** A new `PreSkillShellCommand` hook checks the commands a skill runs while it
  loads, which Bash hooks never saw: a commit, push or hidden git step is refused outright; other commands go
  through the kill and here-document guards. Each refusal says Claude can run the command as its own Bash call.
- **approvals auto (#766).** A new safety line, `approvals ask|auto` (default `ask`), set only through the safety
  skill's preview and confirm, globally or per repo, with an optional `--until`. While it is `auto`, the broker
  allows a worker's request at once when `gate.mjs` reads every step as routine inside the worker's worktree, and
  records it. Money, a permanent delete, production, sending to others, or anything the gate cannot read still
  waits for you.
- **Secret scan (#858: #699, #703, #709, #713, #777, #802, #804; #911: #865, #856).** Tag pushes and their message
  files, more refspec forms, reads whose own option writes or runs a program, a function named `git`, and the AWS
  secret key under its other names; `git diff --textconv` and `log --textconv` no longer ask on their own. The skill
  shell guard no longer runs the secret scan itself, since it refuses every git step first (#856).
- **safety show and set (#738, #890, #846).** The default push line reads `push auto (default: own branch only; set
  push auto to cover other branches)`; a refusal says only a plain yes or a press counts as a yes; `--until`'s undo
  restores what the scope held.

### Broker and pushes
- **Own-branch pushes (#851: #717, #724, #738, #756, #808, #823).** `HEAD`, `HEAD:<b>` and `refs/heads/` forms of
  the worker's own branch run unasked; refusals carry their reason; a request denied unanswered is logged to
  `missed.jsonl` and shown once on your next prompt.
- **Add and commit before the own push (#908: #876, #846, #862).** `git add <files> && git commit -m … && git push
  origin <own branch>` runs unasked within strict limits; the gate tightens `node --test`, pnpm, guarded file names
  and the start branch.
- **Explicit lease and head-cut pushes (#950: #914, #942).** `--force-with-lease=<own branch>:<sha>` runs unasked;
  a push cut by `| head -N` stays with you and says to use `| tail -N`; a refused merge push names its reason.

### Master, workers and the pane
- **Master sweep (#853: #674, #707, #714, #719, #743, #784, #792, #800, #801, #819, #820, #829, #831, #842).**
  `--go --deploys`, a deploying merge asked in the pane, `--respawn-all`, build output removed from idle kept
  worktrees, push as you go behind a draft PR.
- **Follow-ups (#903: #885, #881, #864; #895 in part).** `--scope` with no list is refused; `--approve` on a
  choiceless question; `--go` and `--deploys` take only each other.
- **`--scope --shares` adds like `--owns` (#882, #872).** `--replace` sets a list and names what it dropped.
- **Fallback approval asked once (#863).** With the pane down, the one AskUserQuestion uses the worker's own
  choice labels word for word.
- **Role fit by owned files (#932: #919, #923).** A worker's fitted roles come from the files it owns, not the whole
  repo; `--go` warns about a named role skill the worker never ran; the brief says to edit with Edit and Write.
- **Fitted role's done-check; git skill for release workers (#965: #933, #934).**
- **Wake a dead background worker (#946, #924).** A worker whose session died mid-turn is woken, not left stuck.
- **Orca (#829, #901: #891, #892, #864).** `--open` from an Orca chat opens an Orca tab, not Terminal.app; restart,
  pane-watch and the pane share one Orca check.
- **Pane and stall (#840: #818, #822; #857: #760, #820, #844, #778, #743; #870, #844; beebdbb: #854, #889, #866,
  #778).** A done thread's review items show in the pane; a reviewer agent stalled for 15 minutes wakes the master;
  stall checks retry a failed `ps` read.

### Review and skill usage
- **Lens copy (#868).** The review lens copies only tracked and untracked-not-ignored files, links `node_modules`
  and virtualenvs, and moves its copy to the Trash. Before, each review left a full copy behind (one user Mac lost
  45 GB).
- **Checks block (#877: #759, #821; #907, #898).** `worker.mjs --checks` prints a PR's Checks block from saved runs,
  and the review flags a missing, stale or red one; a timed-out mutant counts neither killed nor survived.
- **Lens tune (#954, #921).** Five lenses reworded where they missed most.
- **One ban list and a strict prose check (#902: #836, #852).**
- **Skill usage (#948, #920).** A plain non-zero Bash exit counts apart from a skill error (`exits`, `exit_rate`,
  `mixed`).

### Gemini review (0.4.0)
- **Skips fewer runs (#918: #897, #860, #884 in part, #894, #879, #895 in part).** Renames sent as renames,
  lockfiles left out, moved blocks sent as notes, a large diff split into up to 8 parts, placeholder hosts and test
  files' look-alike secrets pass, a soft deny is retried once; `gemini-review.mjs runs` counts skips by reason.
- **Fixes (#850: #730, #827, #832; 4b21b58: #847, #801; #947: #940, #941).** The doubled findings JSON of agy
  1.5.21, URL passwords, on/off scope edges, the npm-token false refusal, runs that read no diff no longer count
  as tried, a git SHA is no AWS key, `live-reload` test files are tests.

### Role plugins
- **qa-web 0.4.8 (#878, #871; #912, #880; #957, #930, #931).** A trace that cannot be saved never fails a bug test;
  bug test paths with `( ) + [ ]` are found; a CommonJS repo config is unwrapped (config version 4); `ui: off` in
  `qa/requirements.md` turns the UI checks off.
- **qa-cli 0.1.1 (#912, #778; #857).** A fixed bug whose test fails before its check is broken, not "came back".
- **dev-backend 0.1.4 and dev-ops 0.1.4 (#929, #922).** A six-point checklist for one-off data scripts.
- **dev-ops 0.1.4 (#900; #955, #899).** A one-off command gets its key by env or stdin, never a file; cutover
  probes must be known read-only and secrets are compared by hash.
- **ux-ui 0.1.1 (#849, #841).** The contract check finds the nearest `qa/requirements.md` up to the repo root.

### Mods, docs and tests
- **`claude plugin validate --strict` passes (3bf2b6c, #786).** Declarations for imported `.mjs`, typed null
  checks, and the pane's separators keyed by index.
- **Docs and skills sweep (#849: #841, #773, #775, #836, #708, #786 in part).**
- **Tests.** Load flakes fixed from their own end condition (#835, #824, #816; #843, #814; #859; #927: #855, #845; #958:
  #951, #917, #906, #905, #909, #943); `worker.test.mjs` split into 8 files (#893, #873); the suite's run limit is
  60 min; golden-owner-session's grader judges four traced checks (#937).
- **CI (#936).** Tests run on GitHub-hosted `ubuntu-latest` again; the repo variable `CI_RUNS_ON` switches to the
  self-hosted runner.

`hooks/hooks.json` gains the `PreSkillShellCommand` skill shell guard. The hook budget B4 is now 15 / 4 (raised by
the master for #772).

## After updating
1. Update the onscope marketplace, then the onscope plugin on each Mac (Claude Code 2.1.332 or later); update
   gemini-review, qa-web, qa-cli, dev-ops, dev-backend, ux-ui and orca-bridge where used.
2. Run `/setup` again on a Mac where it never ran, so the `Bash(rm *)` deny is written.
3. In each repo with a qa-web config, run `qa.mjs init --refresh` once when asked.
4. Reload plugins, restart the master and rebrief running workers.

## Known issues
- The token cut of #960 is an estimate (about 46%, just under the 50% target); the master re-measures it one week
  after the merge.
- #846, #864, #867, #895 and #884 stay open for the items named on each.
- qa-web: two older real-browser dry runs fail the same way on 0.4.22 (#961); CI installs no Playwright.

## Release checks
- Tests on the release tree: see the PR (done-check `npm test` on the PR head).
- Guard replay: `node evals/guard-replay/replay.mjs`, see the PR.
- Golden: step 1 on the release commit, see the PR.
