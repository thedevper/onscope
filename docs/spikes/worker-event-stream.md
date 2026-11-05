# Spike: workers as background sessions with one event stream each

Cards I1 + D1b. A study, not a product change. Question: can onscope stop reading terminals and typing into
them, and run workers as Claude Code background sessions with one structured event stream per worker?

Measured on 2026-11-06 on one macOS machine, Claude Code 2.1.318, Agent SDK 0.3.318. Throwaway sessions used
Haiku at low effort. Every check below was run; nothing in the findings is a guess unless it says
**not measured**. Raw notes and probe scripts: [`spikes/worker-event-stream/`](../../spikes/worker-event-stream/).

## Short answer

Yes, mostly. A background session (`claude --bg`) can run a whole worker. It works with `--worktree`, keeps
its options, and shows its state and its open question or approval in `claude agents --json` with no
terminal. **Two limits shape the design:**

1. **Only one non-terminal path counts as the owner speaking.** A `SendMessage` reaches the worker even while
   it is busy, in order, but it is always labelled as a peer's message. The one path that arrives as a real
   user message is `claude --resume <id> --bg "<text>"`, and it works only while the session is stopped.
2. **No single stream carries every event.** `claude agents --json` gives the state, the transcript JSONL
   gives the content, and the thread file already holds the questions. Only the Agent SDK gives one typed
   stream with everything, and it requires the SDK host to own the worker process.

**Recommendation:** option A below. Background workers, state from `claude agents --json`, answers sent by
the pane through stop-then-wake, approvals through the existing broker hook. The cost is about one
medium PR. Two prerequisites come first: re-run the trust check, and check whether the nested-bypass guard
lets `worker.mjs` start a bypass worker.

## How onscope does it today

Workers are interactive sessions in cmux workspaces, or in Terminal.app tabs as a fallback
(`skills/master/scripts/worker.mjs`). The pane reads the worker's prompt box from the screen (`cmux.mjs`
`draftOf`, `mods/lib/box.mjs`). To answer, it types the choice and presses Enter (`cmux.mjs`, or
`terminal.mjs` through osascript). Questions come from the worker's thread file (`waiting_on_owner`).
Approvals come from the `PermissionRequest` hook (`scripts/broker.mjs`), which queues each one for a press
in the pane.

History matters here. Versions 0.1.0 to 0.1.13 started workers with `claude --bg` and a claim token. Version
0.1.14 removed that because "it failed live with 'Workspace not trusted'". Version 0.1.20 stopped sending
answers by `SendMessage` because "Claude Code labels a message sent across sessions as a peer's, so workers
refused or second-guessed answers". Both reasons were checked again below.

## Part 1: a background worker

