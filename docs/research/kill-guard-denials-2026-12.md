# Kill guard denials, measured (2026-12)

Rule 7 asks whether a guard blocks wrongly more than it catches. This note measures `scripts/kill-guard.mjs` on one
development machine's own record and decides whether to tune one of its rules.

## Sample

- `guard-events.jsonl` (written since the guard log landed): no rows yet on that machine, because the installed plugin
  predates the log. Measure from it again once a release with the log has run for a while.
- Claude Code transcripts: every tool result that is the kill guard's deny. 89 denials, 75 unique commands,
  2026-12-01 to 2026-12-19. Lines that only quote the deny text (test output, source listings) were left out.
- Each unique command was replayed through `checkWhy` on the commit this note was written on, and each was read and
  classified by hand: **right** (it would have reached a claude process, another session's process or one of the
  owner's apps, or the target truly could not be read) or **wrong** (the target was the session's own process, or
  nothing was killed at all).

## Counts

| Rule | Unique | Still refused now | Right | Wrong | Unclear |
|---|---:|---:|---:|---:|---:|
| unreadable | 56 | 43 | 5 | 51 | 0 |
| outside-session | 18 | 8 (live process check) | 9 | 7 | 2 |
| never-kill | 1 | 0 (that process is gone) | 1 | 0 | 0 |
| kill-all, kill-group, target-unread, process-unread, grant-stale | 0 | 0 | 0 | 0 | 0 |

The 13 unreadable commands no longer refused were wrong blocks that later tunes already fixed. Of the 43 still refused:

- 5 right: a real kill whose targets come from a variable, a substitution or a pipe (`kill $PID`, `xargs kill`).
- 16 wrong by design: the tool's name inside an interpreter's code or a here-document that edits a test or source
  file. The guard cannot tell such text from code that runs the tool (`python3 -c` that calls it), so it refuses on
  purpose.
- 13 wrong: prose passed to the plugin's own scripts that quotes shell snippets with nested quotes.
- 7 wrong: test lines for the guards themselves (`sed`, `printf`, archive checks on guard cases).
- 2 wrong: a real `pkill -f "<pattern>$"` whose double-quoted pattern ends in a regex anchor; bash and zsh read that
  trailing `$` literally, but the word reader marks any `$` inside double quotes as an expansion.

Nearly all wrong unreadable blocks come from sessions that were building or testing the guards, whose commands quote
the tool's name all day; other projects' sessions hit none of them.

Outside-session: the 9 right ones are broad patterns (`pkill -f "<test runner> -- npm test"`, a shell-loop pattern)
that matched other workers' runs and shells, and one system daemon. The 7 wrong ones are the session's own background
job or dev server, started with `&` in an earlier call and reparented to pid 1, so its ancestry no longer reaches the
session. The deny already names the way out, and it works: `kill <pid>` of such a process is allowed (probed with a
reparented `sleep`).

## Decision

No code change. Wrong blocks are most of the unreadable rule, but they are the guard's chosen trade (text it cannot
tell from code) or come from guard development itself, and the deny text says how to write such a line. The
outside-session wrong blocks are not a majority and have a working way out. The one safe tune found, reading a `$`
just before a closing double quote as literal, belongs to the shared word reader (`scripts/shell-words.mjs`) and is
carded for its own change with both sides tested.
