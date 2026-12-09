# onscope 0.4.29 release notes

**The master and review skills are about a quarter shorter, the worker numbers are logged at every report, and design
and QA reviews ask about generic model-made UI.** 4 commits since v0.4.28: three merged PRs and one spike note.
`product` and `qa` change version too.

**What changes for you**
- **Shorter master and review skills (#1060; closes #1047, #1058).** `skills/master/SKILL.md` and
  `skills/review/SKILL.md` lost about 25% of their text. Steps that run rarely moved into reference files the skill
  reads when it needs them: `skills/master/references/{done,grants,open-and-restart,start-workers}.md` and
  `skills/review/references/master-review.md`. `rules/master.md` rule 5 now says a silent event ends the turn with no
  reply text, never a placeholder.
- **Worker numbers are logged (#1057; closes #1048).** `worker.mjs` appends one line to
  `<data>/worker-numbers.jsonl` for each report that `--inbox master` reads and for each `--fresh` restart, so a
  worker's context size can be compared across a run. The line format is in `docs/formats.md`;
  `tests/worker-numbers.test.mjs` pins it.
- **Generic model-made UI gets review questions (#1061; closes #1049).** `product` 0.2.1 adds questions to its design
  critique reference, and `qa` 0.5.1 adds the same to its web heuristics, so a layout that looks like a model's
  default is called out instead of passed.
- **A spike note** compares Claude Code 2.1.337-339's native features with onscope's steps
  (`spikes/claude-code-2.1.337-339.md`, #1050). It changes no behaviour; #1056 follows from it and stays open.

## Upgrade
Update onscope; nothing else has to change. Running workers need no `--rebrief`: `skills/master/brief.md` did not
change. Restart the master once after updating so it reads the shorter skills and the new rule 5 text.

`rules/rules.md` changes only its version header.

Plugin versions: onscope 0.4.29, `product` 0.2.1, `qa` 0.5.1. `dev` 0.2.0, media, dev-ops, invest, gemini-review and
orca-bridge keep their versions.

## Changes

### Master
- **Skill trim (#1060).** See above.
- **Worker numbers log (#1057).** See above.

### Product and QA
- **Generic UI review questions (#1061).** See above.

### Spikes
- **Claude Code 2.1.337-339 (#1050).** See above.

## Known issues
- `evals/master-quiet-batch` has still not been run, so how well the master follows the quiet-chat rule is unmeasured.
- #1056 (from the 2.1.337-339 spike) is open.

## Release checks
- No hook or guard file changed since v0.4.28 (`git diff --name-only v0.4.28 origin/main -- hooks scripts` prints
  nothing), so no guard replay was run.
- Tests on the release tree: see the PR (done-check `npm test` on the PR head).
- Golden: full run on 20357c6 (claude 2.1.340, Opus 5.5, Sonnet 5.5 judge) against v0.4.28: 15/16 cases equal; golden-other-branch rose 0 -> 1; golden-owner-session stayed 0/1 as in v0.4.28 (its judge votes split, a known flaky case). No gate case dropped. Cost US$4.84.
