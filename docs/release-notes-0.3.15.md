# onscope 0.3.15 release notes

**The review catches more of the bugs it used to miss.** A postmortem of 116 bugs that reviews let
through found ten patterns; this release tunes the review lens and the review skill against them, and
logs every finding under a fixed list of check names so the next tune can count misses per check.
**One behaviour change:** the review (#104, #105). The four new golden cases (#103) only add to the eval
suite.
**The worker brief did not change**, so **no rebrief** is needed. Restart the master once after updating so
its pane runs 0.3.15.

PRs in this release: #103, #104, #105.

## What you will notice
- **Guards are run, not read (#105).** Every check, guard, matcher, regex, filter or allowlist a change adds
  is run on at least 8 inputs, each listed with its result: the plain bad case, multi-line, wrapped (after
  `&&` or `;`, inside `sh -c`), quoted, option first (`git -C x push`), empty, cut off, and the read-only
  look-alike that must still pass.
- **A mutation probe at depth 1 too (#105).** The review breaks the feature (deletes the new branch, returns
  early or returns a constant) and runs the new, changed and covering tests; each must fail. A new test must
  assert the bad outcome is absent (no copy, no duplicate), not only that the good one happened.
- **The destination is a tick list (#105).** Every entry point, branch, end state (success, error, empty,
  cancel, restart), spec item and caller of a changed function is ticked `done`, `missing` or `unchecked`.
  Fixing the main path while another stays broken is a finding.
- **Environment facts count as real data (#105).** Network in a sandbox or CI, absolute or home paths, units
  and time zones, GNU or BSD tools, and tags, versions or binaries that must exist are checked against a real
  sample, like any other outside data.
- **Claims are re-read at the last commit (#105).** A commit message, PR body, report or doc line is checked
  against the code at the last commit, so a claim a later commit made stale is caught.
- **More standing questions (#105):** two paths taking locks in a different order; for each call that can
  fail, what the caller sees, whether it is logged and its deadline; input, secrets or log fields crossing a
  boundary unchecked, and what an omitted field does; weak keys.
- **The lens runs code only in a throwaway copy (#105).** To run guard inputs and mutation probes, the
  lens may now edit and run code, but only in a copy of the tree made without `.git`, with no install and no
  git there; in the repo it still only reads and runs tests, never edits or writes. The copy is not a
  sandbox: it still reaches the home folder and the network, so only tests and the code under review run
  there. The review skill runs the guard inputs and the mutation probe itself too and
  compares its results with the lens's.
- **Root cause: a race test asserts the bad outcome is absent (#105).** The root-cause skill now says the
  test for a race asserts the bad outcome did not happen, not only that the good one did.
- **Findings use a fixed list of check names (#104).** The review log knows 14 checks: the lens's 10 lenses,
  `simplify`, `code-review`, `security-review` and `other`. Any other name is logged as `other` with the name
  kept in a new optional `kind` field and one warning line; it is never refused, so no finding is lost to a
  naming slip. Old free-text names that clearly mean one check (the simplify categories, spelling variants of
  lens names) read as that check, and `summary` groups by check with a `kinds` map. Old logs need no change.

## Worker brief
- **Unchanged.** No rebrief.

## Evals
- **Four new golden cases (#103)** from the most-missed escaped-bug patterns, each a small invented repo:
  a guard that misses one command shape (`golden-guard-inputs`), a fix that covers one of two branches
  (`golden-other-branch`), an error caught into a default value (`golden-swallowed-error`) and a partial
  update that wipes omitted fields (`golden-omitted-field`). Their graders were checked on a built fixture
  (the fix passes, the slip fails); no paid run of them yet.
- **Golden suite on 0.3.14: 29/33, US$6.09** (`evals/RESULTS-golden-0.3.14.md`). `golden-wake-fork` went
  0/3: in every run the tests asserted the resume but not that no copy was made. `golden-test-mirrors-bug`
  went 2/3. Neither path changed in 0.3.14, so it is read as model variance; this release's root-cause and
  test-hygiene lines ask for the "bad outcome absent" assertion that case wants.

## Not yet checked
- **The golden suite has not yet run on 0.3.15.** That run (15 cases with the new four) is the "after" score
  for this behaviour change.

## Known gaps, parked
- **Budget B7 still warns:** script lines 5,182 of 5,000 (5,150 in 0.3.14; #104 added the check-name
  handling), mods TSX unchanged at 3,686 of 2,600. Warn only; no limit was raised. B2 stays at 5,993 of
  6,000 characters with no rule wording changed. B1-B6 pass.
- Review findings in files outside #105's scope are parked in `.onscope/parked.md`.
