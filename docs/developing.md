# Developing onscope

Rules for whoever changes onscope itself. They are not loaded in a user's session (they moved out of `rules/rules.md`, which every session reads).

## The rules

7. **Every mechanism earns its keep.** Delete a check, hook, test or rule the log shows blocks wrongly more than it catches, or never catches; tune once first if there is a sign it could work. Measure with `/skill-doctor`, `claude plugin details` and `claude plugin eval` first; a tuned rule is judged on later cases, and the old text is kept to restore.
8. **Native first.** Check what Claude Code already does before building.
9. **Skill before code.** Code only for a hard safety line or a mechanical step.
10. **New gates need a real incident.** Tests never pin other tests.
12. **Release is light.** Tag and push; no audit ledgers.
13. **Credit what we borrow.** Check the license, keep their LICENSE, record source, author and license in `CREDITS.md`, link adapted ideas. No license: ideas only, our own words, still credit.

## Tests on CI

- CI runs the suite in parts, one job each (`part 1/6` and on), and the check `test` passes only when every part did (#1323). `npm test` runs all of it at once; `npm test -- --part=2/6` runs one part, and `--list` beside it prints the part's files.
- A new test folder goes in the `SUITE` list of `tests/lib/isolated.mjs`, which both read; until then `tests/ci-parts.test.mjs` fails.
- A run lasts as long as its slowest part. When that is the largest test file, which has a part to itself, more parts do not help: split the file.

## Rule caps and review dates

- Every rule in `rules/`: no incident on record, review 2027-03-19, unless its line names its own incident (#N) or review date. The date stands here, not in the rules files, which every session is sent; `scripts/budget-check.mjs` reads it from this line. A rule that has an incident ends with `(#<issue>, review YYYY-MM-DD)`.
- `scripts/budget-check.mjs` warns when a file is over its cap (`rules/rules.md` 5,500 chars, `rules/master.md` 6,000, `agents/review-lens.md` 15,000, `skills/review/SKILL.md` 12,000, `skills/master/SKILL.md` 15,000 with its frontmatter) and when a rule's review date has passed. Over the caps of `rules/rules.md`, `rules/master.md` and the two skills `npm test` fails too (`tests/budget-check.test.mjs`).
- Every `SKILL.md` stays under 19,000 characters with its paths filled in (`tests/skill-size.test.mjs`): Claude Code keeps only a skill's first 20,000 after a compaction (#1275). Move detail to the skill's `references/`, and never put an essential section last.
- Over a cap, a new rule removes or shortens an older one in the same PR. Raising a cap needs the owner's yes and its own review date.
- On a review date, a rule is kept (new date), tuned or deleted by rule 7. A rule about approvals, push, merge, deploy, delete or secrets is never removed by the sunset alone.
