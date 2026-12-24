# onscope 0.4.41 release notes

**The approvals judge is now on by default for everyone who never set the approvals switch. To go back, say
"set approvals back to ask".**
5 commits since v0.4.40, each one a merged PR (#1303 #1320 #1324 #1325 #1326).
Issues closed: #1302 #1315 #1316 #1318 #1321 #1322. #1323 stays open for its other parts.

**Who gets the judge, and what it changes (#1303)**
- **Who:** every machine with no approvals switch stored in any scope. If you ever stored one, whatever its value,
  nothing changes: a folder it does not cover still reads `ask`. `safety show` prints `judge (default)` where it is on.
- **What runs without asking you now:** a worker's routine requests, such as running tests or a commit, run at once with
  no question and no model. A judge, a model called on your own Claude plan (it uses your quota), can also allow a
  worker's plain push of its own branch, and a permanent delete that onscope backed up first.
- **What still waits for you:** a request that itself names production, new real money or sending to other people, and
  everything the judge does not allow. A judge that fails or times out leaves the request waiting too.
- **What it does not see:** what a script does. `node <file>`, `npm test` or `npm run build` in the worktree runs at
  once, even when the script deploys, spends or sends. Text a worker writes can also fool the judge. Every decision is
  in `approvals.jsonl`.
- **To switch it back:** say **"set approvals back to ask"**. It needs no confirm line. Do not say "remove the approvals
  switch" for this: removing the last stored switch turns the default judge on.
- A session start tells you this once on each machine.

**What users also notice**
- **Anything you type after a yes takes the yes back, until the step has run (#1320).** This includes "please stop",
  "never mind" and เดี๋ยวก่อน, and also "thanks" or a new instruction: the worker then asks again. Only a yes, the same
  choice, or an answer to another question leaves it standing. It holds for a yes already recorded too, so the two known
  limits of 0.4.40 (#1316 #1318) are closed.
- **A merge go names the reviewed PR's own branch and base, or is refused with the next step (#1326).** Before, a go
  could let a push of an unreviewed branch into `main` through, or a push into `main` for a PR meant for another branch.
- **A delete behind onscope's own runners is refused like the same delete alone (#1324):** inline code that deletes a
  folder, or a write to a switch file, after `heavy-slot.mjs run … --` or `done-check.mjs … --`. Sample text that holds a
  delete is refused there too; put such a probe in a script file and run that file.

**Known limits**
- **Judge:** if `safety.json` is deleted, a stored `ask` is lost with it and the default judge applies.
- **Taking a yes back:**
  - a step that already ran, or a merge go already recorded, is not undone;
  - a stop sent from the master pane as a reply (`@worker stop`) to an open session you adopted does not take the yes
    back. Type it in that session;
  - a stop written as the answer to another question (`<other question> → stop, do not push either`) leaves this yes
    standing;
  - a release tag's push reads the recorded yes alone, so a stop typed after it was recorded counts only once
    `--approved` runs again;
  - a bare answer typed, not pressed, to another question that has closed since takes this yes back.
- **Merge go:**
  - the PR's base is read once, at the go, so a PR moved to another base after it is not seen;
  - commits added to the branch after the go still go along with a push to `main`;
  - a go is refused when origin is an ssh alias with no dot (`git@work:…`) or with `github` in its name, or when its fetch
    and push URLs name different repos: set origin to a plain `github.com` URL. A GitHub Enterprise repo gets no go: merge
    it by hand;
  - off GitHub the base is assumed from the default branch, and the go says so; when that branch is not `main`, the go is
    refused: merge it by hand.
- **Delete guard:** it does not read a runner behind a shell function or an alias, a script file that deletes, or
  inline code behind `npx`, `mise exec`, `uv run` or `docker exec`.

## Changes

### Approvals and safety
- #1303: the rule is in `effective()` of `scripts/safety.mjs`, so every reader agrees; `docs/judge.md` has it in full. The
  default judge has no send pattern and no monthly line, and ignores the deploys, merges and spends declared in
  `broker.json`: those count only under a judge switch you set yourself.
- #1320: onscope's own messages are one list, `scripts/lib/own-texts.mjs`, so a wake or a pane answer takes no yes back.
  The same PR fixes five tests that failed on a slow run (#1321).
- #1324: `scripts/delete-match.mjs` judges the plain line as before, then each reading behind a runner; the strictest
  answer wins.

### Master and workers
- #1326: `worker.mjs --go` reads the open PRs on GitHub and records branch, PR and base; the broker holds a push to `main`
  when the go names another base.

### Development only
- #1325: CI runs the suite in six parts, with one job `test` over them: about 6.5 minutes instead of 19, with the same
  tests.
- `README.md` now says which system CI runs on: Ubuntu for every pull request, macOS by hand.

## Upgrade
1. Update onscope. No companion plugin changed.
2. To keep being asked for each worker request, say "set approvals back to ask".
3. Restart the master once so it reads the new scripts.
4. A running worker keeps its old brief until `node <onscope>/skills/master/scripts/worker.mjs --rebrief all` or a
   `--fresh` restart.

Plugin versions: onscope 0.4.41, dev-ops 0.1.6, dev 0.2.6, gemini-review 0.5.5, invest 0.1.0, media 0.1.2,
orca-bridge 0.2.10, product 0.2.1, qa 0.5.3. Only onscope changed since 0.4.40.

## Release checks
- Guard replay on the release tree: OK, no read-only command blocked. 18113 commands from the last 7 days (6038
  read-only); 60 blocked, none read-only: 44 whose folder is gone, 15 folder deletes read in node's inline code and 1
  write of an onscope switch file.
- Tests on the release tree: see the PR.
- Golden: see `evals/RESULTS-golden-0.4.41.md`.
