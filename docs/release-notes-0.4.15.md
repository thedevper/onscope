# onscope 0.4.15 release notes

**เปิด session wakes a background worker whose session has ended, and เปิดกลับมา refuses a session whose folder
is gone.** A small fix release: 1 PR since v0.4.14.

onscope's own behaviour changes only in one place (the PR names the rest of its files):
- the master pane's เปิด session and เปิดกลับมา (`mods/master-pane.tsx`: #642), with `docs/formats.md`
  updated to match.

No rules page, in-session skill (review, root-cause, git, safety), agent, eval or hook changed: `hooks/hooks.json`
is as in 0.4.14. The worker brief and the master skill did not change either, so running workers need no rebrief.

Plugin versions: onscope 0.4.15. orca-bridge (0.2.1), dev-web (0.1.4), dev-app (0.1.1), dev-backend (0.1.3),
dev-ops (0.1.3), qa-web (0.4.7), qa-app (0.1.1), qa-backend (0.1.0), po-pm (0.1.1), ux-ui (0.1.0) and every other plugin keep their versions: none of their files changed since 0.4.14.

PRs in this release: #642.

## What you will notice

### The master and its workers
- **เปิด session wakes a stopped worker and opens it (#642).** On a background worker whose session had ended (not
  listed, or listed with no process), the press only toasted and opened nothing, since there was no job to attach
  to. Now it reads the session listing fresh, wakes the worker the way an answer does (stop, then wake, keeping its
  saved options and settings), reads the listing again and attaches to the job it comes back as, in the same view
  path as before (an Orca tab under the master's card, else cmux, else Terminal). A listing it cannot read wakes
  nothing, since the worker may still be running; a failed wake opens nothing and says why; an entry still listed
  as ended just after the wake is never attached to; an Orca view left from before the session ended is dropped
  after the wake, before the new one is attached.
- **เปิดกลับมา checks the folder first (#642).** On a session whose folder was gone (a removed worktree), the press
  opened a tab that died at once. Now a missing folder shows a Thai toast, logs `reopen.refused` with `missing`,
  and opens nothing.

## After updating
1. Update the onscope marketplace, then the onscope plugin on each Mac.
2. Ask Claude to restart the master, so its master pane loads the new เปิด session and เปิดกลับมา.

## Known issue
- Still open from 0.4.14: the flaky test #639. `tests/orca-bridge/panel.test.mjs`'s "a failed claude agents read is
  said as failed, never as no sessions" waits a fixed 10 ms and can fail now and then under the load of a full
  `npm test`. It is a test timing issue, not a product fault; it passes on its own and in CI.

## Release checks
- `npm test` (node and mod suites) on the release tree but for these notes, which were written after it: 1734
  node and 568 mod tests pass, 0 fail; the PR names the run on its head.
- No golden run: nothing the golden suite loads changed since v0.4.14 (`git diff --stat v0.4.14 0483d4d` over
  `rules/`, `skills/review`, `skills/root-cause`, `skills/git`, `skills/safety`, `evals/`, `agents/` and `hooks/`
  is empty; this release changes only the version line of `rules/rules.md`). #642 touched `mods/`, `tests/` and
  `docs/formats.md` only, and no golden case loads the master pane.
- No guard replay: no guard (secret scan, redact, egress scan, rm-trash, safety-confirm) and no permission path of
  the broker changed since v0.4.14.
