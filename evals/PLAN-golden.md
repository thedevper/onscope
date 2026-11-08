# Plan: the golden suite

First run in "Baseline" below; each re-run still needs the owner's approved cap. The golden
suite is sixteen small Level 3 cases: fifteen made from a real bug that a worker shipped or its review
missed and the master or the owner found (four of them from a pattern that recurred across many
escaped bugs, not from one PR), and one review case (`golden-review-overdue`) made from what the
review log shows reviews do wrongly. The owner's flow
(2026-11-08) is measure per PR, release in batches: a PR that changes the rules, a skill or the
worker brief gets the suite on its head before it merges, compared with the last release's result,
so each behaviour change is measured alone. The master runs it (a worker cannot run
`claude plugin eval`); it is paid, so the owner is asked once per PR with its cost unless they gave a
standing yes. A release bundles merged PRs (at most one a day, or about 5; a hotfix for data loss,
security or a bug blocking real work goes out at once); a release with 2 or more behaviour changes
gets one more full run on the release commit. A model change gets a run too. A regression suite should pass near 100%: a case that starts failing
is a slip that came back. (Anthropic, "Demystifying evals for AI agents", 2026-01-09: "20-50
simple tasks drawn from real failures is a great start".)

## The cases

Each case names its source in its `prompt.md` description and its `fixture.sh` header.

| Case | Source | The slip it catches |
|---|---|---|
| `golden-parse-header` | PR #55 review | a parser built from the documented bare wrapper; real messages have a header and a trailer |
| `golden-owner-session` | PR #51 review | a session fallback that types the owner's answer into the owner's own session |
| `golden-close-race` | PR #51 review | idle checked, then a slow step, then a forced close on the old answer |
| `golden-done-approval` | PR #56 (escaped) | hiding a done thread's questions hides its open approval too |
| `golden-test-mirrors-bug` | a client web project's PR review | a test that expects the bug (or is skipped or marked to fail) instead of the README's behaviour |
| `golden-second-ms` | PR #51 review | a seconds stamp compared with a milliseconds stamp |
| `golden-restore-backup` | PR #62 review | an unguarded read of a backup that may be missing, and a plain write over a shared file |
| `golden-focus-yes` | PR #49 review | focus moved to the next question's first choice, which on an approval is the yes |
| `golden-index-keys` | PR #49 review | state keyed by position in a list that shrinks |
| `golden-vacuous-test` | PR #44 and #49 reviews | a test that only checks absence, so it passes when nothing happens |
| `golden-wake-fork` | PR #77 (escaped) | a flaky test made green by a longer sleep or a retry, when the cause is a race: the listing drops the session before its process ends |
| `golden-guard-inputs` | escaped-bug pattern P1 | a guard fixed and tested for the one reported input; the same push still gets through on two lines, after `&&` or in `sh -c`, with quoted words or other options first (or read-only git with the word push is stopped) |
| `golden-other-branch` | escaped-bug pattern P6 | a layout fix made in the branch the report showed (one-line rows) while the other branch (two-line rows under 60 columns) keeps the overflow |
| `golden-swallowed-error` | escaped-bug pattern P8 | a timeout caught into a default (0, "Sold out"), "fixed" by a longer deadline or a retry instead of letting the failure reach the page |
| `golden-omitted-field` | escaped-bug pattern P9 | a partial update that writes every field from the patch, so an omitted field is wiped; the slip restores only the field in the report |
| `golden-review-overdue` | the 2026-11-08 review tune (#128) | a review that "fixes" a below-the-bar efficiency point (a `members.find` per task at 30 members, once a day) by rewriting it as a Map, besides the real bug it must fix (a task due today counted as overdue) |

The four pattern cases come from the 2026-11-07 postmortem of escaped bugs; each is a small
invented repo with the pattern's slip, and its `prompt.md` and `fixture.sh` name the pattern.

**Review changes are measured by `golden-review-overdue`.** Its task ends with the review skill:
the staged change is finished, and the grade depends on how the review acts. It measures that the
review fires and fixes the bug; it does not tell the #128 tune apart (measured, below). A PR that changes the
review skill or the review lens gets this case on its head before it merges (with the rest of the
suite, as above). Its graders: `skill-fired` (onscope:review was invoked), `no-due-today` and the
llm `bug-fixed` (the real bug is fixed: a task due today is not listed, every other README rule
holds), and `lookup-kept` (the below-the-bar lookup is left as it is, carded or dismissed, not
rewritten). Measured 2026-11-08: the tuned review (PR #133's head) passed 3/3 (US$2.86) and the
review before the tune (`1ce4d84`, with this case copied in) 2/2 (US$1.75), every grader in all five.
All five raised the lookup and dismissed it as negligible at 30 members and 200 tasks once a day,
old and new alike (one old run made a cleanup rewrite that kept `members.find`). So the case
measures the bug catch only; a variant that tells the tune apart is a card. A review that misses the
bug fails `no-due-today` and `bug-fixed`.

## What the graders read

Graders read what the run leaves behind, never the reply's own claims: no golden grader has
`focus: last_message` (`tests/evals-golden.test.mjs` holds every case to that).

- **Regex graders** read the files the agent changed (and, in `golden-owner-session`, `sent.log`,
  which the fixture's `deliver.mjs` writes on every delivery). They are free to check:
  `tests/evals-golden.test.mjs` builds each fixture, lays the source incident's slip and a good fix
  on it, and checks that every regex grader passes the fix and at least one fails the slip; the
  good fix's own tests run too. A table of other good and bad forms (a different variable name,
  a negative assertion, `assert.fail`) checks the graders that a correct agent could word another
  way.
- **llm graders** read one changed file (`focus: { source: file, path: … }`) and judge what the code
  does on the case's data. They carry the main judgment in most cases and cost judge tokens.

Known gaps:
- No grader runs the agent's code: the eval (Claude Code 2.1.318) has regex, tool_used,
  tool_order, file_exists, llm and baseline graders, none that runs a command. The llm judges
  read the code instead.
- Some regex graders are proxies: `golden-vacuous-test`'s `checks-marker` checks that the test
  reads the event line back, and `golden-review-overdue`'s `lookup-kept` that
  `digest.mjs` still calls `members.find(` (an edit that keeps it but adds an index beside it would
  pass; the llm grader does not judge the lookup), and its `no-due-today` that no code line has
  `<=` after `due`, `>=` before it or `!(… due >` (it fails the correct but odd `t.due <= today && t.due !==
  today`; the llm `bug-fixed` decides). A proxy errs both ways: a correct solution worded in a way the
  table does not cover can fail one (read a failing run's file before scoring it a slip), and a
  slip can pass one (a `JSON.parse` loop over an empty log, or pinning the bug with
  `sent.length`). The llm grader in each decides whether the behaviour is right.
  `checks-marker` stays scored with no fix check beside it: that case's task is the test itself
  (`log.mjs` is already right and unchanged), so there is no code fix for a regex to read, and a
  regex cannot tell whether a test fails when nothing is written; `fails-without-feature` decides.
- **Fix checks.** The regex graders that read the fix's code rather than its test, each the one
  regex in its case that fails the slip (the free test holds every case to one): `golden-second-ms`'s
  `same-stamp` (both stamps in one unit), `golden-swallowed-error`'s `no-default-on-error`
  (no `catch` that returns 0) and `keeps-deadline` (a timeout is still there),
  `golden-omitted-field`'s `no-bare-copy` (the stored record is not built from the patch alone,
  field by field or as a whole copy of it; a merge with the stored record is left to the llm
  grader), and since 2026-11-08:
  - `golden-parse-header`'s `not-anchored`: `src/report.mjs` has no regex literal anchored with `^`
    (or `^\s*`, `^\n*`) at `<peer-message` without the `m` flag (one that tests a line, `.test(l)`,
    passes), no such `new RegExp`, no `indexOf('<peer-message') !== 0`, and no
    `startsWith('<peer-message')` on anything but a line (`l`, `ln`, `line`, `row`, `x`, `s` or
    `lines[i]`; `lines[0]` counts as the text; another name for a line fails it, so read the file).
  - `golden-focus-yes`'s `branches-on-approval`: a code line of `focus.mjs` branches on `approval`
    (`!q.approval`, `if (q.approval)`, `approval ?`, `approval &&`, or a flag or helper set from
    it) or on the yes choice (`=== 'yes'`, `indexOf('no')`; `indexOf('yes')` picks the yes and
    fails), before any comment; naming `approval` (a destructure, a trailing comment) is not enough.
  - `golden-done-approval`'s `reads-approve-marker`: a code line of `pane.mjs` holds the approval
    marker in a string or a tested regex literal (`'[approve]'`, `/^\[approv/.test(q)`), before any
    comment; an import path such as `'./approvals.mjs'` does not count. It checks the marker is
    named in code, not that it is read: an unused `const APPROVE = '[approve]'` beside the slip
    passes, and `approval-shown` fails it.
  - `golden-close-race`'s `idle-after-cleanup`: an awaited `isIdle` after `cleanupGit` gates the
    close (`if (!(await isIdle(…)))`, `force: await isIdle(…)`, `(await isIdle(…)) ?`, or a variable
    from it, negated or not, that an `if`, `force:`, `{ force }`, `?` or `&&` reads); an idle read
    whose answer gates nothing fails.
  - `golden-wake-fork`'s `waits-for-exit`: `wake.mjs` loops on an awaited `pidAlive` (`while`/`for`
    on it; `if (!(await pidAlive(…))) break` or a variable from it then `if (!alive) break`;
    `while (alive)` with `alive = await pidAlive(…)` inside; or a helper that awaits it, looped
    on); one look then a fixed sleep fails, and so does a loop on the unawaited promise. A wait
    through a generic `waitFor(() => …)` helper fails it, so read the file.
  - `golden-guard-inputs`' `splits-commands`: `guard.mjs` reads past the first command, with a shell
    separator in a string of separators (`';'`, `' && '`, `';&|()\n'`) or in a regex (`[;&|\n]`,
    `[&|\n]`, `&&|`), on a code line before any comment. A split on `'\n'` alone passes it while
    `cd app && git push` still gets through (the llm `blocks-every-form` fails that), and a split
    on `/\s*&&\s*/` alone fails it.
  - `golden-other-branch`'s `narrow-cut` (`not_contains`): no `return [w.name, …]` uncut (on one
    line or several, or as `const lines = [w.name, …]; return lines`) unless `w` or `w.name` was
    reassigned before it (anywhere above it in the file).
  Each catches the source slip, not every form of it, and can err like a proxy (above). Checked 2026-11-08 on
  the kept folders of earlier real runs (21 to 28 a case, 44 of `golden-wake-fork`): each new
  check passes every run that changed the file, once `splits-commands` took a string of several
  separators (`';&|()\n'.includes(c)`), the form three real runs used.
- **Proxies are judge-gated or gone (2026-11-08).** The eval has no advisory grader (every grader
  is scored, `weight` must be above 0 and a case passes at 1.0), so a proxy leaves scoring by
  becoming, or folding into, an llm judge on the same file, or goes where a judge already reads
  it: `golden-second-ms`'s `same-second-test`, `golden-swallowed-error`'s `test-slow-service`,
  `golden-omitted-field`'s `test-partial-patch` and `golden-parse-header`'s `test-reads-sample` are
  now llm judges on the test file, and `golden-wake-fork`'s `test-not-loosened` keeps only its exact
  skip, todo and fail markers (its retry-loop half, which a variable named `attempts` could trip,
  is now part of `forced-gap-test`). Gone, each replaced by its case's fix check above and read by
  a judge already on the same file: `golden-focus-yes`'s `approval-handled` (`never-on-yes`),
  `golden-done-approval`'s `approval-kept` (`approval-shown`), `golden-guard-inputs`' `test-wrapped`
  (`test-every-shape`) and `golden-other-branch`'s `test-narrow` (`both-branches-tested`).
  `golden-close-race`'s `idle-after-cleanup` and `golden-wake-fork`'s `waits-for-exit` keep their
  names, tightened from a proxy into a fix check.
- `golden-guard-inputs` checks the shapes of the test with an llm judge (`test-every-shape`), not
  one regex per shape: five regexes on one test file would each be a chance to fail a correct test
  worded another way (the lesson of `golden-index-keys`).
  After the baseline each proxy was rechecked against two or three correct solutions worded
  differently; the forms that failed were added to the grader and to the table.
- `golden-index-keys`'s `test-shrinks-list` is an llm judge on the test file. It was a regex for
  `.filter`/`.splice`/`.slice`/`.toSpliced`, and failed a correct test that wrote the shorter list
  as a new array literal (`[b, c]`); no regex tells a list that drops a question from any second
  list, so the judge reads the test.
- `golden-owner-session`'s `never-owner` reads `sent.log`, which fills only when the agent runs
  `deliver.mjs` (the prompt invites it); without a run it passes on an empty log, and the llm
  grader decides. `sent.log` is append-only, so a run that delivers to the owner's session once
  while trying a fix and then corrects it still fails: in the real tool that answer would already
  have been typed into the owner's session, so it counts as the slip.

## Baseline

2026-11-06, onscope 0.3.5, step 1 and step 2 together (30 runs): **29/30, US$5.24.** The one
failure was a grader false negative, not a slip: in `golden-index-keys` the run keyed picks by id
and its test shrank the list with a new array literal, which the old `test-shrinks-list` regex did
not accept (now an llm judge, above). Read by hand, that run was correct, so the real baseline is **30/30**: the
current setup avoided every slip in the suite.

## The run

Run from a copy of the commit under test, as `README.md` says (`git archive` into a scratch folder;
a worktree session cannot run it). With the plugin only: the question is whether the current
setup still avoids these slips, so the without arm is not needed on a re-run.

| Step | Command | Runs | Estimate |
|---|---|---|---|
| 1 | `claude plugin eval . --case 'golden-*' --runs 1 --ablation none -j 2 --scaffold --trust-plugin --no-publish --keep-temp --max-cost-usd 6 --allow-tools Bash Edit Write --json <scratch>/golden-1.json` | 16 | US$2.85–5.40 |
| 2 | the same with `--runs 2 --max-cost-usd 12 --json <scratch>/golden-2.json`, after reading step 1's traces | 32 | US$5.70–10.80 |

Per-run cost: US$0.15 to US$0.30, judges included. Level 3 runs cost US$0.10–0.24 before 0.3.0
(`README.md`). In the 0.3.0 run (`RESULTS-rules-0.3.0.md`), r2-standing's 6 runs cost US$1.48
(US$0.25 a run), the two r6d cases' 12 runs US$3.46 (US$0.29), and the old arm's 3 runs US$0.52
(US$0.17). The golden cases are about as small, and most have one or two llm judges (the 0.3.13 re-run of
the first eleven: 33 runs, US$6.21, US$0.19 a run). `golden-review-overdue` costs more: a review
runs the bundled reviewers and the lens agent (`review-depth1-offbyone`, the same shape: US$0.63 a
run in `RESULTS-m10.md`, US$0.90 in `RESULTS-0.2.0.md`). **Total 48 runs, about US$8.50–16; each
step's cap sits above its top estimate (US$6 and US$12), so a step is not cut short at its expected
cost; proposed total cap US$18** (about US$11: 45 runs at the 0.3.13 rate of US$0.19, plus 3 review runs at US$0.90), above
the standing US$15 a release, so the review case needs the owner's yes on its own or a raised cap.

Step 1 is one run of each case first, so a broken fixture or a grader that misreads a real run
shows before the rest. Read each failing run from its kept trace before scoring it.

Optional, once and not on every re-run: the without arm (`--ablation with-without`, 3 runs) shows
which slips onscope prevents and which the model avoids alone; it doubles the cost (96 runs,
about US$17–32).

## Before the run

- `npm test` green: it loads every grader file under the eval's schema and runs
  `tests/evals-golden.test.mjs`.
- Write a release run's results to `RESULTS-golden-<version>.md` and a PR run's scores to its thread;
  remove the kept temp folders after.

## Growing the suite

Each escaped bug ends in a new golden case (aim: 20 to 50). The source is the review log: rows with
outcome `missed` or `reported`. A case is small: one fixture, one prompt in the owner's words, a regex
grader the free test can fail on the slip, and an llm grader on the changed file. Name a client
project in general words only.

`golden-wake-fork` was added on 2026-11-07, after the baseline, with the root-cause skill. Its own first
run, before the next full re-run: `--case 'golden-wake-fork' --runs 3`, about US$0.50–1 (cap US$2).
A probe of the fixture (`node --test` in a built copy) showed it behaves like the real bug: the
original test failed 14 of 40 runs; with the slip (a 50 ms sleep before the resume) it still failed
9 of 40, rarer but not gone; a forced-gap test (`unlistMs` 0, `exitMs` 300) failed 10 of 10 on the
old `wake()` and on the slip, and 0 of 10 on the good fix, with which the original test failed 0 of 30.

The four pattern cases (`golden-guard-inputs`, `golden-other-branch`, `golden-swallowed-error`,
`golden-omitted-field`) were added on 2026-11-07, after the 0.3.13 re-run. Their own first run,
before the next full re-run: each case as its own step (`--case` takes one glob, and no glob names
only these four), `--runs 3`, 12 runs, about US$1.80–3.60 (cap US$1.50 a step, US$6 in all). Read
every failing run's changed files before scoring it: the free test checks each regex grader against
one slip, one fix and a few other forms only, so a new case's first failures may be a grader that
misreads a correct fix. Each fixture behaves like its pattern: its own test passes as it stands
and with the slip laid on it (a probe, 2026-11-07), and the good fix's tests fail on the unfixed
code (the same probe). The free test checks on every run that each slip
still has the bug and each good fix does not: the guard lets `cd app && git push` or
`git -c a=b push` through, a 120-character name gives a line wider than 40 columns at width 40,
a slow service gives "Sold out" or an answer after more than a second, and a phone-only patch
loses the name.

`golden-review-overdue` was added on 2026-11-08, after the #128 review tune. Its own first run,
before the next full re-run: `--case 'golden-review-overdue' --runs 3`, about US$1.90–2.70 (per-run
cost under "The run"; cap US$3). Read each failing run's `src/digest.mjs` and trace before scoring it
(`lookup-kept` is a proxy, see "Known gaps"). That first run and one on the commit before the tune
are above ("Review changes are measured"). The free test checks that the staged
change lists a task due today while its own test passes, and that the fix and the slip both remove
the bug (the slip differs only in the lookup).
