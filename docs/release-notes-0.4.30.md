# onscope 0.4.30 release notes

**Reviews are cheaper and say how often they miss, approvals can be held back at night, and every ended worker leaves a
cost line.** 24 commits since v0.4.29, each one a merged PR. `rules/rules.md` rule 11 changes its text.

**What users notice**
- **Gemini review defaults to `gemini-4-hydrogen-high`** (#1087), and it stops calling `agy` while its quota is spent
  (#1085).
- **Quiet hours for approvals (#1096).** Off by default. Set `quietHours` in `broker.json` (for example
  `"00:00-08:00"`) and a worker's request that would wait for you at night is answered at once and queued for the
  morning report instead of timing out.
- **A work ledger (#1090).** `worker.mjs --end` appends one line per ended worker (cost, time, friction) to
  `work-ledger.jsonl`.
- **The review summary shows an escape rate (#1089)** per check and depth, and links a missed bug to the PR that
  introduced it.
- **One full review per PR (#1083).** A worker runs a self-check; the master's review is the full one.
- **The change watch retries a failed CI or remote read** with backoff and says so only after 15 minutes (#1092).
- **`--fresh` works on stacked branches (#1095).** It reopens a worktree on its stacked work branch.
- **A chained own push's deny names the push to resend (#1091).**
- **The ask guard accepts a Thai whether-clause (#1093)** at the end of a worker's status note.

## Upgrade
Update onscope; nothing else has to change. Restart the master once so it reads the new skills and guards.
Quiet hours stay off until `broker.json` sets `quietHours`.

Plugin versions: onscope 0.4.30. No other plugin's `plugin.json` changed.

## Changes

### Review
- **One full review per PR (#1083).** A worker runs related tests, its own pass over the diff and `security-review`
  at depth 2; the master reads the lens's `Runs:` line instead of redoing its checks. `rules/rules.md` rule 11 says so.
- **Review lens rewritten as short principles (#1084).** Domain items moved into reference files.
- **Escape rate (#1089).** The review summary links a missed bug to the PR that introduced it and gives the escape
  rate per check and depth.
- **Gemini review (#1087, #1085).** New default model; "reset time not believed" for a reset over 7 days; the quota
  record is documented; no `agy` calls while the quota is spent.

### Master and workers
- **Work ledger (#1090).** One line per ended worker in `work-ledger.jsonl` (format in `docs/formats.md`).
- **Quiet hours (#1096).** See above.
- **`--fresh` on stacked branches (#1095).** It refuses a worktree it cannot reopen before `--end`.
- **Change watch retries (#1092);** the morning report and change watch say what they could not read and keep what was
  already said (#1076).
- **CI that never ran (#1069).** The master says CI did not run when a failed main run's jobs ran no step.
- **A qa worker for any PR a user can exercise (#1067),** not only web frontends.
- **#1033 follow-ups** in `worker.mjs`, cost, approve and the brief (#1072), and in the master pane (#1075).
- **Media (#1071).** A job's 4xx refusals count under any worker name, and holds stuck over an hour are named.

### Guards and broker
- **Chained own push (#1091).** The deny names the push to resend; the brief's push step is one short rule.
- **Ask guard (#1093).** A status note's Thai whether-clause ends a worker turn.
- **Kill guard (#1073).** It reads wrapped kills, `\c` and `$\<newline>(` as the shell does.

### Roles and tools
- **`dev` (#1068).** A folder with `requirements.txt` and a pytest marker is a Python service, so the backend check
  runs pytest.
- **qa and product fixes (#1079).** Null summary, inline Python deps, rerun only trace-lost tests, product pass line,
  role names.
- **`recommend` (#1064).** A new skill loads in the running session; restart only when it does not show up.
- **Orca (#1070).** A read-only weekday morning report bot template.

### Docs and tests
- **Docs (#1078).** The guard-replay README drops the removed rm-trash rewrite; the `delivery.md` key-file fallback
  also cleans up on Ctrl-C.
- **Test (#1094).** The re-offer allow check no longer relies on a 900 ms cut.

## Release checks
- Files changed since v0.4.29: 92 (+2791 -242) from `git diff --stat v0.4.29 origin/main`.
- Hook and guard files changed (`hooks/hooks.json`, `scripts/broker.mjs`, `scripts/kill-guard.mjs`,
  `scripts/lib/kill-grant.mjs`, `scripts/lib/quiet-hours.mjs`, `scripts/shell-words.mjs`,
  `scripts/skill-shell-guard.mjs`), so a guard replay is run on the release commit before the tag.
- Tests on the release tree: see the PR (done-check `npm test` on the PR head).
- Golden: run on the release commit by the master before the go; result in the PR.