| # | Check | Command run | Observed | Verdict |
|---|---|---|---|---|
| 1a | `--bg` with `--worktree` | `claude --bg --worktree spike-ews-a --name spike-ews-a --model haiku --effort low --permission-mode manual "Say READY in one word, then stop."` | `Starting background service…` / `backgrounded · d9227961 · spike-ews-a`. cwd `<repo>/.claude/worktrees/spike-ews-a`, its own branch. Answered `READY`. | ✅ works |
| 1b | Settings and permission mode | Same as 1a; later `--permission-mode auto --settings <file>` | The transcript records `permission-mode: default` (`manual` is an alias). `auto` and the settings file took effect (see 1g). | ✅ |
| 1c | Listed in `claude agents --json` | `claude agents --json` | `{"id":"d9227961","kind":"background","sessionId":"d9227961-…","name":"spike-ews-a","cwd":"…/spike-ews-a","status":"idle","state":"done"}`. `--all` also lists stopped ones (`status: null`). | ✅ |
| 1d | Follow-up via `--resume --bg` while the session runs (idle) | `claude --resume <id> --bg "Say DONE4 and stop."` | `note: session d9227961 is already running in the background, so this started a copy as 0c46a485.` The copy runs in the **caller's** cwd, not the worktree, under a new name (an AI title). | ❌ forks a copy |
| 1e | Follow-up via `--resume --bg` while the session is stopped | `claude stop <id>`, then `claude --resume <id> --bg "Say DONE3 and stop."` | `note: woke session d9227961 with its saved options (--settings, --name, --effort, --permission-mode, --model).` Same id, same worktree, same mode. The text arrived as a plain **user** message, and it answered `DONE3`. | ✅ owner-grade input |
| 1f | Same, but with flags | `claude --resume <id> --bg --permission-mode manual --model haiku "…"` | `note: background session d9227961 keeps its own saved options, so the flags you passed started a copy as 7c8751ef.` | ⚠️ never pass flags on a wake |
| 1g | `SendMessage` while busy | Worker `auto` + `--settings {"crossSessionInbound":"accept"}`, busy in a 30 s Bash call; sent M1, then M2 | Transcript: `queue-operation enqueue` at 18:17:47.3 and 47.8, `remove` for both at 18:18:08 right after the `tool_result`, then `queued_command` M1 then M2, each wrapped `<cross-session-message from="uds:/tmp/cc-socks/<pid>.sock" from-name="…" from-mode="bypass">`. The model listed M1 then M2. | ✅ arrives while busy, in order; labelled peer |
| 1h | `SendMessage` to a worker in another permission class | From this bypass session to a `manual` worker and to an `auto` worker | Not delivered. `agents --json`: `"status":"waiting","waitingFor":"permission prompt","state":"blocked"`. Screen: "The sending session's permission mode class doesn't match this session's … Review it below, or set \"crossSessionInbound\" to \"accept\"" with Deny / Deliver. Transcript: `system/informational` "Held peer message". The sender later gets `[Cross-session delivery notice] … was held by that session`, then `… was not approved before expiry … Not delivered`, for all three test messages. | ⚠️ held behind a terminal dialog, then expires |
| 1i | A permission prompt, no attach | `manual` worker asked to run `touch spike-perm2.txt` | `agents --json`: `"status":"waiting","waitingFor":"permission prompt","state":"blocked"`. Transcript: last record `tool_use: Bash {command: "touch spike-perm2.txt"}` with no result. The dialog text (`1. Yes 2. Yes, and always allow … 3. No`) is only on the screen (`claude logs`). | ✅ visible; answer needs attach or a hook |
| 1j | A question, no attach | Woke with "Use the AskUserQuestion tool to ask me: pick A or B" | `agents --json`: `"waitingFor":"input needed","state":"blocked"`. Transcript: `tool_use: AskUserQuestion` with the questions and options in its input. | ✅ visible |
| 1k | Answer a question without attach | `claude stop <id>`; wait until `agents --json` no longer lists it; `claude --resume <id> --bg "A"` | Transcript: `tool_result: [Tool call interrupted: the session ended before this call's result was recorded`, then user `A`, then `รับ A แล้ว…`. | ✅ but the tool call is interrupted |
| 1l | Stop then wake at once | `claude stop <id>` then `claude --resume <id> --bg "A"` right away | `already running … started a copy as 7af02a54`. `stop` returns before the process is gone. | ⚠️ race: wait for `agents --json` |
| 1m | Respawn | `claude respawn d9227961` | `respawned d9227961`. Same id, sessionId and cwd; new pid (a pre-warmed spare). | ✅ |
| 1n | Survive a restart of the background service | `kill -TERM <daemon pid>` (only the spike session ran under it) | The session process survives (its pty host is reparented to pid 1) and is still listed idle. `claude logs` fails: `connect ENOENT /tmp/cc-daemon-501/<h>/control.sock`. `claude stop` still works. A later wake (`--resume <id> --bg "Say BACK"`) starts a new service, wakes the session with its saved options, and it answered `BACK`. | ✅ conversation survives; the live process is orphaned until stopped |
| 1o | Survive a machine reboot | not run | **not measured** (1n is the closest). Sessions are files plus saved options, so a wake after a reboot should work; untested. | — |
| 1p | `--bg` with `-p` | `claude --bg -p --output-format stream-json "Say X"` | `--bg and --print conflict: --print never starts the interactive session that claude agents attaches to`. | ❌ no stream-json for a bg session |
| 1q | Trust (the 0.1.14 failure) | 1a, in this repo, which is already trusted | No trust error. An untrusted folder was **not measured**. | ⚠️ re-check before building |

What the setup taught:

- **Call the real binary, not the cmux shim.** Inside cmux, the `claude` first on PATH is cmux's wrapper
  (`~/.cmuxterm/cmux-cli-shims/<id>/claude`). It injects `--session-id` and `--settings`, so every wake
  counted as "flags passed" and forked a copy (the first warning was `--bg manages the session id; ignoring
  --session-id`). `worker.mjs` already records the real binary for the master (release 0.1.2).
- **The background service** is `claude daemon run --origin transient`, which starts one
  `claude bg-pty-host` per session and keeps pre-warmed `bg-spare` processes. It starts on demand
  ("Starting background service…") and exits when nothing runs.
- Background sessions load the user's plugins and hooks. The onscope SessionStart, UserPromptSubmit, Stop and
  PreToolUse hooks all ran. `broker.mjs` already notes that environment variables do not reach hooks in
  `--bg` sessions, so configuration must come from files.
- From a bypass session, onscope's own mod refused `claude --bg … --permission-mode bypassPermissions`
  ("a nested claude may not skip permissions"). It was not worked around. Whether it also stops
  `worker.mjs`, which starts processes from node rather than from a Bash command, is **not measured**.

