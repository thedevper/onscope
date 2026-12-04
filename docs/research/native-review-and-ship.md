# Native /ship, Code Review and PR Steward compared with onscope's review, git and master skills

Issue #774. Rule 8 (native first): what Claude Code's own review and ship tools do, where they overlap with onscope, and
what onscope should keep, slim or hand to the native tool.

Sources, all read on 2026-12-02 with Claude Code 2.1.334 installed:

- [ship] https://code.claude.com/docs/en/ship-command (`/ship` and `/steward`)
- [claude-ship] https://code.claude.com/docs/en/claude-ship (the Claude Ship bundle)
- [code-review] https://code.claude.com/docs/en/code-review (cloud Code Review)
- [pr-steward] https://code.claude.com/docs/en/pr-steward (cloud PR Steward)
- [local-review] https://code.claude.com/docs/en/code-review-local (`/code-review`)
- [ultrareview] https://code.claude.com/docs/en/ultrareview
- [changelog] https://code.claude.com/docs/en/changelog
- [session] The skill list a Claude Code 2.1.334 session shows the model (measured in a worker session, 2026-12-02).

Docs change often: recheck these claims after 2027-01-02, or sooner when the changelog names one of these tools.

## What each native piece does

| Piece | Where it runs | Plan | What it does | Merges? |
|---|---|---|---|---|
| `/ship` | your local session | any; counts against your usage [ship] | commits, pushes, opens the PR as you, runs `/code-review`, then watches the PR [ship] | no: "Merge the pull request yourself." [ship] |
| `/steward` | your local session | any [ship] | the watch part of `/ship` only, on an open PR: fixes failing checks, merges the base branch in on a conflict, answers review comments, for up to 7 days [ship] | no [ship] |
| `/code-review` | a background subagent in your session | any [local-review] | reviews a branch, PR, path or range; `--fix` applies findings, `--comment` posts them [local-review] | no |
| `/code-review ultra` | cloud sandbox | Pro, Max, Ultra (3 free runs, then usage credits) [ultrareview] | a deep multi-agent review, 5 to 15 minutes [ultrareview] | no |
| Code Review | cloud, on GitHub PR activity | Team or Enterprise, usage credits [code-review] | posts inline comments, a summary and a neutral check run; never approves or blocks [code-review] | no |
| PR Steward | cloud, as the Claude GitHub App | Team or Enterprise, public beta [pr-steward] | on each PR (not drafts, forks or bot PRs): pushes fixes for failing checks in touched code, merges the base in, makes small fixes asked in comments, works on Important review findings [pr-steward] | no: "designed not to approve or merge pull requests" [pr-steward] |

Limits that matter for onscope:

- `/ship` and `/steward` start no watch in a background session, in bypassPermissions mode, or on native Windows; the
  session must stay open and the computer awake [ship]. Every onscope worker is a background session.
- In the session's skill list, `/ship` and `/steward` say "Never call it yourself: only a line that the user types
  starts it" [session]. Claude cannot start them for the owner or for a worker; `/code-review` it can start, unless
  `skillOverrides` sets it to `user-invocable-only` [local-review].
- Where PR Steward already works on a PR, `/steward` starts no watch [pr-steward].
- Code Review, PR Steward and Approvals are off under Zero Data Retention, HIPAA configuration and customer-managed
  keys [claude-ship].
- `/code-review` follows the root `REVIEW.md` from 2.1.333 and folder `REVIEW.md` files from 2.1.334 [changelog]; the
  `/code-review` page still says it "doesn't read `REVIEW.md`" [local-review]. The changelog is newer; treat the page as
  out of date on this point.

## What onscope does today

- **review skill** (`skills/review/SKILL.md`): picks a depth from the diff (0, 1, 2), then runs the native
  `/simplify`, `/code-review` (`medium` or `high`) and `/security-review` through the Skill tool, plus onscope's own
  review lens (destination fit, test hygiene, least code, guard inputs, truthful report), Gemini when installed, and a
  second reviewer in the master's review of a worker's PR. It fixes real findings in our own change, only reports on
  someone else's, logs every outcome and tunes itself from the log.
