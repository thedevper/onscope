# onscope 0.1.24 release notes

- **New skill `onscope:git`: the owner's git standard for every repo.**
  - GitHub flow on `main`, with no `develop`.
  - Branches are named `<type>/<short-kebab>` with types `feat`, `fix`, `hotfix`, `release`, `chore` (Conventional Branch 1.1.0, narrowed).
  - Commits follow Conventional Commits.
  - One short-lived branch and one PR per task, squash-merged.
  - The skill includes a regex to check a branch name.
- **Workers follow it.** `worker.mjs --type` sets the branch prefix (default `feat`), so a worker branch is `<type>/<name>` instead of `onscope/<name>`. The brief tells the worker to branch from the latest default branch and to follow the skill.
