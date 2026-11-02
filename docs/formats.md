# onscope file formats (v1, frozen at M1)

Every file onscope keeps on disk, so the milestones that write and read them agree. A format changes only through the integrator, with this page updated in the same commit.

**General rules**
- All data lives under `D` = `<config dir>/onscope` (`dataDir()` in `scripts/lib/paths.mjs`), in hooks, mods and scripts alike. The config dir is `CLAUDE_CONFIG_DIR`; in a hook without it, the folder three levels above `CLAUDE_PLUGIN_DATA` (`<config>/plugins/data/<id>`); else `~/.claude`. Values are normalised. A set `CLAUDE_CONFIG_DIR` that is relative or `/` is an error, never replaced by another profile; a relative or root-level `CLAUDE_PLUGIN_DATA` is ignored; an empty or relative `HOME` falls back to the account's home, and `HOME=/` gives `/.claude`. `CLAUDE_PLUGIN_DATA` itself is never used for data: mods and the model's Bash do not get it, and its name depends on the marketplace.
- Text is UTF-8. Times are local ISO 8601 to the minute (`2026-10-31T14:02`) in Markdown, full ISO with zone in JSON.
- JSON files are written atomically: temp file, parse back, rename (`scripts/lib/io.mjs`).
- Before anything is written, `<private>` spans are removed and lines with credential shapes are dropped (`scripts/lib/redact.mjs`).
- Nothing is deleted outright: invalidated facts are struck through; old files move to the Trash.

## Layout
```
D/
  domains/<domain>/
    domain.md              name, kind, bound folders, aliases
    nodes/<type>-<name>.md one file per node
    threads/<name>.md      one file per piece of work
    journal/<date>-<session>.md  autosave, append-only, one file per session per day
    inbox.md               proposals waiting for a yes or no
    inbox.seq              the last inbox id handed out, `<date> <n>`: ids are never reused
    parked.md              parked ideas when there is no repo or rodu workspace
    .index/                search cache, rebuilt from the files, never edited
  domains/_unsorted/journal/<date>-<session>.md   journal while the domain is unknown
  safety.json              safety switches and their history
  safety.pending.json      previews waiting for the owner's yes, per session, and one-shot set tokens
  safety.confirmed.json    owner-yes marks (scripts/safety-confirm.mjs)
  queue/<id>.json          a worker's pending permission request (scripts/broker.mjs); folder 0700, file 0600
  queue/<id>.decision      the owner's decision for it (master pane only)
  broker.json              broker config and the repos workers may start in (owner only)
  workers.json             worker registry (skills/master/scripts/registry.mjs)
  sessions/<session id>    marker of a session a worker claimed; a tombstone after --end
  master-settings.json     the master session's settings (worker.mjs --master-settings)
  review-log.jsonl         one line per review finding (skills/review/scripts/log.mjs)
  setup-state.json         what /setup added to settings.json
                           `setup --yes` holds `<config>/settings.json.lock` from its read to its last write; `safety.mjs set` and `compose --select` take the same lock (`<file>.lock` of the settings file they write) around their settings write, nested inside the `safety.json` lock and never the other way round, so two first runs never undo each other's record or backup.
  scan/<domain>.json       code importer state per repo: {<repo top>: {commit, nodes: [id...], links: ["from|type|to"...], proposed: [id...]}}
                           `commit` is the last HEAD scanned. A scan that kept a gone node unwritten saves the previous commit instead, so the next scan at the same HEAD retries. `nodes` also holds a gone node whose file could not be written. `proposed` holds the ids already proposed to the inbox as gone: a node is proposed once while it stays gone, whatever the owner answered, and leaves the list when a scan sees it again or the node is retired (marked stale).
  scan/<domain>.json also: a state file that cannot be read or is not a JSON object skips the scan (one `skip:` line in the log) and is never rewritten.
  scan/<domain>.json entry shape: `commit` a string; `nodes`, `links`, `proposed` arrays of strings. An entry of another shape is skipped (another repo's: ignored for gone detection and kept in the file as written) or read as a first scan (this repo's own: the next save replaces it).
  scan/<domain>.json pruning: when a scan saves, entries of other repos that are no longer under a folder bound to the domain are dropped; one that is still bound but whose folder is missing (an unmounted volume) is kept as written, still claims its nodes, and the scan logs a `keep:` line, and they no longer count when deciding that a node is gone.
  scan/<domain>.lock       the importer's lock for the domain (a scan already running is skipped)
  scan/scan.log            one line per scan, skip, refused write or error

**Growth, and what is not trimmed.** Nothing here is trimmed automatically; each file has a known bound or a known reason to stay whole:
- `safety.json` `log` grows by one entry per `set`. It is not trimmed: `confirmed()` reads the newest entry of each scope and line, and the replay rule reads the first entry that carries a request, so cutting old entries could change which switches count. A trim would have to keep, for every scope and line, the first and last entry. At a few entries a day this is small; if it ever matters, add that trim.
- `safety.confirmed.json` keeps used marks and any mark whose request is in the log (see the retention rule), so it grows with the log; unused marks go after 15 minutes.
- `safety.pending.json` drops unconsumed entries after 60 s (armed previews, set tokens) or 15 minutes (a proposed request).
- `scan/scan.log` gets one line per scan, skip or error and is never rotated; delete it by hand when it is long.
- `scan/<domain>.json` holds one entry per repo still bound and present (others are pruned).
- Journals are append-only, one file per session per day, and are never trimmed.

Side files next to a file the map script writes (threads, nodes, inbox.md, domain.md):
  <file>.lock                          "<pid> <nonce>" while one process writes the file
  <file>.lock.guard                    held for microseconds while a lock is removed
  <file>.lock.guard.<nonce>.break      one process's claim to break a dead guard
  .<file>.<pid>.<random>.tmp           atomic-write temp file, renamed over the target
  <file>.lock.<uuid>.new / <file>.lock.guard.<uuid>.new   a lock or guard being created, linked into place
  journal/<name>.md.<pid>.<uuid>.moving   a journal file claimed by a mover for merging (`mergeJournal`). A failed append renames it back to `<name>.md` and throws. One whose pid is gone, or whose name has no pid (`<name>.md.<uuid>.moving`, the old format), is a crash leftover: `journalFiles` lists it as `<name>.md` and the next merge of that name appends it first, then the current file. Tradeoff: the append and the removal of the `.moving` file are two steps, so a process that dies between them leaves a leftover whose text is already in the destination; the next merge appends it again, and those journal lines appear twice. A repeated line is accepted over a lost one (the journal is a log, not a ledger).
```
A lock or guard whose holder process is gone, or that is older than its limit, is broken. A leftover `.tmp` file is never read.
`D` is outside `CLAUDE_PLUGIN_DATA`, so Claude Code does not delete it when the plugin is uninstalled, and `--keep-data` does not apply to it. Delete the folder by hand to remove onscope's data.