## Part 2: which stream gives the master its events

The master needs five things for each worker: **state** (working, idle, waiting), **question asked**,
**approval asked**, **report** (the last message), and **cost**.

| Source | State | Question | Approval asked | Report | Cost | How reliable |
|---|---|---|---|---|---|---|
| `claude agents --json` (poll) | ✅ `status` idle/busy/waiting, `state` working/blocked/done | ✅ `waitingFor: "input needed"` (that a question is open, not its text) | ✅ `waitingFor: "permission prompt"`, but a held peer message reads the same (1h) | ❌ | ❌ | Documented "for scripting". Polling, 0.16 s per call (`time claude agents --json`). Matched the transcript every time in this spike. |
| Transcript JSONL `~/.claude/projects/<cwd-slug>/<sessionId>.jsonl` (tail) | ⚠️ `system/turn_duration` (with `sessionKind: "bg"`) marks a turn's end; no "waiting" record | ✅ `tool_use: AskUserQuestion` with its full input | ⚠️ a `tool_use` with no result, which looks the same as a tool that is still running | ✅ assistant text | ⚠️ tokens per message (`usage`), no USD | Append-only and complete, but the format is undocumented. It holds many internal records (`api-request-shape`, `atis-latch`, `queue-operation`…), and onscope has already been caught by a wrong assumption about it (owner 2026-11-04). |
| `claude logs <id>` | ❌ | ❌ | ❌ | ❌ | ❌ | Raw ANSI screen bytes, so it is screen-scraping again. It also fails once the service dies (1n). Not usable. |
| `claude -p --input-format stream-json --output-format stream-json --verbose` | ⚠️ implied: `result` ends each turn | via `--permission-prompt-tool` (an MCP tool) or the host control protocol | same | ✅ `assistant`, `result.result` | ✅ `result.total_cost_usd` per turn (0.00365 and 0.00463 USD for two one-word turns) | Typed and documented. Two queued input lines got two results in order. But it cannot be `--bg` (1p): the process is the master's child and dies with it. |
| Agent SDK `query()` with streaming input | ✅ `system/session_state_changed` `running` → `requires_action` → `running`, only with `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` | ✅ `canUseTool("AskUserQuestion", {questions…})`, answered with `updatedInput.answers` | ✅ `canUseTool("Bash", {command…})` → allow/deny | ✅ | ✅ `result.total_cost_usd` (0.0048 USD for the whole probe) | Typed and the most complete. A second user message sent mid-turn was folded in at the next tool round as a **user** message (it answered `SECOND`). The worker lives inside the SDK host process. The package licence is "SEE LICENSE IN README.md" (Anthropic's terms, not MIT). |

SDK probe output (`spikes/worker-event-stream/sdk-out2.txt`, trimmed):

```
0.2s system/session_state_changed running
2.4s system/session_state_changed requires_action
2.4s canUseTool Bash {"command":"echo hi > probe.txt",…}
2.4s system/session_state_changed running
6.2s system/session_state_changed requires_action
6.2s canUseTool AskUserQuestion {"questions":[{"question":"Pick A or B.",…
6.2s system/session_state_changed running
7.6s assistant text:SECOND …
7.6s result/success {"num_turns":3,"total_cost_usd":0.00113926,…}
```

**References.** Two other tools solve the same problem with one typed stream per agent, and both are MIT:

- **Pi's RPC mode** ([earendil-works/pi](https://github.com/earendil-works/pi), `docs/rpc.md`, by Mario
  Zechner and contributors, MIT) runs the agent as a child process over JSONL. Commands carry an `id`,
  responses repeat it, and session events stream on stdout. A prompt sent while busy must say `steer` or
  `followUp`, and the client waits for `agent_settled` rather than `agent_end`.
- **T3 Code's orchestrator** ([pingdotgg/t3code](https://github.com/pingdotgg/t3code), MIT) wraps each
  provider's native events into its own sequenced orchestration events, persists them event-sourced, and
  pushes them to clients.

The lesson from both, adapted here and not copied: own a normalised, sequenced event log per worker, built
from whatever the provider emits, rather than reading the provider's internals. They are credited here
because only ideas were borrowed, with no code. Before any of this becomes a product change, add both to
`CREDITS.md` (rule 13).

## Part 3: what carries the owner's authority

Measured: the receiving Claude sees three kinds of input.

