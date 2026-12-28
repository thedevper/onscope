# onscope 0.5.2 release notes

**A project may now split its requirements into one file per feature, and an old, used or misread yes no longer passes.**
5 commits since v0.5.1, each one a merged PR (#1407 #1410 #1411 #1412 #1415). Issues closed: #1394 #1408 #1409.

**What users notice**
- **One requirements file per feature, if you want it (#1411).** `qa/requirements/*.md` files are read together with
  `qa/requirements.md` as one set, so two feature branches can each add criteria without a merge conflict. A project
  with only `qa/requirements.md` behaves as before. A feature file starts with `qa-web: 1` and nothing else; run
  settings stay in `qa/requirements.md`; an id used in two files is an error. This is part 1 of #1341 only: part 2
  (smaller `worker.mjs` and `master-pane.tsx`) is not in, and the issue stays open.
- **A yes counts only for what you were asked (#1415).** A compaction in the middle of a reply no longer hides the
  request your yes answers. A `ready.json` put back from a backup no longer brings back an old or used yes. If `/setup`'s
  record cannot be read, the safety command now says so. #1201 stays open.
- **The Orca app's mail notice is not your message (#1410).** It no longer hides your yes, takes a recorded one back or
  ends a safety request.
- **Fix (#1407):** a private tag whose closing tag lacks its last `>` no longer hides the private tag after it, whose
  words were then saved.
- **A flaky test is fixed (#1412).**

**Update together.** `dev` 0.2.8 and `product` 0.2.2 may write a new feature's criteria in `qa/requirements/`. An older
`qa` does not read that folder, so update `qa` to 0.5.5 with them.

**Not tried:** a phone, Windows by a person, a real `ready.json` put back from a backup, a live Orca mail notice, a live
QA pass on a project that uses `qa/requirements/`.

**Known limits**
- Two branches can take the same next id in different requirements files. They merge cleanly, and the plain product
  check still passes; `check --all`, `pm.mjs requirements`, the qa surfaces or a later change to the set name the two
  files.
- A `ready.json` or a ship go line written by an older onscope cannot be told apart as old or as unused: after a restore
  a yes may have to be asked again.
- Once Claude has replied to an Orca notice, a typed yes to a safety preview is refused and a new preview is needed. A
  program that types a false yes into the terminal is still not told apart.
- After a broken closing tag, a few ordinary words may now be cut too. `</private,` and the like are still no closing
  tag.
- The limits in the [0.5.1 notes](release-notes-0.5.1.md) still hold.

## Changes

### Requirements
- #1411: the qa surfaces and the product check read the set; `dev`, `product` and `qa` are told where a new feature's
  criteria go.

### Approvals and safety
- #1415: `safety-confirm.mjs` passes over a compaction summary; a restored `ready.json` is brought up to date from the
  approvals log.
- #1410: one matcher for Orca's notice, passed over by every check that reads your own words.

### Privacy
- #1407: a broken closing tag is read a second way, and what either reading cuts is cut.

### Tests
- #1412: the heavy-slot test seeds its file by rename, under its lock (#1408).

## Upgrade
1. Update onscope, and the companion plugins you use: `qa`, `product`, `dev` and `dev-ops`.
2. Run `/reload-plugins` or restart each open session, so the new hooks load. Restart the master once.
3. A running worker keeps its old brief until `node <onscope>/skills/master/scripts/worker.mjs --rebrief all` or a
   `--fresh` restart.

Plugin versions: onscope 0.5.2, dev-ops 0.1.8, dev 0.2.8, gemini-review 0.5.6, invest 0.1.0, media 0.1.2,
orca-bridge 0.2.11, product 0.2.2, qa 0.5.5. onscope, dev, dev-ops, product and qa changed since 0.5.1.

## Release checks
- Guard replay: OK, no read-only command blocked, in 25728 commands of the last 7 days.
- Tests on the release tree: see the PR.
- Golden: 44 of 48 (0.5.1: 47 of 48), no evidence of a change; three of the four failing runs are judge misreads and
  one ran out of time; see `evals/RESULTS-golden-0.5.2.md`.