## domain.md
YAML frontmatter, then a short Markdown description.
```markdown
---
name: shop-demo
kind: tech            # tech | non-tech
aliases: [Shop Demo, ร้านเดโม]
folders:
  - ~/work/shop-demo-api
  - ~/work/shop-demo-web
---
# Shop Demo
Online shop: Go API + Postgres + Next.js web.
```
- **folders** are stored as canonical real paths (`~` expanded). HOME, any folder above it and `/` are refused by `init`, ignored when read and dropped when `init` rewrites the list. When several bound folders hold the cwd, the closest one wins; two domains bound to the same folder are ambiguous (`_unsorted`).

## Node: nodes/<type>-<name>.md
```markdown
---
id: table:orders
type: table
domain: shop-demo
aliases: [orders, คำสั่งซื้อ]
links:
  - {to: service:payment, type: written-by, source: scan@a1b2c3d}
---
# orders
One row per purchase.

## Facts
- [2026-10-20 → ] `status` moves pending → paid → refunded only.
  source: owner, thread refund-flow
- [2026-09-02 → 2026-10-15] ~~Refunds are done by hand.~~
  superseded-by: 2026-10-15 fact below
```
- **Fact line:** `- [valid_from → valid_to] text`. An empty end means still true. The next line is indented and starts `source:`.
- **Invalidated fact:** text wrapped in `~~ ~~`, end date set, an optional `superseded-by:` line. Never deleted.
- **Link sources:** `scan@<commit>` (code importer), `chat YYYY-MM-DD`, `owner`, `session YYYY-MM-DD`.
- **Node keys written by the code importer:** `source: scan@<short commit>` marks a node the importer created; only such nodes are ever marked stale. `stale: YYYY-MM-DD` means the importer no longer sees the node; it is removed when the node is seen again.
- **Link `stale:` field:** an importer link (source `scan@…`) that a later scan no longer sees, and no other repo of the domain still sees, gets `stale: YYYY-MM-DD` inside its braces, for example `  - {to: table:orders, type: uses, source: scan@a1b2c3d, stale: 2026-11-01}`. It stays in the file, never deleted. A hand link (any other source) is never marked. Seen again, the field is removed and the commit refreshed.
- **Readers:** `map show` puts `[stale since <date>: the importer no longer sees this node]` above a stale node and `[stale]` after each stale link line; `map search` prefixes `[stale]` to the node id and suffixes stale link lines; `map overview` shows `[stale]` after the id and leaves stale links out of the link count. The importer proposes each node it marks stale to the inbox as a `fact` with source `scan@<commit>`.
- **Expiry:** a fact with an end date in the next 7 days is shown at session start.

## Thread: threads/<name>.md
The single source for the destination band, resume and the master digest.
```markdown
---
id: thread:refund-flow
domain: shop-demo
status: in-progress        # in-progress | waiting | done | parked
session: <session slug that last wrote it>
owner: <session slug that owns it>   # one owner at a time; others append to ## Notes unless they take it
nodes: [table:orders, service:payment]
updated: 2026-10-31T14:02
waiting_on_owner: null     # or one line: the question or approval a worker is waiting for; may end with [option | option]; never progress (a long-run notice goes in Next)
---
# Refund flow
**Destination:** a customer can request a refund, and admin approves it in one click.
**Check:** ⏳

## Next
- Add the approve button in admin.

## Decisions
- 2026-10-30: refunds only within 7 days of purchase (owner).
- 2026-10-31 14:10: destination changed (owner). Was: refunds by email only.

## Parked
- Partial refunds (card: .onscope/parked.md)

## Blockers
- none

## Notes
- 2026-10-31 14:20 b: the refunds endpoint returns 404 for old orders.
```
- **`**Destination:**`** is one line in the user's words. The band cuts it to one line, ~40 characters on a narrow terminal.
- **`**Check:**`** is `⏳` (not checked yet), `✅` (matches the destination) or `⚠️ <gap>`.
- **Parked** count = the number of bullet lines under `## Parked`. A line is `- <idea> (card: <where>)`, where `<where>` is `rodu`, `.onscope/parked.md` or `parked.md` (see Parked ideas).
- **Notes line:** `- YYYY-MM-DD HH:MM <session slug>: <text>`; `nosession` when written without a session.
- **A destination change** rewrites the line and adds a dated line to Decisions with the old destination.
- **Owner:** `owner:` and `session:` hold session slugs, not raw session ids. The session in `owner:` writes the thread; another session appends a dated line to `## Notes`, or takes the thread over with `--take`.
- Claude writes threads through the map script only; hooks never write threads.

## Journal: journal/<date>-<session>.md
Append-only, one line per event, written by `scripts/journal.mjs`.
```
14:02 prompt  Add the approve button to admin
14:03 edit    web/app/admin/refunds/page.tsx
14:05 commit  a1b2c3d add approve button
14:06 stop    Added the button and wired it to the refunds endpoint.
14:30 compact
18:00 end
```
- **Line:** `HH:MM <kind> <text>`, kind padded to 7 characters. Kinds: `prompt` (first 200 chars, one line), `edit` (file path), `commit` (short hash + subject), `stop` (first ~500 chars of `last_assistant_message`, one line), `compact`, `end`.
- Newlines inside a text become ` ⏎ `.
- **The save mark** (`💾 HH:MM`) is the file's modification time.
- **One file per session per day:** concurrent sessions never write the same file. A session's files match `<date>-<session slug>.md` exactly.
- **Domain:** a session that already has a journal file in a domain keeps writing there (`domainForSession`); otherwise the domain whose bound folder is closest to the cwd; otherwise `_unsorted`.
- Lines pass through the credential filter (`scripts/lib/redact.mjs`); a line holding a credential shape is dropped, not masked.
- **Hygiene (not built yet):** a day older than 30 days is to be folded into its threads, then moved to the Trash. Known limit: until then, journal files accumulate.

