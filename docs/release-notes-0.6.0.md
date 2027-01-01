# onscope 0.6.0 release notes

**onscope gets smaller: ten parts are taken out, and several guards stop less than before.** Read "What a guard no
longer stops" before you update.
19 commits on main since v0.5.6, plus the removal of the two plugins (#1492, #1499). Issues closed: #1458 #1464 #1468
#1471 #1474 #1479 #1485 #1487 #1488 #1490 #1491.

**Taken out**
- **The model that answered approvals (`approvals judge`).** No model decides a worker's permission request any more.
  Routine requests still run at once; what the judge used to answer now waits in the master pane. A go the judge gave
  before the update no longer counts. A stored `judge` switch can stay: it allows routine requests only.
- **The check on a folder tree deleted by inline code.** See the next section.
- **The `invest` plugin**, with its skills, its private-words hook and its broker-host hook. An installed copy is
  switched off by the update.
- **The `media` plugin** and `--role media`, with its paid image and video jobs and its money check. An installed copy
  is switched off by the update. Your API key and your saved files are not touched.
- **The morning report's `learn` section.**
- **The `recommend` skill** and its script. The list stays in `docs/recommended.md`, and a worker's brief still names
  the installed skills that fit the repo.
- **Skill drafts** a worker could write after a merge. An existing `skill-drafts` folder is left alone.
- **The worker harness for another CLI** (`worker.mjs --harness agy`). `--end` still removes such a worker left by an
  older version. The `gemini-review` plugin stays.
- **The `persona` skill** and its compose script. The four output styles stay: pick one with Claude Code's own output
  style setting.
- **The teammate list** (`worker.mjs --teammate`, `--teammates`). A project rule with `by: teammate` still gives no go.

**What a guard no longer stops**
- **Deleting a folder tree from inline code** now passes, for example `python3 -c "shutil.rmtree(…)"`, `node -e` with
  `rmSync`, or a Perl `rmtree`. This holds for any folder, onscope's data folder too.
- **A kill by name the kill guard cannot read** now passes and is logged as `passed-unread`: a word the shell expands
  (`killall claude "$X"`, `pkill -f claude*`), or a kill behind `ssh`, `xargs`, `npx -c`, `git rebase -x`,
  `make CMD=…`, `env -S` or `PAGER=`. One unreadable word lets the whole line through. A plain `pkill claude` is still
  refused.
- **On Windows**, some kills handed to PowerShell, `cmd` or `wmic` from the Bash tool now pass, for example
  `wmic process … delete` or `start taskkill`.
- **Switch files** are guarded in the real data folder only. Now passing: a path held in a shell variable
  (`D=~/.claude; … > $D/onscope/safety.json`), another config folder whose path inline code joins from the home folder
  at run time, and a folder named `onscope` elsewhere, such as a test's made-up config.
- **Commands to buy or sell through a broker API, and private words in a search**, are no longer held, and neither is a
  paid media batch: those checks went with `invest` and `media`. onscope's own rule to ask before money still applies.

**Fixes**
- A push that names no branch, after a `cd`, `GIT_DIR` or `eval` moved the line, waits for the go (#1491).
- A push of main behind `then`, `do`, `{` or `env -C` waits for the go (#1474).
- A request queue that cannot be read says `READ FAILED` instead of "nothing waits" (#1488).
- A worker is woken after a plugin update (#1468).
- `bash -norc` is no longer read as `bash -c` (#1471).
- With no Node.js, a `git commit` or `git push` is refused in `bypassPermissions`; other modes ask. A credential that
  is let through, and a secret scan that is off, have their own words in the guard log (#1487).
- The rebase order is given only where a recorded rule names a rebase as a step (#1485).
- Status reads (`--pr`, `--pending`, `--jobs`, `--ready`, `--starts`) start with the time they were read.
- The morning report says more plainly that it could not read a disk (#1458).
- A release worker is proposed `sonnet`.

**After you update**
- Update the marketplace and then each plugin you have: `claude plugin marketplace update onscope`, then
  `claude plugin update <name>@onscope`.
- Restart every Claude Code session, the master and its workers too. A running session keeps the old code.
- `dev` 0.2.11, `dev-ops` 0.1.10, `product` 0.2.3 and `qa` 0.5.6 change only words in their catalog notes and README.
- If you used `invest` or `media`, the marketplace update switches them off with no error. They stay listed as
  disabled until you run `claude plugin uninstall invest@onscope` or `claude plugin uninstall media@onscope`.

**Going back to 0.5.6**
Adding the marketplace again over the old entry is refused, so remove it first:
1. `claude plugin marketplace remove onscope`. This uninstalls every plugin from it, and Claude Code says it also
   deletes their saved options, secrets and data where it can. onscope's own data folder stayed in our trial.
2. `claude plugin marketplace add thedevper/onscope@v0.5.6`
3. `claude plugin install onscope@onscope`, then the same for each other plugin you had, `invest` and `media` too.
4. Restart every session.

The marketplace then stays on v0.5.6. To return to the newest release, remove it again and add `thedevper/onscope`.

**Not tried**
- The update and the way back were run on macOS with Claude Code 2.1.358 in a throwaway config folder, with a local
  copy of the repository standing in for GitHub. No session was used for real work there.
- Windows: none of the guard changes was run on it.
