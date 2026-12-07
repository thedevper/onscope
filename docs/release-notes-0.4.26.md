# onscope 0.4.26 release notes

**A one-time kill grant, a kill guard that reads bash 5.3's `${ cmd; }`, skill-draft lint and retire, and a media
role that holds each job to a headroom.** 5 commits since v0.4.25, each one merged PR. New: `scripts/kill-grant.mjs`,
where the owner's own order lets the master kill one process it did not start, once. The kill guard now also reads the
pids of a plain `kill`.

**What changes for you**
- **Kill grant (#1035; #1025).** `scripts/kill-grant.mjs --ask <pid>` (master session only) reads the live process and
  prints a grant id; `--grant <id>` records it only on the owner's own typed yes in the master transcript; `--list`
  shows the grants that stand. The master's one `kill [-<signal>] <pid>` line of the granted process is allowed once,
  within 10 minutes. Refused, grant or not: pid 1, `-1`, `0`, launchd, `claude daemon run`, any claude process, a
  process group whose leader is a claude, another user's process, and a pid ps cannot read. pkill and killall are
  unchanged: a grant never lets one through. Any other kill of the owner's own processes runs as before. A `kill <pid>`
  line now starts node in the hook (about 200-260 ms against 19 ms before; a non-kill line moves from 18-19 ms to
  20-23 ms). Not run end to end: a live master's kill passing after the grant in a real session.
- **Kill guard reads `${ cmd; }` (#1034; #1029).** Bash 5.3 and ksh93 run `${ cmd; }` and `${|cmd; }`; a command
  holding one is now marked unsure, and the command inside it is read as its own, like a `$( )`. Six clauses of the
  `$(( ))` reading that survived mutation now have tests; a mutation probe on the change kills 32 of 32 mutants.
  On 32,342 unique real commands, no kill-guard reading changed against main except one line that was already refused
  and gains a second unreadable entry. `docs/formats.md` names what is still not read.
- **Skill drafts, second slice (#1036; #657, part of it).** `write` lints a draft (the description is a cue, at most
  200 lines of steps, at most 20 open drafts) and warns, never refuses, when its name or description is near an
  existing skill. `adopt` marks the skill's frontmatter (`source-pr`, `source-version`, `adopted`). New
  `retire [<skill>] [--from <folder>]` lists adopted skills unused for 30 days or with the highest correction rate after
  10 known runs; removal stays a reviewed PR. The worker brief gains one line: write one skill draft after the merge
  and before `--end`, and say so in the last report.
- **Media role (#1038; #896).** A cost that `status` learns and the state `fetch` sets reach `spend.jsonl` even when
  onscope's data folder is gone. A job the provider refuses with a 4xx is sent once more; a second 4xx makes it failed
  for good (401, 408 and 429 never count). Before each job the submit stops unless what is left of the yes and of the
  cap each cover that job's estimate x 1.5 (`HEADROOM = 1.5`); a video sent but not yet costed holds its estimate x 1.5.
  The dry run prints `needUsd` and a `headroom` line. A paid submit still refuses without onscope. The live paid check
  stays open on #896: it needs the owner's key and yes.
- **Clock set back (#1037; #1027).** After a clock set back, the retry time of a wake not delivered and the transcript
  re-read time run from the new time, as the batch mark already did. Docs name the exception that an existing cmux
  local-tmux session named onscope-master is still used first in Orca, and a known limit (a clock set back and then put
  right starts a batch beside a running wake).

**Rules and the worker brief:** `rules/rules.md` changes only its version header. `skills/master/brief.md` changes in
one place: the skill-draft line (#1036). This changes the worker brief, so after updating the master runs
`worker.mjs --rebrief all`.

Plugin versions: onscope 0.4.26, media 0.1.1 (was 0.1.0). media is the only plugin whose shipped files changed since
v0.4.25 (`git diff --name-only v0.4.25 origin/main`); the others keep their versions. Its PR (#1038) did not bump it;
the release commit does.

## Changes

### Safety and guards
- **Kill grant (#1035; #1025).** See above; `hooks/hooks.json`'s sh prefilter also starts node for a plain `kill `
  word, and `docs/formats.md` has a Kill grants section.
- **Kill guard `${ cmd; }` (#1034; #1029).** See above. Limits named in `docs/formats.md`: only literal pids are read
  (`$PID`, `%1`, `$(pgrep …)` are not), a kill wrapped in another program's words (`sh -c 'kill 1'`, `xargs kill 1`) is
  not read, and the skill shell hook still starts the kill guard only for `pkill` or `killall`.

### Broker, approvals and the master
- **Clock set back (#1037; #1027).** See above; a test hook `live.skew` is added to the pane test kit.
- **Skill drafts (#1036; #657).** See above; `docs/skill-drafts.md` names the new checks.

### Role plugins
- **media 0.1.1 (#1038; #896).** See above; the README, `onscope-role.md` and the media skill say each change in a
  line, and `docs/formats.md` gives `spend.jsonl`'s `refused`.

## After updating
1. Update the onscope marketplace, then the onscope plugin on each Mac; update media where used.
2. Reload plugins, restart the master and run `worker.mjs --rebrief all`.

## Known issues
- #1035: whether Claude Code's own permission layer still stops a granted `kill` after the hook's allow is unchecked.
- #1036 (#657) stays open: patch drafts to an existing skill, and per-repo against core beyond `--into`.
- #1038 (#896) stays open: the first live paid media check.

## Release checks
- Tests on the release tree: see the PR (done-check `npm test` on the PR head).
- Guard replay: `node evals/guard-replay/replay.mjs`, 30152 Bash commands (12948 read-only) from the last 7 days,
  157 blocked, none of them read-only: OK.
- Golden: see the PR (the master's full run on the PR head).
