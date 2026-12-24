# onscope 0.4.40 release notes

**A hotfix for approvals `judge` and for yes presses: the judge no longer allows a delete whose backup could miss what
it removes, and a stop typed after a pressed yes takes the yes back.**
4 commits since v0.4.39, each one a merged PR (#1309 #1311 #1314 #1317).
Issues closed: #1308 #1310 #1312 #1313. Known limits that stay open: #1316 #1318.

**What users notice**
- **More deletes wait for you under approvals `judge` (#1314).** These ran before and now wait in the pane:
  - a delete with a word that starts with `~`, or holds one after `=` or `:`, quoted or not (`rm -rf ~/x`). `HEAD~1`
    and `cd ~/x && …` are still judged;
  - `git clean -X`, in every spelling and whatever its paths: on a path inside an ignored folder it removes the whole
    folder, which the backup did not hold.
- **Two more deletes are now refused (#1314):** a `git clean` path that exists but under which git lists nothing to
  delete (with `-d` it used to remove an empty untracked folder), and a file name or link target that is not UTF-8.
- **A stop after a yes takes the yes back (#1317).** A stop or a no you type after a press or a typed yes, before the
  worker acts, makes the approval `DENIED`.
- **An ordinary message that starts like a stop does the same.** "no problem", "don't forget the docs", ไม่เป็นไร or
  ไม่ต้องห่วง after a press also deny it. The step does not run; you are told which words did it, and the worker asks
  again if you still want it.
- **More words are read as a stop or a no (#1311):** `don’t` with a curly apostrophe (phones and macOS type it),
  `won't`, `can't`, `shouldn't` and the like, with or without the apostrophe, พัก, อย่าเพิ่ง, ยังไม่ and ห้าม.

**Known limits**
- **A stop typed after the yes was already recorded does not take it back (#1316).** A second `--approved` still says
  `APPROVED`. A step that already ran is not undone.
- **Only a message that starts with a listed stop word counts (#1318).** "please stop", "abort", "never mind",
  เดี๋ยวก่อน and ไว้ก่อน change nothing yet.

**Fixes**
- **The Checks block no longer prints a home path (#1311).** A home folder prints as `~`, an installed plugin's folder
  as `<plugin>`. It takes out too much rather than too little (`GET /users/list` prints as `GET ~`). A path typed by
  hand is not caught.
- **A merge question you would not be able to answer with a go is refused when the worker records it (#1311),** with a
  label that passes.
- **Checking a batch of PRs together (#1311):** other variables that name the throwaway clone are reported, a source
  folder named `venv` is no longer left out, and a `node_modules` that is a file or a dead link is left out and named.

## Changes

### Approvals and safety
- #1314: `scripts/gate.mjs` and `scripts/lib/judge-backup.mjs`; the rules are in `docs/judge.md`. It also names
  `node_modules/.bin` as a limit of what a declared deploy's pin sees.
- #1317: read by `--approved` and `--pending`. A recorded allow is unchanged (#1316).
- #1311: one list of n't words, in `scripts/lib/not-words.mjs`, for every reader of a typed no, stop or hold.

### Review
- #1309: `evals/reviewer-replay/`, which replays known bugs through each reviewer alone. Evals only; no rule, skill or
  reviewer changes.

### Companion plugins
- dev 0.2.6 (#1311): a link to a plain file outside the worktree no longer counts as a linked `node_modules`.

## Upgrade
1. Update onscope and, where installed, dev.
2. Restart the master once so it reads the new scripts.
3. A running worker keeps its old brief until `node <onscope>/skills/master/scripts/worker.mjs --rebrief all` or a
   `--fresh` restart.

Plugin versions: onscope 0.4.40, dev-ops 0.1.6, dev 0.2.6, gemini-review 0.5.5, invest 0.1.0, media 0.1.2,
orca-bridge 0.2.10, product 0.2.1, qa 0.5.3. Only onscope and dev changed since 0.4.39.

## Release checks
- Guard replay on the release tree: OK, no read-only command blocked. 17214 commands from the last 7 days (5795
  read-only); 48 blocked, none read-only: 35 whose folder is gone, 12 folder deletes read in node's inline code and 1
  write of an onscope switch file.
- Tests on the release tree: see the PR.
- Golden: see `evals/RESULTS-golden-0.4.40.md`.
