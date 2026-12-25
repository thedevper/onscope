# onscope 0.4.43 release notes

**QA now names every bug report it did not read, a heavy check no longer starts when almost no memory is free, and a
worker fixes every true defect of its own change before the pull request is ready.**
4 commits since v0.4.42, each one a merged PR (#1348 #1349 #1351 #1352). Issues closed: #1343 #1347 #1350.

**What users notice**
- **No bug report is skipped silently (#1348).** QA and the `dev` scripts read only the files named
  `BUG-<number>….md` directly in the reports folder. Any other `BUG-*.md` there, in a subfolder or in a bug-test
  folder is now named, with why and what to rename it to. The `bugs` commands then exit 1, and the QA PR comment
  lists these reports under "Bug reports not read".
- **A heavy check never starts with almost no free memory (#1349).** Under 5 percent free it waits, as before, up to
  10 minutes; if memory is still that low it does not start, says why and exits 75. End leftover processes of an
  earlier run, then run it again. `ONSCOPE_HEAVY_MIN` changes the 5 percent. A floor of 0 or a queue that is off turns
  the minimum off.
- **Ending a job ends everything it started (#1349).** A command run through `heavy-slot.mjs run` has its own process
  group. A timeout, a stop or a kill of the run ends the whole group, so no test workers stay behind.
- **A worker fixes every true defect of its own change (#1351)** before the pull request is ready, whatever level a
  reviewer gave it. This includes a text that tells a user or caller something false, and a test that stays green when
  the behaviour it claims is broken. It then reviews the fixed lines once more.
- **A code pull request carries a table of what was tried (#1351):** the normal path, each error path, a retry,
  existing data and so on, each one run (and how), not run (and why) or not applicable.
- **A finding is judged by the harm to a user, not by how likely it is (#1351).** Harm sorts the findings and decides
  no merge. A stale comment, a surviving mutant elsewhere, missing extra tests and wording hold no merge.
- **A worker reads the repo's own rule files first (#1351),** and names them in its first report.
- **A Gemini review stops in about 10 seconds when `agy` cannot start (#1352),** and says why. Before, it waited the
  whole time limit and only said `agy timed out`.

**Known limits**
- #1353: a badly written `ONSCOPE_HEAVY_FLOOR` or `ONSCOPE_HEAVY_SLOTS` still lets a role's check run with no slot and
  no memory check.
- A process that leaves the job's process group is not ended with it. A command in the group cannot open `/dev/tty`.
- The new review rules (#1351) are not yet measured on real pull requests.

## Changes

### Review and workers
- #1351: the review skill, its self-check (now with the check table), the worker brief and the worker and master rules.
  `combine.mjs` exits 75 when memory is too low to start its check.

### Scripts
- #1348: new `scripts/lib/skipped-bugs.mjs` in `qa` and `dev`; the `bugs` commands, QA runs and QA reports use it.
- #1349: `scripts/lib/heavy-slot.mjs`: the hard minimum, the process group and its guard process.
- #1352: `gemini-review.mjs` runs `agy --version` with a 10 s limit before it sends a prompt.

## Upgrade
1. Update onscope, and the companion plugins you use: `dev`, `dev-ops`, `qa` and `gemini-review`.
2. Restart the master once so it reads the new scripts and rules.
3. A running worker keeps its old brief until `node <onscope>/skills/master/scripts/worker.mjs --rebrief all` or a
   `--fresh` restart.

Plugin versions: onscope 0.4.43, dev-ops 0.1.7, dev 0.2.7, gemini-review 0.5.6, invest 0.1.0, media 0.1.2,
orca-bridge 0.2.10, product 0.2.1, qa 0.5.4. onscope, dev, dev-ops, qa and gemini-review changed since 0.4.42.

## Release checks
- Guard replay: does not apply, no guard changed since v0.4.42.
- Tests on the release tree: see the PR.
- Golden: 45 of 48 (0.4.42: 46 of 48), no evidence of a change; see `evals/RESULTS-golden-0.4.43.md`.
