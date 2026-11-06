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
  sessions/<session id>    marker of a worker's session; removed by --end
  briefs/<name>.md         a worker's brief
  master-settings.json     the master session's settings (worker.mjs --master-settings)
  review-log.jsonl         one line per review finding (skills/review/scripts/log.mjs)
  pane-events.jsonl        the master pane's event log, one JSON line per step; pane-events.1.jsonl the one before it (mods/lib/events.ts)
  incidents/<time>.json    one รายงานปัญหา snapshot of the master pane (mods/master-pane.tsx)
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
- `pane-events.jsonl` turns over to `pane-events.1.jsonl` before it passes 2.5 MB (the two hold 5 MB at most), and lines older than 7 days are dropped from both files once an hour (a file left empty is removed); `incidents/` keeps every file until the owner deletes it.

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
status: in-progress        # in-progress | waiting | done | parked; never done while waiting_on_owner holds a question: map.mjs refuses --status done then (nothing written), and any other write that leaves a question in a done thread (a new question, or a later write to one left with an old question) sets it waiting
session: <session slug that last wrote it>
owner: <session slug that owns it>   # one owner at a time; others append to ## Notes unless they take it
nodes: [table:orders, service:payment]
updated: 2026-10-31T14:02
waiting_at: 2026-11-04T15:26:07.512Z  # when map.mjs last wrote waiting_on_owner (any --waiting); the master pane asks an answered question again when this is newer than the answer's arrival
waiting_set: 2026-11-04T15:26:07.512Z  # the open question set's id (map.mjs, with every --waiting): kept while a write still holds one of the set's questions word for word (one added, one reworded while another stays, answered ones taken out); rewording every one starts a new set, a new one (the write's time) when none was open or none is left, null with no question; an `[อนุมัติ]` question is in no set (it neither keeps one open nor joins one; a write with approvals only gets a new id of its own, so the pane answers each alone); a thread without it (older) counts as one set with its worker's other set-less questions
waiting_on_owner: null     # or one line: every question or approval a worker is waiting for, joined by ` ;; ` (map.mjs --waiting, once per question; a ` #` here is text, not a comment); ends with [option | option] (the brief asks for a question of at most 200 characters and choices of at most 60; map.mjs does not enforce them, keeps up to 1200 and refuses a question with no brackets); an approval starts with [อนุมัติ]; never progress (a long-run notice goes in Next)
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
  8. No mark is written for a session listed in `workers.json` (an entry's `session` or `master`) or marked in `D/sessions/` (a worker's session), when `workers.json` or the marker cannot be read or `workers.json` is not `{workers: [objects]}`, or when `ONSCOPE_MASTER`/`ONSCOPE_CLAIM` is set (non-empty). `--end` removes the marker, so the session confirms again once it is the owner's own.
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
Shown only in the master session: `ONSCOPE_MASTER` equals `D` and `ONSCOPE_CLAIM` is empty. It runs in the engine and reads `D/queue`.
- **Cards:** one per request in `queue/`, at most 20 drawn, the rest counted. The command is drawn wrapped, with control, bidi and zero-width characters removed; up to 2000 characters it is drawn whole, past that it is cut with "(ตัดไป N ตัวอักษร)". A command over 2000 characters, or one that held hidden characters, counts as destructive. A destructive request has no primary button: Allow needs a second press on the drawn confirm, at least 500 ms later. Allow never has a hotkey; Deny has `2` only on the first card, when it is neither destructive nor an error card.
- **Questions of no worker:** a thread with open questions that no worker in workers.json holds is shown too (of a done one, its approvals only). While its own session (`session:` in the thread) runs, its questions are answered there as a worker's are, under that session's name; once it is closed they are shown with no buttons and a note to open it again.
- **Questions:** each question of a thread's `waiting_on_owner` (split on ` ;; `) is drawn with its own buttons; one ending in `[a | b]` gives one button per option; one starting `[อนุมัติ]` (money, push, production, a permanent delete) is labelled อนุมัติ. A press types the option (with several questions open, `question → option`, the question cut to 80 characters) in the worker's own prompt box in the background and presses Enter (`cmux send --workspace --surface --paste`, `cmux send-key Enter`); the owner stays in the master. Claude Code labels a cross-session message a peer's, so the answer is typed where the worker takes it as the owner's. The answered question leaves the รอคุณ box at once. 2 s after the send, an answer not yet in the worker's transcript gets one Enter by itself, only while the worker's prompt box holds that text and nothing else (`mods/lib/box.mjs`: the box between its rules, compared with white space removed, since a wide answer wraps onto indented lines and may break inside a Thai word; or a `[Pasted text #N]` placeholder alone, which is how a long paste is drawn; a sent or queued one has left the box, so this is never a second submit). From 5 s after the send the pane looks for the answer as a message typed or queued since the send (a tool result quoting it does not count), each look that finds nothing doubling the wait before the next up to 60 s (one read per worker per look). The transcript is read from its size just before the send (`dd`, in 64 KiB blocks, at most 8 MB on), not its last 3 MB: a busy worker adds about 1.2 MB in 10 minutes, so an answer not seen at once used to fall out of the tail. Known trade-off: a queued answer the owner pulls back to edit (an enqueue, then a remove) still reads as delivered; until it is there the question comes back with ส่งซ้ำ (Enter again); once found it is not looked for again, unless the thread writes its questions again (`waiting_at` newer than the answer's transcript time), which asks it again. A prompt holding a draft refuses the paste; then no Enter is pressed and the option is copied, as it is when the worker's session is found but runs where the pane cannot type (tmux, another terminal). The worker's session is looked up by its session id (the registry's, or a loose thread's), then by its registry name, then by its worktree path (a `claude agents --json` entry whose `name`, or `cwd`, matches, taken only when exactly one is left once these are set aside: the master's own session, another registered worker's session, one started before the worker's `started`, and by folder one named other than the worker, such as the owner's own claude opened in a dead worker's folder; several sessions can share a folder, and an answer typed into the wrong one is worse than one kept. When one was set aside the answer is kept and the toast says it was not sent for that reason), each try logged (`lookup.try`, with the number of matches); a worker resumed under a new id is found by name or folder, and its transcript is then that session's. When none is found the answer to a worker's question is not lost (a loose thread's question, keyed by its session's name only while that runs, is copied as before): it is kept in the store (`queued`), the question shows `⚠ คำตอบ "…" ยังไม่ถึง <worker> หา session ไม่เจอ จะส่งให้เองเมื่อ <worker> กลับมา` with **ส่งซ้ำ** (look it up and send now) and **ทิ้ง** (drop the kept answer; the question can be answered again), and the poll sends it by itself, once, after the first good listing that shows the worker again (one send per worker at a time; whether it is still kept is read again right before the send, so one dropped with ทิ้ง meanwhile is not sent, and a key dropped during the send is not written back); from then on it is looked for in the transcript as any answer is. A kept answer whose worker is then found but cannot be typed into (tmux, another terminal, a draft in its box) is copied, said in a toast, and kept no more, so the poll never retries it unseen. The worker is located with one `ps -E -ww -o tty=,command=` of its process, by the terminal it runs in, its last `TERM_PROGRAM`: `Apple_Terminal` is a Terminal tab (even with a `TMUX` left over from the shell that opened the window), `tmux` is a tmux pane, and its cmux ids count only in cmux's own terminal (`ghostty` with `__CFBundleIdentifier` `com.cmuxterm.app`, and no `TMUX`, which an old tmux that sets no `TERM_PROGRAM` leaves): iTerm2, WezTerm or a Ghostty.app started inside cmux inherit the master's ids, so their workers are copied to. A worker in tmux is never located by its cmux ids, which the tmux server may have handed it from another session: its answer is copied. A worker in a macOS Terminal.app tab (`TERM_PROGRAM=Apple_Terminal`, last, in its environment; the cmux ids it inherits name the master's surface, so they are not used) is found by its tty and typed into with `skills/master/scripts/terminal.mjs send <tty> <text>`: it reads the tab (`contents`), types only into an empty prompt box (the queued-message hint counts as empty) and only one line, then `do script` the text and an empty `do script` as the Enter; ส่งซ้ำ is `terminal.mjs enter` (the automatic Enter `terminal.mjs enter <tty> <text>`), เปิด session `terminal.mjs focus`, and อื่นๆ copies its line there (a Terminal tab takes no text without Enter). **อื่นๆ** puts `question → ` (its first 80 characters) in the worker's prompt box with no Enter and switches to the worker, so the owner's own words are tied to their question (copied instead when the box holds a draft); a question written with no `[..]` at all also gets **ขอตัวเลือก**, typed as `question → ขอตัวเลือก: …`, which asks the worker to rewrite it with whole-sentence choices; it and เปิด session are the only presses that leave the master. **เปิด session** switches cmux to the worker: the workspace and surface come from `CMUX_WORKSPACE_ID` / `CMUX_SURFACE_ID` in the worker process's environment (`ps -E`, pid from `claude agents --json`), then `cmux select-workspace` and `focus-panel`; outside cmux it copies the worker's name. Every question also has **ไม่ทำ**, typed as `question → ไม่ทำ: ปิดเรื่องนี้ ไม่ต้องเสนอหรือเตือนอีก`; the brief tells the worker to drop it for good. **เก็บไว้ทีหลัง** is typed as `question → เก็บไว้ทำทีหลัง: สร้างการ์ด backlog (map park) แล้วเอาออกจากคำถาม`; the worker parks it with the map skill (rodu, the repo's `.onscope/parked.md`, or the domain's list). **ว่าง:** workers with no question, no request and an idle or done state are listed under the รอคุณ box, each with its check, its Next, **อ่านล่าสุด** (the worker's last message, read from the tail of `<config dir>/projects/<cwd slug>/<session>.jsonl`, shown in the pane until pressed again), **ตอบ** (puts `@<worker> ` in the master's prompt box), **ปิด worker** once its thread is done or its Check ✅ (`worker.mjs --end`, then its cmux tab is closed, which ends its session, only when a fresh `claude agents --json` shows the worker `idle` and its worktree has nothing uncommitted (`git status --porcelain`, an untracked `package-lock.json` aside) or unpushed (`git log HEAD --not --remotes`); otherwise the toast says why the tab stays, and `worker.closed` logs it. Only the session the registry names is closed (one found by name or folder may be another), and `claude agents --json` is read fresh again right before the close: the same session and pid must still be idle (a kept answer the poll just sent makes it busy), or the close is refused and said; one no longer listed is closed without `--force`. It is `cmux close-surface` when `cmux list-panels` shows its workspace holding other surfaces or cannot be read; and on the workspace's last surface, which cmux will not close, `cmux close-workspace --workspace <ws> --force` (a workspace whose claude still runs needs it)) and เปิด session. A finish is toasted once (not for workers already done when the pane loads). **Replies:** a prompt the owner types in the master as `@<worker> <text>`, for a worker in workers.json, is pasted into that worker's prompt box and sent (as an answer is) and dropped from the master; one that cannot be pasted enters the master as typed. To a Terminal tab, which takes one line, its lines are joined with ` ⏎ ` (a Tab becomes a space) and the toast says so. It is looked for in the worker's transcript as an answer is (the automatic Enter too); one not found shows in the รอคุณ box as `⚠ ข้อความ "…" ยังไม่ถึง <worker>` with ส่งซ้ำ, ไปดูที่ worker and ทิ้ง, and counts in the status line, until it is found or dropped (kept in the store). **เปิดกลับมา** shows only for a session really gone: absent from 6 good `claude agents --json` listings in a row (one counted each 5 s however many reads, about 30 s, counted from the pane's load; a failed listing is no listing) and no process running it (one `ps -A -ww -o pid=,command=` per good listing: no claude names the session id or, as `--name`, the name the last listing gave it; the pid the last listing gave it no longer runs; and no claude runs in the session's folder, the last listing's cwd or the transcript's, read with one `lsof -a -d cwd -Fn -p <claude pids>`, since most command lines name neither, as `claude --continue`; a `ps` or `lsof` that cannot be read counts as running). Until then the question says `session ของคำถามนี้ไม่ได้อยู่ในรายการ กำลังตรวจว่าปิดไปจริงไหม`, with no button; one whose session is listed but is no worker (no usable name) says it is still open and is answered there. A press checks both again, with a fresh listing and `ps`, and refuses (`reopen.refused`) while either says it may run. It resumes a closed session in a new cmux workspace; when cmux refuses (a master in cmux's local-tmux), in a new Terminal window (`terminal.mjs open <cwd> <line>`), said in the toast. **พักไว้** (key p) opens the Parked bullets of every worker's thread. Question text, option labels, the question's repo and row fields (destination, thread, `next`) are drawn with control, bidi and zero-width characters removed.
- **Question sets (owner 2026-11-05):** a worker's questions are grouped by set: its thread and `waiting_set` (questions of threads with no `waiting_set` form one set per worker, as before). In a thread with `waiting_set`, an `[อนุมัติ]` question is a set of its own: answered alone, at once, it never holds the design questions back, nor they it. A twin (the same question from two workers) is shown once; each worker's copy follows its own set, so one asking it alone gets the answer at once while the other holds it until its set is complete. A pick on a set of several is held (`answer.held`, picked of the set's questions not yet sent; the header says `<worker> ถาม N ข้อ: ตอบครบแล้วส่งให้ทีเดียว (ตอบแล้ว k/N)`) until every question of the set has a pick or a sent answer; then the picks go in one message, `คำตอบทุกข้อ (n): 1. question → choice ;; …`, once. A question the worker adds to an open set joins the held picks and sends nothing. A question whose answer was sent counts as answered, also while that answer is not yet seen in the transcript, so a question added after it is not held for it. Two sets of one worker are sent apart. **ส่งเท่าที่ตอบ (k)** on the set's header, while some but not all have picks, sends the picks so far as a deliberate partial send, `คำตอบบางข้อ (k/m) คุณเลือกส่งเท่าที่ตอบ ข้อที่เหลือยังเปิดอยู่: 1. question → choice ;; …` (m: the set's questions not yet sent); the rest stay open and are held for each other. When every question left has a pick but no press will send them (the worker took the set's other questions out), the same chip reads **ส่งคำตอบ (k)** and sends them as the whole set. The header shows while two or more of the set are not yet sent, or a pick is held. After a send the focus goes to the set's next open question, then the oldest of the rest, the same worker's other sets included. ทิ้ง on a question sends the other questions of its set when every one of them has a pick, as a partial send (the worker still waits for the dropped one); อื่นๆ puts the picks of its set first.
- **Order and focus (owner 2026-11-05):** the รอคุณ box lists requests and questions as one list, oldest first by arrival: a request by its `created`, a question by the stamp it had when the pane first listed it (`waiting_at`, else the thread file's mtime), then by its order in the thread. A new item of either kind comes in below, so the item being read keeps its place, its keys and its hotkeys. A question's item and buttons are keyed by its slot, the lowest number free among its worker's questions when it was first listed (`ans-<worker>-<slot>-<n>`, the slot left out when 0), so a set that loses a question keeps the others' keys. The `≈ เรื่องเดียวกับ` merge hints, which arrive later, are drawn at the end of their item. A worker writing its `waiting_on_owner` again (map.mjs stamps `waiting_at` anew for the whole set) does not move its questions; one asked again after its answer landed counts as new and comes in below. The first-seen stamps are held in memory: a pane reload starts again from `waiting_at`. After an answer lands (sent, or held while others of its set are open), the focus goes to the next open question: the same worker's set first, then the oldest of the rest. It lands on the first choice (`ans-<id>-0`), or on อื่นๆ (`ans-<id>-other`, which sends nothing) for an `[อนุมัติ]` question or one with no choices, so a habitual Enter never approves or answers ไม่ทำ. It stays where it is when a set's send failed, or when the owner moved the ring to another element while the answer was being sent (logged as `focus.next` with `skipped: 'owner moved'`).
- **Worker status message:** a peer message whose body has a line `ONSCOPE-STATUS {"id","worker","state","next"}` is taken by the pane when the outer `<cross-session-message from-name>` equals `worker` and that name is in `workers.json`. A message that is only that line is consumed; otherwise the line is removed and the rest reaches the master model. Deduped by sender and `id` (one message can arrive twice); a line without an `id` is taken every time. A worker gone from `workers.json` loses its status at the next poll, so the same name registered again starts clean; a `workers.json` that exists but cannot be read, or is malformed, prunes nothing (only a missing file is an empty registry). Workers do not send it: brief.md asks them to keep their thread's Next line current instead, and the pane's "ถัดไป" falls back to it. Rows come from `claude agents --json` (state) and the threads; "waiting for" comes from the queue and the questions.
- **รายงาน tab (key m, owner 2026-11-05):** one row per worker with its latest report only, newest first. **Who:** the sender and body come from the engine's peer origin (`name`, and `body` with the envelope stripped, Claude Code 2.1.318); a real `e.text` is `Another Claude session sent a message:` then the envelope then a trailer, so the envelope is looked for anywhere in it only when the origin has none (the status message is read the same way). A row is written only when the sender is in `workers.json` (as the last poll read it, or read once when no poll has) and the origin's `verifiedPeerPid` (the kernel-checked pid of the connecting process) is the pid `claude agents --json` lists for that worker's registered session: a session merely named like the worker, or a message with no verified pid, writes nothing. **What counts:** a report is a message with a GitHub pull link, or one that reads as done (`done`, `เสร็จ`, or an `ONSCOPE-STATUS` state `done`), its `ONSCOPE-STATUS` line taken out; a newer report replaces the older one and drops the older note. Any other message is the row's note, drawn as one line `ล่าสุด HH:MM: …` under it, and replaces nothing. The same text again (a message that arrives twice) changes nothing. The master model still gets every message, and a failure in this step never keeps one from it. The text is redacted as the event log is (private spans and credential lines dropped) and cut to 4,000 characters. A worker with no report shows its thread's `Check:` (left out when it is only a mark: `⏳`, a bare `✅`) and `Next`, marked `จาก thread`, never unread; with neither, its row reads ยังไม่มีรายงาน (every worker keeps a row, so อ่านล่าสุด stays in reach). A row shows the time and its age, the first line and the PR link: the `https://github.com/<owner>/<repo>/pull/<n>` right after `PR` (`PR https://…`, `PR #55: https://…`), else the last such link in the text; a press opens the whole text, อ่านแล้ว marks it read, อ่านล่าสุด opens the last message of the worker's transcript (moved here from the board and ล่าสุด). The tab title counts the workers with an unread report. The stored entries are read once per load; a failed read is tried again and nothing is written before a good one. Nothing older than the latest is kept; the entry goes when the worker leaves `workers.json` (ปิด worker runs `worker.mjs --end`, so within a poll; a registry that cannot be read prunes nothing).
- **Stalled worker:** a row reads `⚠ ค้าง N นาที` when all of these hold:
  - its `claude agents --json` state (`state`, else `status`) is one of `idle`, `working`, `busy`, `running` (a real listing shows `busy` and `idle`);
  - its thread's `status` is not `done` or `parked`, its `waiting_on_owner` is empty, and the queue holds no request of its session and name;
  - none of its change signals moved for `stallMinutes` (broker.json, 1 to 1440, default 15, the constant `STALL_MINUTES`). The signals are modification times: the thread file, its journal files, its branch head (`<worktree>/.git/refs/heads/<type>/<name>` for each type, and `onscope/<name>` from before 0.1.24, when that is a folder) and its session transcript (`<config dir>/projects/<worktree path, every character but A-Z a-z 0-9 as ->/<session>.jsonl`); the start time counts as a change.
  - One stall episode raises one toast. It ends only when a signal moves past the time the episode was measured from, a request or question appears, the thread becomes `done` or `parked`, the listing (when it worked) shows the worker `waiting`, `blocked` or `done` or does not list it, or the worker leaves `workers.json`. Start and end read one state: `state`, else `status` (a real listing has only `status`). An unknown or empty state, or an agents listing that failed, neither starts nor ends one. Only file entries named `<id>.json` count as requests (a folder of that name is not one). While a request file cannot be read, or a worker's thread is not found in a thread scan that was not complete (a thread file that could not be read, or a domains or threads folder that exists but could not be listed), no new episode starts for it, but episodes still end and workers that left are still forgotten. A thread missing from a complete scan does not exist yet, and the other signals decide. A failed queue listing or an unreadable registry skips the check and keeps the episodes as they are.
  - The start time and the thread are read every tick; the branch head, journal and transcript at most every 30 s per worker (`RECHECK_MS`), and afresh before an episode begins; the queue's requests are parsed again only when its listing changes. So a move in those three can take up to 30 s to end an episode.
  - Known limits: a branch head that git packed has no ref file, and a transcript folder Claude Code names differently (a very long path) is not found; both then count only through the other signals. One foreground Bash call writes nothing to these files while it runs, but the Bash tool stops at 10 minutes, below the 15-minute default.
- **ทิ้ง / ปิด (every item has a way out):** every item the pane draws carries a close: a request ปฏิเสธ, or ปิด once it has none (decided, or a file name that is no request id); a question ทิ้ง in every state (open, picked, answer not arrived, no longer a worker, closed session, no buttons); a lost @worker reply ทิ้ง; a worker's `⚠ ค้าง` and `⚠ เสร็จแล้ว แต่ master ยังไม่ได้รับรายงาน` ปิด. A drop hides the item in the pane only: nothing is typed into a worker (to tell a worker, ไม่ทำ), workers.json is not touched, and a live worker's toast says it is still waiting. A dropped item stays hidden until its source is newer than at the drop: a question's `waiting_at` (the thread file's mtime when it has none), a stall episode's start, a done thread's mtime; a request stays hidden until the broker removes it. **คืนที่ทิ้งไว้ N** brings every dropped item back; N counts only items still hidden (an entry whose source wrote again is forgotten). Dropping one question of a set whose other questions all hold picks sends those picks at once, as a partial send. A dropped @worker reply is no longer looked for in the transcript. A dropped question no longer counts in the status line. A drop whose source is gone (the question no longer asked, the warning ended, the worker left workers.json, the request removed) is forgotten at the next full poll. A question left in a `done` thread is not shown (it clears by itself) when it was open before the thread turned done, or the pane never saw the turn (the turn is known, as `masterPaneDoneSince`, for a worker's registered thread only); an `[อนุมัติ]` approval always shows, whatever the status, and another question shows when its `waiting_at` is newer than the turn to done (owner 2026-11-05: a merge approval in a done thread never reached the owner). Each one hidden so is logged once as `question.hidden`. Any item of a worker gone from workers.json is not shown either. `tests/mods/master-pane.test.tsx` ("every item has a close") draws every kind in every state, in both views, and fails on an item with no close or a close that does not take it away.
- **Pane event log (`D/pane-events.jsonl`):** one JSON line per step, `{"at": <ISO, UTC>, "kind": <kind>, …fields}`, a string field cut to 200 characters, the line redacted as every onscope write is (a line holding a credential shape is dropped whole). Held in memory and appended once per poll by `/bin/sh -c 'umask 077 && … cat >> "$1"'` (no append in `$.fs`); kept while the file cannot be written (2000 events at most). Kinds: `question.seen` / `question.gone` (worker, session, question, options, approval, bare, loose, askedAt), `question.hidden` (worker, session, question, approval, why, askedAt: a question of a done thread left out), `focus.next` (worker, key, deny when refused; or skipped and ring when the owner had moved the focus), `item.drawn` / `item.undrawn` (id, item kind and state, text, the actions drawn as buttons, why; logged when kind, text or actions change), `answer.pressed`, `answer.held` (picked of a set's questions not yet sent), `lookup.try` (by `registry`, `loose`, `agents` (the id), `name`, `worktree`, with what it found) and `lookup.result` (session, pid, where: tty or cmux ids), `answer.queued` / `answer.unqueued` (worker, text: an answer kept for a worker not found, and one dropped with ทิ้ง), `delivery` (what: answer, reply, other, resend, auto-enter; a kept answer's send is an answer with `queued: true` and trigger poll or resend; method: terminal, cmux, cmux-no-surface, none; outcome), `transcript.check` (found, transcript read / unreadable / no running session, early, misses), `worker.closed` (worker, where, closed, why), `reopen.pressed`, `reopen.refused` (missed listings, needed) (a reopen offered is an `item.drawn` with the เปิดกลับมา action and a `why`), `item.dismissed` / `item.restored`, `report.pressed` / `report.written`, and `toast` (every toast the pane raised).
- **รายงานปัญหา (key r):** writes `D/incidents/<local YYYY-MM-DDTHH-MM-SS-mmm>.json` (umask 077), copies its path and toasts it: `{version: 1, at, events: <the last 200>, workers: <workers.json>, agents: <a fresh claude agents --json, or {error}>, threads: [{id, domain, status, session, waiting_at, waiting_set, waiting_on_owner}], drawn: <every item of the last draw with its actions>, pane: {answered, drafts, replies, dismissed, stalls, loose}}`, every string redacted.
- **Status line:** `mods/lib/status.ts` composes the plugin's one status line from named parts (band `save`, pane `master`).
- **ON SCOPE:** a worker's edits (journal `edit` lines) against its `owns`. Only tokens with a slash, a wildcard or a file extension count as globs (prose such as `(new repo only)` or `blog repo` is skipped; owns with no glob is none). An absolute glob matches the edited path as recorded, a relative one the path inside the worker's clone.
- **`$.store` keys:** `masterPaneQuotaToasts` (quota toasts done, per window, last 40), `masterPaneTheme` (`amber` | `default`, set with `/master-pane theme`), `masterPaneSeenRequests` (request ids already toasted, last 200), `masterPaneAnswered`, `masterPaneDrafts`, `masterPaneMerges`, `masterPaneReplies` (answers, picks, joined questions and @worker replies, so a reload loses none), `masterPaneDismissed` (`[id, stamp]` of each dropped item: `q\n<worker>\n<question>`, `req\n<id>`, `stall\n<worker>`, `done\n<worker>`), `masterPaneReports` (`[worker, {text, at, read, note?: {text, at}}]`, one entry per registered worker: its latest report, `text` '' when it has only a note, see รายงาน).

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
claude --strict-mcp-config --mcp-config '{"mcpServers":{}}' --setting-sources user --settings '<D>/master-settings.json' --name onscope-master
```
`/setup` prints the same line (both from `scripts/lib/master.mjs`). The path is single-quoted; a config, data or settings path holding a backslash is refused by `--master-settings` and gets no line from `/setup`, because fish reads `\\` and `\'` as escapes even inside single quotes. The settings hold `sandbox: {enabled: false}`, `tui: "fullscreen"` (the pane docks only there), `permissions.defaultMode: "bypassPermissions"` with allow rules for `worker.mjs` and the map writes (`node <script> *`, a bare `node`), and the env below. `--master-settings` prints the worker command the master uses: `node <plugin>/skills/master/scripts/worker.mjs`.

### Tools on PATH, none recorded
- **node, git, claude** are found on PATH each time a script needs one (`scripts/lib/tools.mjs`; the pane runs `claude agents --json` and its node scripts by bare name, and finds claude itself for a reopen line, `mods/lib/tools.ts`), never from a full path recorded earlier: a node upgrade removed a recorded versioned path and the master could no longer start workers. Only absolute PATH folders count, and cmux's per-window shim folder (`cmux-cli-shims`) is skipped: it adds cmux's own `--settings` and hooks to every call. `--master-settings` checks that git and claude are there; the pane's reopen line writes the claude it finds as an absolute path; a worker start looks claude up for the line it types; `restart.mjs --self` looks claude up on the master's own PATH and writes it into the respawn line as an absolute path, after `PATH=<the master's PATH>`: the tmux server's PATH was fixed when it started and may hold no node for the respawned master's `node worker.mjs`.
- **Missing:** the user sees one line, `ต้องติดตั้ง <tool> (<hint>)`: `brew install node`, `brew install git`, or for claude the official install page (`https://code.claude.com/docs/en/setup`). There is no fallback path. The pane says it when `claude agents --json` or one of its node scripts cannot start and the tool is not in any PATH folder.
- **The one check:** a tool a script finds on PATH that is, or links to, a file inside the current working folder is refused (a repo could plant its own `git` or `node` there; a link inside it leading outside counts too). node is checked at `--master-settings` and at each start from the master, both PATH's `node` (what the master's shell runs by bare name) and the node running worker.mjs. A cwd that is HOME, above it or `/` is not checked: every install place is inside it. The pane has no such check (the engine finds what it runs; its folder is the master's, not a repo). The checks on recorded paths (not writable by group or others, not in the cwd or TMPDIR) went with the recorded paths (owner 2026-11-05).
- **Older settings:** settings written before this hold **ONSCOPE_GIT**, **ONSCOPE_CLAUDE** and **ONSCOPE_NODE**, and name that node in their allow rules. A worker start from such a master ignores them with a note (the file is read as the current one when it is otherwise what onscope wrote, with that node read as `node`); the master's session start rewrites the file without them (installed plugin only, as for a version change) and says so; `--master-settings` always writes it without them.
- **After an onscope update:** the master's session start rewrites settings that name another version's `worker.mjs` (installed plugin only), but the master has read the file by then. So `restart.mjs --self` first writes them itself: it runs the installed onscope's `worker.mjs --master-settings` (an `onscope@…` entry of `<config>/plugins/installed_plugins.json` whose `installPath` holds it, a `user` install first; a record that is not JSON counts as none; not its own copy, since the master that runs it is still the old version) in `ONSCOPE_CWD`, without `ONSCOPE_MASTER`, then respawns. Only an installed restart.mjs does this (a dev copy leaves the file, as the session start does); a respawn that fails puts the old file back (atomically, and only when nothing has written the file since; a missing or unreadable file has nothing to put back), so the running master's own worker.mjs still matches it. One restart loads the new settings and the session start finds nothing to rewrite (2026-11-06: an update took two). No installed onscope found, or the write fails: a `note:` line says so, and the session start rewrites as before, so a second restart loads them. `--dry-run` writes nothing and names the command it would run.
- **ONSCOPE_CWD**: the master's folder. It may not be HOME or a folder above it, and a start from any other cwd is refused.
- **ONSCOPE_MASTER**: the data folder `D`. A start needs it to equal `D` and the settings file to hold exactly the JSON onscope generates now. `--master-settings` refuses to run when it is set. The safety switches treat any non-empty `ONSCOPE_MASTER` as a master session (safety.json, the yes step 3).

## Workers (owner's model, 2026-11-02)
A worker is a new interactive Claude Code session in its own git worktree of a repo: a folder a map domain binds, or one in `broker.json` `repos`. An existing session is never taken over (owner 2026-11-04): an idle one in the repo folder is likely the owner's own, with uncommitted work. A start (`worker.mjs --repo --name --domain --thread --destination [--owns] [--check] [--out-of-scope] --master`; `--owns` must hold at least one glob, a token with a slash, a wildcard or a file extension, and defaults to `**`; a bare `--thread name` is stored as `thread:name`; `--check <command>` and `--out-of-scope <text>` fill the brief's Done-check and Out of scope parts, left out when not given; `worker.mjs --scope <name> --owns <files>` changes an existing worker's owns):
- refuses a `--thread` that another registered worker holds while it lives (its session runs, or is still null); one whose session has ended holds nothing. One session owns a thread, so a second worker on it could only add notes and its questions never reached the pane (2026-11-05). `worker.mjs --rethread <name> --thread <thread>` moves a worker to a thread no live worker holds: it changes the entry's `thread` and the brief's `**Thread:**` line, and prints the line the master sends the worker with SendMessage (read the brief again, write the destination, Next, decisions and open questions to the new thread);
- writes the brief (`skills/master/brief.md`, filled) to `D/briefs/<name>.md` (0600);
- refuses a repo with no commit, since its worktree would have nothing to branch from;
- **opens** a new session: `env CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false '<claude>' --permission-mode bypassPermissions --name <name> --worktree <name> 'Read your onscope worker brief at <file> and start.'` in a new cmux workspace named `<name>` (focus stays on the master), else a new Terminal window. Prompt suggestions are off (`env`, so any shell runs it; restart.mjs resumes a worker, or any session whose environment had them off, and the pane reopens a session with them off too, as `CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false claude` where `claude` may be a shell alias or cmux's shim). A session the owner resumes by hand comes back with them on: the pane reads the box as plain text, so a dim suggestion would count as a draft and block the owner's answer. When `cmux new-workspace` fails (cmux refuses a process it did not start: a master in cmux's local-tmux), the start line says so with cmux's first error line, and that the pane types answers into the Terminal tab. A folder whose trust dialog is not accepted (`.claude.json` `hasTrustDialogAccepted` on the repo's own entry, compared by real path; inside a git repo Claude Code does not look above the repo root, so a trusted folder above the repo does not count) is refused before anything opens; onscope never accepts it. `--worktree` is Claude Code's own: `<repo>/.claude/worktrees/<name>`, branched from the default branch on `origin`. It then waits for `<config dir>/sessions/*.json` to show a session with that name started after the run (`ONSCOPE_LOOKUP_TRIES`, default 60, 500 ms apart). None: the entry is removed and the error says so.
- The worker commits on `<type>/<name>` (`--type`, default `feat`; skills/git), pushes the branch and opens a PR itself (push follows the owner's switch). Every open question goes to its thread's `waiting_on_owner` as `question [a | b]` (`[อนุมัติ] question [a | b]` for an approval), all at once, and none is left only in the chat; the pane types the pressed answer in the worker's own session, and the worker carries on.

## Worker registry: workers.json
`D/workers.json`, written only through `skills/master/scripts/registry.mjs` (`updateRegistry`). Every read-modify-write holds the map store's lock (`withLock`, waits up to `ONSCOPE_LOCK_WAIT_MS`, default 5 s) and reads the file strictly: a registry that is not `{workers: [objects]}` fails the write and is left as it is. The broker acts only for session ids listed here (or marked, below).
```json
{
  "version": 1,
  "workers": [
    {
      "name": "refund",
      "session": "<session id>",
      "master": "<master session id>",
      "repo": "shop-demo-api",
      "repoPath": "/Users/me/work/shop-demo-api",
      "owns": "handlers/refunds/**",
      "worktree": "/Users/me/work/shop-demo-api/.claude/worktrees/refund",
      "thread": "thread:refund-flow",
      "brief": "<D>/briefs/refund.md",
      "started": "2026-11-02T10:00:00+07:00"
    }
  ]
}
```
- **name**: `^[a-z0-9][a-z0-9-]{0,39}$`, unique; also the session name and the cmux workspace name. **session**: null only between the reservation and the session's lookup. **worktree**: the session's real cwd, its `--worktree` folder. **check**, **outOfScope**: present only when the start gave `--check` / `--out-of-scope`; `--rebrief` keeps them. **repoPath**: the main working tree's real path.
- The safety switches never take a yes from a session that is an entry's `session` or `master`, or that has a marker (safety.json, the yes step 3).

### Session markers: `D/sessions/<session id>`
- `{ "worker": "<name>" }`, written when a session becomes a worker (0600, atomic; the id must match `^[A-Za-z0-9-]{1,100}$`). The broker checks it before it parses the registry, so a worker whose registry cannot be read gets deny, never a hang.
- `--reported <name>` stamps the entry's `reported` (ISO time) when the master got the worker's done report; the pane's "report did not reach the master" warning stops while the thread stays done, however often the worker writes it after the mark (merge, Check, Next); it counts again only once the poll has seen the thread turn from not done to done (new work) after the mark: the thread's mtime at that turn is kept in the store (`masterPaneDoneSince`), and a mark older than it no longer counts (compared to the second, as `reported` is stamped). The worker stays until the owner closes it.
- `--end <name>` removes the entry and the marker: the session stays open and is the owner's own again.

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
- **outcome:** what really happened. Anything else is refused and nothing is written.
  - `fixed`: real, fixed in our own change.
  - `reported`: real, told to the author of a change we do not own (another author's PR; the master's review of a worker's PR).
  - `carded`: real, outside the destination, made a backlog card.
  - `dismissed`: looked real, was not.
  - `missed`: a bug found later that a review should have caught, logged at the depth that change got.
  Lines written before `reported` and `carded` existed (2026-11-05) hold only the other three and read unchanged; in them a reported or carded finding may sit under `fixed` or `dismissed`, so older `dismissed` counts can hold real findings.
- `<private>` spans are removed. A finding whose raw text or final row holds a credential shape is dropped.
- **summary:** prints `{"reviews": n, "checks": {check: {fixed, reported, carded, dismissed, missed, real}}}`, where `real` = fixed + reported + carded.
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
