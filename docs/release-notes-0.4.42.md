# onscope 0.4.42 release notes

**One yes to a merge that deploys now holds up to 24 hours when the pull request was only rebased, and you can say
before the work whether it ships when done or waits for your word.**
12 commits since v0.4.41, each one a merged PR (#1329 #1330 #1331 #1332 #1333 #1334 #1336 #1337 #1338 #1339 #1340
#1342). Issues closed: #1323 #1327 #1335. #1201 stays open for the limits below.

**What users notice**
- **One merge yes, up to 24 hours (#1339).** Within an hour of your press nothing changes. After the hour, up to 24
  hours from the press, the master may use the same yes on the rebased pull request: the same files, the same change,
  and nothing new in the base that touches them. This holds only for a bare "merge" to the worker's standard question,
  "merge PR #12 into main (deploys to live)".
- **You are asked again** when the change differs or a conflict was solved by hand; when it is another pull request,
  repo or base branch; and, after the hour, when since your press you typed or answered anything in the worker's
  session (but for an answer to another approval question that is not about a merge), wrote anything in the master's
  chat that names the worker or its pull request, or a no that names no other one, answered a question there that was
  not plainly about another worker or pull request, or were asked about that merge again. Also when the question or
  your answer held any other word ("merge today", "merge after #11"), a merge was already let through on the yes,
  something could not be read, or the yes was never given a go for an earlier version. The full rules are in
  [approvals.md](approvals.md).
- **Ship when done, or hold (#1329).** Where a merge deploys, the master asks once, with the plan and before the work,
  whether the finished PR ships when done or is held. No answer is a hold. A "ship when done" yes does not ship
  anything by itself: the go still needs a clean review, green checks, a default branch that has not moved on, and a
  change inside what you were told. A stop takes the yes back, and it lasts 7 days at most.
- **The ready list and "ship all" (#1330).** Ask which pull requests are ready for production and the master lists each
  held one with its link, what changes, how long it waits, whether it merges cleanly and its checks. Then type one of
  `ship all`, `ship these`, `ship <name>`, `ship #12` or `ขึ้น <name>`, and nothing more. They go out one at a time.
  `all` and `these` cover only what the last list showed, at the version it showed. The pane shows the list in a box,
  with no button.
- **PRs that wait on a teammate (#1338).** Where a colleague does the merge, the master can park the finished PR, end
  the worker (its branch and worktree stay) and list those PRs oldest first, with days open, whether they conflict and
  the line that starts a worker again. Nothing is posted to GitHub.
- **A finished PR's review starts at once (#1332).** When workers report done, the master starts all their reviewers
  side by side before it reads any diff. How many run together follows free memory and load; the rest are named as
  waiting. No reviewer or step is dropped.
- **A line that only needs splitting is answered at once (#1342).** When a worker joins its own push with other steps
  that would each run without you, it is refused straight away and told to run them as separate calls. Before, it
  waited up to 10 minutes. Nothing new is let through.
- **A go, a hold and a ship order hold to what they were given for (#1334).** A go merges its own PR alone, not on a PR
  moved to another base; a no or a hold recorded later wins; and if `safety.json` is missing while used yes marks are
  there, approvals read `ask` until you set them again.
- **The judge's first-run line is not used up by a headless run (#1340).** `claude -p` no longer counts as having told
  you once.

**For work on onscope itself (#1331 #1337 #1333)**
- A green CI run of the exact pushed head now stands for the local full suite (`done-check.mjs --ci`): it waits for
  the run, then runs here only what CI skipped. It needs onscope's own workflow and test runner; in other repos nothing
  changes.
- The safety tests are split and the CI parts balanced.

**Known limits** (still open in #1201)
- **Carried yes:**
  - a stop typed in the master's chat that names no worker or PR and holds no known stop word ("code freeze",
    "freeze merges") does **not** end a merge yes past its hour; "no", "wait", "hold everything" and "ยังก่อน" do;
  - once a go is recorded, a stop counts only when the master puts it on hold;
  - a go that was let through but refused by the remote counts as used;
  - after a worker was ended and started again, or restarted after a crash, in another folder, its earlier session is
    not read for a later no;
  - a bare "merge" pressed in the pane on another question of the same worker is not read as a new message.
- **Ship or hold:**
  - a stop typed after a ship go is recorded is seen by no code: the master holds it, and the go lapses after an hour;
  - an answer other than a yes to any question about the worker takes its ship yes back, even an ordinary choice;
  - the ready list proves what was printed to the master, not that the master passed it on to you;
  - no list of stop words is whole.
- **Teammate list:** a parked PR shows as running when a worker of the same name and repo runs on another branch.
- **Split line:** a push to a local temp folder still asks.

## Changes

### Master and workers
- #1329 #1330: new `worker.mjs --ship-ask`, `--ready`, `--ship` and `--go … --deploys ship`; `docs/formats.md`,
  `ready.json`.
- #1338: new `worker.mjs --teammate` and `--teammates`; a task that shares a file with a running worker may start when
  the functions differ.
- #1332: new `skills/master/scripts/review-start.mjs`, run by the master on a done report.
- #1336: the model proposed for a worker start reads `--owns` and `--shares` split by spaces as well as commas, so a
  risky file is no longer missed.
- #1339: `--go` past the hour compares the two versions with `same-change.mjs`.
- #1340: `review-start.mjs` removes prompt files of merged, closed or moved PRs; worker rules give the order push, PR,
  `--ci`, Checks block, ready.

### Approvals and safety
- #1334: the go, hold and ship order checks; `gh pr merge --squash #12 …` with a `#` comment is refused on a go.
- #1342: the broker reads the other steps of a joined line by an allowlist; a delete, a send, a deploy or a script keeps
  the line waiting.

## Upgrade
1. Update onscope. No companion plugin changed.
2. Restart the master once so it reads the new scripts.
3. A running worker keeps its old brief until `node <onscope>/skills/master/scripts/worker.mjs --rebrief all` or a
   `--fresh` restart.
4. A merge yes given before the update does not carry past its hour.

Plugin versions: onscope 0.4.42, dev-ops 0.1.6, dev 0.2.6, gemini-review 0.5.5, invest 0.1.0, media 0.1.2,
orca-bridge 0.2.10, product 0.2.1, qa 0.5.3. Only onscope changed since 0.4.41.

## Release checks
- Guard replay on the release tree: OK, no read-only command blocked. 18644 commands from the last 7 days (6131
  read-only); 66 blocked, none read-only: 49 whose folder is gone, 16 folder deletes read in node's inline code and 1
  write of an onscope switch file.
- Tests on the release tree: see the PR.
- Golden: 46 of 48 (0.4.41: 43 of 48), no evidence of a change; see `evals/RESULTS-golden-0.4.42.md`.
