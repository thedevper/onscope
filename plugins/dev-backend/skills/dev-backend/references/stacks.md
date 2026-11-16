# Stack steps

Read the repo's project files first (`package.json`, `go.mod`, `pyproject.toml`, `composer.json`, `Cargo.toml`) and its framework's major version: they decide which steps apply. For an API you are unsure of in the installed version, read that version's docs (context7 when connected) before writing the call. Where a named skill is installed, use it for the depth this page leaves out; this page says what must be true, the skill says how. Each practice ends with its source tag in `research.md` (dated); read that file only to check a step or when the installed major version is newer than the one researched.

## The contract: the file every client reads
Skill when installed: `api-design` (resource names, status codes, pagination, errors, versioning).
- **One contract file** is where web, mobile, desktop and game clients learn the API: OpenAPI for HTTP (3.1 or 3.2), the GraphQL schema, or the `.proto` files for gRPC. Find it where the repo keeps it; with none, write it for the endpoints you build. Change it in the same PR as the code, before the code. [R-contract-1] [R-method]
- **Additive is safe, the rest breaks:** a new optional field or a new endpoint is fine. Adding a required input, removing or renaming anything, or changing a type, format, default or status code breaks a client someone already shipped (an app in a store updates slowly). [R-api-9]
- **A breaking change gets a new version** (`/v2/…`, a new protobuf package, a new GraphQL field beside the deprecated one); the old one keeps working, marked deprecated with a date, until its callers move. [R-api-10] [R-api-11]
- **gRPC:** never reuse a field number; `reserved` the number and name of a removed field. [R-contract-4]
- **GraphQL:** limit depth, breadth, aliases and batch size before execution, and paginate list fields. [R-contract-2]

## Each endpoint, in this order
- **Parse at the boundary.** One schema per endpoint (zod or valibot, pydantic, Go struct tags with a validator, Laravel form requests) checks path, query and body: types, formats, lengths and allowed values. Size limits come before parsing. Unknown or bad input is refused with 400 or 422 and a body naming the field. [R-sec-5] [R-api-2]
- **Bind only allowed fields.** Map the parsed input onto a DTO of the fields this caller may set; never pass the request body straight into an ORM create or update. [R-sec-11] [R-sec-3]
- **Authenticate, then authorize the row.** No credentials: 401. A caller who may not act: 403, or 404 to hide that the row exists. Check the caller's right to *this* record (owner, tenant, role) on every endpoint that takes an id, in the query itself where you can (`WHERE id = $1 AND tenant_id = $2`). Deny by default. [R-api-2] [R-sec-2] [R-sec-6]
- **Return only what the caller needs.** Serialize through an explicit response shape, never the whole model. [R-sec-3]
- **One error shape** across the API, written in the contract. Problem Details (`application/problem+json`: `type`, `title`, `status`, `detail`, plus your own fields) is the standard one; keep the repo's shape if it has another. Never a stack trace, SQL text or internal id. [R-api-3]
- **Status codes by meaning:** 201 with the new resource on create, 409 for a conflict with current state, 429 with Retry-After for rate limits; gRPC uses INVALID_ARGUMENT, UNAUTHENTICATED, PERMISSION_DENIED and NOT_FOUND the same way. [R-api-2] [R-api-6] [R-contract-3]
- **Lists are bounded.** Every list has a default and a maximum page size and an opaque cursor (`next_page_token`) that is empty only at the end; a client asking for more gets the maximum, never everything. [R-api-8] [R-sec-4]
- **Retried writes are safe.** A POST that creates or charges accepts an `Idempotency-Key`: the same key returns the first response; the same key with another body is 422; a key still running is 409. Store keys at least 24 hours. [R-api-4] [R-api-5] [R-api-1]
- **Limits:** a rate limit per caller on endpoints that cost money, send messages or take a login; a timeout on every outbound call; a cap on paid third-party calls. [R-sec-4] [R-api-7]
- **Outbound URLs a user gave:** allow-list the host and build the request yourself, or block private and metadata addresses after resolving DNS; no redirects. [R-sec-12]
- **Passwords** are hashed with Argon2id (scrypt or bcrypt only where the repo already uses them); never stored or logged in clear. [R-sec-9]
- **Tests per endpoint**, named with the criterion: the happy path, one invalid input, no credentials, and another tenant's or user's row (must be 403 or 404). [R-sec-2] [R-method]

For a deeper security pass over a change (auth flows, secrets, injection), use the `security-audit` skill when installed. The ten risks it should cover are the OWASP API Security Top 10 2023. [R-sec-1]

