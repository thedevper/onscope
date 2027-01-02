# orca-bridge

An optional plugin for [onscope](../../README.md). It opens onscope's master in a tab of
[Orca](https://github.com/stablyai/orca), a desktop app that holds projects, worktrees and agent terminals in tabs. The
master runs there as it does in cmux: the master page, the broker watch, and the pane with its approval buttons once `/master-pane` opens it.
Measured with Orca 1.4.273 on macOS.

onscope does not depend on this plugin. When it is not installed, or is turned off, onscope behaves exactly as without
it. The plugin adds no hooks and edits none of onscope's files. Its one write is through onscope itself: `open`,
`--dry-run` too, runs onscope's `worker.mjs --master-settings` in the master folder, which writes
`<config>/onscope/master-settings.json` and onscope's `bin/` copies again, just as onscope does when it sets up the
master (step 2 of "Opening the master").

## What to install

- The Orca app in `/Applications`. Its CLI is at `/Applications/Orca.app/Contents/Resources/bin/orca`, and nothing
  needs to be on PATH.
- onscope, with its master set up once in the master folder (onscope's master skill does this when it first opens the
  master; it writes `<config>/onscope/master-settings.json`).
- This plugin, from the onscope marketplace (`orca-bridge`), in one step on Claude Code 2.1.275 or later:

  ```
  /plugin install orca-bridge --marketplace thedevper/onscope
  ```

The master folder does not have to be in Orca yet. When it is missing, it is added as a folder project.

## Opening the master

From a normal Claude Code session (not the master itself), say "open the master in Orca". The `orca-bridge` skill runs
`scripts/orca.mjs open`, and `--dry-run` prints the tab's command and opens nothing. It does the following:

1. It reads the master folder from onscope's master settings.
2. It gets onscope's own start line for that folder from `<config>/onscope/bin/worker.mjs --master-settings`, which also
   writes the settings again (with `--dry-run` too).
3. It checks that Orca's runtime is ready.
4. It finds Orca's project for the master folder, and adds the folder as a folder project if there is none.
5. It opens a tab named `onscope master` there and starts the master in it.

It refuses, and opens nothing, in these cases:

- a master already runs;
- the asking session is the master;
- there are no master settings, or onscope prints no start line.

Every call it makes to Orca's CLI runs with a clean environment of its own (`HOME`, `USER`, `PATH=/usr/bin:/bin`).

`open --resume [<session id>]` opens the tab on an earlier master conversation instead of a new one (#1107): the id
given, else the one onscope's `master-session.json` recorded, else the newest transcript of the master folder
(`<config>/projects/…`) titled `onscope-master`. It keeps the permission mode that transcript last recorded
(`--permission-mode <mode>`, as a restart keeps it), and refuses for an unknown id, a session that already runs, or
when there is no earlier master conversation. `--dry-run` prints the plan.

## Restarting the master in Orca

The master restarts itself there with `scripts/orca.mjs restart` (`--dry-run` prints the tab's command and opens
nothing), run from inside the master, like onscope's `restart.mjs --self` in tmux or cmux: on the same conversation, or
with `--fresh` as a new session (#1278). A fresh one knows nothing of the old conversation but its handoff, so start it
with onscope's `restart.mjs --self --thread <name>`, which checks the handoff note, records where it is and runs
`restart --fresh`:

1. It checks that it runs in the master (`ONSCOPE_MASTER`) in an Orca tab (`TERM_PROGRAM=Orca`; elsewhere onscope's
   `restart.mjs --self` restarts it), and finds its claude process's running record in `<config>/sessions/` (the
   nearest ancestor process with one), with its session id, pid and start time. The record follows the conversation
   after a `/clear`; `CLAUDE_CODE_SESSION_ID` may not. A master recorded in `master-session.json` that is another live
   session stops it.
2. It gets onscope's start line as `open` does, keeps the permission and model flags that claude was started with
   (`--permission-mode`, `--dangerously-skip-permissions`, `--model`; a mode switched later with Shift+Tab is not on its
   command line), and adds `--resume <session id>` before `--name onscope-master` (not with `--fresh`).
3. It reads the input box of the master's tab (`orca terminal list` and `terminal read --screen`) and opens nothing while
   an unsent draft or a message still waiting its turn is there (#1239), or, without `--owner-asked`, when the box cannot be read. The draft's text is never
   printed or stored. Text typed in the old tab after this look, in the about 2 s before step 4 ends it, is still lost;
   the new tab takes the focus. The master's own tab is the one whose pane is its `ORCA_PANE_KEY`, which the clean line
   keeps as `ONSCOPE_ORCA_PANE`; only that tab is read. When it cannot be told (no key, no such tab, or `TMUX`, `STY` or
   `ZELLIJ` is set), every tab of the master folder that runs a claude is read, and a draft in any stops the restart
   (#1345). The refusal names the title of each tab that holds a draft. onscope's own Orca tabs (`worker.mjs --open`) keep it too. A
   master opened before the key was kept is told apart only from its next restart on.
4. It opens a tab named `onscope master` in Orca's project for the master folder. The tab's command waits 2 s so the
   master can end its turn, sends its claude TERM (KILL after 10 s more), and waits while that pid still runs with
   the same start time (or while ps prints nothing for a pid that still runs). Only then does it clean Orca's variables, as below, and start the master. A pid that runs
   with another start time is another process: it is never signalled. So two masters never run at once. With `--fresh`
   the tab first checks that the cleaned `PATH` has a `claude`; with none it says so and leaves the old master running.

It exits 0 once Orca opened the tab and 1 when nothing was opened. With `--fresh` it exits 2 when Orca gave no clear
answer: the tab may still open, so onscope keeps the handoff record for it.

The old tab stays at its shell afterwards; close it.

## Who decides a permission request

Orca writes its own Claude Code hooks into `~/.claude/settings.json`, and every terminal it opens gets variables that
switch those hooks on. One is a PermissionRequest hook, and with those variables it decides the request itself: it
waits up to 126 s for Orca's answer and passes Orca's allow or deny on, while onscope's broker waits for the owner's
answer at the master. Orca's PreToolUse hook can likewise answer before a tool runs.

These are the variables, as an Orca terminal had them:

- `ORCA_PANE_KEY` and `ORCA_AGENT_PANE`;
- the hook's `ORCA_AGENT_HOOK_PORT`, `ORCA_AGENT_HOOK_TOKEN` and `ORCA_AGENT_HOOK_ENDPOINT`;
- about twenty more `ORCA_*` names;
- `CLAUDE_CODE_PLUGIN_DIRS`, which loads Orca's own Claude Code plugin (`orca-agent-view`) into every `claude` started
  there.

So the master's tab runs a POSIX shell that takes Orca's additions out before claude starts:

- it drops every `ORCA_*` name, read from the tab's environment, so a name a later Orca adds goes too;
- it drops `CLAUDE_CODE_PLUGIN_DIRS`;
- it takes Orca's CLI folders (inside `Orca.app`, or `ORCA_CLI_BIN_DIR`) out of `PATH`;
- when Orca itself was started from a cmux window, it drops what that window passed on: every `CMUX_*` name, and the
  shim folder in `PATH`. Otherwise onscope would take the tab for that cmux surface, and a restart would type into it.

Everything else in the tab's login environment stays, as in any terminal the owner opens: the owner's own exports, such
as an API key, a proxy or `CLAUDE_EFFORT`. One value comes from the asking session: its `CLAUDE_CONFIG_DIR`, when it has
one, is set in the tab too, so the master runs on the config folder its settings are in.

With no pane key, Orca's hook prints `{}` and decides nothing (measured: 13 ms). The workers the master starts run as
background sessions, which Orca's hook skips as well. So a worker's request is decided only by the owner's answer,
typed at the master or pressed in onscope's pane.

## The panel

`panel/` is an Orca plugin (`onscope-master-panel`) with one sidebar panel, `onscope master`. It shows what the
master pane shows, read from onscope's files every 2 s. It only shows (the owner's choice, 2026-11-25): it has no
button and writes no file, and every request and question is answered in the master chat, or in the master pane when `/master-pane` opened it.

- **รอคุณตัดสิน**: each open permission request, marked "พิมพ์ตอบที่แท็บ master", the workers' `[อนุมัติ]` and plain
  questions, and the owner's decisions from `owner-decisions.md`;
- **Workers**: each registered worker, its state from `claude agents` and its thread's check and next step;
- **รีวิวทีหลัง**: the workers' `[รีวิว]` items;
- **ข้อความจาก worker**: the last five messages in the master's inbox.

The panel never gets a request's nonce or queue name, only what its card draws. A request answered in the pane stays
on the panel until the broker takes it, within a second or two, since the panel reads no decision file.

The terminal pane keeps working beside it; the panel is optional.

Installing it runs code in Orca, so Orca asks once. Say "install the onscope panel in Orca": the skill runs
`orca plugin install <this plugin>/panel`, which writes nothing and prints what the plugin would be granted. After you
say yes to that list, it installs with the fingerprint Orca printed.

## The master pane on a phone (Orca mobile)

When the pane is seated inline (a terminal under 110 columns, where the engine does not dock it) and its body is 60
columns or fewer, the master pane draws one column: the รอคุณ box first (keys 1-8 as
usual), a one-line quota and counters, and the board, latest and reports tabs, old questions, review
items and worker messages folded behind the `o` key (its label counts what waits there). The parked list keeps its `p`
key, and ON SCOPE warnings stay as lines. Buttons and presses are the same as on a wide pane; only the
drawing changes. A pane docked beside a desk transcript, and any pane over 60 columns, keeps the docked or wide layout.

A plain request card on a phone is short, its buttons right under the command: the worker and its command, wrapped over
up to three lines (a longer one says how many characters are cut and that the rest is under รายละเอียด, so nothing is
approved unseen without a sign), how long it waits, why push asks (a warning, shown above the buttons as at the desk),
then อนุมัติ and ปฏิเสธ, each half the row, a larger target for a tap. Whether the buttons now
show without scrolling on a real phone is not yet checked. The reason, the cwd, the whole command and เปิด session
fold behind รายละเอียด (`i` opens the first card's). A
destructive request keeps the full card and its two presses, with no keys. A worker's `[อนุมัติ]` question gets the
same short card: its text over up to three lines (cut with a notice), then its choices grown (two share the row, more
take a row each); its whole text and ไม่ทำ, เก็บไว้ทีหลัง and อื่นๆ fold behind its รายละเอียด. After an answer the
focus goes to a key of the next approval that sends nothing, as the pane drew it last: อื่นๆ when it is shown,
รายละเอียด on the phone while อื่นๆ is folded behind it. An approval with neither drawn is passed over. So a stray
Enter answers nothing. What a phone pairing grants, which hosts it
talks to and how to unpair it: [`docs/orca.md`](../../docs/orca.md).

**Columns on the phone:** an iPhone in portrait gave the master terminal between 42 and 51 columns (2026-12-05, read
from where the text wrapped in a screenshot), since Orca mobile resizes the terminal to the phone (its `mobile-fit`
mode), so this layout applies there. To read the exact width, press `r` (รายงานปัญหา) in the pane on the phone and read
`pane.columns` (the pane body's width as last drawn) in the snapshot at `<config>/onscope/incidents/<time>.json`. If it
is above 60, the phone gets the docked layout, not this one. Its `pane.columns` alone does not say inline or docked: a
docked desk pane can be 60 or fewer too.

## Morning report bot

`bots/morning-report.json` is a read-only template that installs as a scheduled automation in Orca (find it on Orca's
Automations page, not in Orca's sidebar Bots list, which holds only bots made in the app). It shows onscope's morning report in Orca on weekday mornings:
open PRs, workers waiting, and the owner's open decisions. It runs Monday to Friday at 07:45 on the Mac's clock
(`45 7 * * 1-5`; the install names the Mac's zone, such as `Asia/Bangkok`, for Orca). onscope's launchd job writes the
report at 07:30 on the same clock, and the bot reads that file and shows
it as it is. It does not run `morning-report.mjs` itself, since a second run would move the report's mark. When today's
report is missing, it says so and names the newest one's date. Its one command uses only `sh`, `date`, `head`, `grep`,
`cat` and `echo`. It never merges, deletes, posts or approves anything.

How Orca 1.4.290 holds bots (measured from its CLI help and its app files):

- Orca's own bot templates are built into the app.
- Orca loads no template from a file or a folder. Bot sharing goes through Orca's hosted links.
- A schedule is an automation, made with `orca automations create`. Each run is one agent turn on its prompt, so the bot
  runs its command through that agent.

To install it, say "install the morning report bot in Orca". Claude then runs the following:

1. `node scripts/orca.mjs bot install morning-report --dry-run`, which prints the exact `orca automations create` call
   and calls Orca for nothing. Read it first.
2. The same call without `--dry-run`. It makes the automation once, as a claude automation in the master folder
   (the folder must be an Orca project, which `open` adds). With `--bot <name>` it runs on one of your Orca bots
   instead and reports in that bot's chat. If Orca already has an automation of that name, it is left as it is.

Each run opens as an agent in the master folder in Orca, and the automation and its history are on Orca's Automations
page (`orca automations list`, `orca automations runs`); `orca bot list` stays empty, since `orca bot create` only
proposes a bot as a card the owner accepts in a bot chat. No real run has been observed yet, because installing waits for the owner's yes. To change or remove the bot, use Orca's Automations page, or
`orca automations edit` and `orca automations remove`.

**Gap:** the prompt and its single command keep the bot read-only. Orca has no way to limit which tools that agent
may use: for claude, its extra arguments take only `--model`, `--effort` and `--add-dir`. The run's agent has the
permissions your Claude Code settings give a session in the master folder.

### The other two bot templates

Two more read-only templates sit beside it in `bots/`. Both read the same `morning-report.md` the morning report bot
reads, and only the one section each names. They install the same way (`bot install <template> --dry-run`, then
without it, after the owner's yes), run on the Mac's clock, and each shows its section as it is, or says plainly that
today's report is missing. None of them acts.

- `bots/unreviewed-agent-work.json`, Monday to Friday at 07:50: the report's "PR ที่เปิดอยู่" section, the open PRs
  with their state (draft, CI red or running, behind main, conflict, changes requested, or waiting for review or merge).
  **Gap:** the report does not record whether the master reviewed a PR, so a reviewed PR that is not merged yet still
  shows as waiting. The bot lists; it never reviews or merges.
- `bots/workspace-cleanup.json`, Mondays at 08:00: the report's "worktree ที่ค้างไว้" section, the worktrees left behind,
  each with its branch and state (merged and clean, uncommitted or untracked changes, ignored files). A merged and clean
  one carries the report's own hint that `worker.mjs --sweep` can remove it; the bot shows it as written. The bot only
  lists. It removes nothing and moves nothing to the Trash: a removal goes through the master and the owner's yes.

Both name a section title the morning report writes, and `tests/orca-bots.test.mjs` fails when the report renames it.
Like the morning report bot, they have the Gap above: the run's agent has the permissions of a session in the master
folder, and only the prompt and the single command keep it read-only.

## What to switch off

- **Orca's `orchestration` skill.** Orca installs it in `~/.agents/skills`, beside `orca-cli` and `orca-computer-use`.
  Keep it out of `~/.claude/skills`. It teaches Claude to hand work to Orca's own agents and tasks, which would compete
  with onscope's workers. `orca-cli` may stay linked.
- **Orca's agent hooks**, only if you run onscope workers or other sessions in Orca tabs yourself (see Not covered).
  `orca agent hooks off` takes Orca's entries out of `settings.json`, and `orca agent hooks status` shows them. The
  cost is that Orca's sidebar no longer shows each Claude tab's state.

## Dependencies in a new Orca worktree

A worktree Orca makes has no `node_modules` (measured). Give the repo a setup script that runs onscope's `--deps`,
which clones the main clone's `node_modules` copy-on-write, `.bin` links included. You can do this in either of two
places:

- An `orca.yaml` committed at the repo root, which Orca reads from the base branch. It may ask once to trust a setup
  script that comes from the repo:

  ```yaml
  scripts:
    setup: |
      node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/onscope/bin/worker.mjs" --deps || true
      [ -d node_modules ] || npm ci
  ```

- The same lines in the repo's setup script in Orca's project settings, when the repo should not carry an Orca file.

`--deps` clones only when its conditions hold (lockfiles that match, macOS, the same APFS volume; the full rule is in
onscope's [formats.md](../../docs/formats.md)). Otherwise it says why and clones nothing, so the `npm ci` line installs
instead. Measured in a made-up repo:

- with `--setup skip`, there was no `node_modules`;
- with an `orca.yaml` whose setup was the `--deps` line, `node_modules` and its `.bin` were there when the Setup
  pane ended.

## Not covered

- **A live permission popup in an Orca tab was not tested.** Nothing was approved in an Orca tab. The measurement ran
  Orca's hook command with made-up requests and environments, and read the variables of Orca terminals. Opening a tab
  with `terminal create` in a folder project was run against the real Orca with a made-up folder and a stand-in for
  `claude`, never the real master.
- **A worker or session you start yourself in an Orca tab.** This includes an adopted worker, a `claude` typed in an
  Orca terminal, and one started with `orca agent launch`. It has Orca's variables, so Orca's hook and onscope's broker
  could both decide its requests. Start it outside Orca, or switch Orca's hooks off.
- **Claude Code's background service started from an Orca tab.** Workers take that service's environment. When it was
  first started from an Orca tab, they carry Orca's variables, and only Orca's skip of background sessions keeps their
  requests from Orca.
- **Orca's own status for the master tab.** Orca's hooks never run for the master, so Orca shows no working or waiting
  state, notifications or subagent view for it. onscope's pane shows them.
- **onscope's own "open the master".** onscope's master skill opens cmux or Terminal, not Orca. Ask for Orca by name.
- **`claude` that only an interactive shell finds.** The tab runs the start line in its login environment, so a
  `claude` that only an interactive rc file puts on `PATH` is not found there. The tab then ends at once, while the
  plugin has already said the tab opened.
- **Restarting the master in place** (onscope's restart, a resume in the same tab) was not tried in Orca; `orca.mjs
  restart` opens a new tab instead (above). A real Orca run of it was not tried yet either.
- **The asking session's permission mode.** The master starts in the mode its settings give (bypass permissions), not
  the asking session's.
- **The panel with a custom `CLAUDE_CONFIG_DIR`.** Orca starts the panel's worker without the asking session's
  variables, so it reads `~/.claude/onscope`. A master on another config folder is not shown.
- **The panel's live install in the real Orca.** Its tests ran with Orca's own `plugin check` and `plugin test` on
  made-up data. Nothing was installed in Orca.
- **Answering anything in the panel.** No allow, deny or answer button, by the owner's choice: use the pane or the
  master chat.
- **Why a request is risky.** The pane names a reason (`rm`, a force push, a write outside the worker's clone); the
  panel does not, since that needs the pane's shell parser.
- **A question answered in the master chat.** The pane closes an `[อนุมัติ]` row as soon as the master records the
  owner's chat answer (`approvals.jsonl`); the panel lists it until the worker's thread drops it. Ask the
  master, or open the pane with `/master-pane`, before answering again.
- **Threads the pane finds by session.** The panel shows a worker's own registered thread (matched by id, as the pane
  matches it), not a thread a worker opened under its session without registering it.
- **Other platforms.** This was measured on macOS only.
