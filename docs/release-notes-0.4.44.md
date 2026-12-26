# onscope 0.4.44 release notes

**Any interactive session can now hand work to its own workers, with no master. One job list keeps every order of
every project. Update: earlier versions let an edit of a safety switch file through in some spellings of its path.**
16 commits since v0.4.43, each one a merged PR (#1355 #1356 #1357 #1358 #1359 #1360 #1363 #1365 #1367 #1368 #1371
#1373 #1374 #1376 #1377 #1378). Issues closed: #1345 #1346 #1353 #1361 #1362 #1364 #1366 #1370 #1372 #1375.

**What users notice**
- **Hand work off from any session (#1359 #1374).** In an interactive session, say what you want. It starts the
  workers and answers for them in the same chat; a small task it still does itself. Claude Code may ask once whether
  Claude may use the `onscope:master` skill: "don't ask again" lets the everyday worker commands run without a
  question. The ones with a wide effect, such as the go for a merge, still ask. Each worker runs in
  `bypassPermissions`, whatever mode your session is in.
- **That session hears of its own workers (#1376).** A report, a permission request, an approval question or a
  worker that died reaches it in its own chat, with no pane. The master stays the way to get the pane.
- **This is new.** It was tried with `claude -p` and, for the reports, in a real interactive session against a
  stand-in for the API, not yet in a signed-in session or the desktop app. If you close the session or `/clear` it,
  its workers are left to the one master for now.
- **One job list for all projects (#1371).** An order with no worker yet is kept, and a new order never displaces a
  running one. Ask where things stand to see each job: running, waiting for you, in review, not started or done.
- **A worker starts when the machine has room (#1360).** With too little free memory or a busy CPU, the start waits in
  a queue, high priority first. Ending a worker also stops what it can show that the worker left running.
- **One merge and deploy rule per project (#1365).** The master records once what a merge does in a project; each
  later go reads it. A rule that is out of date is not used.
- **The master names a worker that stopped without a word (#1378):** one whose turn ended on an API error, or that
  sits idle and still owes a report. It gives the command to wake it.
- **A safety switch file is closed to more spellings (#1373). Please update.** In earlier versions an Edit or Write of
  `safety.json` could pass when the path started with `~`, had white space around it, or ended with a slash or a dot
  part (`safety.json/`, `/.`, `/x/..`). All are refused now.
- **An agy worker takes a small code change (#1368),** when the start names each file and a check command. Only a
  commit that passed the check is pushed; a failure goes back to agy once.
- **Windows: the guards hold, or refuse (#1367 #1373).** Windows is still not supported; [what works there and what
  does not](windows.md) (#1357).
- **The master restarts in Orca with a draft in another tab (#1358),** when it can tell which tab is its own.
- **The master is woken less by the PR watch (#1363):** nothing while the worker with the event is busy.
- **Fixes:** `--land` takes a main clone whose branch has another name but tracks the remote default branch (#1356);
  `--fresh` no longer refuses a worker whose question was dropped (#1377); a badly written `ONSCOPE_HEAVY_FLOOR` or
  `ONSCOPE_HEAVY_SLOTS` no longer lets a check run with no slot and no memory check (#1355).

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
- #1369: after an `agy` update, run `agy` once yourself, or its worker can commit nothing.

## Changes

### Sessions, master and workers
- #1359: `worker.mjs --session-master` and a record per session; a worker belongs to the session that started it, and
  another session's worker is refused.
- #1374: the `onscope:master` skill loads on an order with two or more independent jobs or another repo; new
  `rules/session.md` and `allowed-tools`.
- #1376: `scripts/session-notice.mjs`, a Stop hook and a watch that goes by its caller.
- #1371: `jobs.json` and `--jobs`, `--job-add`, `--job-done`, `--job-drop`.
- #1360: `start-queue.json`, `--priority`, `--now`, `--starts`, `--unqueue`; `--end` stops leftover processes.
- #1365: `project-rules.json`, `--rule-set` and `--rule`.
- #1363, #1378, #1356, #1377: the broker's watch, `--land` and `--fresh`.

### Guards, Windows and other
- #1367, #1373: command guards, the switch-file guard and the mods' paths on Windows and elsewhere.
- #1357: a Windows CI job for the core tests and `docs/windows.md`.
- #1355: `scripts/lib/heavy-slot.mjs`.
- #1368: `worker.mjs --harness agy` with `--check`.
- #1358: `orca-bridge` reads only the master's own tab for a draft.

## Upgrade
1. Update onscope, and `orca-bridge` if you use it.
2. Run `/reload-plugins` or restart each open session, so the new hooks load. Restart the master once.
3. A running worker keeps its old brief until `node <onscope>/skills/master/scripts/worker.mjs --rebrief all` or a
   `--fresh` restart.

Plugin versions: onscope 0.4.44, dev-ops 0.1.7, dev 0.2.7, gemini-review 0.5.6, invest 0.1.0, media 0.1.2,
orca-bridge 0.2.11, product 0.2.1, qa 0.5.4. onscope and orca-bridge changed since 0.4.43.

## Release checks
- Guard replay: OK, no read-only command blocked, in 23634 commands of the last 7 days.
- Tests on the release tree: see the PR.
- Golden: 43 of 48 (0.4.43: 45 of 48), no evidence of a change; see `evals/RESULTS-golden-0.4.44.md`.