| Path | What the worker sees | Who can trigger it |
|---|---|---|
| Typing into its prompt (today's pane), the owner attaching (`claude attach`) | a user message | the pane on a press; the owner |
| `claude --resume <id> --bg "<text>"` on a stopped session (1e, 1k); SDK streaming input or a `canUseTool` reply | **a user message**, which it cannot tell apart from typing | any process that can run `claude`, including the master Claude through Bash |
| `SendMessage` | `<cross-session-message from=… from-mode=…>`, a peer's message; held for a human when the permission class differs (1h) | any session |

So the premise "only typing or attaching carries authority" needs one correction: **wake-with-text carries
it too.** None of these paths proves that the owner pressed anything. The worker only sees that the input
did not come from a peer. Authority therefore rests on **who is allowed to fire the path**, which is the same
position as today: the master Claude could run `terminal.mjs send` just as it could run `claude --resume`.
Workers are right to distrust peer messages, and that labelling does not change.

**Smallest design that keeps the line where it is:**

1. **Approvals:** keep `scripts/broker.mjs` (`PermissionRequest` hook, nonce, decision written only by a
   pane press). Hooks run in background sessions (seen in every spike transcript). The broker comment
   already records that a background worker must get a deny on every failure, because nobody sits at its
   native dialog. No terminal is involved.
2. **Answers to questions:** workers already ask through `waiting_on_owner` and end their turn, so they are
   idle when an answer is due. Only the pane sends an answer: `claude stop <id>`, poll `agents --json` until
   the session is gone, then `claude --resume <sessionId> --bg "<answer>"` with the real binary and no
   flags. While the worker is busy, the pane holds the answer, as it does today with a draft in the box.
   AskUserQuestion stays banned for workers, because a wake interrupts that call (1k).
3. **Master follow-ups** stay on `SendMessage`. Peer is the right label for the master's words. Workers need
   `crossSessionInbound: "accept"` in their settings, or the same permission class as the master; otherwise
   every master message waits on a dialog no one sees (1h).
4. Keep the rule that **the master never runs the wake command for an answer**. It is the same rule as
   never typing for the owner today, and still a rule, not a wall.

## Options and cost

| | What | Gains | Costs and risks |
|---|---|---|---|
| **A (recommended)** | Workers as `claude --bg --worktree <name> --name <name>` (real binary). The pane reads `claude agents --json` for state and the thread for questions; it tails the transcript only for the last assistant text. Answers go by stop-then-wake (Part 3), approvals by the broker. | No cmux or Terminal dependency, no osascript, no screen reading. Workers survive the master and the pane closing. The owner can still `claude attach`. | Removes up to about 220 lines (`cmux.mjs` 50, `cmux-ids.mjs` 38, `terminal.mjs` 102, `box.mjs` 33; `restart.mjs` uses some of them) and changes `worker.mjs`'s start path plus the pane's send path: about one medium PR with tests. Each answer costs a restart (about 3 s from wake to answer in 1e, SessionStart hooks included; prompt-cache reuse across a wake is **not measured**). Open risks: trust in a new folder (1q), the nested-bypass guard (Part 1), and an orphaned process after a service crash (1n). |
| B | An onscope Agent SDK host that owns every worker | One typed stream per worker with state, question, approval, report and cost. Approvals and answers become callbacks. | A new long-lived process to keep alive; workers die with it. A runtime dependency under Anthropic's licence in an MIT plugin with no dependencies today. The largest change. Revisit only if A's polling falls short. |
| C | `claude -p` stream-json children | Typed events with cost | Same lifetime problem as B, but with a hand-rolled protocol and no `--bg`. Not recommended. |

## Cleanup

Everything this spike created was removed. Checked afterwards: `claude agents --json --all` lists no
background sessions, no `claude daemon` or `bg-*` process remains, and `git worktree list` and
`git branch --list '*spike-ews*'` show nothing.

| Made | Kind | Removed by |
|---|---|---|
| d9227961 `spike-ews-a` + worktree `spike-ews-a` | bg session + worktree | `claude rm d9227961` (removed the worktree) |
| 2a070cb7, 7c8751ef, ba129e0b | accidental copies (cmux shim), cwd = this worker's worktree | `claude rm` each |
| 0c46a485, 7af02a54 | copies from 1d and 1l | `claude rm` each |
| aa6e8924 `spike-ews-b` + worktree | bg session + worktree | `claude rm aa6e8924` |
| 3499db19 `spike-ews-c` + worktree | bg session + worktree | `claude rm 3499db19` |
| `spike-perm.txt` written by a copy into this worktree | file | moved to Trash |
| SDK probe sessions | `persistSession: false`, run in a scratch folder | nothing kept |

Left in place: the spike transcripts under `~/.claude/projects/` (three `…-spike-ews-{a,b,c}` folders, plus
four copy transcripts in this worker's project folder). They are Claude Code's own runtime data, and this
session's worktree guard refused to delete them; the owner can move them to the Trash.
