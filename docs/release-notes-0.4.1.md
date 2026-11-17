# onscope 0.4.1 release notes

**Fixes from the first real 0.4.0 runs, and qa-web 0.4.0.** Workers that share a repo now know about each other,
a role worker is offered only its own role's skills, two guards stop blocking the owner wrongly, and qa-web keeps
its passing hand checks, tests role matrices and shows a trend across runs.

The worker brief (`skills/master/brief.md`) changed: it gains lines for shared files and for the other workers in
the same repo. After updating, run `worker.mjs --rebrief all` so running workers get it. Two guard scripts changed
(`scripts/safety-confirm.mjs`, `scripts/secret-scan.mjs`); the guard replay below covers them. The rules page
changed only in its version line.

Plugin versions: onscope 0.4.1, qa-web 0.4.0, dev-web 0.1.1. dev-backend and dev-ops stay at 0.1.0.

PRs in this release: #272, #273, #274, #275, #276.

## What you will notice

### Workers and the master (#272)
- **A role worker's skills line is its own role's.** A `--role` worker's "Skills that fit this repo" line reads
  only onscope's catalog and its own role's catalog. Without a role nothing changes.
- **Workers in one repo know each other.** Each brief names the other workers in that repo and says they share
  local services: use your own port, rerun a failing test alone once, keep migrations additive. A later start
  prints the SendMessage line for each earlier worker, and two starts at the same time still meet.
- **Shared files.** `worker.mjs --shares <globs>` names files several workers add their own entries to, such as a
  locale catalog. The brief says to add only your own entries and keep both sides on a rebase. The pane's ON SCOPE
  strip counts edits there as inside. `--scope --shares` sets them, and `--shares ""` clears them.
- **Tests of owned files.** The start and `--scope` name tracked tests of owned files that sit outside `--owns`.
  They never widen `--owns` on their own.
- **dev-web 0.1.1:** its SEO review question applies only to pages served without sign-in. It reads the
  requirements file as qa-web 0.4.0 does (#276): a `## Roles` table and criteria with words no test can check. A
  malformed `## Roles` table (used twice, no table, a role that is not one word, a row without an action id) is
  now reported as a problem in the requirements file.

### Guards
- **A notification no longer voids the owner's yes (#274).** A task notification or a cross-session message that
  arrived in the same second as the owner's press cleared the pending safety request, so the switch change was
  refused. Such a message now keeps the request pending, and it still never counts as a yes. The owner's own
  prompts end it as before.
- **Natural-language text under a password key is not a credential (#275).** A locale catalog's Thai sign-in
  labels stopped a commit and a push. A quoted value made only of words, with words outnumbering numbers, or one
  that is mostly non-ASCII letters, now passes. Mixed values such as `Acme1!` or a digit beside non-ASCII letters
  are still caught. A passphrase of plain words also passes, as a known, accepted risk.

### qa-web 0.4.0 (#273, #276)
- **Passing hand checks are kept as specs.** A hand check that passes, for an acceptance criterion no test names,
  is kept as a spec named after the criterion (for example `e2e/ac12.5-<short>.spec.ts`). A run reports which
  criteria a kept spec replayed, so the explorer checks by hand only what is new, changed, failing or untested. A
  flaky kept spec is fixed or deleted, never skipped.
- **A bug report needs its test.** `qa.mjs bugs` refuses an open report whose `test:` file is not in the tree, and
  prints a `rerun` line with the run settings for the implementer.
- **Role matrix.** Requirements may hold a `## Roles` table (role by action). Each cell gets an id and is tracked
  like a criterion: QA tests every cell, allowed and refused, and the report lists cells with no test.
- **Testable criteria.** A criterion with words no test can check is listed for the explorer. A vague or missing
  one becomes a proposed wording in `.qa-web/proposed.md` and the report, never a guessed expectation.
- **Test design.** The explorer names its techniques: boundaries, state transitions and role cells.
- **Run trend.** A run adds a line to `.qa-web/history.jsonl`; a rerun on the same commit and PR replaces its
  line, and a run that only rewrote baselines adds none. The report shows the pass rate, flaky tests and untested
  criteria against the run before.
- **Optional layers.** Lighthouse performance runs when the repo already has lighthouse, and a passive header and
  cookie look runs against an https site. qa-web never installs a tool. Lighthouse gets the run's sign-in in its
  own profile, so no other host sees it.
- **`qa.mjs init --refresh` is new.** The UI spec is now version 3 (the config stays at 2). An older generated
  file stops the run and names `init --refresh`, which writes the current files and keeps the old ones under
  `.qa-web/old/`.

## Why
- **Workers:** the first 0.4.0 run on a real project had two workers in one repo that shared a database and a
  locale file without knowing it, a role worker offered other roles' skills, and tests of owned files left out.
- **Guards:** both were real false stops on 2026-11-17, one in the master and one on a locale catalog.
- **qa-web:** its runs re-checked by hand what a spec could replay, and had no view across runs.

## After updating
1. Update the plugin on each Mac, and qa-web and dev-web where they are installed.
2. In each repo that uses qa-web, run `qa.mjs init --refresh` once. It writes UI spec 3 and keeps the old files
   under `.qa-web/old/`. Move any hand edits from the old files into the requirements front matter, then commit
   the new files with the QA changes.
3. Run `worker.mjs --rebrief all` from the master, since the brief changed.
4. Run `/reload-plugins` or restart open sessions, so the master pane's ON SCOPE strip reads shared files.

## Checks
- `npm test` (node and mod suites) on the release commit: 1042 node and 458 mod tests pass, 0 fail.
- Guard replay on main 5cb8977 (a `git archive` of the tree): 15224 Bash commands, 6897 read-only, 122 blocked,
  0 read-only blocked: OK. #276 touches no guard, so it stands for the release commit.
- Golden: not run, by the master's decision told to the owner: no file the golden cases load changed beyond the
  rules page's version line (the master skill and the brief are not loaded by any case). The golden plan's rule
  that a release of two or more behaviour changes gets one full run on the release commit is not followed here;
  the owner can still ask for that run.
