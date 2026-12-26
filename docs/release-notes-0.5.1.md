# onscope 0.5.1 release notes

**`/setup` now writes only what works today, and never changes your permission mode. A start now asks for a QA worker
where a user can try the change, and says an expected time once 3 merged jobs of the repo are on record.** 5 commits
since v0.5.0, each one a merged PR (#1398 #1399 #1401 #1402 #1405). Issues closed: #1396 #1397 #1400 #1403.

**What users notice**
- **`/setup` is smaller (#1399).** A yes adds the `Bash(rm *)` deny rule and four ask rules: before
  `claude plugin install`, `claude plugin marketplace add`, the `git clone -q --` of the recommend command, and a change
  of a safety switch. It never sets or changes `permissions.defaultMode`.
- **If you ran `/setup` before, read this.** Running it again removes the old auto-mode texts, including the lines on
  money and production. They come back only if you also say yes to the optional auto-mode texts it offers (`--auto-rules`),
  and only where auto mode can run. Updating onscope alone does not run `/setup`. A `defaultMode` of `auto` that an
  older `/setup` set stays.
- **A start asks for QA (#1402).** Where a user can try what a worker owns, the start says to add a QA worker
  (`--qa-for <name>`) or give one line why none (`--no-qa "<reason>"`), and `--pr` shows which there is before the go.
  Nothing is refused. Docs-only, test-only and release work is not asked.
- **A start says an expected time (#1402),** from the merged jobs of the same repo: the middle one, the shortest, the
  longest and how many. With fewer than 3 it says nothing.
- **The master skill's text is not added twice (#1402).** It is loaded again with no args, which only renews the
  permission to run worker commands.
- **A second reviewer no longer waits for the first when the machine has room (#1401).** When memory and load allow,
  it starts beside the review lens. The master tells the script a lens has reported with
  `--reported <worker>#<PR>@<head>`.
- **A review you asked for again waits its turn (#1405).** With no room, it was dropped from the list; now the next run
  starts it. Contributed by @jayantkjais (PR #1404). Thank you.
- **Fix (#1398):** `package.json`, `package-lock.json` and the rules page now carry the release's own version.

**Tried by hand** on 26 December, Claude Code 2.1.358: a desktop app chat handed two issues to its own workers, which
reviewed, merged and landed them (on onscope 0.5.0). The new `/setup` was run twice in throwaway config folders, once
over an upgrade. The worker that made this release was started with the new start code. **Not tried:** how much time the
parallel reviewers save, a phone, and Windows by a person.

**Known limits**
- The `rm` rule does not stop `/bin/rm`, `sh -c "rm …"` or a delete by an interpreter, and no PowerShell form is
  written. A live session reading the new rules was not tried.
- The QA line asks only; nothing checks that a QA worker ran.
- The room for a second reviewer is an estimate, read when the PR is listed.
- The limits in the [0.5.0 notes](release-notes-0.5.0.md) still hold.

## Changes

### Setup
- #1399: `scripts/setup.mjs` writes the deny and ask rules in every mode; the auto-mode texts are an opt-in; its dry
  run also prints what already protects you.

### Sessions, master and review
- #1402: `--qa-for`, `--no-qa`, the QA line of `--pr`, the expected time, `onscope:master` reloaded with no args.
- #1401: `review-start.mjs` counts second reviewers against the free room and takes `--reported`.
- #1405: `review-start.mjs --again` forgets a head it could not start.

### Versions
- #1398: the version files, and a test that fails when they differ.

## Upgrade
1. Update onscope.
2. Run `/reload-plugins` or restart each open session, so the new hooks load. Restart the master once.
3. Ran `/setup` before? Run it again when you want the new rules, and read the note above first.

Plugin versions: onscope 0.5.1, dev-ops 0.1.7, dev 0.2.7, gemini-review 0.5.6, invest 0.1.0, media 0.1.2,
orca-bridge 0.2.11, product 0.2.1, qa 0.5.4. Only onscope changed since 0.5.0.

## Release checks
- Guard replay: OK, no read-only command blocked, in 25362 commands of the last 7 days.
- Tests on the release tree: see the PR.
- Golden: 47 of 48 (0.5.0: 47 of 48), no evidence of a change; the one failing run is a judge misread; see
  `evals/RESULTS-golden-0.5.1.md`.
