# Start workers: the less common cases (master skill)

Read when changing which files a running worker owns or shares, when a worker shares a repo with local services, a thread is held by another session, the owner already has a session open for the work, or a dry run is asked.

- `--scope <name> --shares "<globs>"` adds to what a worker shares, as `--owns` adds to what it owns; `--replace` sets each list given instead and names what it replaced. On `Tests of owned files not owned` after a `--scope`, widen with `--scope <name> --owns "<globs>"` and `--rebrief <name>`, or say why not.
- The "Shared repo" brief line and each "Tell <peer>" line print only when the repo's top folder shows local services (a compose file, an `.env*` with DATABASE_URL, REDIS_URL or PORT, or a package.json `dev`, `start`, `serve` or `server` script that is not empty); a monorepo whose services sit in a subfolder is not seen, and a repo of another stack (manage.py, Go, a Makefile) shows services only through a compose file or an `.env*`.
- `--dry-run` starts nothing.
- `--harness agy` (macOS, #1240), with no `--model`, runs one docs-only task on the Antigravity CLI: `--owns` names docs alone, and the destination and the repo's files go to Google. It takes no message; its report comes to your inbox when it ends (at most 20 min). Read its diff yourself, open the PR yourself, then `--end`. `docs/harness-adapter.md` has the refusals.
- A thread another session holds: start on its own `--thread <name> --parent <thread>`; a running worker moves with `--rethread <name> --thread <thread>`.
- The repo's `.worktreeinclude` names the gitignored files (an `.env`) a new worktree gets copied from the main clone.
- A worker starts with claude.ai connectors and synced skills, user MCP servers, Chrome, artifacts and workflows off (#1278). Work that needs one: `--keep-tools "<why>"`, also with `--fresh` for a running worker.
- **A session the owner already has open** for the work: `<worker command> --adopt <session> --name … --domain … --destination '…' --type … --owns "…" --master <this master's session id>` (the `--master` value of the SKILL.md's start command, `${CLAUDE_CODE_SESSION_ID}` in the shell; a reference file gets no substitution), then send the SendMessage line it prints. It stays the owner's own; `--end` gives it back.
