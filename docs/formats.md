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
  queue/<id>.json          a pending permission request (broker)
  queue/<id>.decision      the human decision for it (pane only)
  broker.json              broker config
  workers.json             worker registry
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
waiting_on_owner: null     # or one line: the question or approval a worker is waiting for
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
  2. When nothing can record the request (the preview was not armed by the hook, so not a Claude Code session, or a sandbox hides the onscope folder), preview prints no `confirm` line and no `set … --yes` command: it says nothing changed and that the change cannot be applied from this session, with the undo wording only. A `safety.json`, `safety.pending.json` or `settings.json` that cannot be read (EACCES, EPERM) is reported as `could not be read (<code>)`, never taken as empty: `preview` exits 2 without proposing (for `settings.json` it only drops the settings diff), and `show` and `set` exit non-zero. A missing `safety.json` is empty. One whose text does not parse, or that lacks `switches` (an object) and `log` (an array), is read as empty by `show` and the switch lookup (every line at its default, the safe value), but `preview` and `set` refuse with exit 2 and never overwrite it. The pending file with unparseable text counts as empty (the next save repairs it). The marks file is stricter, see 2a.
  3. On the next prompt in that session, `journal.mjs` (UserPromptSubmit) calls `confirmPrompt`. It writes a mark `{request, scope, line, to, session, at}` only when the prompt is a short yes and Claude's last reply in the transcript holds that confirm line and id. Any prompt clears a previewed entry, after the mark is written (so `set`, which waits while the request is pending, never gives up in between); an entry armed but never previewed expires after 60 s, and so does a one-shot `set` token nothing consumed; a proposed request expires after 15 minutes. Expired entries are dropped the next time the file is written.
  4. A `safety.confirmed.json` that exists but cannot be read, does not parse or has no `marks` array is never rewritten: no mark is written or taken, a message goes to stderr, and the owner confirms again after the file is fixed or removed.
  5. **Marks retention:** when a mark is written, an earlier mark is kept if it is `used`, or if any entry of the `safety.json` log carries its `request` (the log is the authority for a live switch, so a lost `used` flag cannot drop the evidence; such a mark no longer confirms anything, because only a `used` mark counts, and the owner confirms again); an unused, unlogged mark older than 15 minutes is dropped. If `safety.json` cannot be read, no mark is dropped. Writing a mark and taking one both run under `safety.confirmed.json.lock`.
  6. `set --yes` reads, changes and writes `safety.json` under `safety.json.lock`, so two parallel sets lose no entry; a held lock past `ONSCOPE_LOCK_WAIT_MS` (5 s) fails the set (exit 1) and writes nothing.
  7. Every read-modify-write of `safety.pending.json` (the hook's note, preview's propose, the prompt's confirm, set's take) runs under `safety.pending.json.lock`. No step holds two locks of the same file; `set` holds `safety.json.lock` and then takes the pending and marks locks one at a time, and nothing takes them in the other order.
  8. No mark is written for a session listed in `workers.json` (as a worker or as its master), when `workers.json` exists but cannot be read or is malformed, or when `ONSCOPE_MASTER`/`ONSCOPE_CLAIM` is set.
  9. The PreToolUse hook leaves a one-shot token for the exact `set` arguments and session. `set --yes` takes an unused mark from that session for exactly that request, waiting up to 3 s, or exits 2. If the write then fails, the mark is released (no `used`, no `usedAt`), so that yes is not lost.
  The entry's `at` in the log is the time `set` took after it had the yes (after any wait for the mark), not the time `set` started; the mark's `usedAt` holds the same text. The log keeps whole seconds.
  A switch is read from the **newest** log entry of its scope and line: deleting a later `ask` entry from `safety.json` makes the earlier confirmed loosening count again. Same-user code can write these files; the marks and the log are evidence against accident and against tool output, not against the owner's own account.
- **`safety.mjs show --json --cwd <dir>`** prints `{cwd, scopes, top, lines: {<line>: {value, scope}}}`; `top` is the repo top folder, or null for no repo or a repo at HOME. The rm-trash mod reads switches only through it; a failure or a non-zero exit keeps the rewrite on.
- **Shared readers:** `scripts/shell-words.mjs` (no imports) splits a Bash line into commands and words for the secret scan and the mod: redirects (`>`, `>>`, `>|`, `&>`, `n>`), pipes (`|`, `|&`), here-documents and here-strings (kept in `body`), ANSI-C `$'…'` decoded, and word flags `dyn`, `sub`, `glob`, `br`. Every git call the scan, `safety.mjs` and the mod make starts with `GIT_SAFE` (`-c core.fsmonitor=false -c core.hooksPath=/dev/null --no-optional-locks`, in `safety-lines.mjs`).
- **rm-trash guard:** in `D` only a read set runs; elsewhere a command outside it is denied when a word resolves into `D` (by text or real path, after expanding HOME, CLAUDE_CONFIG_DIR, CLAUDE_PLUGIN_ROOT, CLAUDE_PROJECT_DIR and PWD); in the config folder git may not bring in a tree holding `onscope/`, run an alias or set a config key outside a short allowlist. Known limits: `skills/safety/SKILL.md`.
- `/setup` mirrors switches into native settings (`autoMode` prose, `permissions.ask`, `sandbox.enabled`).

## Broker queue: queue/<id>.json and queue/<id>.decision
- **`<id>`** = `<epoch ms>-<pid>`.
- **Request** (written by `scripts/broker.mjs`, read by the master pane):
```json
{
  "id": "1793471160963-31327",
  "tool": "Bash",
  "input": { "command": "npm publish", "description": "Publish the package" },
  "cwd": "/path/to/worktree",
  "session": "<session id>",
  "worker": "worker-2",
  "created": "2026-11-01T10:15:00+07:00",
  "expires": "2026-11-01T10:25:00+07:00"
}
```
- **Decision** (written only by a button press in the pane): the file holds one word, `allow` or `deny`, and a newline. Any other content counts as `deny`.
- **Timeout:** no decision before `expires` → the broker answers deny, and the worker records "waiting for approval" in its thread.
- The broker removes both files after it answers.

## Broker config: broker.json
Read from the file, never from env (env does not reach hooks in `--bg` sessions).
```json
{ "version": 1, "timeoutSeconds": 600, "pollMs": 200 }
```
- The hook `timeout` in `hooks/hooks.json` is 610, ten seconds above `timeoutSeconds`.

## Worker registry: workers.json
The broker acts only for session ids listed here. Every other session gets no output, so its native dialog stays.
```json
{
  "version": 1,
  "workers": [
    {
      "name": "worker-2",
      "session": "<session id>",
      "master": "<master session id>",
      "repo": "shop-demo-api",
      "worktree": "/path/to/worktree",
      "thread": "thread:refund-flow",
      "started": "2026-11-01T10:00:00+07:00"
    }
  ]
}
```
- Written by the master skill when it starts a worker (`claude --bg --name <name> --permission-mode default`); an entry is removed when the worker ends.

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
