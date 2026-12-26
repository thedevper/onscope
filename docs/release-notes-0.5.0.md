# onscope 0.5.0 release notes

**Hand work off from any session, now also from a desktop app chat, and take over the work of a chat that ended.
Update: the words inside some `<private>` tags could still be saved, and `--end` could stop a job that a hook
started.** 7 commits since v0.4.44, each one a merged PR (#1382 #1383 #1388 #1389 #1391 #1392 #1393). Issues closed:
#1369 #1379 #1380 #1381 #1385 #1386 #1387 #1390.

**What users notice**
- **Take over the work of a chat that ended (#1383).** Closing a window no longer leaves its workers to the one
  master. In another session, ask to take the work over: it lists the ended sessions, and you answer "take over
  (id)". Workers, waiting starts, held PRs, open questions and unread reports move to your chat.
- **`/clear` keeps your workers (#1383).** It needs no order, and neither does `/resume` in place.
- **A desktop app chat hands work off too (#1388).** "Open the master" there no longer ends in a refusal when a
  master already runs or the chat is not in bypass permissions: the chat gets its own workers, with no pane, and says
  why. An Orca terminal tab works as any terminal does; an Orca chat is still refused and names the next step.
- **A headless run no longer passes as a desktop session (#1388).** One started through the Agent SDK from a desktop
  session could, since 0.4.44, act as that app's session.
- **`<private>` hides more of what you marked (#1382 #1393). Please update.** A tag with attributes, a nested tag, a
  tag with no `>` and a sign joined to the name (`<private: …`) are now cut from saved text. Text saved earlier is not
  cleaned again.
- **`--end` no longer stops a job that a hook started (#1392).** A `SessionEnd` hook's background job, such as a git
  push, could be stopped in the middle. It is now only named. A dev server the worker left is still stopped.
- **`--land` finishes more merges by itself (#1389).** It compares changed lines, so a main branch that moved after the
  review no longer blocks it, and the type files Claude Code writes in a plugin repo no longer count as work.
- **An agy worker that could commit nothing is refused at the start (#1391),** with the one command to run in agy
  first.
- **Fixes (#1382):** a slow or busy machine no longer makes `--end` refuse a run that has ended.

**Tried by hand** on 26 December, in a signed-in Claude Code 2.1.358 in a terminal, in bypass mode. On onscope 0.4.44
built from 379eab99, which holds #1382 and #1383: an ordinary chat handed a job to a worker and got the report; after
`/clear` the chat still got its worker's report; a new chat took over the worker of a closed one on the words "take over
(id)" and closed the job. On the code of #1392 itself (b80f29f2): `--end` stopped a real worker's server and let the
user's `SessionEnd` hook finish. The desktop road of #1388 was tried only by its tests and by a `claude` started with the
app's variables. **Not tried:** the desktop app's own window, Orca's own window, a phone, and Windows by a person.

**Limits of 0.4.44 that are gone:** the workers of a closed or cleared session were left to the one master (#1383);
after an `agy` update you had to remember to run `agy` once, now the start says so (#1369, see below for the case left);
a session that hands work on had not been tried signed in (see "Tried by hand").

**Known limits**
- A session with workers but no watch running hears at its next prompt, and nobody looks after its workers' PRs
  meanwhile. The permission to run worker commands without asking ends at your next message, until the skill is
  loaded again.
- The job list holds what was typed to a session that keeps it. A research job, or a PR merged with no go, stays open
  until it is marked done.
- After a reboot the start queue stands still until the watch, another queued start or the master's inbox moves it.
- The merge rule cannot see a host connected from its own dashboard, or a deploy added after the rule was set in a
  place it does not watch.
- On Windows nothing was tried by a person in a live session.
- **Takeover.** A `/resume` in place to a session that never handed work on looks like a `/clear`, so the work goes
  along. A session recorded before this update, or opened by `/resume` with no worker command run before the `/clear`,
  needs the order once. A session resumed after it was taken over is told nothing.
- **Desktop and Orca.** A desktop chat with its own workers has no pane. An Orca chat cannot hand work on; open
  `claude` in a terminal tab. `claude "…"` with its output to a pipe and no `-p` runs headless but cannot be told from
  a session.
- **`--land`** needs git 2.40 or newer once main has moved. A file with later edits on the same lines cannot be judged:
  it passes and is named for you to read.
- **`--end`** now names some leftover processes it used to stop, because it cannot tell them from a hook's job. For a run
  that still goes on it needs `ps`.
- An `agy` update that keeps the same helper path is not caught by the new check.
- **`<private>`.** A tag with neither `>` nor a closing tag, and `<private: …` with no closing tag, are kept, because
  ordinary code reads the same. A closing `</private` with no `>` can leave the next tag's words (#1394). Some ordinary
  text that looks like an unended `name=value` tag is cut.

## Changes

### Sessions and master
- #1383: `worker.mjs --takeover`, `takeovers.json`, and the same session under a new id after `/clear` or `/resume`.
- #1388: one session check before every road, the desktop app's own workers, and `open-and-restart.md` around one model.
- #1389: `--land` and the generated `tsconfig.json` and `.claude-plugin/types/` in `done-check`, `--end` and `--sweep`.
- #1391: `worker.mjs --harness agy` reads agy's helper before a start.
- #1392: `--end`, `--land` and `--fresh` only name a hook's job; a worker starts without `CLAUDE_PROJECT_DIR`.

### Saved text and checks
- #1382 #1393: `stripPrivate` and `--job-add` in `scripts/lib/redact.mjs`; process checks wait out a slow machine.

## Upgrade
1. Update onscope.
2. Run `/reload-plugins` or restart each open session, so the new hooks load. Restart the master once.
3. A running worker keeps its old brief until `node <onscope>/skills/master/scripts/worker.mjs --rebrief all` or a
   `--fresh` restart.

Plugin versions: onscope 0.5.0, dev-ops 0.1.7, dev 0.2.7, gemini-review 0.5.6, invest 0.1.0, media 0.1.2,
orca-bridge 0.2.11, product 0.2.1, qa 0.5.4. Only onscope changed since 0.4.44.

## Release checks
- Guard replay: OK, no read-only command blocked, in 24696 commands of the last 7 days.
- Tests on the release tree: see the PR.
- Golden: 47 of 48 (0.4.44: 43 of 48), no evidence of a change; see `evals/RESULTS-golden-0.5.0.md`.
