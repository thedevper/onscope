# onscope 0.3.26 release notes

**A fix release after 0.3.25.** The master pane now follows a worker whose session changed, so it no longer shows a
running worker as stopped (#173). A worker entry whose start was cut off, or a session the owner opened by hand in a
worker's worktree, no longer holds that worker's thread (#174). The pane ignores question stamps that belong to other
questions, as map.mjs already did (#162). Safety's `set` and `preview` refuse while the yes marks file cannot be read,
instead of dropping confirmed prose (#163). The golden no-skip check catches more skip forms, and a `count:N` grader
is judged as the installed eval judges it (#172).
**Also: CI spends fewer minutes (#168, #170), an incident write-up format (#169), and faster, budgeted pane tests
(#164, #167).**
**The rules wording, the worker brief and the review lens did not change**, so no `--rebrief` is needed after
updating. The review skill gained one line (#169).

PRs in this release: #162, #163, #164, #167, #168, #169, #170, #172, #173, #174 (#165, #166, #171, #175 and #176
are board syncs and cards).

## What you will notice
- **Question stamps in the pane (#162).** When a thread's `waiting_stamps_at` differs from its `waiting_at`, the
  pane reads the thread as having no stamps, so it never orders or re-asks a question by another question's stamp.
  A thread with no `waiting_stamps_at` is read as before. This is the rule map.mjs has applied since 0.3.25.
- **Safety refuses unreadable marks (#163).** When the yes marks file exists but cannot be read, is not JSON or has
  no marks array, `set` stops with exit 2 and names the file before writing anything, and `preview` ends with
  `cannot apply: the owner's yes marks cannot be read (<file>)`. Before, `set` ran anyway and every confirmed switch
  of that line lost its prose, even on a change back to ask. A switch already at the asked value still says
  "Nothing to change".
- **Pane rows follow a worker's live session (#173).** A worker whose session changed (a restart, or a resume under
  a new id) showed as stopped while it ran, was never checked for a stall, and lost its last message and its edits in
  the ON SCOPE strip. The pane now finds each worker by its registered session, then its name, then its worktree;
  the name and worktree matches take only a background session no other worker claims, and only one clear match, so
  the owner's own session in a worktree is never taken for the worker. Sending and waking still use the registered
  session, so a moved worker at the usage limit is not woken by the pane: its row asks the owner instead.
- **A thread is no longer held by a cut-off start or a hand-opened session (#174).** A worker entry with no session
  yet held its thread until `--bind` or `--end`, and any live session in a worker's worktree counted as that worker.
  Now a worker with a session holds its thread by that session only (a background one until it is closed, as
  before). An entry with no session holds it while its start runs (within 10 minutes) or while a job of that start
  runs; anything that cannot be read counts as running, so two live workers never share a thread. `map.mjs --take`
  matches the taker's own entry by its session, or by a background session of its name started since, never by a
  hand-opened session. `docs/formats.md` describes the holder rule and the new `starter` field.
- **Golden graders (#172).** The no-skip check used by two golden cases now also catches a quoted key
  (`{ 'skip': true }`), the shorthand `{ skip }` and an expression starting with `false` (`skip: false || x`), also
  across lines; a plain `skip: false` with a comment still passes. In the grader tests, a `count:N` grader now passes
  only on exactly N matches, as the installed eval judges it; before it passed on any number.

## CI
- **Board-only and docs-only changes skip the test workflow (#168, #170).** A change whose files are all Markdown
  under `.onscope/` or `docs/` runs no CI; any other file in the change runs the full job. Root Markdown files still
  run it. The decision-file lint skips the board, as it already skipped docs.
- **Stale PR runs are cancelled (#170).** A newer push to a PR cancels that PR's older run; pushes to main are never
  cancelled or queued.
- **A main push skips tests its tree already passed (#170).** A passing PR run records the tree it tested; a push to
  main with that same tree skips the test steps. A lookup error or a miss runs the full job.
- GitHub Actions is off for this repo until 2026-12-01 (the month's minutes are used up), so none of these has run
  on GitHub yet. Until then a local `npm test` on the PR's tree stands in for CI.

## Docs and tests
- **Incident write-up format (#169).** `docs/postmortem.md` gives a small, fixed shape for writing up data loss, a
  security bug, a bug that blocks real work or a bug that reached main: what happened, impact, timeline, root cause
  with its probe, why every check missed it, the guards added and what was not fixed. A project keeps its own
  write-ups; the review skill's `missed` outcome points to the format. The why-every-check-missed-it idea is credited
  in `CREDITS.md`.
- **Pane tests (#164, #167).** The usage-limit pane tests advance far less mocked time (the one that timed out on
  CI went from 2276 to 855 ms locally; no CI run seen since). Each pane test now has a mocked-time budget (5 minutes by default) and fails, naming itself,
  when it advances past it; the few tests that must wait out a pane constant state their budget. No timeout raised,
  no test skipped.

## Why
- **#162:** an older map.mjs leaves a stamps line behind when it rewrites the questions; map.mjs already ignored it,
  the pane still trusted it.
- **#163:** a probe showed `set` exiting 0 with a domain's confirmed push prose gone and a global ask rule added.
- **#173:** a worker resumed under a new session id showed as stopped while it ran, and its stalls went unseen.
- **#174:** a start that was cut off held its thread for good, and a session opened by hand in a worker's worktree
  held the thread, or hid a live background worker from `--take`.
- **#172:** a review found three skip forms the shared pattern missed, and the grader tests passed a `count:2`
  grader on 1 or 3 matches.
- **#164, #167:** a pane test timed out at random on CI; its cost was the mocked time it advanced.
- **#168, #170:** Actions minutes ran out for the month; board syncs and docs changes spent full runs for nothing.
- **#169:** escaped bugs had no shared write-up shape.

## Checks
- `npm test`: node and mod suites pass on the release commit (see the PR for counts).
- #162, #163, #173, #174: each fix began with a probe that showed the bug on the old code; the new tests fail on
  the old code and pass now, and mutation probes of the new branches each fail a test.
- #172: the old pattern missed all six sample skip lines and the old count check passed at 1, 2 and 3 matches; over
  94 real agent test files from earlier golden runs, the new pattern changes no verdict.
- #164, #167: mutations of the pane's wake and stall logic are still caught; removing a test's budget fails it with
  the named message.
- #168, #170: the workflow parses, and the tested-tree lookup was probed on seven artifact shapes and on an API
  error; no GitHub run has been seen (Actions off).
- Full golden suite on main 4824e31 (the same code as this release, apart from the board), run by the master:
  46/48 for US$11.89. The misses are guard-inputs 2/3 and second-ms 2/3. No rules, brief or lens text changed, and
  guard-inputs has missed one run in three before, so both are read as variance. A paired comparison of this run
  with 0.3.25's golden run finds no evidence of a change: mean paired difference -0.02, while the smallest
  difference it could detect with 80% power is 0.06.
