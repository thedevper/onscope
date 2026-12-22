# onscope 0.4.37 release notes

**A session now sees its own work thread when it starts, and the code scan nobody used is gone. A lasting order you type
is saved at once. Workers ask you less: a joined push of their own branch, a release tag you already said yes to, and a
`gh` wrapper you pinned no longer wait.**
6 commits since v0.4.36, each one a merged PR (#1265 #1267 #1269 #1270 #1272 #1273). Issues closed: #1237 #1253 #1255
#1258 #1259 #1261 #1264 #1266 #1268. Many of the small follow-ups of #1201 are done too; that issue stays open for the
rest.

**What users notice**
- **The start block shows the session's own thread (#1268, #1269).** Before, most workers were shown another worker's
  thread, with questions nobody there could answer. A worker now gets its own thread and goes on with its brief. A plain
  session still gets the last open thread and waits for you.
- **A lasting order is saved at once (#1268, #1269).** When you type an order that will apply again, Claude saves it in
  the map, says so in one line, and a word from you undoes it. Pasted or quoted text, another session's message and text
  from the web never become a rule this way. Other facts still need your yes at the end of a task.
- **The code scan is gone (#1268, #1269).** Sessions no longer scan the repo into the map at start. What old scans left
  stays until you clean it up; see "Upgrade".
- **A worker's joined push runs without asking (#1255, #1267).** One push of its own branch may share a line with steps
  that each pass on their own, such as `git add`, `git commit`, `git fetch origin`, a plain read or the done-check. A line
  that still waits says which part is the reason.
- **One yes carries a release tag (#1264, #1267).** It holds for that tag at that commit until `origin` has it, even when
  a pre-push hook refuses the first try. Any later answer about that tag that is not a plain yes ends it.
- **The approvals judge can read your own `gh` wrapper (#1253, #1267),** once you pin the script by path and sha256. Every
  `gh` rule applies unchanged, and a changed file waits in the pane.
- **A merge choice in unusual words asks you again (#1272).** `merge` still counts at once; `merge both` or `merge and
  deploy` does not.

## Changes

### Memory
- #1269: `map.mjs prune` counts what the old scan left, and `prune --yes` moves it to the Trash. A node that holds a fact,
  a link or any line a person saved stays. A fact past its end date reads `[expired]`, and `overview` lists the things
  with the most facts first. To keep the rules file the same size, rule 14 lost its advice to prefer a fresh session when
  the task changes.

### Approvals and workers
- #1267: `--approved` reads the time window a merge question names, as `--go` does (#1261). `--handoff` keeps headings and
  bullets that sit inside a note.
- #1272: a typed order for later ("tomorrow", "in 2 hours", "at 18:00") is no order for now. The list of such words is not
  whole, so a delay said in other words is still read as an order.
- #1273: a request that names the folder behind a linked onscope data folder never reaches the judge, and a request too
  long to be shown stops at once (it took 7 s in one measurement).

### Guards and secret scan
- #1265: a worker's report that only mentions a recursive delete is no longer refused (#1258). A `$` right before a closing
  double quote is read as a plain `$`.
- #1272: a here-document that runs commands is read as code in more forms, an odd here-document tag no longer hides the
  rest of the line, and zsh's `=pkill` is read as `pkill`.
- Known and not fixed: `env =kill 1` and `/usr/bin/env kill 1` are not read by the kill guard.

### Review
- #1273: a nit has its own outcome, `nit`, and counts as neither real nor dismissed. The review lens waits at most 5
  minutes when memory is low; every other job still waits 10.

### Processes that outlived a run
- #1270 and #1272: fake sessions and idle test fixtures end by themselves (#1266), and a stopped qa run ends what it
  started. #1265 fixes two tests that failed under load (#1237, #1259).

### Companion plugins
- dev 0.2.4: a rollback folder under `docs/<service>/` serves that service only.
- gemini-review 0.5.5: the secret check gives the right line numbers, finds two shapes it missed, and does not print a key
  that may itself be a secret.
- orca-bridge 0.2.9: a restart that fails puts the settings file back in one step and says so when it cannot; a draft of
  one character is seen.
- qa 0.5.3: a stopped backend or cli run ends its server or scenario. While Hurl runs, the stop is taken when Hurl ends.

## Upgrade
1. Update onscope and, where installed, dev, gemini-review, orca-bridge and qa.
2. Restart the master once so it reads the new scripts, then run
   `node <onscope>/skills/master/scripts/worker.mjs --rebrief all` so running workers get the changed brief.
3. **Clean up the old scan, when you like. First end every session that started on 0.4.36 or older:** their start still
   runs the scan and would write the nodes again. Then ask Claude to prune the map. It runs
   `node <onscope data>/bin/map.mjs prune`, which only counts and names, and after your yes the same with `--yes`, which
   moves them to the Trash in one folder, `onscope-scan-nodes-<ms>`. **To undo it,** copy the content of that folder from
   the Trash back into the onscope data folder.
4. **A release tag's question has fixed words.** A worker that asks for a tag push must use exactly:

   `[อนุมัติ] push tag <tag> at <commit> and publish the release? [push and publish | not yet]`

   A time may follow (`… the release until 23:00?`). Any other word in the question, or another first choice, carries no
   push, and the push asks you again.
5. **Update onscope on every machine that shares a review log.** An older onscope refuses to log a finding with the
   outcome `nit`, and its summary skips the lines that have it.

Plugin versions: onscope 0.4.37, dev-ops 0.1.6, dev 0.2.4, gemini-review 0.5.5, invest 0.1.0, media 0.1.2,
orca-bridge 0.2.9, product 0.2.1, qa 0.5.3. Only onscope, dev, gemini-review, orca-bridge and qa changed since 0.4.36.

## Release checks
- Guard replay on the release tree: OK, no read-only command blocked. 14787 commands from the last 7 days (4859
  read-only); 32 blocked, none read-only: 27 folder deletes read in node's inline code, 1 write to a file whose text named
  an onscope switch file, and 4 git steps whose folder is gone or no repo. The secret-scan step warned "could not run
  (ENOENT)" on 727 commands; not blocked.
- Tests on the release tree: see the PR.
- Golden: 15 of 16 (0.4.36: 16 of 16), no evidence of a change. The one failure is a split of the judge on code that
  passes every check when it is run; see `evals/RESULTS-golden-0.4.37.md`.
