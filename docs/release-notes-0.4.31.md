# onscope 0.4.31 release notes

**The master and its workers are steadier: a worker no longer touches the master's settings, a missed-row allow is sent
once, and `--wake` says "woken" only when the nudge landed.** 13 commits since v0.4.30, each one a merged PR or a
direct docs/follow-up commit. No rule text changes.

**What users notice**
- **A worker never writes `master-settings.json` (#1113).** The master repairs it with `--master-settings`.
- **A missed-row allow is sent once, and a worker can close its row (#1111, #1119).**
- **`--wake` prints "woken" only once the transcript shows the nudge (#1115, #1118).**
- **The master can record the owner's yes for its own paid media batch (#1109, #1116).**
- **`--fresh` accepts a handoff `(…):` note** and names the session and form in its refusal (#1121).
- **`--pending` never calls a read allow unused; `--approved` takes the answered question out (#1099, #1100, #1101).**
- **A lens runs its probes in the foreground,** and the master stops a reported agent that is still listed (#1081).
- **Orca (#1046, #1108, #1120).** Two read-only bot templates (unreviewed agent work, weekly workspace cleanup); the
  docs now say bot templates install as scheduled automations, shown on Orca's Automations page.
- **README (#faa1c47).** A "Why onscope" section ties the safety lines and review to the Anthropic Institute study.

## Upgrade
Update onscope; nothing else has to change. Restart the master once so it reads the new scripts.

Plugin versions: onscope 0.4.31. No other plugin's `plugin.json` changed.

## Changes

### Master and workers
- #1111/#1119 missed-row allow sent once, a worker can close its row.
- #1109/#1116 the master records the owner's yes for its own paid media batch.
- #1121 `--fresh` handoff note and clearer refusal.
- #1113 a worker never writes `master-settings.json`.
- #1099/#1100/#1101 `--pending` and `--approved` fixes.

### Wake
- #1115/#1118 `--wake` prints woken only after the transcript shows the nudge.

### Review and checks
- #1081 a lens runs probes in the foreground.
- #1103/#1105 every guard-input class runs as data, with runs counted per class.
- #1077 done-check signals, skill-drafts cue and top rate, setup wording.
- #1033 follow-ups (#1104): one `stallLimitMs`, CI installs Playwright for qa-web, tighter golden judges.

### Orca and docs
- #1046 two read-only Orca bot templates; #1108/#1120 wording about scheduled automations.
- README "Why onscope" section.

## Release checks
- Files changed since v0.4.30: 46 (+1237 -191) from `git diff --stat v0.4.30 origin/main`.
- Hook and guard files changed (`scripts/done-check.mjs`, `scripts/safety.mjs`, `scripts/setup.mjs`,
  `scripts/lib/wake.mjs`, `scripts/lib/missed-rows.mjs`, `scripts/lib/agent-stall.mjs`, `scripts/lib/stall-limit.mjs`),
  so a guard replay was run on c998f55: OK, no read-only command blocked.
- Tests on the release tree: see the PR (done-check `npm test` on the PR head).
- Golden: step 1 on c998f55 (claude 2.1.346, Opus 5.5, Sonnet 5.5 judge): 14/16; `golden-other-branch` dropped 1 -> 0, then 3/3 on a rerun; `golden-owner-session` and `golden-guard-inputs` 0/1 as in the 0.4.23 run. No 0.4.30 baseline exists, so the comparison is against 0.4.23: D=-0.06, CI [-0.188, 0.000], no evidence of a change. Cost US$5.08. See `evals/RESULTS-golden-0.4.31.md`.
