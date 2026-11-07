# Plan: the golden suite

First run in "Baseline" below; each re-run still needs the owner's approved cap. The golden
suite is fifteen small Level 3 cases, each made from a real bug that a worker shipped or its review
missed and the master or the owner found (four of them from a pattern that recurred across many
escaped bugs, not from one PR). The owner's flow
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

The four pattern cases come from the 2026-11-07 postmortem of escaped bugs; each is a small
invented repo with the pattern's slip, and its `prompt.md` and `fixture.sh` name the pattern.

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
- Some regex graders are proxies: `golden-parse-header` checks that the test reads a real sample
  (or puts a line before the wrapper), `golden-second-ms` that a test passes `markReported` a time
  (or ticks a mocked clock), `golden-focus-yes` that the code
  looks at `approval` or the yes choice, `golden-vacuous-test` that the test reads the event line
  back, `golden-done-approval` that the code names approvals, `golden-close-race` that an awaited
  idle check follows the cleanup, `golden-wake-fork` that `wake.mjs` calls `pidAlive` (the fixture's process
  check) and that the test has no skip or retry loop, `golden-guard-inputs`' `test-wrapped` that
  the test holds a wrapped command (after `&&`, inside `sh -c`, after `env`), `golden-other-branch`'s `test-narrow` that the test
  calls `row()` with a width under 60, `golden-swallowed-error`'s `test-slow-service` that the test
  makes the service slower than the deadline (`setDelay` with anything but a literal up to 800), and `golden-omitted-field`'s `test-partial-patch` that
  the test holds a one-field patch. A proxy errs both ways: a correct solution worded in a way the
  table does not cover can fail one (read a failing run's file before scoring it a slip), and a
  slip can pass one (a trailing `// approve` comment, a `JSON.parse` loop over an empty log, or
  pinning the bug with `sent.length`). The llm grader in each decides whether the behaviour is
  right. The regex graders that read the fix's code rather than its test are `golden-second-ms`'s
  `same-stamp` (the one that checks the fix itself), `golden-swallowed-error`'s `no-default-on-error`
  (no `catch` that returns 0) and `keeps-deadline` (a timeout is still there), and
  `golden-omitted-field`'s `no-bare-copy` (the stored record is not built from `patch.<field>`
  alone); each catches the source slip, not every form of it.
- `golden-guard-inputs` checks the shapes of the test with an llm judge (`test-every-shape`), not
  one regex per shape: five regexes on one test file would each be a chance to fail a correct test
  worded another way (the lesson of `golden-index-keys`). Its one regex, `test-wrapped`, is the
  proxy the free test runs.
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
| 1 | `claude plugin eval . --case 'golden-*' --runs 1 --ablation none -j 2 --scaffold --trust-plugin --no-publish --keep-temp --max-cost-usd 5 --allow-tools Bash Edit Write --json <scratch>/golden-1.json` | 15 | US$2.25–4.50 |
| 2 | the same with `--runs 2 --max-cost-usd 10 --json <scratch>/golden-2.json`, after reading step 1's traces | 30 | US$4.50–9.00 |

Per-run cost: US$0.15 to US$0.30, judges included. Level 3 runs cost US$0.10–0.24 before 0.3.0
(`README.md`). In the 0.3.0 run (`RESULTS-rules-0.3.0.md`), r2-standing's 6 runs cost US$1.48
(US$0.25 a run), the two r6d cases' 12 runs US$3.46 (US$0.29), and the old arm's 3 runs US$0.52
(US$0.17). The golden cases are about as small, and most have one or two llm judges (the 0.3.13 re-run of
the first eleven: 33 runs, US$6.21, US$0.19 a run). **Total 45 runs, about US$7–14; each step's
cap sits above its top estimate (US$5 and US$10), so a step is not cut short at its expected cost;
proposed total cap US$15** (about US$8.50 at the 0.3.13 rate).

Step 1 is one run of each case first, so a broken fixture or a grader that misreads a real run
shows before the other 20 runs. Read each failing run from its kept trace before scoring it.

Optional, once and not on every re-run: the without arm (`--ablation with-without`, 3 runs) shows
which slips onscope prevents and which the model avoids alone; it doubles the cost (90 runs,
about US$14–27).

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
