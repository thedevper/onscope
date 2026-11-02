# onscope 0.1.14 release notes

- **workers are sessions in the repo's own folder** (owner's model): a start reuses an idle session already open in the folder the map binds (or `broker.json` registers), or opens a new one there in a cmux workspace named after the worker. Workers run in bypassPermissions without a sandbox, like the owner's own sessions, and commit, push their branch and open a PR themselves. A second worker in the same repo gets its own `claude --worktree`.
- **answers go straight to the worker:** pressing a question's choice in the master pane sends `ตอบ: <choice>` to that worker's session (`$.session.send`); it carries on. "อื่นๆ" still fills the prompt box.
- **removed:** the worker clones in `<repo>-workers`, the worker sandbox and network allowlist, `--fetch`, and the bg/claim start (it failed live with "Workspace not trusted").
- `--end` removes the worker's marker too, so its session is the owner's own again.

After upgrading, restart the master.