## Inbox: inbox.md
Proposals waiting for an answer. One block per item, newest last.
```markdown
- id: 2026-10-31-1
  asked: 1                 # number of sessions that asked it
  asked_by: [s1]           # session slugs that asked it ("nosession" when proposed without one)
  asked_at: 2026-10-31T14:06   # last ask
  kind: fact               # fact | link | invalidate
  node: table:orders
  text: refunds only within 7 days of purchase
  source: thread refund-flow
```
- **Optional keys:** `session` (slug of the session that proposed it), `until` (end date of a fact, `YYYY-MM-DD`), `to` and `type` (target node and kind of a link, default `relates-to`), `by` (the `superseded-by:` text of an invalidation).
- At most 5 proposed at the end of a task. An answered item is removed from the inbox and written to its node.
- **Asked twice:** an item in `asked_by` of 2 or more sessions is no longer shown to a new session. It stays until a session answers it, or until 24 h after `asked_at`. The removal is lazy: an expired item is dropped on the next `propose` or `asked` write to that inbox, not on a timer, and an item without `asked_at` counts as expired once asked twice.
- The `text` is already in the user's words; ids and file names are not shown to non-tech users.
- **Stray text in `inbox.md`:** a line that is neither an item's `- id:` line nor an indented `key: value` of an item (a heading or a note typed by hand) is kept when the inbox is rewritten: in order, above the items, without its blank lines. Stray text that sat between items therefore moves above them on the first rewrite; it is never lost. A hand-written indented `key: value` line outside an item block is read as part of the previous item.

## Parked ideas
`map.mjs park` picks the place itself:
- **rodu**, when the folder has a rodu workspace below HOME (`.rodu`, or `RODU_DIR` holding the cwd and below HOME) and an executable `rodu` is on PATH: it prints the `rodu add` to run;
- else **`<repo>/.onscope/parked.md`** in the git repo (as `git rev-parse --show-toplevel` says, below HOME, holding the cwd; a folder only named `.git` does not count; no link is followed on the path) (committed with the work);
- else the domain's **`parked.md`**.

**Line** (`.onscope/parked.md` and `parked.md`, appended): `- [ ] YYYY-MM-DD <idea>`, plus ` (from: <destination>)` when `--from` is given. With `--thread`, the thread's `## Parked` also gets `- <idea> (card: <where>)`.

A repo or rodu workspace at HOME or above it (a dotfiles repo) never counts.

## Resume
The SessionStart hook injects the resume as quoted data, at most **2,000 units**: an ASCII character counts 1, any other character 2, and the cut never splits a grapheme. When the frame alone reaches the cap, no memory part is injected.

