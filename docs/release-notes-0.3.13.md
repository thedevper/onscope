# onscope 0.3.13 release notes

**Skills tightened after a review of all ten.** The master skill and the worker brief are about a quarter
shorter, and workers now decide in-scope choices themselves. The review skill runs bundled reviewers only on
the tree they can see and tunes itself on a real trigger. Root-cause race tests force a gap no fixed sleep can
hide. Eight smaller skills lost claims that no longer matched their scripts.
**The worker brief template changed** (#91), so **running workers need a rebrief**: after updating, ask the
master to rebrief all workers (it runs `worker.mjs --rebrief all`). Restart the master once after updating so
its pane runs 0.3.13.

PRs in this release: #90, #91, #92, #93.

## What you will notice
- **Workers decide by default (#91).** A worker makes every in-scope choice itself and records it as a
  "decided myself" line you can undo. It asks only for a rule 2 gate (money, a push, production, a permanent
  delete, sending outward) or a change of destination, cost or spec.
- **The master skill is shorter (#91).** 21,449 → 14,599 characters (−32%). Text that repeated
  `rules/master.md`, dated incident notes and two lines describing mechanisms that do not exist are gone. The
  master's done step is one review on the PR target, tests on the PR head in a clean copy, and real samples for
  every assumption about outside data. A repo with no tests gets the tester started; the master asks only when a
  paid tool or service is needed. Thai triggers were added to the description.
- **Review on a target not checked out here (#92).** For a PR, branch or commit, `code-review` gets the target;
  `simplify` (it edits this tree) and `security-review` (it reads the current branch) are skipped, the manual pass
  runs on the target's diff, and the Reviewers line says `skipped: not in this tree`. A change in this tree
  keeps the old flow.
- **Review self-tune has a real trigger (#92).** After a review that logs a finding, the skill checks the log
  since the last tune; it tunes at 30+ reviews or when the last tune is more than 30 days old. It measures with
  `/skill-doctor` and `claude plugin details` first; `claude plugin eval` runs only with a yes. A tune never
  edits the installed copy: in the source repo it ships as a normal change, anywhere else it becomes one card.
- **Root-cause race tests (#90).** The forced gap must be far wider than any fixed sleep, timeout or retry the
  code might use, and the new test must fail on a sleep-only variant of the fix as well as on the old code.
- **Smaller skills (#93).** map, root-cause, safety, setup, research, recommend, git and persona: setup and
  safety no longer describe behavior their scripts lack, text repeating rules 6b and 13 is gone, an
  owner-specific sentence was removed, Thai triggers were added, the git skill's branch regex no longer lets
  dots into words, and persona asks its questions in one set instead of one per category.

## Worker brief
- **Changed** (`skills/master/brief.md`, #91): workers decide by default, and the brief carries the git rules
  (branch regex, commit types, PR title and body) in four lines, since workers do not invoke the git skill.
  10,297 → 9,374 characters. **Rebrief running workers** (see above).

## Under the hood
- New `tests/git-branch-name.test.mjs` (#93): fails on the old branch regex (`fix/a.b`, `release/v1.2.0`) and
  passes on the new one, which accepts the same set of real branch names as the old one.
- Three out-of-scope findings from the #93 review are parked as cards.

## Evals
- No paid eval ran for 0.3.13. The golden-wake-fork case is to be rerun against the new root-cause race text
  (#90); its free checks pass in `npm test`.

## Known gaps, parked
- **Budget B7 still warns,** unchanged from 0.3.12: no script or mods TSX file changed. It is warn only; no
  limit was raised (script lines 4,973 of 5,000; mods TSX 3,686 of 2,600). B2 stays under its limit with no
  rule wording changed: 5,993 of 6,000 characters.
- The plugin split (step 2 of the core and master note) stays parked.