## Database and migrations
Skills when installed: `database-migrations` (expand-contract, backfills, per-tool workflows) and `postgres-patterns` (indexes, RLS, query plans).
- **Queries are parameterized.** A table, column or sort direction from the caller goes through an allow-list map, never into the SQL string. [R-sec-7]
- **No N+1:** load a list's related rows with a join or one extra query per relation (`include`, `with`, `select_related`, `prefetch_related`, a `WHERE id = ANY($1)`), never one query per row. Every list query has a `LIMIT`. [R-db-15] [R-sec-4]
- **A slow query** gets `EXPLAIN (ANALYZE)` on realistic data before an index is added; wrap a data-changing one in `BEGIN … ROLLBACK`, since ANALYZE runs it. [R-db-6]
- **Transactions** wrap writes that must land together; under Serializable or Repeatable Read, retry the whole transaction on SQLSTATE 40001. [R-db-5]
- **Every schema change is a migration** made with the repo's tool, committed beside the code, applied from empty in tests; never an edit to a live database. [R-db-8] [R-method]
- **Every migration has a way back:** a `down` (golang-migrate, Laravel, Knex), `downgrade()` (Alembic), reversible operations (Django, Rails `change`), or a `down.sql` beside a Prisma or Drizzle migration, which make none themselves. When there can be none (a dropped column's data), say so in a comment `forward-only: <why>` on its own line; `backend.mjs migrations` checks this. [R-db-7] [R-db-9] [R-db-10] [R-db-11] [R-db-12] [R-db-13]
- **Safe on a large table (PostgreSQL):** [R-db-1]
  - A new column is nullable or has a constant default (no table rewrite). [R-db-3]
  - An index is built `CONCURRENTLY`, outside a transaction (most tools need a flag for that); a failed one is dropped and rebuilt. [R-db-2]
  - A new constraint or foreign key is added `NOT VALID`, then `VALIDATE`d in a later step. [R-db-3]
  - The migration sets `lock_timeout` (a few seconds) so a blocked lock fails fast instead of queuing every query behind it. [R-db-4]
  - A rename, a type change or a NOT NULL on an existing column is expand-contract: add the new, write both, backfill in batches, move readers, then drop the old in a later deploy. [R-db-14]
  - Another database: read its own online-DDL docs first; these rules are PostgreSQL's. [R-method]
- **A migration that rewrites or deletes production data** waits for the user's yes, with its rollback or forward-only reason written. [R-method]

## Jobs, queues and caching
- **Enqueue after commit.** A job or event for a change is written in the same transaction (an outbox row) or enqueued after the commit, never before, so a rollback never sends it. [R-job-1]
- **Jobs are idempotent:** queues deliver at least once, so running a job twice changes nothing more. Pass ids, not objects, and load the rows inside the job. [R-job-2] [R-job-3]
- **Retries are bounded** with exponential backoff and jitter, and end in a dead-letter or failed state someone can see. [R-job-4]
- **Cache-aside:** read the cache, on a miss load and fill it with an expiry; on a write update the database first, then delete the key. [R-cache-2]
- **HTTP caching:** a response for one user is `Cache-Control: private` (or `no-store` when sensitive), never cached by a shared cache. [R-cache-1]

## Logging in the code
Dashboards, alerts, tracing backends and SLOs are not dev-backend's: the dev-ops role.
- **Structured:** key-value logs (`log/slog` in Go, `logging.getLogger(__name__)` with arguments in Python, the repo's logger in Node or PHP), one event per line. Each line carries the trace id and span id of the request when the app has tracing (dev-ops sets that up), else a request id. [R-log-1] [R-log-2] [R-log-3] [R-sec-8]
- **Never logged:** passwords, tokens, session ids, keys, connection strings, card data or personal data; mask or drop them, and strip newlines from values a user sent. [R-sec-8]
- **Secrets** come from the runtime (a secrets manager, or the environment when nothing better exists), never from code or a committed file; `.env.example` holds placeholders only. [R-sec-10]

## By language: what the done-check runs
`backend.mjs check` finds these from the repo's own config and runs each; a tool the repo does not configure is not run.
- **Node and TypeScript:** the `lint`, `typecheck`, `build` and `test` scripts in package.json, with the repo's package manager. [R-tool-4]
- **Go:** `golangci-lint run` when the repo has its config, else `go vet ./...`; then `go build ./...` and `go test ./...`. Skills when installed: `golang-patterns`, `go-error-handling`. [R-tool-1]
- **Python:** `ruff check .` (or flake8), `mypy .` (or pyright) and `pytest` (or Django's `manage.py test`) when configured, through uv, poetry or pdm when the repo locks with one. [R-tool-2]
- **PHP:** composer's `lint`, `phpstan`/`analyse` and `test` scripts, else PHPStan and PHPUnit or Pest from `vendor/bin` when configured. [R-tool-3]
- **Rust:** `cargo clippy -- -D warnings`, `cargo build`, `cargo test`. [R-tool-5]
- **Anything else** (Java, Kotlin, .NET, Ruby, Elixir): run the repo's own lint, build and test commands by hand and report each with its result. [R-method]