## safety.json
One switch per safety line, per scope, plus a log of every change.
```json
{
  "version": 1,
  "switches": {
    "global": { "push": "ask", "commit": "auto", "production": "ask", "secret-scan": "ask", "rm-trash": "ask", "sandbox": "ask" },
    "repo:shop-demo-api": { "push": "auto" },
    "domain:shop-demo": { "production": "auto" }
  },
  "log": [
    { "at": "2026-11-01T10:15:00+07:00", "scope": "repo:shop-demo-api", "line": "push", "from": "ask", "to": "auto", "by": "owner yes", "request": "<id>" }
  ]
}
```
- **Values:** `ask` (default), `auto` (don't ask), `off`.
- **Lines:** `commit`, `push`, `production`, `secret-scan`, `rm-trash`, `sandbox`.
- **Lines** come from one list, `scripts/safety-lines.mjs`, which the scripts and the rm-trash mod import.
- **Scopes:** `global`, `repo:<real path of the repo's .git folder>` (shared by its worktrees), `domain:<domain>`. The most specific scope wins.
- `FULL CONTROL <project>` = `production: auto` for that domain.
- **Only the owner's own chat message loosens a switch.** `by` is `owner yes` for `auto`/`off` and `owner` for a change back to `ask`. A loosening entry counts only when its `request` matches a mark in `safety.confirmed.json` that was taken (`used: true`), the entry is the first of the log to carry that request, and its `at` equals the mark's `usedAt` (`set` takes `at` after the wait for the yes and writes it into the mark just before saving the entry). A hand-edited entry, a copied entry, a backdated entry, an unused mark or a mark without `usedAt` is ignored.
- **The yes, step by step:**
  1. `safety.mjs preview` prints `confirm <line> <value> <scope> (request <id>)`; the id carries a random nonce. The secret-scan PreToolUse hook records the preview in `safety.pending.json` under the session that ran it.
  2. When nothing can record the request (the preview was not armed by the hook, so not a Claude Code session, or a sandbox hides the onscope folder), preview prints no `confirm` line and no `set … --yes` command: it says nothing changed and that the change cannot be applied from this session, with the undo wording only. When recording the request fails (the pending file cannot be read or written, for example EPERM in a sandbox), preview has already printed the change; it exits 2 with `onscope safety: <reason>. Nothing was written and nothing was proposed: this change cannot be applied from this session.` (or, when only a lock held by another session stopped it, `onscope safety: <reason>. Nothing was written and nothing was proposed; run the preview again in a moment.`) and the same `Undo after applying: say "set <line> back to <from> for <scope>"` line, and no command. A `safety.json`, `safety.pending.json` or `settings.json` that cannot be read (EACCES, EPERM) is reported as `could not be read (<code>)`, never taken as empty: `preview` exits 2 without proposing (for `settings.json` it only drops the settings diff), and `show` and `set` exit non-zero. A missing `safety.json` is empty. One whose text does not parse, or that lacks `switches` (an object) and `log` (an array), is read as empty by `show` and the switch lookup (every line at its default, the safe value), but `preview` and `set` refuse with exit 2 and never overwrite it. The pending file with unparseable text counts as empty (the next save repairs it). The marks file is stricter, see step 4.
  3. On the next prompt in that session, `journal.mjs` (UserPromptSubmit) calls `confirmPrompt`. It writes a mark `{request, scope, line, to, session, at}` only when the prompt is a short yes and Claude's last reply in the transcript holds that confirm line and id. Any prompt clears a previewed entry, after the mark is written (so `set`, which waits while the request is pending, never gives up in between); an entry armed but never previewed expires after 60 s, and so does a one-shot `set` token nothing consumed; a proposed request expires after 15 minutes. Expired entries are dropped the next time the file is written.
  4. A `safety.confirmed.json` that exists but cannot be read, does not parse or has no `marks` array is never rewritten: no mark is written or taken, a message goes to stderr, and the owner confirms again after the file is fixed or removed.
  5. **Marks retention:** when a mark is written, an earlier mark is kept if it is `used`, or if any entry of the `safety.json` log carries its `request` (the log is the authority for a live switch, so a lost `used` flag cannot drop the evidence; such a mark no longer confirms anything, because only a `used` mark counts, and the owner confirms again); an unused, unlogged mark older than 15 minutes is dropped. If `safety.json` cannot be read, no mark is dropped. Writing a mark and taking one both run under `safety.confirmed.json.lock`.
  6. `set --yes` reads, changes and writes `safety.json` under `safety.json.lock`, so two parallel sets lose no entry; a held lock past `ONSCOPE_LOCK_WAIT_MS` (5 s) fails the set (exit 1) and writes nothing.
  7. Every read-modify-write of `safety.pending.json` (the hook's note, preview's propose, the prompt's confirm, set's take) runs under `safety.pending.json.lock`. No step holds two locks of the same file; `set` holds `safety.json.lock` and then takes the pending and marks locks one at a time, and nothing takes them in the other order.
  8. No mark is written for a session listed in `workers.json` (an entry's `session` or `master`) or marked in `D/sessions/` (a claimed worker, also its id before a `/clear` and after `--end`), when `workers.json` or the marker cannot be read or `workers.json` is not `{workers: [objects]}`, or when `ONSCOPE_MASTER`/`ONSCOPE_CLAIM` is set (non-empty). Markers are never removed, so a resumed old worker session never confirms: fail-closed by design (see Session markers).
  9. The PreToolUse hook leaves a one-shot token for the exact `set` arguments and session. `set --yes` takes an unused mark from that session for exactly that request, waiting up to 3 s, or exits 2. If the write then fails, the mark is released (no `used`, no `usedAt`), so that yes is not lost.
  The entry's `at` in the log is the time `set` took after it had the yes (after any wait for the mark), not the time `set` started; the mark's `usedAt` holds the same text. The log keeps whole seconds.
  A switch is read from the **newest** log entry of its scope and line: deleting a later `ask` entry from `safety.json` makes the earlier confirmed loosening count again. Same-user code can write these files; the marks and the log are evidence against accident and against tool output, not against the owner's own account.
- **`safety.mjs show --json --cwd <dir>`** prints `{cwd, scopes, top, lines: {<line>: {value, scope}}}`; `top` is the repo top folder, or null for no repo or a repo at HOME. The rm-trash mod reads switches only through it; a failure or a non-zero exit keeps the rewrite on.
- **Shared readers:** `scripts/shell-words.mjs` (no imports) splits a Bash line into commands and words for the secret scan and the mod: redirects (`>`, `>>`, `>|`, `&>`, `n>`), pipes (`|`, `|&`), here-documents and here-strings (kept in `body`), ANSI-C `$'…'` decoded, and word flags `dyn`, `sub`, `glob`, `br`. Every git call the scan, `safety.mjs` and the mod make starts with `GIT_SAFE` (`-c core.fsmonitor=false -c core.hooksPath=/dev/null --no-optional-locks`, in `safety-lines.mjs`).
- **rm-trash guard:** Edit, Write and NotebookEdit of a switch file in `D` are denied by resolved path. Bash lines are no longer read for paths into `D` (owner decision 2026-11-02); see skills/safety/SKILL.md.
- `/setup` mirrors switches into native settings (`autoMode` prose, `permissions.ask`, `sandbox.enabled`).

## Broker queue: queue/<id>.json and queue/<id>.decision
`scripts/broker.mjs` is the PermissionRequest hook. It handles only a session listed in `workers.json` or marked in `D/sessions/`; every other session gets no output, so its native dialog stays. It never answers allow by itself: every request of a worker waits for the owner's decision, and no config, tool input or permission suggestion changes that.
- **`<id>`** = `<epoch ms>-<pid>`. The `queue` folder is 0700, the request file 0600 (it keeps the full tool input, not redacted).
- **Request** (written by the broker, read by the master pane):
```json
{
  "id": "1793471160963-31327",
  "nonce": "<32 hex: 16 random bytes>",
  "tool": "Bash",
  "input": { "command": "npm publish", "description": "Publish the package" },
  "cwd": "/path/to/worktree",
  "session": "<session id>",
  "worker": "worker-2",
  "created": "2026-11-01T10:15:00+07:00",
  "expires": "2026-11-01T10:25:00+07:00"
}
```
- **Decision write** (mods/master-pane.tsx `decide()`, the only writer): a temp file `queue/.<id>.<random>.tmp`, then `/bin/link <tmp> <id>.decision` (link(2): refuses any existing file or directory, so a decision is never replaced), then the temp file is removed. The request is re-read at the press: its `id`, `nonce` and `expires` must equal the card that was drawn, and `expires` must still be in the future.
- **Decision** (written only by a button press in the pane): exactly `allow <nonce>`, with or without one newline, allows. Any other content (`deny`, a bare `allow`, another nonce) denies. An empty file is a write in progress: the broker waits for the next poll. The nonce is a layer against stale or guessed decisions, not a boundary; the boundary is the master sandbox.
- **Answer:** `{behavior: "allow"}` or `{behavior: "deny", message}`, never `updatedPermissions`, so an allow never adds a rule and the next request waits for the owner again.
- **Timeout:** no decision before `expires` → deny, and the worker records "waiting for approval" in its thread (`waiting_on_owner`).
- **Failures:** for a listed or marked session any error (bad `broker.json`, a registry that cannot be read, a marked session with no entry) is answered deny, never allow and never exit 2: a bg worker has no one at its native dialog.
- The broker removes both files after it answers, or when it is killed. At each request it sweeps the queue, logging each removal to stderr as `onscope broker: swept <file> (<why>)`:
  - an expired request and its decision: both the recorded `expires` must be past and the file must be older than it, so a clock jump never sweeps a live one;
  - a request that cannot be parsed, or whose `expires` is missing or not a valid time, and its decision (a folder named `<id>.json` is left alone);
  - a `<id>.decision` whose request is gone;
  - a `.<id>.….tmp` temp file whose request is gone, once it is older than 60 s (a younger one may be a write in progress).
  A valid pending request and its decision are never removed. A removal that fails (a folder of that name, a permission) is logged as `onscope broker: could not sweep <file> (<code>)` and skipped; a sweep failure never stops the request from being queued.

## Master pane (mods/master-pane.tsx)
Shown only in the master session: `ONSCOPE_MASTER` equals `D` and `ONSCOPE_CLAIM` is empty. It runs in the engine, not the master sandbox, so it reads `D/queue`, which the sandbox read-denies.
- **Cards:** one per request in `queue/`, at most 20 drawn, the rest counted. The command is drawn wrapped, with control, bidi and zero-width characters removed; up to 2000 characters it is drawn whole, past that it is cut with "(ตัดไป N ตัวอักษร)". A command over 2000 characters, or one that held hidden characters, counts as destructive. A destructive request has no primary button: Allow needs a second press on the drawn confirm, at least 500 ms later. Allow never has a hotkey; Deny has `2` only on the first card, when it is neither destructive nor an error card.
- **Questions:** a thread's `waiting_on_owner` ending in `[a | b]` gives one button per option. Question text, option labels, the question's repo and row fields (destination, thread, `next`) are drawn with control, bidi and zero-width characters removed. A press only puts `ตอบ <worker>: <option>` in the prompt box (appended when it holds text); it never sends.
- **Worker status message:** a peer message whose body has a line `ONSCOPE-STATUS {"id","worker","state","next"}` is taken by the pane when the outer `<cross-session-message from-name>` equals `worker` and that name is in `workers.json`. A message that is only that line is consumed; otherwise the line is removed and the rest reaches the master model. Deduped by sender and `id` (one message can arrive twice); a line without an `id` is taken every time. A worker gone from `workers.json` loses its status at the next poll, so the same name registered again starts clean; a `workers.json` that exists but cannot be read, or is malformed, prunes nothing (only a missing file is an empty registry). Workers do not send it: a worker in the default permission mode messaging a master in bypassPermissions may be held for the owner's approval, so brief.md asks workers to keep their thread's Next line current instead, and the pane's "ถัดไป" falls back to it. Rows come from `claude agents --json` (state) and the threads; "waiting for" comes from the queue and the questions.
- **Stalled worker:** a row reads `⚠ ค้าง N นาที` when all of these hold:
  - its `claude agents --json` state (`state`, else `status`) is one of `idle`, `working`, `busy`, `running` (a real listing shows `busy` and `idle`);
  - its thread's `status` is not `done` or `parked`, its `waiting_on_owner` is empty, and the queue holds no request of its session and name;
  - none of its change signals moved for `stallMinutes` (broker.json, 1 to 1440, default 15, the constant `STALL_MINUTES`). The signals are modification times: the thread file, its journal files, its branch head (`<clone>/.git/refs/heads/onscope/<name>`) and its session transcript (`<config dir>/projects/<clone path, every character but A-Z a-z 0-9 as ->/<session>.jsonl`); the start time counts as a change.
  - One stall episode raises one toast. It ends only when a signal moves past the time the episode was measured from, a request or question appears, the thread becomes `done` or `parked`, the listing (when it worked) shows the worker `waiting`, `blocked` or `done` or does not list it, or the worker leaves `workers.json`. Start and end read one state: `state`, else `status` (a real listing has only `status`). An unknown or empty state, or an agents listing that failed, neither starts nor ends one. Only file entries named `<id>.json` count as requests (a folder of that name is not one). While a request file cannot be read, or a worker's thread is not found in a thread scan that was not complete (a thread file that could not be read, or a domains or threads folder that exists but could not be listed), no new episode starts for it, but episodes still end and workers that left are still forgotten. A thread missing from a complete scan does not exist yet, and the other signals decide. A failed queue listing or an unreadable registry skips the check and keeps the episodes as they are.
  - The start time and the thread are read every tick; the branch head, journal and transcript at most every 30 s per worker (`RECHECK_MS`), and afresh before an episode begins; the queue's requests are parsed again only when its listing changes. So a move in those three can take up to 30 s to end an episode.
  - Known limits: a branch head that git packed has no ref file, and a transcript folder Claude Code names differently (a very long path) is not found; both then count only through the other signals. One foreground Bash call writes nothing to these files while it runs, but the Bash tool stops at 10 minutes, below the 15-minute default.
- **Status line:** `mods/lib/status.ts` composes the plugin's one status line from named parts (band `save`, pane `master`).
- **`$.store` keys:** `masterPaneQuotaToasts` (quota toasts done, per window, last 40), `masterPaneTheme` (`amber` | `default`, set with `/master-pane theme`), `masterPaneSeenRequests` (request ids already toasted, last 200).

## Broker config: broker.json
Read from the file, never from env (env does not reach hooks in `--bg` sessions). Written only by the owner from a normal session; the master cannot write `D`.
```json
{ "version": 1, "timeoutSeconds": 600, "pollMs": 200, "stallMinutes": 15, "repos": ["/Users/me/work/shop-api"] }
```
- **stallMinutes** (optional, read by the master pane only): minutes without a change before a worker is marked stalled, 1 to 1440; missing or out of range gives 15.
- **timeoutSeconds:** above 0, at most 600 (default 600). **pollMs:** 10 to 5000 (default 200). A value out of range denies the request.
- The hook `timeout` in `hooks/hooks.json` is 610, ten seconds above the largest `timeoutSeconds`.
- **repos:** the repos workers may start in, compared by real path. After registering a repo, run `worker.mjs --master-settings` again: it checks each repo's workers folder, creates it (mode 755) when missing and adds it to the master's write-deny list. A master started from older settings can still write the new folder.

## Master settings: master-settings.json
`node skills/master/scripts/worker.mjs --master-settings`, run from the master's folder in a normal session, writes `D/master-settings.json` and prints the one line that starts a master session there:
```
claude --strict-mcp-config --mcp-config '{"mcpServers":{}}' --setting-sources user --settings '<D>/master-settings.json'
```
`/setup` prints the same line (both from `scripts/lib/master.mjs`). The path is single-quoted; a config, data or settings path holding a backslash is refused by `--master-settings` and gets no line from `/setup`, because fish reads `\\` and `\'` as escapes even inside single quotes. The settings hold the sandbox (`enabled`, `allowUnsandboxedCommands: false`, `failIfUnavailable: true`; writes denied to `D`, the plugin, the config folder, every registered repo's workers folder, the master folder's `.claude` folders and `.mcp.json`; `D/queue` unreadable), Edit and Write deny rules for the same paths, `worker.mjs` and the map writes (`thread`, `propose`, `asked`) as excluded commands and allow rules (`<node> <script> *`), and the recorded tools below.

### Recorded tools: master-settings env
`--master-settings` writes these into `D/master-settings.json` `env`. Every later run reads them back from that file, which the master cannot write.
- **ONSCOPE_GIT**, **ONSCOPE_CLAUDE**, **ONSCOPE_NODE**: absolute paths to the git, claude and node found when `--master-settings` ran. Each must be an executable file, and neither it nor its real path may be writable by group or others or sit inside the cwd or TMPDIR. They are checked again on every start from a master.
- **ONSCOPE_CWD**: the master's folder. It may not be HOME or a folder above it, and a start from any other cwd is refused.
- **ONSCOPE_MASTER**: the data folder `D`. This is only a hint that the settings loaded: a start needs it to equal `D`, the settings file to hold exactly the JSON onscope generates now, and the session's `ONSCOPE_GIT`/`CLAUDE`/`NODE` to match the file. `--master-settings` refuses to run when `ONSCOPE_MASTER` is set. The safety switches treat any non-empty `ONSCOPE_MASTER` or `ONSCOPE_CLAIM` as a master or worker session (safety.json, the yes step 3).
- No path among cwd, HOME, `D`, the plugin, the config folder, node, the clone, the workers folders or the signing paths may hold `* ? [ ] { }`, because they become sandbox and permission patterns.
- git runs with `-c core.hooksPath=/dev/null -c core.fsmonitor=false` and the env `PATH` (the three tools' folders plus `/usr/bin:/bin:/usr/sbin:/sbin`), `LANG`, `GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_NOSYSTEM=1`, `GIT_ATTR_NOSYSTEM=1`. Only the reads of the owner's own git and gpg config (signing, the clone config) run with `PATH`, `HOME` and `LANG`, so the system and global files count. claude runs with that `PATH` plus `HOME`, `USER`, `LOGNAME`, `LANG`, `TERM`, `TMPDIR`, `CLAUDE_CONFIG_DIR`.

## Worker clones: `<repo>-workers/<name>`
- Each worker is a separate clone beside its repo, at `<parent>/<repo>-workers/<name>`, on branch `onscope/<name>`.
- The repo's parent may not be HOME or a folder above it (so the workers folder never sits directly in HOME), and the workers folder may not sit inside `D`, the plugin or the Claude config folder, or inside another registered repo, and no registered repo may sit inside it. Paths are compared with case and Unicode folded (APFS). Any of these stops `--master-settings` and every start from a master.
- The workers folder and the clone's parent must be real folders, not links. The clone must not exist yet.
- **Clone config at start:** the worker's git reads no global config, so the clone's `.git/config` gets the owner's `user.name`, `user.email` and `core.autocrlf` (read in the repo, every scope), and, when a `.gitattributes` at `base` holds `filter=lfs`, `filter.lfs.clean`, `smudge`, `process` and `required` from the system or global scope only (set in a file outside the repo and the master folder). With signing it also gets `commit.gpgsign=true`, `gpg.format`, `user.signingkey` and the signing program.
- The master is write-denied every workers folder. A worker can write only its own clone, minus any `.claude` in it, and never `~/.gnupg` or `~/.ssh`.
- `--fetch` accepts only the clone at exactly `<repo>-workers/<name>`. `--end` leaves the clone in place for the owner to delete.

## Worker settings (passed with `--settings`)
- **Sandbox:** the master's block (writes denied to `D`, the plugin and the config folder; `D/queue` unreadable; no unsandboxed retry), `allowWrite` = the clone only, and the map writes (`thread`, `propose`, `asked`) as excluded commands for the recorded node.
- **Network:** `allowedDomains` = `registry.npmjs.org`, `registry.yarnpkg.com`, `pypi.org`, `files.pythonhosted.org`, `codeload.github.com`, `objects.githubusercontent.com`, with `strictAllowlist: true` (unlisted hosts are denied without a prompt). The Go proxy and sum database are not listed, because both fetch from an origin the request names; Go modules are downloaded in a normal session before a Go worker starts. With signing, `allowUnixSockets` holds the agent socket.
- **denyRead:** `D/queue`, HOME (real path), and with openpgp `<gpg home>/private-keys-v1.d`.
- **allowRead** (only paths under HOME, never HOME itself): the clone; the plugin; each entry of `D` except `queue`, as it stands at start; `~/.config/git/ignore` and `attributes`; the package caches per tool (`~/.npm/_cacache`, `~/.cache/uv`, `~/.cache/pip`, `~/.cache/node-gyp`, `~/Library/Caches/{pip,go-build,Yarn,pnpm,node-gyp}`, `~/go/pkg/mod`, `~/.cargo/registry`); the toolchain folders (`~/.nvm`, `~/.volta`, `~/.bun`, `~/.local/bin`, `~/.local/share/mise`, `~/.asdf`, `~/.pyenv`, `~/.rustup`, `~/.cargo/bin`); a cache or toolchain entry only when it exists, also by its real path; the install folders of the recorded node, git and claude; and the signing files.
  - **Install folder:** `<prefix>` for a real binary at `<prefix>/bin/<tool>`. When `<prefix>` is HOME, a folder right inside it, or a shared root (`~/.local/share`, `~/.local`, `~/Library`, `~/.config`, `~/.cache`), and for a binary anywhere else (claude's `versions/<v>`), only the binary's own folder.
  - **Signing files:** openpgp, only `pubring.kbx`, `pubring.gpg`, `trustdb.gpg`, `gpg.conf`, `gpg-agent.conf`, `tofu.db` of the gpg home and the agent socket; ssh, the `SSH_AUTH_SOCK` socket and the `user.signingkey` file when its real path ends in `.pub` and it starts with `ssh-`, `ecdsa-sha2-` or `sk-`.
  - No git config file in HOME is readable.
- **denyWrite** also holds the clone's `.claude` folders (nested ones too), and `~/.gnupg`, `~/.ssh` and the gpg home by their real paths.
- **env:** `ONSCOPE_CLAIM`, `GIT_CONFIG_COUNT=1`, `GIT_CONFIG_KEY_0=credential.helper`, `GIT_CONFIG_VALUE_0=` (empty: no credential helper), `GIT_TERMINAL_PROMPT=0`, `GIT_ASKPASS=/usr/bin/false`, `GIT_CONFIG_GLOBAL=/dev/null`, `NPM_CONFIG_USERCONFIG=/dev/null`, plus `GNUPGHOME` (openpgp) or `SSH_AUTH_SOCK` (ssh).
- **allow:** only the pinned map writes, and only when the repo binds to exactly one domain and it is `--domain`: `Bash(<node> <map.mjs> thread <domain> <thread name> *)` (when `--thread` is `thread:<name>` with a plain name), `Bash(<node> <map.mjs> propose <domain> *)`, `Bash(<node> <map.mjs> asked <domain> *)`. Otherwise `permissions` has no `allow`, and every map write asks the owner.
- **ask:** `Bash(<c>)` and `Bash(<c> *)` for each publish or registry-login command (`npm publish`, `yarn publish`, `yarn npm publish`, `pnpm publish`, `bun publish`, `npm adduser`, `npm login`, `npm token`, `twine upload`, `poetry publish`, `uv publish`, `cargo publish`, `gem push`). These are warnings, not walls.
- **deny:** Edit and Write rules for the write-denied paths.
- **Hooks:** not sandboxed; a hook from the owner's user settings runs in a worker with the owner's rights.
- **Known limits:** a token planted in the clone (an `.npmrc`) still reaches the npm registry for `npm publish`; within its own domain a worker can mark inbox items asked by invented session ids, which hides them from the resume.

### Signing config
- `commit.gpgsign`, `gpg.format` and `user.signingkey` are read with `git -C <repoPath> config` (every scope, `includeIf` too). `gpg.program`, `gpg.openpgp.program`, `gpg.ssh.program`, `gpg.ssh.allowedSignersFile` and `gpg.ssh.revocationFile` count only from the `system` or `global` scope (`--show-scope`), and only when set in an absolute `file:` origin outside the repo and the master folder; the last such value wins.
- Signing is on when `commit.gpgsign` is true in the repo's view, or true in the system or global scope from a file outside the repo and the master folder. A repo-local `false` does not turn it off; the start error then says that it does not turn signing off for workers, so `--fetch` can still check signatures.
- The start stops (never falls back to unsigned commits) on: a `gpg.format` other than `openpgp` or `ssh`; a signing program that cannot run; a `user.signingkey` that is unset, an email or a short id (openpgp needs 16 to 40 hex, ssh a `key::` literal or a key file); openpgp, a gpg home `gpgconf --list-dirs` does not name, `use-keyboxd` in its `common.conf` with no keyboxd socket (with one, the worker sandbox gets it next to the agent socket), a missing agent socket, or the owner's key not at ultimate trust (`gpg --list-keys --with-colons`, field 2 = `u`); ssh, no `SSH_AUTH_SOCK` socket or no system or global `gpg.ssh.allowedSignersFile`.

### `--fetch` signature check
When the owner signs, `git log --format=%h%x1f%G?%x1f%GT%x1f%GF%x1f%GK%x1f%GP base..tip` runs with the owner's program and verify files, `-c gpg.x509.program=/usr/bin/false` and `-c gpg.minTrustLevel=ultimate`. Every commit needs `%G?` = `G`; for openpgp `%GT` = `ultimate`; and one of `%GF`, `%GK`, `%GP` matching the owner's key (openpgp: `user.signingkey` as hex of 16 to 40 digits, the field ends with it; ssh: the key's SHA256 fingerprint, the field equals it). Otherwise the branch is refused with the reason and left to the owner. A passing check proves the commit was signed through the owner's agent, not that the owner wrote it.

## Worker registry: workers.json
`D/workers.json`, written only by `skills/master/scripts/registry.mjs` (`updateRegistry`). Every read-modify-write holds the map store's lock (`withLock`, waits up to `ONSCOPE_LOCK_WAIT_MS`, default 5 s, then fails without writing) and reads the file strictly (`readJsonStrict`): a registry that cannot be read, is not JSON or is not `{workers: [objects]}` (a `workers` array is required, so `{}` is malformed too) fails the write with that reason and is left as it is, never replaced by an empty one. The broker acts only for session ids listed here (or marked, below). Every other session gets no output, so its native dialog stays.
```json
{
  "version": 1,
  "workers": [
    {
      "name": "worker-2",
      "session": "<session id>",
      "claim": "<sha256 hex of the claim token>",
      "master": "<master session id>",
      "repo": "shop-demo-api",
      "repoPath": "/Users/me/work/shop-demo-api",
      "base": "<40 or 64 hex commit>",
      "owns": "handlers/refunds/**",
      "worktree": "/Users/me/work/shop-demo-api-workers/worker-2",
      "thread": "thread:refund-flow",
      "started": "2026-11-01T10:00:00+07:00"
    }
  ]
}
```
- **name** (string): `^[a-z0-9][a-z0-9-]{0,39}$`, lowercase only, because on a case-insensitive volume `Worker-1` and `worker-1` would share a ref and a clone. Unique in the registry. The branch is `onscope/<name>`.
- **session** (string or null): null until the worker's SessionStart claims the entry, then the session id. After `/clear` the same token claims it again with the new id (`source=clear` only).
- **claim** (string): `sha256(token)` in hex, where the token is 16 random bytes in hex. The token itself reaches only the worker, as `ONSCOPE_CLAIM` in its `--settings` env, and the registry (readable by the master) holds only the hash.
- **master** (string or null): `--master`, else null.
- **repo** (string): the repo folder's basename. **repoPath** (string): its real path. This is the main working tree, also when `--repo` names a linked worktree, and a real start needs it registered in `broker.json`.
- **base** (string): `HEAD^{commit}` of the repo, read once at start. The hooks check, the clone's checkout and `--fetch` all use this exact commit.
- **owns** (string or null): `--owns` trimmed, or null. With null, `--fetch` refuses and the owner reviews the branch by hand.
- **worktree** (string): the clone's real path, exactly `<parent>/<repo>-workers/<name>`.
- **thread** (string): `--thread`. **started** (string): full ISO with the local zone offset, to the second (`isoLocal`, `scripts/lib/time.mjs`).
- The `--dry-run` output shows the entry without `claim` and `base`.
- The safety switches never take a yes from a session that is an entry's `session` or `master`, or that has a marker, or from any session while `workers.json` exists but cannot be read or is malformed (safety.json, the yes step 3).

### Claim
- `claude --bg` picks its own session id, so the entry is written with `session: null`. The worker's SessionStart hook (`scripts/session-start.mjs` → `registry.mjs` `claimWorker`) fills it in only when `ONSCOPE_CLAIM` hashes to `claim`, the hook's real cwd equals `worktree`, and the entry has no session yet (or `source` is `clear`). An owner session opened in the clone carries no token and never claims it.
- `worker.mjs` then waits until the registry's session and the `claude agents --json` listing agree. That is up to `ONSCOPE_LOOKUP_TRIES` tries (default 40), 250 ms apart, and the listed id must start with the short id `claude --bg` printed. A mismatch or a timeout stops the session, removes this run's entry (matched by name and claim hash), deletes the session marker, and removes the clone only if `claude --bg` printed no session. A started session's clone is kept: it is worker-controlled. When the entry cannot be removed (the registry is locked, unreadable or malformed), the exit stays non-zero and the message says the entry was not removed, why, and to run `--end <name>` once the registry is fixed. The session marker still goes: when the registry cannot name the session, the marker is the one in `D/sessions/` whose name starts with the short id `claude --bg` printed (no short id, no search), that names this worker and is newer than the start. A tombstone (`ended`) is never removed. A marker that stays (a tombstone, unreadable, naming another worker, or a removal that failed) is named in the message as `session marker kept: <path> (<why>)`.

### Session markers and tombstones: `D/sessions/<session id>`
- Folder 0700, files 0600, written atomically. The file name must match `^[A-Za-z0-9-]{1,100}$`; any other id gets no marker.
- A claim writes `{ "worker": "<name>" }`. The broker checks the marker before it parses the registry, so a worker whose registry cannot be read still gets deny, never a hang.
- `--end <name>` removes the entry and rewrites the marker as a tombstone, `{ "worker": "<name>", "ended": "<iso local>" }`. A marked session with no registry entry is answered deny ("no longer in the registry"). The tombstone is never removed by onscope.
- **Fail-closed by design:** because a tombstone is never removed, a marked session id stays a worker for good. Resuming an old worker session (`claude --resume <id>`, also by the owner) gives a session whose yes never confirms a safety switch and whose permission requests the broker denies; confirm a switch from a new session instead.

### Name reservation
- The name is checked once before any work, then reserved for real: the entry goes into the registry inside the lock, before any folder or clone is made. If another start took the name meanwhile, this one stops with "already registered".
- After the reservation, the workers folder is made (0755) and the destination is checked again: it must be real folders, not links, and the clone must not exist. Then `git clone --no-local --no-checkout` runs, followed by a checkout of `onscope/<name>` at `base` and the clone config. A failure removes only a clone this run made and only this run's entry.

### Project files refused at start (hooks refusal)
Checked on the tree of `base`, before the clone. A repo with any of the following is refused:
- a link (120000) or gitlink (160000) at or under a `.claude` folder;
- under `.claude/skills/`, `.claude/agents/` or `.claude/commands/` (case and Unicode folded), a file whose frontmatter (after a BOM) is:
  - a `---` start without a closing `---`;
  - an unindented line that is not `key:` with a plain `[A-Za-z0-9_-]` key, or a key outside its kind's set (`hooks`, `mcpServers` and `permissionMode` are in none);
  - a non-key line that is not space-indented under a key. Blank and whole-line `#` lines are skipped, and every YAML line break (CR, LF, NEL, U+2028, U+2029) splits lines;
  - an `allowed-tools` or `tools` value that names `worker.mjs` or `map.mjs`, uses `\`, `!` (a tag), an anchor (`&`) or an alias (`*`), has a `Bash(` rule whose first word is empty, holds `*`, is `node` or ends in `/node`, or is the recorded node (by path, name or real path, or any absolute path resolving to it), or, for `allowed-tools`, is bare `Bash`.
- Allowed keys:
  - **skills**: `name`, `description`, `allowed-tools`, `argument-hint`, `model`, `effort`, `disable-model-invocation`, `user-invocable`, `context`, `agent`, `paths`, `when_to_use`, `license`, `version`, `metadata`
  - **commands**: `description`, `argument-hint`, `allowed-tools`, `model`, `disable-model-invocation`
  - **agents**: `name`, `description`, `tools`, `disallowedTools`, `model`, `color`, `skills`, `memory`, `maxTurns`, `background`, `isolation`, `effort`, `initialPrompt`

### `--fetch <name>`: refs/onscope-incoming
- The entry must have `repoPath`, `base` and `worktree`. The repo must still be registered, and `worktree` must be the real folder `<repo>-workers/<name>` with a plain `.git` of its own (no link, gitdir file or commondir).
- The repo fetches `+refs/heads/onscope/<name>:refs/onscope-incoming/<name>` from the clone's `.git` with `transfer.fsckObjects=true`, `--no-tags`, and the recorded git's `upload-pack`. Nothing else runs in the clone. The incoming ref is deleted afterwards, on success or failure.
- The branch is refused, and left to the owner, when:
  - the tip does not have `base` as an ancestor;
  - the diff `base..tip` (`--raw --no-renames -z`, read to the end) touches `.gitattributes`, `.gitmodules`, `.mcp.json` or anything under `.claude`, in any letter case;
  - it adds a link or gitlink, or changes a file mode;
  - the entry has no `owns`, or any changed path falls outside `owns`. Owns globs are `**/` (any folders or none), `**`, `*` and `?`, separated by commas or spaces and matched case-sensitively; both sides of a rename are checked;
  - the owner signs and a commit fails the signature check above.
- On success the repo's `refs/heads/onscope/<name>` is set to the tip. The output lists new executables (added as 100755), lists changed tool settings for the owner (`.vscode/`, `.husky/`, `.github/workflows/`, `.npmrc`, `.envrc`, `.lfsconfig`, `CLAUDE.md`, `CLAUDE.local.md`), adds `the owner should check these files for registry credentials before merging: <paths>` for each added or changed `.npmrc`, `.yarnrc`, `.yarnrc.yml`, `.pypirc`, `pip.conf` or `bunfig.toml` holding `_authToken`, `npmAuthToken`, `_auth`, `AuthIdent`, `password`, `token` or a `//user:secret@` URL (any letter case; read before `update-ref`, so a failed read never leaves the branch taken without the warning; never a refusal), and ends with `git merge --ff-only onscope/<name>`.

## Review log: review-log.jsonl
Append-only, one JSON object per line, written only by `skills/review/scripts/log.mjs` (`add`), read by its `summary`.
```json
{"date":"2026-11-01T10:15:00.123+07:00","repo":"shop-demo-api","depth":1,"check":"off-by-one","finding":"pagination loop reads one past the end","outcome":"fixed"}
```
- **Fields:** exactly `date`, `repo`, `depth`, `check`, `finding`, `outcome`.
- **date:** full ISO with milliseconds and the local zone. All findings of one review share one date, so a review is one `date` + `repo` pair; a review with no findings writes nothing.
- **repo:** `--repo`, else the repository's name from the git common dir (the same in every linked worktree), else the top-level folder, else the current folder.
- **depth:** 0 (self-check), 1 (quick) or 2 (deep).
- **check:** a short stable name (the lens or the bug kind), at most 80 chars. **finding:** one line (newlines become ` ⏎ `), at most 300 chars.
- **outcome:** `fixed`, `dismissed` or `missed` (a bug found later that a review should have caught). Anything else is refused and nothing is written.
- `<private>` spans are removed. A finding whose raw text or final row holds a credential shape is dropped.
- **summary --since:** a date alone (`YYYY`, `YYYY-MM`, `YYYY-MM-DD`) means local midnight; an out-of-range month or day is refused. Rows with a bad date or a non-string check are skipped.

## Setup record: `<config dir>/onscope/setup-state.json`
The settings entries `/setup` added itself, so switching presets removes only those and never an entry the user had before onscope.
```json
{ "version": 1, "original": "backup", "added": { "autoMode.allow": ["Creating local git commits ..."], "permissions.ask": ["Bash(git push *)"] } }
```
- **Path:** `D/setup-state.json` (`setupStatePath()` in `scripts/lib/paths.mjs`).
- **`added`:** keys are `<section>.<list>` in settings.json; values are the exact entries.
- **`original`:** what the first onscope run found. `backup` means settings.json existed and was copied once to `<config dir>/settings.json.onscope-backup`. `none` means there was no settings.json, so no backup is ever made. A backup is only taken while this file does not exist yet.
- Written atomically after settings.json, only with `--yes`.
