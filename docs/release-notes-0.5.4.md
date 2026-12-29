# onscope 0.5.4 release notes

**A later review round starts from what changed since the reviewed head, and the dev role can check only the Go modules
a branch touches.**
6 commits since v0.5.3, each one a merged PR (#1433 #1434 #1435 #1437 #1438 #1439). Issues closed: #1201 #1279 #1341
#1416 #1432.

**What users notice**
- **A later review round is smaller (#1435).** After a round that sent findings back, the review lens gets the reviewed
  head, the command that shows what changed since, and the findings. It checks those and the change first. The whole
  diff is reviewed as before, with the reason printed, when that is not safe (for one, after a rebase or when the change
  since is over half of the whole diff). The second reviewer and Gemini still get the whole review.
- **Check only the Go modules a branch touches (#1434).** `check.mjs --changed <base>` in the `dev` plugin checks those
  and the modules that depend on them, and lists the rest as skipped. It checks everything when it cannot be sure.
  Without the option nothing changes.
- **A rewritten worker brief names newer master messages (#1433).** `--rebrief` lists the messages that win over the
  start's words.
- **Guard fixes (#1438).** Reading a source file named for approvals or merges is no longer stopped as a merge call, a
  kill after a wrapper named by its path is read like the bare form, and "code freeze" or "main is frozen" now ends an
  earlier merge yes.
- **Fewer wrong or silent lines from the master (#1439).** For one, "code freeze" also takes back an early ship yes,
  and a held PR that was merged anyway is said.

**Update together.** `dev` 0.2.9 holds the #1434 change.

**Not tried:** no review lens has yet worked from a later-round file (#1435) on real work. `--changed` (#1434) was not
run on a real monorepo. A real go, land or restart after the code move (#1437).

**Known limits**
- A later round does not find a defect the first round missed outside what changed since (#1435). Its saving was
  measured in diff bytes of past rounds, not tokens, and about 6 rounds in 10 are still read whole.
- `--changed`: a test that only reads another module's files, with no import or require, is not seen as a dependency.
- `--rebrief` copies no message words, and does not see a change the master never sent through the inbox.
- The switch-file guard does not read a path that comes after a line break made by a backslash or a ternary. The judge
  and the kill guard have forms they do not read, and a few harmless sentences with "freeze" are read as a stop, which
  only asks again (#1438).
- Open follow-ups are listed in #1440. A CI check has one flaky case (#1436). Part 3 of #1281 waits for its
  measurements.
- The limits in the [0.5.3 notes](release-notes-0.5.3.md) still hold.

## Changes

### Review and master
- #1435: a later review round starts from the reviewed head.
- #1433: a rebriefed brief names the newer master messages.
- #1439: six wrong or silent lines of the master's commands.
- #1437: `--go`, `--land` and `--fresh` moved out of `worker.mjs` into their own files, with no change in behaviour.

### Approvals and safety
- #1438: five fixes in the guards and the stop words.

### Dev role
- #1434: `--changed <base>` for Go modules.

## Upgrade
1. Update onscope, and the `dev` plugin if you use it.
2. Run `/reload-plugins` or restart each open session. A session does not use the update before that. Restart the
   master once.
3. A running worker keeps its old brief until `node <onscope>/skills/master/scripts/worker.mjs --rebrief all` or a
   `--fresh` restart.

Plugin versions: onscope 0.5.4, dev-ops 0.1.8, dev 0.2.9, gemini-review 0.5.7, invest 0.1.0, media 0.1.2,
orca-bridge 0.2.11, product 0.2.2, qa 0.5.5. onscope and dev changed since 0.5.3.

## Release checks
- Guard replay: OK, no read-only command blocked.
- Tests on the release tree: see the PR.
- Golden: 48 of 48 (0.5.3: 45 of 48), no evidence of a change; see `evals/RESULTS-golden-0.5.4.md`.
