# Native-first audit (rule 8)

Report only, no code change. Board card: LATER "native-first audit" (main f362ace). Checked 2026-11-12 on
macOS against Claude Code **2.1.322** (`claude --version`), onscope 0.3.33.

**Sources.** Every doc below is the `.md` form of code.claude.com/docs/en/<page>, fetched 2026-11-12 (07:18 UTC).
Pages: agent-view, cross-session-messaging, hooks, interactive-mode, settings-reference, permission-modes,
output-styles, plugins-reference, plugins/components, discover-plugins, commands, workflows, memory, statusline,
checkpointing, claude-directory, agent-teams, goal. CLI evidence comes from `claude --help`, `claude agents --help`,
`claude agents --json`, `claude plugin --help` and `claude plugin details onscope`, run the same day.
Usage numbers come from this machine's pane event log (`<data>/pane-events*.jsonl`, 2026-11-05 to 2026-11-12, 5,039
events). Line counts come from `wc -l` at f362ace.

**Verdicts.** *delete*: native does the job and nothing of ours is needed. *replace*: swap ours for the native
feature. *keep*: native does not cover the need, and the reason is given.

## 1. What Claude Code now does natively (the short version)

- **Agent view and the supervisor** (agent-view): `claude agents` groups background sessions as Needs input, Working,
  Ready for review (an open PR) and Completed. **Peek and reply** sends the owner's own message to a session. A
  supervisor restarts a crashed session. `claude rm` deletes a session and its worktree when that is safe (it keeps
  one with uncommitted or unpushed work). `claude respawn` restarts background sessions onto a new binary.
- **`claude agents --json`** is "the supported way to read session state from outside Claude Code". It gives
  `state` (working/blocked/done/failed/stopped), `status` (busy/waiting/idle) and `waitingFor`. The agent-view page
  says to use it "rather than the files under `~/.claude/jobs/`". Measured: 0.26 s per call.
- **Notification hook** `agent_needs_input` / `agent_completed` fires "only while agent view is open in a
  terminal" (hooks, Notification table).
- **`SendMessage` `notify_when_idle`** (cross-session-messaging, v2.1.236+): one notice when a session on this machine
  next goes idle or exits, dropped after 12 hours. Only the main conversation can subscribe.
- **`crossSessionInbound`** is `accept | hold | refuse` per receiving session, with no per-sender choice
  (settings-reference). A peer message "can't approve anything" (cross-session-messaging).
- **Auto-continue at a usage limit** (`autoContinueAtUsageLimit`, v2.1.234+, default on), but "Claude Code doesn't
  offer the wait at all in these cases: **Background sessions and `-p` runs**" (interactive-mode, "Start a wait
  yourself").
- **Plugin output styles**, where `output-styles/` is a default plugin folder and `force-for-plugin` exists
  (output-styles, plugins-reference).
- **Plugin `bin/`**: these files go on the Bash tool's PATH. But "claude.ai and Cowork don't install a plugin that has a
  top-level `bin/` directory" (plugins/components, Executables).
- **`${CLAUDE_PLUGIN_DATA}`**: a data folder kept across updates, but deleted on uninstall (plugins-reference).
- **`/deep-research`** is a bundled workflow that "runs only when you invoke it" (commands, workflows).
- **`/restart`** (v2.1.288+, Pro/Max/Ultra plan, native install on macOS or Linux) restarts and resumes this session
  (commands).
- **Marketplace auto-update** is "off by default" for third-party marketplaces (discover-plugins). On this machine
  `known_marketplaces.json` has no `autoUpdate` for `onscope`.
- **Auto memory** is per project: a `MEMORY.md` index whose first 200 lines or 25 KB load (memory).
- **`claude plugin details onscope`** estimates "Always-on ~1,192 tok". It lists the hooks as "harness-only, no
  model context cost".

## 2. Part by part

