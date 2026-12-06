# onscope 0.4.24 release notes

**A media role plugin, a phone layout for the master pane, a morning report, and a weekly follow-up issue.** 24 commits
since v0.4.23, each one merged PR. New: the `media` role plugin for paid image and video generation behind a money
gate, `worker.mjs --fresh`, a read-only morning report of stuck work, and a master pane that fits a phone (Orca
mobile) at 60 columns or fewer.

**What changes for you**
- **`media` role plugin (#896, #975; tests #1010).** Image and video generation that costs money, behind a money gate.
  It is new, so it starts at 0.1.0. Install it only where you want it.
- **Master pane on a phone (#966, #974; #618, #986).** At 60 columns or fewer the pane uses a phone layout, and a
  request card is short with half-row buttons.
- **Morning report (#1000).** `morning-report.mjs` writes a read-only report of what got stuck since the last one,
  with no model call. A launchd job at 07:30 is provided; you install it.
- **Limit-stopped workers wake a few at a time (#988).** Workers that stopped on a usage limit are woken in small,
  spaced groups instead of all at once.
- **Missed calls come back as one row (#823, #982).** A call denied while you were away is re-offered as one pane row.
- **Watch wakes on more (#1001).** The master wakes on a red default branch, a dead worker and a master that is down.
- **Leaner tool rows (#983, #999).** compact-tools drops the blank row above tool rows, call groups, peer messages and
  task notices, and pulls the prompt, reply and turn line up. The row saving is estimated, not measured.
- **Linux (#938, #970).** The test suite and the kill guard work on Linux.

**Rules and the worker brief:** `rules/rules.md` changes only its version header. `rules/master.md` rule 8 changes
(see below). `skills/master/brief.md` changes in two places: the context reader is now one `{{context}}` placeholder
the master fills in, and the approval paragraph's safety-switch sentence is reworded (#1005, #994). These change the
worker brief, so after updating the master runs `worker.mjs --rebrief all`.

**New master rules (#976).**
- **Weekly follow-up issue.** A review's leftover findings go as a comment on the one open issue "Follow-ups week of
  <Monday date>", no longer into one issue per merge. Only a real bug that ships gets its own issue.
- **Daily release.** The master releases once a day when anything merged that day, with no PR count; a hotfix for data
  loss, security or a bug blocking real work goes out at once.
- **Golden on the release commit only.** No PR waits for golden. A release with 2 or more behaviour changes gets one
  full run on the release commit, against the last release's result, and the owner is asked once per release.
- **Second reviewer only for risky rows.** The riskiest rows (approvals and relays of your answers, guards on merge,
  push, deploy or delete, money, auth and secrets) get the second reviewer; the rest get the lens review alone. This
  keeps the rule of 0.4.23; #976 only rewrites the golden plan, the merge bar and the master rules around it.

Plugin versions: onscope 0.4.24, gemini-review 0.4.1 (was 0.4.0), media 0.1.0 (new), orca-bridge 0.2.5 (was 0.2.4),
qa-backend 0.1.1 (was 0.1.0), qa-cli 0.1.2 (was 0.1.1), qa-web 0.4.9 (was 0.4.8). These are every plugin whose
shipped files changed since v0.4.23 (`git diff --name-only v0.4.23 origin/main`); the others keep their versions.
All but orca-bridge and media were already bumped by their own PRs.

## Changes

### Safety and guards
- **Kill guard (#939, #944; #985, #1007).** Only a repo script's prose words are narrowed; a backquote or `$(` inside
  quoted prose reads as text.
- **Secret scan (#992, #1009).** The scan budget starts at the hook's entry, not at import.
- **Gemini review 0.4.1 (#980, #1008).** An obvious placeholder is no secret on any path.

### Broker, approvals and the master
- **Chained own pushes (#981).** A worker's own push runs after `commit -a` and `git fetch` steps too.
- **One lease pattern (#962, #963, #964, #972).** The broker and approve share one lease pattern; the context reader
  and follow-up docs are tidied.
- **`worker.mjs --fresh` (#987).** Restarts a worker on its handoff.
- **Small follow-ups (#977).** Role fit, the stall limit, the safety guard and the gemini home.
- **`--pending` and `--approved` (#994, #1004).** `--pending` drops an allow the worker already read with `--approved`.
- **Recorded go (#1005).** A worker's GitHub-side merge and a go line need a recorded go.
- **Watch, morning report, limit wake (#1001, #1000, #988).** See above.
- **Master rules (#976).** See above.

### Master pane and display
- **Phone layout (#966, #974) and request card (#618, #986).**
- **compact-tools (#983, #999).**
- **Missed calls (#823, #982).**

### Role plugins
- **media 0.1.0 (#896, #975, #1010).** New plugin; #1010 adds tests for the fail-closed branches, no resend of a
  failed job and the cap boundary, and documents the media data files.
- **qa-web 0.4.9 (#961, #971).** A bug test whose trace is lost in both bug runs is listed once in `traceLost`.
- **qa-cli 0.1.2 and qa-backend 0.1.1 (#984).** qa-cli says what "before" means; qa-backend marks a fixed
  bug's test broken before its check.
- **orca-bridge 0.2.5 (#974, #986).** README only (phone layout).

### Tests
- **Linux (#938, #970).** See above.

## After updating
1. Update the onscope marketplace, then the onscope plugin on each Mac; update gemini-review, qa-web, qa-cli,
   qa-backend and orca-bridge where used, and add media where you want paid image or video generation.
2. Reload plugins, restart the master and run `worker.mjs --rebrief all`.

## Known issues
- The line saving of #983 is an estimate in rows, not measured.

## Release checks
- Tests on the release tree: see the PR (done-check `npm test` on the PR head).
- Guard replay: `node evals/guard-replay/replay.mjs`, see the PR.
- Golden: step 1 on the release commit, see the PR.
