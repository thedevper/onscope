---
name: git
description: "The owner's git standard - GitHub flow, <type>/<short-kebab> branches, Conventional Commits, one PR per task. Use before branching, committing, a PR or a release; ตั้งชื่อ branch, มาตรฐาน git."
---

# onscope git standard

One standard for every repo and every teammate. Why: GitHub flow and trunk-based fit continuously deployed apps (Driessen's own 2020 note; Atlassian calls git flow legacy; DORA ties three or fewer active branches merged daily to higher delivery performance).

## Flow: GitHub flow
- `main` is the one long-lived branch and is always deployable. No `develop`.
- One task = one branch = one PR. Branch from the latest `main`, merge back into `main` by PR, delete the branch after the merge. Aim for a branch that lives a day or two. Keep the diff small enough to review in one sitting.
- Staging is a preview deployment of the branch or PR (Vercel preview, a Cloud Build PR trigger), not a branch.
- Versioned releases are tags on `main` (`v1.2.3`). A `release/<version>` branch is cut from `main` only when a release needs stabilising or an old version needs a fix; fix on `main` first, then cherry-pick.
- A repo that still has `develop` is being moved off it: branch from and PR into `develop` there until the move lands, and say so in the PR.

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
- Conventional Commits, and the commit type matches the branch type: `feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:`, `ci:` (a `chore/` branch may hold `docs:`, `refactor:` and the like; a `hotfix/` branch takes `fix:`, a `release/` branch `chore(release):`). `!` or a `BREAKING CHANGE:` footer for a breaking change.
- A non-trivial commit says why, and how it was checked.
- PR title = the main commit subject. The PR body says what changed and why, plus:
  - **Evidence:** how it was tested, before and after (an output, a test run, a screenshot).
  - **Door:** one-way (hard to undo: a migration, a release, a public format) or two-way, and the **blast radius**: what breaks, and for whom, if it is wrong.
- **Issue links:** a PR that finishes an issue says `Closes #N`. A PR that holds only part of one names it only as `part of #N`, and nowhere in its title, body or commit messages puts close, closes, closed, fix, fixes, fixed, resolve, resolves or resolved before that number, not even negated: GitHub reads the keyword right before the number and ignores the words around it, so "this PR does **not** close #12" closes #12 on merge (#416). Write what is left as "#12 stays open for …".
- Squash-merge by default, so `main` reads one commit per PR.
- In an onscope worker, push as its own Bash call: `git push origin <branch>` (or `HEAD`, `HEAD:<branch>`; `-u` or `-q`, and `2>&1 | tail -N` after it, are fine; plain git reads such as `; git log -1` may follow). Under the default push switch a push after another step (`&&`, `;`, but one `cd`), with a redirect or a command that is no plain read after it, or of a branch other than your own, goes to the owner (#625, #738, #782).

## Check a name
`^(main|(feat|fix|hotfix|release|chore)/([a-z0-9]+|v?[0-9]+(\.[0-9]+)+|(alpha|beta|rc)\.[0-9]+)(-([a-z0-9]+|v?[0-9]+(\.[0-9]+)+|(alpha|beta|rc)\.[0-9]+))*)$`

A dot sits only in a version (`release/1.2.0`, `release/v1.2.0`, `release/1.2.0-rc.1`, `chore/node-20.11`), never in a word (`fix/a.b`).

A name that fails is renamed before the push (`git branch -m <new>`); a pushed one is left as it is and the next branch follows the standard.
