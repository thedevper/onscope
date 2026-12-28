# onscope 0.5.3 release notes

**A careless write to a safety switch file through Bash is now denied in more forms, and two harmless lines no longer
stop a Gemini review.**
7 commits since v0.5.2, each one a merged PR (#1420 #1421 #1426 #1427 #1428 #1429 #1430). Issues closed: #1413 #1414
#1417 #1419 #1422 #1423 #1424 #1425.

**What users notice**
- **More Bash writes to a switch file are denied (#1428).** `sed -i`, `perl -i` and `ruby -i`, a `cd` into the folder
  and then the bare file name, and a write call in inline code (`python3 -c`, `node -e`, a here-document). The pane also
  marks `sed -i` on a file outside a worker's clone as destructive. It stops a careless write typed in the command, not
  a determined one.
- **A Gemini review is not refused over a label or a prefix (#1430).** A quoted non-Latin UI label, and a short word
  with a colon under a `…Prefix` key, are no longer read as secrets.
- **The master goes on from its own work (#1421).** At a session start it is no longer told to wait for a word; another
  thread is marked `not your own` and waits. The rules sent to a session are shorter and two contradictions are gone.
- **Fix (#1427):** the review's scan no longer crashes on a removed text that starts with a digit, and a worker on a
  branch that is not `fix/` or `hotfix/` is no longer told about one.

**Update together.** `gemini-review` 0.5.7 holds the #1430 change.

**Not tried:** #1430 had no Gemini review and no real Gemini call. A live master restarted on the new words of #1421,
and a model's reading of them. A live pane with the `sed -i` mark.

**Known limits**
- The switch-file guard does not read a script file, a path in a shell variable or built at run time, a glob, and other
  forms listed in [formats.md](formats.md). It can stop a harmless command, such as a probe that writes a `safety.json`
  in a test folder named like the data folder; a script file is the way round.
- The journal's `edit` line (and so the pane's ON SCOPE strip) and the read-size guard see the file tools only, not a
  change or a read made through Bash.
- gemini-review: a real password typed wholly in non-Latin letters, quoted, in ordinary code or a locale file now
  passes, as it cannot be told from a label. Its README lists the other known misses and false refusals.
- A removed text that is not a whole number or version counts as kept when it appears inside a longer one.
- The limits in the [0.5.2 notes](release-notes-0.5.2.md) still hold.

## Changes

### Approvals and safety
- #1428: the switch-file check reads in-line writers and inline code; [formats.md](formats.md) says what it does not
  read.
- #1430: two more quoted values are not secrets to gemini-review.

### Rules and master
- #1421: rules 5 and 14 say who waits and who goes on; the master gets its own memory head at session start.
- #1427: the worker brief states the fix-branch first step only on fix branches; the stale-text scan reads digit-led
  text as plain text.

### Tests, evals and measurements
- #1426: the `golden-owner-session` grader asks which session the fallback returns.
- #1429: tests end every start-queue runner, and the held-lock test no longer depends on timers.
- #1420: a measurement of a worker with only Bash, under `spikes/bash-only/`. Nothing in onscope changed by it.

## Upgrade
1. Update onscope, and the `gemini-review` plugin if you use it.
2. Run `/reload-plugins` or restart each open session, so the new hooks load. Restart the master once.
3. A running worker keeps its old brief until `node <onscope>/skills/master/scripts/worker.mjs --rebrief all` or a
   `--fresh` restart.

Plugin versions: onscope 0.5.3, dev-ops 0.1.8, dev 0.2.8, gemini-review 0.5.7, invest 0.1.0, media 0.1.2,
orca-bridge 0.2.11, product 0.2.2, qa 0.5.5. onscope and gemini-review changed since 0.5.2.

## Release checks
- Guard replay: OK, no read-only command blocked, over the recorded commands of the last 7 days.
- Tests on the release tree: see the PR.
- Golden: 45 of 48 (0.5.2: 44 of 48), no evidence of a change; the three failing runs are judge misreads; see
  `evals/RESULTS-golden-0.5.3.md`.
