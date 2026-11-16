# onscope 0.3.41 release notes

**Hotfix: a master restarted with `restart.mjs --self` no longer stays running beside the new master (#247).**
The worker brief (`skills/master/brief.md`) and the hook list did not change, so no `--rebrief` is needed. The rules
page changed only its version header.

PRs in this release: #246, #247.

## What you will notice
- **Restarting the master leaves one master (#247).** `restart.mjs --self` now ends the master's own `claude` before
  tmux starts the new one in the same pane: SIGTERM, then SIGKILL if it still runs after 5 s. The process is found as
  the nearest `claude` ancestor of `restart.mjs` and matched by pid and start time, so another process that reuses the pid is not ended. When
  no such process (or no pane) is found, `--self` refuses and prints the line to type by hand.
- **Board sync (#246):** the backlog cards were brought up to date after #241 to #244. No code changed.

## Why
- **#247:** `tmux respawn-pane -k` only hangs the pane up. A master that lived through SIGHUP stayed up, idle beside the
  new master and still holding its thread, while the tool call running `restart.mjs` was the one ended, so its own
  check that the old session had ended never ran.

## Checks
- `npm test` (node and mod suites) on the release commit; see the PR for counts. GitHub CI is off for this repo until
  2026-12-01, so a local `npm test` stands in for it.
- No golden run: no golden case loads `restart.mjs` or the master skill.
- No guard replay: no guard changed.
