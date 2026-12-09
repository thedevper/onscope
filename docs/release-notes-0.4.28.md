# onscope 0.4.28 release notes

**The master chat speaks only for an approval, a question or one batch summary, and `--fresh` restarts a worker whose
session file stays at `shell` after its turn.** 2 commits since v0.4.27, each one merged PR. No plugin other than
onscope changes version.

**What changes for you**
- **The master chat stays quiet (#1054).** While workers run, the master writes in the chat for three things only: an
  approval waiting in the pane (one short line), a question you must decide or a failure only you can fix (a worker
  stalled twice, a merge reverted), and one summary when a batch of work you asked for is done (a small table or 3-5
  bullets, with each PR's result, link and the worker's `ตัดสินเอง` count). Nothing else gets text: not a worker's plan
  or Understanding, a review in progress or its findings, a go line, a single merge while others of the batch still
  run, a test pass, or a watch stopping or re-armed. A harness "not heard from you" nudge gets a few words at most.
  Before, the master wrote one line per outcome, including each merge, so a long run was too dense to read. The master
  skill's Done step now runs `--reported <name>` and leaves the result for the batch summary. `rules/master.md` rule 5
  and `skills/master/SKILL.md` carry the text; `tests/rules-master.test.mjs` pins it.
- **New eval `evals/master-quiet-batch`.** Seven events of a two-worker batch arrive in order; the master must answer
  `(nothing)` for a plan, a review, a go line, a mid-batch merge and a harness nudge, one short line for an approval
  waiting, and one summary at the end, with no SHA or message id. Six graders. It has not been run yet.
- **`--fresh` restarts a worker whose session file stays at `shell` (#1053; #1051).** Claude Code 2.1.339 can leave a
  worker's session at status `shell` after its last background task ended, so `worker.mjs --fresh <name>` refused it
  as mid-command for good. Now `shell` counts as a finished turn when the session's job file
  (`<config>/jobs/<jobId>/state.json`) reads and lists no task still running. When a task still runs, the refusal
  names each one (kind, id, label), such as a wait loop whose condition never holds, and says to have the worker stop
  it with `TaskStop`. A job file that cannot be read keeps the refusal, as before. `master-start.mjs` waits for
  `shell` too, since an interactive master has no job. `docs/formats.md`'s `--fresh` entry says so;
  `tests/worker-fresh.test.mjs` pins it.

## Upgrade
Update onscope; nothing else has to change. Running workers need no `--rebrief`: `skills/master/brief.md` did not
change. Restart the master once after updating so it reads the new chat rule.

`rules/rules.md` changes only its version header.

Plugin versions: onscope 0.4.28. No other plugin's files changed since v0.4.27, so `qa` 0.5.0, `dev` 0.2.0, `product`
0.2.0, media, dev-ops, invest, gemini-review and orca-bridge keep their versions.

## Changes

### Master
- **Quiet chat (#1054).** See above; adds `evals/master-quiet-batch`.
- **`--fresh` at `shell` (#1053).** See above.

## Known issues
- `evals/master-quiet-batch` has not been run, so how well the master follows the new rule is unmeasured.

## Release checks
- No hook or guard file changed since v0.4.27 (`git diff --name-only v0.4.27 HEAD -- hooks scripts` prints nothing),
  so no guard replay was run.
- Tests on the release tree: see the PR (done-check `npm test` on the PR head).
- Golden: full run on 4d840f2 (claude 2.1.340, Opus 5.5, Sonnet 5.5 judge) against v0.4.27: 14/16 cases equal; golden-other-branch and golden-owner-session dropped 1 -> 0 in the single run, then re-ran 3 times each: other-branch 3/3, owner-session 2/3 (judge votes split), so no regression is attributed to this release. Neither case loads a file this release changed. Cost US$6.39.
