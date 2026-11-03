---
name: git
description: "The owner's git standard for every repo - GitHub flow on main, <type>/<short-kebab> branches, Conventional Commits, one short-lived branch and PR per task. Use before branching, committing, opening a PR or releasing, and for ตั้งชื่อ branch or มาตรฐาน git."
---

# onscope git standard

The owner's standard (2026-11-02), for every repo and for the team to come. Research behind it: GitHub flow and trunk-based fit continuously deployed apps (Driessen's own 2020 note; Atlassian calls git flow legacy; DORA ties three or fewer active branches merged daily to higher delivery performance).

## Flow: GitHub flow
- `main` is the one long-lived branch and is always deployable. No `develop`.
- One task = one branch = one PR. Branch from the latest `main`, merge back into `main` by PR, delete the branch after the merge. Aim for a branch that lives a day or two. Keep the diff small enough to review in one sitting.
- Staging is a preview deployment of the branch or PR (Vercel preview, a Cloud Build PR trigger), not a branch.
- Versioned releases are tags on `main` (`v1.2.3`). A `release/<version>` branch is cut from `main` only when a release needs stabilising or an old version needs a fix; fix on `main` first, then cherry-pick.
- A repo that still has `develop` is being moved off it: branch from and PR into `develop` there until the owner's migration lands, and say so in the PR.

## Branch names: `<type>/<short-kebab>`
| type | for |
|---|---|
| `feat/` | a new feature or capability |
| `fix/` | a bug fix |
| `hotfix/` | an urgent fix to production, branched from `main` |
| `release/` | release preparation, `release/1.2.0` |
| `chore/` | everything else: docs, refactor, CI, deps, tooling |

- Lowercase letters, digits and hyphens; dots only in a version. No `_`, spaces, uppercase, or doubled, leading or trailing `-`/`.`.
- A ticket id goes first when there is one: `feat/inv-60-pnpm-pin`.
- Short and about the work: `fix/login-redirect-loop`, not `fix/bug` or `feat/alice-stuff`.
- Name by the kind of work, never by who or what made it (no `onscope/`, `claude/`, `alice/`). The PR says which agent or person did it.
- `feature/` and `bugfix/` are the spec's long forms; use `feat/` and `fix/`. Never `features/`, `feature-`, `enhance/`, `improve/`.

## Commits and PRs
- Conventional Commits, and the commit type matches the branch type: `feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:`, `ci:` (a `chore/` branch may hold `docs:`, `refactor:` and the like). `!` or a `BREAKING CHANGE:` footer for a breaking change.
- A non-trivial commit says why, and how it was checked.
- PR title = the main commit subject. The PR body says what changed, why, and how it was tested.
- Squash-merge by default, so `main` reads one commit per PR.

## Check a name
`^(main|(feat|fix|hotfix|release|chore)/[a-z0-9]+([.-][a-z0-9]+)*)$`

A name that fails is renamed before the push (`git branch -m <new>`); a pushed one is left as it is and the next branch follows the standard.
