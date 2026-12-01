# onscope 0.4.22 release notes

**Safer hooks and a QA role for command-line tools.** 19 commits since v0.4.21: two new guards (a kill guard and a
here-document guard), a secret scan that reads git commands more exactly, the owner's yes found when typed
mid-turn, a new `qa-cli` role plugin, Gemini review that logs every run, and folded rows for failed tool calls.

**Rules and the worker brief:** `rules/rules.md` changes only its version header. `rules/master.md` and
`skills/master/SKILL.md` gain the review-round rules, so restart the master and rebrief running
workers after updating.

Plugin versions: onscope 0.4.22, gemini-review 0.3.0 (was 0.2.0), qa-cli 0.1.0 (new). dev-app stays 0.1.2 and
orca-bridge 0.2.3. Every other plugin keeps its version.

PRs in this release: #828 (66251aa), #834 (034a714), #813 (702816a), #805 (ef3874b), #693 #781 #787 (e1c7e3f),
#763 (abc6999), #770 (3ae9102), and the commits listed below.

## Changes
- **Here-document guard (#828).** A new blocking Bash hook refuses a here-document that ends early because a line
  inside its body equals its delimiter, so the lines after it would run as commands. The reason names the fix: the
  Write tool, or an outer delimiter the body never contains. Every refusing hook (secret scan, kill guard,
  here-document guard, invest's private-words and broker-hosts) now checks its script exists; if it is gone, the
  hook refuses with a readable reason and lets through only a plain `kill`, `pgrep` or `ps`.
- **Kill guard (#805).** A new Bash hook refuses a `pkill` or `killall` that would reach another Claude Code
  session, after a sub-agent's `pkill -f` took down every session on a machine. Say "kill only the PIDs you
  started": plain `kill <pid>` is unchanged.
- **Review samples are data (#813).** The review lens no longer writes guard samples with a shell here-document or
  runs sample text as shell; samples are JSON data fed to the guard.
- **Owner's yes mid-turn (#763).** An approval typed while the master's turn runs, or before a peer message, is now
  found. An accepted suggestion, a peer, a notification or a meta entry still never approves.
- **Master pane (#693, #781, #787).** A held `[อนุมัติ]` press is recorded as soon as it is pressed, so
  `--approved` prints APPROVED at once even while the worker is busy; a worker stopped on a bare permission
  prompt shows in รอคุณ with a เปิด session button; master start says once when Claude Code turned fullscreen off.
- **Compact tool rows (#834).** With compact-tools on, a call that errored, was refused, did not run or was
  interrupted draws as one dim line with a short status; ctrl+o and `--verbose` still draw everything.
- **qa-cli (#770).** A new optional role plugin, `plugins/qa-cli`, QAs a command-line tool, script, library or
  Claude Code plugin black box against `qa/requirements.md`, each scenario in a throwaway HOME, config folder and
  git repo, with a session and budget cap for real headless Claude Code sessions. Registered in the marketplace.
- **Gemini review log (gemini-review 0.3.0).** Every run attempt is appended to `gemini-runs.jsonl` (no diff,
  finding or path); `worker.mjs --go` refuses a depth 1-2 head Gemini was never tried on (a failed run counts).
  The default timeout is 600 s. A plain number under a key ending in `pass` is no longer taken for a secret.
- **Secret scan.** `git merge-base` and similar read-only steps read as reads (#794); `git -C ~/folder` expands
  the `~`; each git step reads its options the way git does (#727, #728).
- **Broker.** A worker's own push followed only by reads (`git rev-parse`, `git log`, `tail -N`) runs unasked.
- **Master.** `worker.mjs --scope <name> --owns` now adds to a worker's files instead of replacing them
  (`--replace` sets the list). A PR read that flips between failing and working is said once a day (#762). Review
  rounds: a merge bar for every reviewer's findings, and one message per whole round with Cause, Repro and Fix
  guide for each.
- **Skill usage.** The summary shows unmeasured runs per skill and reads subagent transcripts as a fallback.
- **Tests.** Repo-wide walks list files with git so an ignored `tmp/` copy fails nothing; the session-start and
  restart tests give the same verdict under full-suite load; the qa-cli fixture no longer depends on today's date.

`hooks/hooks.json` gains the kill guard and the here-document guard. The hook budget B4 is now 14 / 4
(owner-approved).

## After updating
1. Update the onscope marketplace, then the onscope plugin on each Mac; update gemini-review to 0.3.0 where used.
2. Reload plugins, restart the master and rebrief running workers.

## Known issues
- Unchanged from 0.4.21 (see its release notes).

## Release checks
- Tests on the release tree: see the PR (done-check `npm test` on the PR head).
- Guard replay: `node evals/guard-replay/replay.mjs`, no STOP.
- Golden: run by the master.
