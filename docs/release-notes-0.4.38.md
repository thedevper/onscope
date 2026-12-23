# onscope 0.4.38 release notes

**Work costs less to run, and fewer questions reach you. A new worker starts with a much smaller context, the master
makes fewer calls, and a review does not start over after an unchanged rebase. Speed and total cost were not measured
end to end.**
11 commits since v0.4.37, each one a merged PR (#1282 #1283 #1284 #1286 #1287 #1290 #1291 #1293 #1295 #1296 and #1271).
Issues closed: #1275 #1276 #1277 #1278 #1280 #1285 #1288. #1279 (the review replay is still to do) and #1281 (its
third item needs two weeks of data) stay open.

**What users notice**
- **A new worker starts smaller (#1295).** claude.ai connectors, user MCP servers, synced claude.ai skills, Claude in
  Chrome, artifacts and workflows are off for it. In one measured first call (a haiku background session in the onscope
  repo) the context went from 48,861 to 27,764 tokens. Plugin MCP servers stay on. `--keep-tools "<why>"` keeps the
  rest, and so do a `non-tech` domain, a repo `.mcp.json` and a role plugin that declares an MCP server.
- **The master makes fewer calls (#1291).** `worker.mjs --pr` shows a PR's facts with the unread reports, `--go --send`
  sends the go line once the go is recorded, and `--land` checks the merge, updates the main clone and ends the worker.
  A plan report no longer wakes the master at once.
- **A review stands over an unchanged rebase (#1286).** A PR is sent back at most twice; then the worker restarts one
  model tier up, and if it is still blocked the failing part is taken out. It never becomes a question to you.
- **A start proposes the worker's model (#1296).** It reads the task and names haiku, sonnet or opus. The work ledger
  records the tier, review rounds and findings, and `cost.mjs --tiers` adds them up.
- **A merge that deploys can get its go from the approvals judge (#1283, #1293). Off by default:** only in a repo you
  declare. After the merge a health check is watched, and a red one rolls back once. A migration that only adds is
  judged too, only where the declaration has an `additive` key.
- **A master in an Orca tab restarts fresh from its handoff (#1290),** instead of resuming the whole conversation.
  Checked with fakes only; no real Orca run.

**Fixes**
- **An unfinished secret scan no longer lets a commit or push through in bypass mode (#1284).** It is read once more,
  and a second unfinished scan denies with its reason. Other modes are unchanged.
- **A compaction no longer cuts the master skill or hides your yes (#1282).** That a compacted master keeps its whole
  skill is computed from the length, not seen in a live session.
- **CI gives each run its own temp folder (#1287)** and, on a self-hosted Mac, ends what the run left behind.
- **The agy worker runs in a macOS sandbox (#1271), experimental,** with its guard outside the worktree.

## Changes

### Workers and master
- #1295: the settings are in the worker's own settings file. Not measured: that a wake or `claude respawn` keeps them
  on a live job.
- #1291: `--report --kind plan|note` waits up to 5 minutes for the next event; `blocked` and `done` wake at once. A
  young worker past its context limit is told to carry on, without waking the master. `--pr` marks every unread report
  it prints as read. A failed read says `READ FAILED`.
- #1296: an owned file of a riskiest row is never given a lower tier, at a start or a `--fresh` restart.
- #1286: `skills/review/scripts/same-change.mjs <reviewed head> <new head> --base <ref>` answers `review stands` or
  `review again` with the reason.
- #1290: `--resume-same` keeps the old way. An orca-bridge older than 0.2.10 resumes the same conversation and says so.

### Judged merges
- #1283: one missing fact or failed read is no go, and no model is asked. A judged go lasts 15 minutes and only while
  the switch is `judge` and the default branch has not moved. Known limits: a `revert` rollback fails, loudly, where
  the default branch takes no direct push; a health URL shows the service answers, not that the new version does; a
  bug that neither tests nor the health check show still ships.
- #1283, how often the judge would be asked: of 108 recorded merge questions on two machines, 22 could be judged once
  the repo's green checks are declared, 39 only with a recorded test run, 45 stay with the owner and 2 are other.
  "Judged" means the models would be asked, not that they would allow it. Counted before #1293.
- #1293: the additive reader uses a list of statements it knows; anything else stays with you. A down file's SQL is not
  read by code.

### Secret scan
- #1284: still not stopped: a credential shape the scan does not know, a diff over 32 MB (it warns), a machine with no
  node (it warns), and the first commit of a repository made on the same line.

### Companion plugins
- orca-bridge 0.2.10: `restart --fresh`.

## Upgrade
1. Update onscope and, where installed, orca-bridge.
2. Restart the master once so it reads the new scripts.
3. **Running workers keep their old brief** until
   `node <onscope>/skills/master/scripts/worker.mjs --rebrief all` or a `--fresh` restart. **They start lean only on a
   new start or a `--fresh` restart,** not on `--rebrief`.
4. **A start whose `--model` is not the proposed one now needs `--why "<reason>"`.**
5. **Work that needs a connector, a user MCP server or Chrome** needs `--keep-tools "<why>"`.
6. **Judged merges, only if you want them (see `docs/judge.md`, "A merge that deploys").** To turn on: ask Claude for
   `approvals judge` and confirm it, then ask Claude to declare the repo; it shows the entry for your `broker.json`
   `judge.merges`. To turn off: say "set approvals back to ask" (or `auto`). From the next request no model is called.

Plugin versions: onscope 0.4.38, dev-ops 0.1.6, dev 0.2.4, gemini-review 0.5.5, invest 0.1.0, media 0.1.2,
orca-bridge 0.2.10, product 0.2.1, qa 0.5.3. Only onscope and orca-bridge changed since 0.4.37.

## Release checks
- Guard replay on the release tree: OK, no read-only command blocked. 14885 commands from the last 7 days (4902
  read-only); 34 blocked, none read-only: 25 whose folder is gone and 9 folder deletes read in node's inline code. The
  secret-scan step warned "could not run (ENOENT)" on 756 commands; not blocked.
- Tests on the release tree: see the PR.
- Golden: 15 of 16 (0.4.37: 15 of 16), no evidence of a change. The one failure reached its turn limit before the fix and
  passed 3 of 3 again; see `evals/RESULTS-golden-0.4.38.md`.
