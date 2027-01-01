# onscope 0.5.6 release notes

**Fewer false stops around push, merge, secrets and monorepo checks, and one delete the guard missed is now refused.**
8 commits since v0.5.5, each one a merged PR (#1467 #1469 #1470 #1472 #1475 #1476 #1477 #1483). Issues closed: #1436
#1442 #1443 #1444 #1445 #1447 #1449 #1450 #1453 #1456 #1460 #1461 #1465 #1466 #1473 #1481 #1482.

**What users notice**
- **A push into a local scratch repo asks nobody (#1469).** Every push on the line has to go to a folder path written
  out in full, inside the worktree or the temp folder. A remote name, a variable, a URL or this clone asks as before.
- **A merge outside the deploying folders is not treated as a deploy (#1469).** A project rule may list `deployPaths`;
  a PR that changes no file in them goes as `--deploys no`.
- **An ended worker no longer stays listed as blocked (#1469).** `--end` and `--land` stop its retired job, and say so
  when it is still listed.
- **Fewer false secret findings (#1472).** A `tokenize` option is no credential name. gemini-review also lets a request
  header's name and a lowercase label pass, under the conditions in its README.
- **One more secret is caught (#1472):** a URL with a password and an empty user, unless the password reads as a
  stand-in.
- **The delete guard reads what `cat` or `tee` pipes into an interpreter (#1467).** A recursive delete written that way
  was run before and is now refused. A shell that runs a script file now takes its stdin as data, which is looser.
- **The PR watch orders a rebase less often (#1475, #1483).** Where a teammate merges, or the recorded rule names no
  rebase or refuses it, the line names the state and points to the brief and the repo's rule.
- **The morning report says once which permission an external volume is missing (#1470)** and skips that volume's other
  repos, where it waited on each one.
- **`dev` and `dev-ops` judge only what a branch can break (#1477).** A Markdown or `qa/requirements/` file outside
  every Go module no longer makes `--changed` check them all. `docker build` tries each folder from the Dockerfile's up
  to the repo root.

**Update together.** `dev` 0.2.10 and `dev-ops` 0.1.9 hold the #1477 change, `gemini-review` 0.5.8 the #1472 change.

**Not tried**
- No real Gemini review of #1472: the secret check refuses a sample in gemini-review's own README, so the diff was not
  sent. The real diffs that were refused before were not run again.
- No real `docker build` and no real monorepo for #1477.
- No live PR watch against GitHub for #1475 and #1483.
- The morning report was not run under launchd without the permission (#1470).
- The guard change of #1467 was not tried in a live session.

**Known limits**
- A recorded merge rule that refuses a rebase in less usual words (instead of rebasing, rebase is banned, a list after
  never) still gets the rebase order, as before 0.5.6 (#1485, open). A worker whose only mark is words in its brief
  still gets the rebase text, and the worker rules' "PR care" section still orders one (#1475).
- A `deployPaths` that leaves out a deploying folder is not caught, nor is a file moved into one on the default branch
  after the go (#1469).
- The delete guard does not read what passes another stage on the way, such as `head`, `grep` or `sed` (#1467).
- A `COPY . .` alone still selects a build only by the Dockerfile's folder, compose files are not read for it, and a
  test in one Go module that reads an outside document is not run (#1477).
- The morning report's timeouts on an external disk have a likely cause that is not shown; #1458 stays open. The new
  message does not fix them.
- The cause of the flaky PR watch test is not shown; #1464 stays open (#1475).
- Open, with no fix in this release: #1471 (`bash -norc` is read as `-c`), #1474 (more forms of a scratch push), #1478
  (the secret check is very slow on a line that repeats `token-`), #1479 and #1480 (flaky tests).
- The limits in the [0.5.5 notes](release-notes-0.5.5.md) still hold, except #1460, fixed here.

## Changes

### Approvals and safety
- #1467: the delete guard reads a here-document or here-string that `cat` or `tee` pipes into an interpreter or shell.
- #1469: no false stop on a local push, `deployPaths` in the project rule, a retired job cleared.
- #1472: secret shapes, in the brief, thread and commit scans and in what gemini-review sends.

### Master and reports
- #1475, #1483: the PR watch's wording on a conflict or a branch behind its base.
- #1470: the morning report and a volume it may not read.

### Plugins
- #1477: `dev` and `dev-ops` checks, and the `dev` skill's monorepo instructions.

### Tests
- #1476: six tests that failed under load are fixed, and `done-check --ci` records its result again. A Windows flake and
  `start-gate` failing as a whole file were not reproduced.

## Upgrade
1. Update onscope, and the `dev`, `dev-ops` and `gemini-review` plugins if you have them.
2. Run `/reload-plugins` or restart each open session. A session does not use the update before that. Restart the
   master once.
3. A running worker keeps its old brief until `node <onscope>/skills/master/scripts/worker.mjs --rebrief all` or a
   `--fresh` restart.

Plugin versions: onscope 0.5.6, dev-ops 0.1.9, dev 0.2.10, gemini-review 0.5.8, invest 0.1.0, media 0.1.2,
orca-bridge 0.2.11, product 0.2.2, qa 0.5.5. onscope, dev, dev-ops and gemini-review changed since 0.5.5.

## Release checks
- Guard replay: OK, no read-only command blocked, over the recorded commands of the last 7 days.
- `claude plugin validate` passes for onscope, `dev`, `dev-ops` and `gemini-review`.
- Tests: see the PR for the checks on the final head.
- Golden was **not run** for this release. No core rule (`rules/`) or hook (`hooks/`) changed apart from the version
  line. Text that a model reads did change: one added sentence on `deployPaths` in the master's approvals reference, and
  the `dev` skill's `SKILL.md` and `backend.md` (#1477). Scripts, guard code among them, changed too. Whether to run
  golden is decided with the release.
