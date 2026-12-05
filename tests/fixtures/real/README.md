# Real-data fixtures

Samples taken from a real machine, read-only, then redacted. Tests read them so a parser meets the shape Claude Code
really writes before a review does: twice a parser first met real data only in the master's review (ps lines with no
session id; a peer message with a header, a trailer and origin fields).

Captured 2026-11-06 with Claude Code 2.1.319 and cmux 0.65.2 on macOS.

**Refresh them when Claude Code (or cmux) changes a shape:** a new or renamed field, another wrapper around a peer
message, another process command line. Capture again with the commands below and redact the same way (next section).

Each sample is a `.ts` module, because `claude plugin test` loads only code files: its default export is the captured
JSON as it was (a JSON value is a TS expression), or the captured text as its lines joined back exactly. Node loads
them too.

| File | Source | What it shows | Read by |
| --- | --- | --- | --- |
| `peer-message.ts` | the master's transcript (`<config>/projects/<cwd slug>/<session>.jsonl`): the newest `type: "user"` entry with `origin.kind: "peer"`, as `{ origin, text: message.content }` | what `session.receive` gets: `origin` with `kind`, `from`, `verifiedPeerPid`, `msg_id`, `name`, `fromMode`, `body`; `text` with the preamble, the `<cross-session-message>` envelope and the trailer | pane: sender, report, STATUS |
| `ps-pid-command.ts` | `/bin/ps -A -ww -o pid=,command=`, claude lines only | background sessions run as `claude bg-spare --bg-spare …`, with no session id or name | pane: is a session still running |
| `ps-axo-pid-ppid-command.ts` | `ps -axo pid,ppid,command`, the header and claude lines only | the same processes with their parents | reference only |
| `claude-agents.ts` | `claude agents --json` | interactive entries (no `id`, no `state`) and background ones (`id`, the job id; `status` and `state`, such as `idle` with `blocked`) | pane: rows, lookup, wake (`stateOf`, `holds`) |
| `claude-agents-stalled.ts` | captured 2026-12-04 (Claude Code 2.1.336): `claude agents --json` entries of a background worker whose session died mid-turn (its restart after a usage-limit reset never came up), and of a probe session listed 1.7 s after `claude --bg` (2.2 s after `claude --resume <id> --bg`) and again once running; ids, names and folders made up | `dead`: listed for good as `state: working` with no `pid` and no `status`; `starting`: the same shape for a session's first ~2 s; `running`: that session with its `pid` and `status: idle` | `stalled`, `stopAndWake` (its `STALL_SETTLE_MS` wait), the inbox watch's `--nudge` line |
| `session-interactive.ts` | `<config>/sessions/<pid>.json` of `kind: "interactive"` (a session in tmux) | a session file with `tmux` | `map.mjs --take` (its sessions folder), `liveSessions`, worker.mjs `holderOf` (`realSession` in tests/lib/worker-fixture.mjs) |
| `session-bg.ts` | `<config>/sessions/<pid>.json` of `kind: "bg"` | a session file with `jobId`, the first 8 characters of its `sessionId` | `map.mjs --take` (its sessions folder), `liveSessions`, worker.mjs `holderOf` (`realSession` in tests/lib/worker-fixture.mjs) |
| `session-shell.ts` | captured 2026-11-08 (Claude Code 2.1.319) from a probe background session that ran a background Bash task and ended its turn on a question: its `claude agents --json` entry, `<config>/sessions/<pid>.json`, and the run fields of `<config>/jobs/<job>/state.json`; `midTurn` the same while its turn ran | turn over, one background shell running: the listing says `status: busy`, `state: blocked`; only the session file says `status: "shell"` (mid-turn: `busy`) | `shellOnly`, pane: held answer's reason and its stop press |
| `thread-waiting.ts` | a registered worker's thread file (`<onscope data>/domains/<domain>/threads/<name>.md`) with an open question | `waiting_on_owner`, `waiting_at`, `waiting_set` | `parseThread`, pane questions |
| `workers.ts` | `<onscope data>/workers.json` | three background workers | pane: registry |
| `pane-events.ts` | `<onscope data>/pane-events.jsonl`, the newest line of each kind | the event log the pane writes | pane: incident report |
| `wake-fork.ts` | `claude agents --json --all` (two entries), `<config>/daemon.log` and `<config>/jobs/<job>/state.json` (times only), `pane-events.jsonl` (the wake's lookup and outcome), of a wake that forked on 2026-11-06, plus the probe's timings | the listing drops a stopped session before its process ends (settled 2.3 s later); a wake in that gap starts a copy in the caller's folder named after the answer | `stopAndWake` (replayed on a clock) |
| `usage-limit.ts` | captured 2026-11-08 (Claude Code 2.1.319) from a background worker's transcript (`<config>/projects/<cwd slug>/<session>.jsonl`): the owner's typed answer, the usage-limit entry and the `turn_duration` line after it | a turn that ends on the usage limit: a synthetic `assistant` entry with `isApiErrorMessage`, `apiError: "usage_limit_reached"`, the reset as epoch seconds (`apiErrorParams.rate_limit_info.resetsAt`, `quotaLimits.resetsAt`) and the text `You've hit your 5-hour limit · resets 2:40am (Asia/Bangkok)` | `limitStop` (lib/limit.ts), pane: the limit row and its wake |

The files link up as they did on the machine: the peer message is from a registered worker, at the pid
`claude agents` lists for its session, and that worker's thread is the one with the open question.

## Redaction

- Names (sessions, workers, threads, the user, folders, window titles) become placeholders of the same length:
  `worker-gggg`, `owner`. `onscope`, `onscope-master` and Claude Code's own `claude-xx` names stay.
- Session and other UUIDs become `<0xa0000000 + n, in hex>-0000-4000-8000-<n, decimal, 12 digits>` (upper case where the source was), the same
  placeholder in every file; a job id stays the first 8 characters of its session's placeholder.
- Other hex ids (socket and settings hashes) become zero-padded counters of the same length.
- Pids become numbers with as many digits. One pid gets one placeholder wherever it appears (a ps line, an agents
  entry, a session file, a socket path, `verifiedPeerPid`, an event's `pid` or `found`), so the links between files
  hold. An older event about a worker's earlier process carries that process's own placeholder.
- Message text, questions, answers, thread prose, toasts and `outOfScope` become neutral words (`alpha bravo …`),
  keeping punctuation, brackets and ` ;; `; links become `https://example.com/x`. `owns` becomes `src/part-N/**`.
- Field names, key order, timestamps, versions and Claude Code's own text (the peer trailer) stay as captured.
- Left out on purpose: `cmux list-workspaces` (it carries the latest conversation message) and `ps -E` (a process
  environment may hold secrets). Never copy secrets, `.key` files or anyone's message text here.
