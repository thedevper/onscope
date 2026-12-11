# Lens questions: git, folders and repos

Read by the review lens when the diff runs git, scans, copies or removes folders, reads a session's transcripts by folder, or cites another repo. Each item is logged under the lens named first.

- **real-data-assumption:** code that runs git runs, on the throwaway copy, in each state `repo-states.mjs` printed; list each result, and name a state not run `unchecked`.
- **real-data-assumption:** a session's transcript moves to the worktree's project folder when it enters a worktree: a lookup by cwd is checked after that move.
- **real-data-assumption:** a changed-files list holds deletions and renames: a branch that only deletes a file is checked too.
- **real-data-assumption:** test fixtures that run `git init` name the branch (`-b main`); `init.defaultBranch` differs in CI.
- **destination:** a guard on a flow is ticked for a local branch, a detached worktree and a remote ref.
- **destination:** a scan narrowed by the diff still covers what nobody asked to drop (stashes, other remotes' refs, forced ignored files).
- **guards:** a guard on git's writes into a worktree also covers a non-git program writing there.
- **standing-questions:** does a tracked symlink to a file outside the repo reach a reader, a validator or a build?
- **standing-questions:** removing a folder keeps or refuses what git does not track (ignored files such as `.env`, a nested worktree or repo); two paths that decide the same removal (a sweep and `--end`) keep the same cases.
- **truthful-report:** a value a doc cites from another repo (a shared CI template's wait) is read there now.