| # | onscope part (lines) | Native equivalent | Coverage of onscope's need | Evidence | Verdict |
|---|---|---|---|---|---|
| 1 | SessionStart rules + memory injection, `scripts/session-start.mjs` (146) | CLAUDE.md / `.claude/rules`; auto memory; plugin `settings.json` (only `agent` and `subagentStatusLine` take effect) | None for a plugin: a plugin cannot ship CLAUDE.md or rules, and SessionStart `additionalContext` is the documented route | plugins/components "Default settings"; hooks "SessionStart decision control" | **keep**: the only route a plugin has |
| 1a | Its version-warn line, `versionLine`/`remoteTags` (~42 src, ~95 test in `tests/session-start.test.mjs`) | Marketplace auto-update, with `Plugin updated … /reload-plugins` | Full when auto-update is on. It is off by default for third-party marketplaces, and off here today | discover-plugins "Auto-update" (off by default for third-party); `known_marketplaces.json` onscope `autoUpdate`: unset | **delete** once the owner's onscope marketplace has auto-update on (master item 5, in progress) **and** the README tells public users to turn it on. Until then keep |
| 2 | SubagentStart short block (same file, `--subagent`) | Agent definitions' own prompt; nothing injects into every subagent | None | hooks "SubagentStart" | **keep** |
| 3 | Autosave journal, `scripts/journal.mjs` (65), 5 async hooks | Transcripts; `/rewind` checkpoints; `/recap` | Partial. Transcripts exist, but nothing native feeds the 💾 mark, the ON SCOPE strip (edits per worker) or the safety-switch yes (UserPromptSubmit) | checkpointing (Bash changes not tracked); commands `/recap` | **keep**: three onscope parts read it |
| 4 | Secret scan before commit/push, `scripts/secret-scan.mjs` (492) + `shell-words.mjs` (194) | None. Sandbox `credentials` masks env secrets in network requests; nothing scans a commit | None | sandboxing "credentials"; no commit-scan feature in hooks/permissions | **keep** |
| 5 | Broker: PermissionRequest → pane card, `scripts/broker.mjs` (183) + `mods/lib/requests.ts` (149) | Agent view Needs input (`waitingFor: permission prompt`); answer by attaching (`→`); Notification `permission_prompt` | Partial. Native shows the wait, but "replying doesn't answer it … attach with `→`", one session at a time, and agent view is its own screen | agent-view "Peek and reply"; pane log: 20 request cards drawn (4 plain, 9 destructive, 7 decided) in 7 days | **keep**: used every week, and native needs an attach per worker |
| 6 | Master SessionStart, `skills/master/scripts/master-start.mjs` (131) | None (worker claim, master page, settings repair) | None | n/a | **keep** |
| 7 | Peer guard, `scripts/peer-guard.mjs` (95) | `crossSessionInbound` accept/hold/refuse | Partial. Native filters by mode class, not by sender, and onscope must let **only the master** through | settings-reference `crossSessionInbound` (no sender field); cross-session-messaging "Control inbound messages" | **keep** |
| 8 | Destination band + 💾 mark, `mods/band.tsx` (110) | Status line; `/goal` (a completion condition with an evaluator) | None. Native has no thread destination to show; `/goal` drives turns, it does not show the destination | statusline; goal | **keep** |
| 9 | rm → Trash guard, `mods/rm-trash.tsx` (194) + `scripts/delete-match.mjs` (348) | Deny rules; `/rewind`; the auto-mode classifier | None in bypassPermissions: workers and the master run in it, `/rewind` does not track Bash changes, and the classifier is auto mode only | checkpointing "Bash command changes not tracked"; permission-modes | **keep**. A false block was seen during this audit (§4) |
| 10 | Master pane, `mods/master-pane.tsx` (2,743) + `mods/lib/*` (905) | Agent view | Split below by feature | | |
| 10a | Worker rows and state | `claude agents --json` (already what the pane reads) | Full for the state; onscope adds the thread's Next/Check | agent-view "List sessions as JSON"; `live.mjs` uses it | **keep** (already native) |
| 10b | Question answers + stop-then-wake, `scripts/lib/wake.mjs` (276) | Peek and reply (the owner's own message); `claude --resume <id> --bg` | Partial. Peek reply is agent-view UI, not scriptable. `--resume --bg` on a running session still "starts a copy and says so" | `claude --help` (`--bg`); agent-view v2.1.257; pane log: 215 answer presses, 210 wakes | **keep**. Card: name peek reply as the owner's fallback |
| 10c | Stall detection (`STALL_MINUTES` 15) | None. Agent view refreshes a busy row's summary "every few minutes" but raises no alarm | None | agent-view "Row summaries"; pane log: 76 stalled draws | **keep** |
| 10d | Usage-limit wake, `mods/lib/limit.ts` (91) | `autoContinueAtUsageLimit` | **None for workers**: no wait is offered in background sessions | interactive-mode "Start a wait yourself" | **keep** |
| 10e | Quota header and 90%/100% toasts | Mods API `SessionRateLimit`; status line `rate_limits.*`; `/usage` | Full for the data (the pane already reads the native value); the toasts are ours | statusline fields; master-pane imports `SessionRateLimit` | **keep** (thin, already native data) |
| 10f | Reports tab, `mods/lib/reports.ts` (120) | Agent view "Ready for review" (open PR, failing checks) and Completed rows | Partial. Native shows the PR, not the worker's report text or Check line | agent-view "Organize the list", "Pull request status" | **keep** (owner asked for it, 2026-11-05) |
| 10g | Unreported-done rows | Agent view Completed group | Partial. Native does not know onscope's "done but not reported to the master" | pane log: 1,454 draws, the most-drawn item | **keep** |
| 10h | เปิด session / เปิดกลับมา, `skills/master/scripts/terminal.mjs` (24) | `claude attach`; agent view `→` | Partial. Native attaches in place, while the master pane holds the terminal, so a new window is still needed | agent-view "Attach to a session" | **keep** |
| 10i | Event log + incident file, `mods/lib/events.ts` (125) | `/debug`, `/feedback`, the debug log | None for the pane's own decisions | commands `/debug` | **keep** |
| 10j | ON SCOPE strip, `mods/lib/scope.ts` (95) | None | None | n/a | **keep** |
| 11 | Worker start, `skills/master/scripts/worker.mjs` (860) | `claude --bg --worktree --name --settings` (what it calls) | Full for the process; the brief, registry and claim are onscope's | `claude --help` | **keep** |
| 11a | `worker.mjs --end`: `claude stop`, then out of the registry | `claude rm` (stop, plus remove the worktree only when it is safe) | Native does more: our `--end` leaves the worktree behind | agent-view "What deleting a session removes" | **replace** the stop with `claude rm` (an addition, no lines saved; card) |
| 12 | Registry `workers.json`, `skills/master/scripts/registry.mjs` (78) | `claude agents --json` (name, sessionId, cwd, state) | Partial. No domain, thread, owns, brief or claim token | `claude agents --json` output | **keep** |
| 13 | Live-session reader `liveSessions`, `scripts/lib/sessions.mjs` (64), reading `<config>/sessions/<pid>.json` | `claude agents --json` | Full for pid, name and kind. Not for `messagingSocketPath`, which peer-guard needs | claude-directory: `sessions/` "used to detect concurrent sessions and crashes" (no format given); agent-view calls the JSON command the supported interface | **replace** in non-hook callers (worker.mjs, map `--take`); **keep** in hooks (peer-guard needs the socket path, broker needs speed) |
| 14 | Master self-restart, `skills/master/scripts/restart.mjs` (157, test 121) | `/restart` (resumes this session); `claude respawn` (background) | Likely full, **unverified**: the doc says it "applies an installed update" but not whether it keeps `--settings <file>`, `--name` and the mode. It needs a Pro/Max/Ultra plan and a native install, and the owner types it | commands `/restart` | **replace** after one probe that a restarted master keeps its settings file, name and mode. Rule 1 already allows `/restart` as a typed command |
| 15 | Version-proof shims, `skills/master/scripts/shim.mjs` (75) | Plugin `bin/` on PATH | Partial. A `bin/` folder keeps claude.ai/Cowork from installing the plugin (against the pre-public card), and the pane runs scripts outside the Bash tool | plugins/components "Executables" | **keep** |
| 16 | onscope data dir `<config>/onscope` | `${CLAUDE_PLUGIN_DATA}` | Full in kind, but it is deleted on uninstall, and moving means a data migration | plugins-reference "Environment variables" | **keep** (not worth a migration) |
| 17 | `git` skill (43) | None | None | n/a | **keep** |
| 18 | `map` skill + `map.mjs`/`store.mjs`/`scan.mjs` (1,169) | Auto memory (`MEMORY.md`, per project) | Partial. No threads, domains across repos, expiry, waiting questions or pane feed. Note: both memories run side by side in the owner's sessions | memory "Auto memory" | **keep** |
| 19 | `master` skill (78) | Agent view; agent teams (experimental, off by default); Projects (cloud) | Partial. Teams are experimental, Projects are cloud-only, and agent view has no briefs, ownership or approvals | agent-teams (needs `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`) | **keep** |
| 20 | `persona` presets, `output-styles/*.md` (78) | Plugin output styles | Full: the presets **are** the native mechanism | output-styles; plugins-reference `outputStyles` | **keep** (already native) |
| 20a | `persona` mix composer, `scripts/compose.mjs` (121, test 183) | A custom output style file ("Create a custom output style"), `/output-style`, `/config` | Full for the outcome (Claude can write one style file). Not used on this machine: no `~/.claude/output-styles/`, no `outputStyle` in settings | output-styles "Create a custom output style"; `ls ~/.claude/output-styles` (missing) | **delete** the `--name` mix path, keep `--use` (or let Claude write `outputStyle` itself) |
| 21 | `recommend` skill + `recommend.mjs` (178) | `/plugin` Discover tab, marketplaces | Partial. Native lists plugins; it does not match a project's files to a catalog | discover-plugins | **keep** |
| 22 | `research` skill (27) | `/deep-research` (bundled workflow); WebSearch `extended` | Full for the "deep" row. Quick and standard are WebSearch plus subagents, already native tools | commands `/deep-research`; workflows "Bundled workflows" | **replace** the deep row with `/deep-research` (the owner types it, or asks for a workflow). Keep quick and standard |
| 23 | `review` skill + `review-lens` agent + `log.mjs` (171) | `/code-review`, `/simplify`, `/security-review` (already called) | Partial. Built-in reviewers do not see onscope's rules (the lens's job) | commands | **keep** (already uses native) |
| 24 | `root-cause` skill (48) | `/debug` (Claude Code's own runtime only) | None | commands `/debug` | **keep** |
| 25 | `safety` switches, `safety.mjs` (559) + `safety-confirm.mjs` (256) | Permission rules (`ask`/`allow`/`deny`), `/permissions` | Partial. Native has no per-repo switch tied to the owner's typed yes | permissions | **keep** |
| 26 | `setup` skill + `setup.mjs` (227) | None (settings edit by hand or `/config`) | None | n/a | **keep** |
| 27 | Budget check B1, `scripts/budget-check.mjs` (185) | `claude plugin details` ("Always-on ~1,192 tok") | **Wrong for us**: it lists the hooks as "no model context cost", yet the SessionStart hook injects the rules page and memory, which is what B1 measures | `claude plugin details onscope` output | **keep** |
| 28 | Golden report, `scripts/golden-report.mjs` (168) | `claude plugin eval` | Partial. The eval gives no run-to-run comparison or CI (board card, #178) | `claude plugin eval --help` | **keep** |
| 29 | Polling `claude agents --json` (pane, 1 s / 5 s TTL) | Notification `agent_needs_input`/`agent_completed`; `notify_when_idle` | Partial. The hook fires only while agent view is open; `notify_when_idle` is one notice per subscription and cannot carry a pane's live state | hooks Notification table; cross-session-messaging "Limits" | **keep** polling (the supported interface) |

## 3. Ranked deletions

Ranked by lines removed per unit of risk. Lines are estimates (source + tests) from `wc -l` and a read of the code
at f362ace.

| Rank | Deletion | Est. lines removed | Risk | Precondition |
|---|---|---|---|---|
| 1 | `compose.mjs` mix path (`--name`, trait tables, the composed-file write) and its tests; persona SKILL step "mix" | ~70 src + ~100 test + ~6 skill | **Low**: no composed persona exists here, and Claude can write one style file by the native doc. Public users lose a one-command composer | none |
| 2 | Master self-restart `restart.mjs --self` and its tests, replaced by the owner typing `/restart` | ~157 src + ~121 test + 2 skill lines | **Medium**: `/restart` needs a Pro/Max/Ultra plan and a native install; whether it keeps `--settings <file>`, `--name onscope-master` and bypass mode is **unverified** | one probe in a scratch master |
| 3 | Version-warn (`versionLine`, `remoteTags`, `version-check.json`) and its 3 tests | ~45 src + ~95 test | **Medium**: third-party marketplaces have auto-update off by default, so a public user who never turns it on gets no warning | owner's marketplace auto-update on (master item 5); a README line for public users |
| 4 | `research` deep row → `/deep-research` | ~1-2 skill lines (net ~0) | **Low**: the workflow runs only when the owner invokes it, so Claude names it instead of running it | none |
| 5 | `liveSessions` file reads in worker.mjs and map `--take` → `claude agents --json` | ~0-15 net (a swap, not a cut) | **Low-medium**: 0.26 s per call, inside lock paths; peer-guard and broker keep the file read | none; gain is interface stability, not lines |

Not a deletion, but native does more: `worker.mjs --end` could call `claude rm` (removes the worktree only when it is
safe) instead of `claude stop` alone (row 11a).

**Total if all five land:** about 270 source and 315 test lines, under 4% of onscope's ~7,500 lines of scripts and skills and ~4,000 lines of
mod code. Everything big (the pane, the broker, wake, rm-trash, the secret scan, map, safety) has **no native
equivalent** that covers onscope's need on 2.1.322.

## 4. Seen during the audit

- **rm-trash false block.** A read-only `python3 -I - <<'EOF' … EOF` that counted JSON lines (no delete, no
  `os.remove`, no shell-out) was denied as "a python3 here-document that deletes". The same code run as a file passed.
  The likely path is `delete-match.mjs` `deletes()`, which runs `readsDelete` over every quoted string in the body.
  A card (below) keeps the exact repro.
- **The worktree guard of Claude Code** refused a compound Bash line that ran `git fetch && git branch -m && …`
  ("names git in a form too complex to verify"). This is native behavior, not onscope's, so it is no card for us.

## 5. Cards for the master

Each verdict above that changes code becomes a card, which the master writes (this worker owns only this file):
rows 1a, 10b (peek-reply fallback in the brief), 11a, 13, 14, 20a, 22, and the rm-trash false block in §4.
