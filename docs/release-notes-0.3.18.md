# onscope 0.3.18 release notes

**Five small master-pane fixes.** A typed reply that cannot carry an approval now says so, an old store key
is cleared, reopening a session keeps your prompt suggestions, and incident files stay small and are pruned.
**One behaviour change:** the master pane (#109). The worker brief and the rules wording did not change, so
running workers need no rebrief. Restart the master once after updating so its pane runs 0.3.18.

PRs in this release: #109.

## What you will notice
- **A reply that cannot carry an approval says so (#109).** An `@worker` reply that names no question, sent
  while that worker is busy and has an open `[อนุมัติ]`, still goes to the master, now with a toast: the
  master's message cannot carry the approval, so answer it with the question's อื่นๆ or press a choice.
- **The old `masterPaneReplies` store key is cleared at load (#109).** Panes before 0.3.11 kept typed
  replies there; it was never read or cleared. The master's session start deletes it once, guarded so an
  engine without `$.store.delete` never stops the pane.
- **เปิดกลับมา keeps your prompt suggestions (#109).** Reopening a session no longer turns prompt
  suggestions off; the reason for it (the pane typed into reopened sessions) went in 0.3.11.
- **Incidents stay small (#109).** New incident files redact and then cut the drawn and pane text to 200
  characters, as the event log does, and incident files older than 30 days are removed with the event log's
  prune (first flush, then hourly).
- **`docs/formats.md` lists `version-check.json` (#109)** among the data files.

## Card board
- Synced in #109: four pane cards done, one added (the last outside use of the suggestions-off flag).

## Evals
- **Golden on 0.3.16 (3edf54f): 46/49, US$9.54** (`evals/RESULTS-golden-0.3.16.md`). Every case 3/3
  (`golden-test-mirrors-bug` 5/5) except `golden-wake-fork` 2/5. A skill fired in 2 of 49 runs, both
  `onscope:root-cause` in `golden-wake-fork`; both passed, and the 3 runs without it failed.
- **Not yet measured for #109:** no golden case covers the pane; #109 is checked by its tests (each new test
  fails with its fix removed).

## Known gaps, parked
- **Budget B7 still warns:** script lines 5,247 of 5,000 (unchanged), mods TSX 3,708 of 2,600 (3,686 in
  0.3.17; #109 added 22). Warn only; no limit was raised. B2 stays at 5,993 of 6,000 characters with no rule
  wording changed. B1 and B3-B6 pass.