- **git skill** (`skills/git/SKILL.md`): the naming and commit standard: GitHub flow, `<type>/<short-kebab>` branches
  with a check regex, Conventional Commits matching the branch type, PR body with evidence and door, `Closes #N` rules,
  squash merge, a worker's push as its own call.
- **master skill**: hands work to background workers; the broker's PR watch
  (`skills/master/scripts/lib/pr-watch.mjs`) reads each worker's PR every few minutes with one GraphQL call (no model
  runs while quiet) and wakes the worker on red CI, a conflict, a stale base or a new review comment, with a cap of 3
  pushes per issue; the master reviews, sends the go line, and the worker merges by the repo's merge rule (onscope
  itself: local squash and fast-forward, never GitHub's merge).

## Overlaps

| onscope piece | Native piece that overlaps | How much |
|---|---|---|
| review skill, bug finding | `/code-review`, `/simplify`, `/security-review` | none duplicated: the review skill already runs them |
| review skill, depth, lens, log, self-tune, second reviewer | none | onscope only: native review has no destination check, no outcome log, no rules of ours |
| review skill vs cloud Code Review | Code Review on Team or Enterprise | partial: both review the PR; Code Review comments arrive after the push, the review skill runs before it; the PR watch reads them only from a bot named in `prBots` |
| git skill, standard | `/ship` writes the commit message from the conversation [ship] | small: `/ship` has no branch naming, commit type or PR body standard |
| git skill, commit, push, open PR | `/ship` step 1 | the same steps, but `/ship` only starts when the user types it [session] |
| master PR watch | `/steward`, PR Steward | the same job (CI, conflicts, comments, a cap); `/steward` cannot run in a background worker [ship]; PR Steward needs Team or Enterprise and pushes as the Claude GitHub App [pr-steward] |
| master go line and merge | none | onscope only: no native piece merges [ship] [pr-steward] |

## Recommendation per onscope piece

1. **review skill: keep.** It already hands bug finding to the native reviewers, which is the native-first part. What
   it adds (depth from the diff, the lens's onscope rules, the outcome log and self-tune, the second reviewer) has no
   native counterpart. One slim to consider, carded rather than done here: onscope's per-repo review notes could move
   into a repo's `REVIEW.md`, which native `/code-review` now reads [changelog], instead of lens prose.
2. **git skill: keep, add one line.** The standard has no native counterpart, and `/ship` cannot be started by Claude
   [session], so "ship it" in a session means the git skill plus the review skill. The line to add: when the owner
   types `/ship` themselves, the git skill's branch name and commit type still apply (rename a bad branch before it
   runs, since `/ship` pushes the current branch [ship]). That answers the repro in #774: nothing has to pick between
   them, because only the owner can start `/ship`.
3. **master PR watch: keep, and delegate where PR Steward is on.** `/steward` cannot watch a background worker's PR
   [ship], so for workers the broker's watch has no native stand-in on any plan. On a Team or Enterprise repo where PR
   Steward is on, both would push to the same PR. The watch should step back on a PR that carries PR Steward's
   `claude-pr-steward-watching` label [pr-steward] and leave CI and comment care to it; the master still reviews and
   gives the go. Follow-up card, not in this PR.
4. **master go line and local merge: keep.** No native piece merges [ship] [pr-steward], and onscope's merge rule
   (local squash with a fixed identity, a fast-forward push) is one GitHub's own merge cannot follow.
5. **Cloud Code Review: use as one more reviewer where it is on.** Its comments come from Claude's GitHub bot, which has
   no write-access association, so the PR watch passes them to the worker only when the bot's login is in
   `broker.json` `prBots` (`counts` in `skills/master/scripts/lib/pr-watch.mjs`). Where Code Review is on, add it
   there; on a plan without it (individual plans, ZDR), nothing changes. No code change now.

Nothing in onscope is dropped by this comparison. The two follow-ups (PR Steward label in the PR watch, `REVIEW.md` for
repo review notes) are cards for the owner to pick up.
