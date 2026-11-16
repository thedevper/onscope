# Research behind the stack steps

Read this only to check why a step in `stacks.md` says what it says, or when a source may have moved on. Each line is a practice with its source, the page's own date (or "no date shown") and the day it was read. Every practice in `stacks.md` traces to a line here by its tag, for example `[R-api-2]`. Re-check a line older than about a year, or any line whose tool's major version has changed since, before relying on it.

## HTTP APIs (read 2026-11-17)
- **[R-api-1]** GET, HEAD, OPTIONS and TRACE are safe; PUT, DELETE and the safe methods are idempotent, POST is not. Retry-After is an HTTP-date or a number of seconds. — https://www.rfc-editor.org/rfc/rfc9110.html (2022-06)
- **[R-api-2]** 401 means no valid credentials and carries WWW-Authenticate. 403 means understood and refused; a server may answer 404 instead to hide that the resource exists. 409 is a conflict with the resource's current state and says what it is. 422 Unprocessable Content is well-formed input the server cannot process. — https://www.rfc-editor.org/rfc/rfc9110.html (2022-06)
- **[R-api-3]** Problem Details: `application/problem+json` with `type` (default `about:blank`), `title`, `status`, `detail` and `instance`; a problem type may add extension members, and clients ignore ones they do not know. Obsoletes RFC 7807. — https://www.rfc-editor.org/rfc/rfc9457.html (2023-07)
- **[R-api-4]** The `Idempotency-Key` header makes POST and PATCH safe to retry; the key is a string (UUID recommended). 400 when a required key is missing, 422 when a key is reused with a different payload, 409 while the first request with that key is still running. Active IETF draft -08, not yet an RFC. — https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/ (2026-10-22)
- **[R-api-5]** Stripe replays the saved status and body for a retried key, 500s included; a key reused with other parameters is an error; keys may be pruned after 24 hours; GET and DELETE need none. — https://docs.stripe.com/api/idempotent_requests (no date shown)
- **[R-api-6]** 429 Too Many Requests, optionally with Retry-After; caches must not store it. — https://www.rfc-editor.org/rfc/rfc6585.html (2012-04)
- **[R-api-7]** The `RateLimit-Policy` and `RateLimit` header fields (quota, remaining, window) are an active IETF draft (-11), not yet an RFC. — https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/ (2026-05-23)
- **[R-api-8]** List pagination: optional `page_size` with a documented default, values above the maximum lowered to it, negative values rejected; an opaque `next_page_token` that is empty only at the end and grants no access; other arguments must stay the same across pages. — https://google.aip.dev/158 (2025-07-08)
- **[R-api-9]** Breaking changes include adding a required field, removing or renaming anything, changing a field's type or format, and changing a default. — https://google.aip.dev/180 (2025-10-21)
- **[R-api-10]** The major version is the first segment of the REST path (`v1`); minor and patch are not exposed. About 180 days of deprecation before a beta feature is removed. — https://google.aip.dev/185 (no date shown)
- **[R-api-11]** Stripe ships monthly API versions with no breaking change and a breaking major twice a year; a client pins its version, overridable per request with a header. — https://docs.stripe.com/api/versioning (no date shown)

## Contracts: OpenAPI, GraphQL, gRPC (read 2026-11-17)
- **[R-contract-1]** The latest OpenAPI Specification is 3.2.1; 3.2.0 was announced in 2025-09. — https://spec.openapis.org/oas/latest.html (2026-09-10)
- **[R-contract-2]** GraphQL: limit query depth (tighter for nested lists), breadth, aliases and batch size before execution; give clients a cost budget; paginate list fields. Trusted documents (an allow-list of operations) suit first-party clients. Hiding introspection is obscurity, not a control; hide field suggestions in errors. — https://graphql.org/learn/security/ (no date shown)
- **[R-contract-3]** gRPC status codes: INVALID_ARGUMENT for a bad argument whatever the state, NOT_FOUND, PERMISSION_DENIED for an identified caller who is not allowed, UNAUTHENTICATED for missing or bad credentials. UNAVAILABLE is retried with backoff; FAILED_PRECONDITION is not retried until the state is fixed. — https://grpc.io/docs/guides/status-codes/ (2024-08-21)
- **[R-contract-4]** Protobuf: never reuse a field number; reserve the number and name of a deleted field; almost never change a field's type. — https://protobuf.dev/best-practices/dos-donts/ (no date shown)

## API security: OWASP (read 2026-11-17)
- **[R-sec-1]** The OWASP API Security Top 10 2023 is the current edition: API1 Broken Object Level Authorization, API2 Broken Authentication, API3 Broken Object Property Level Authorization, API4 Unrestricted Resource Consumption, API5 Broken Function Level Authorization, API6 Unrestricted Access to Sensitive Business Flows, API7 SSRF, API8 Security Misconfiguration, API9 Improper Inventory Management, API10 Unsafe Consumption of APIs. — https://api-security.owasp.org/editions/2023/en/0x11-t10 (no date shown)
- **[R-sec-2]** Every function that reaches a record from client input checks that this user may act on that record; keep authorization tests that block a deploy when they fail. — https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization (no date shown)
- **[R-sec-3]** Return only the fields the endpoint needs, never a full-object serialization, and never bind client input to internal fields automatically. — https://api-security.owasp.org/editions/2023/en/0xa3-broken-object-property-level-authorization (no date shown)
- **[R-sec-4]** Limit incoming data size, the number of records one request may return, time and memory; rate-limit clients; cap spending on paid third-party calls. — https://api-security.owasp.org/editions/2023/en/0xa4-unrestricted-resource-consumption (no date shown)
- **[R-sec-5]** Validate on the server with an allow-list, syntactic (type, format) and semantic (makes sense for this operation), at every trust boundary; size and parser limits come before parsing, field checks before business logic. — https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html (no date shown)
- **[R-sec-6]** Deny by default; check permissions on every request, globally where you can; least privilege. — https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html (no date shown)
- **[R-sec-7]** Parameterized queries for values; allow-list mapping for table names, columns and sort direction; manual escaping is strongly discouraged. — https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html (no date shown)
- **[R-sec-8]** Never log passwords, session ids (a hash is allowed), access tokens, keys, connection strings, payment data or sensitive PII; remove, mask or hash them. Against log injection, log structured (JSON), limit size and strip CR and LF. — https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html (no date shown)
- **[R-sec-9]** Hash passwords with Argon2id (at least m=19 MiB, t=2, p=1); scrypt when Argon2id is missing; bcrypt for legacy systems only (work factor 10 or more, 72-byte limit); PBKDF2-HMAC-SHA-256 at 600,000 iterations only where FIPS-140 is required. — https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html (no date shown)
- **[R-sec-10]** No secret in source; catch them before commit; rotate a leaked one. Fetch secrets at runtime from a secrets manager; environment variables only when nothing better exists, since they reach other processes, logs and dumps. — https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html (no date shown)
- **[R-sec-11]** Bind input to a DTO holding only the fields a user may set; allow-list, never block-list. — https://cheatsheetseries.owasp.org/cheatsheets/Mass_Assignment_Cheat_Sheet.html (no date shown)
- **[R-sec-12]** For a URL the user supplies: allow-list known hosts and build the request yourself; otherwise block private, link-local and metadata ranges, resolve DNS and connect only to the checked IP; no redirect following. — https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html (no date shown)

## Databases and migrations (read 2026-11-17)
- **[R-db-1]** PostgreSQL 18 is the current major (released 2025-09-25; 18.7 current, 19 at RC). — https://www.postgresql.org/about/news/postgresql-18-released-3142/ (2025-09-25)
- **[R-db-2]** CREATE INDEX CONCURRENTLY does not block writes and cannot run inside a transaction block; a failed build leaves an invalid index to drop and rebuild. — https://www.postgresql.org/docs/current/sql-createindex.html (no date shown)
- **[R-db-3]** ADD COLUMN with a non-volatile default does not rewrite the table; a volatile default does. ALTER TABLE takes ACCESS EXCLUSIVE unless a form says otherwise; a constraint added NOT VALID and then VALIDATEd takes only SHARE UPDATE EXCLUSIVE for the check. — https://www.postgresql.org/docs/current/sql-altertable.html (no date shown)
- **[R-db-4]** `lock_timeout` aborts a statement that waits too long for a lock; `statement_timeout` one that runs too long. Set them per session, not in postgresql.conf. — https://www.postgresql.org/docs/current/runtime-config-client.html (no date shown)
- **[R-db-5]** Read Committed is the default; under Repeatable Read and Serializable the app must retry the whole transaction on a serialization failure (SQLSTATE 40001). — https://www.postgresql.org/docs/current/transaction-iso.html (no date shown)
- **[R-db-6]** EXPLAIN ANALYZE runs the query; wrap a data-changing one in BEGIN … ROLLBACK. — https://www.postgresql.org/docs/current/using-explain.html (no date shown)
- **[R-db-7]** Prisma has no built-in down migration: generate a `down.sql` with `migrate diff … --script`; a successful migration is reverted by a new migration. — https://www.prisma.io/docs/orm/prisma-migrate/workflows/generating-down-migrations (2026-08-26)
- **[R-db-8]** Prisma 7: `migrate dev` is for development only; `migrate deploy` applies pending migrations elsewhere. — https://www.prisma.io/docs/orm/reference/prisma-cli-reference (2026-11-12)
- **[R-db-9]** drizzle-kit `generate` writes SQL migrations and `migrate` applies them; it has no down or rollback command. — https://orm.drizzle.team/docs/kit-overview (no date shown)
- **[R-db-10]** Alembic: each revision has `upgrade()` and an optional `downgrade()`; `alembic downgrade -1` steps back. — https://alembic.sqlalchemy.org/en/latest/tutorial.html (no date shown)
- **[R-db-11]** Django: `migrate <app> <earlier>` unapplies later migrations; RunPython takes a reverse callable; RunSQL without reverse SQL is irreversible. — https://docs.djangoproject.com/en/stable/topics/migrations/ (no date shown)
- **[R-db-12]** Laravel 13: a migration has `up` and a `down` that reverses it; `migrate:rollback` rolls back the last batch. — https://laravel.com/docs/13.x/migrations (no date shown)
- **[R-db-13]** golang-migrate: each version has `.up` and `.down` files; an irreversible one still gets a down file with a comment in it. — https://github.com/golang-migrate/migrate/blob/master/MIGRATIONS.md (no date shown)
- **[R-db-14]** Expand and contract (parallel change): add the new beside the old, move every caller, then remove the old. — https://martinfowler.com/bliki/ParallelChange.html (2014-05-13)
- **[R-db-15]** Load related rows in one query with a join (`select_related`) or one extra query per relation (`prefetch_related`) instead of one query per row. — https://docs.djangoproject.com/en/stable/ref/models/querysets/ (no date shown)

## Jobs, caching and logs (read 2026-11-17)
- **[R-job-1]** Transactional outbox: write the message to an outbox table in the same transaction as the data change; a relay sends it to the broker. — https://microservices.io/patterns/data/transactional-outbox.html (no date shown)
- **[R-job-2]** Queues deliver at least once, so handlers must be idempotent. — https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/standard-queues-at-least-once-delivery.html (no date shown)
- **[R-job-3]** Pass small, simple job arguments (ids, not objects) and look the records up inside the job; make each job idempotent and transactional. — https://github.com/sidekiq/sidekiq/wiki/Best-Practices (2025-12-15)
- **[R-job-4]** Retry a limited number of times with exponential backoff and random jitter; retry a call with side effects only when it is idempotent. — https://builder.aws.com/content/3EumjoZascWd1oZiEgL8ORlv3qE/timeouts-retries-and-backoff-with-jitter (2019-12-05)
- **[R-cache-1]** A shared cache must not reuse a response to a request with Authorization unless the response allows it; `private` keeps it out of shared caches, `no-store` out of all. — https://www.rfc-editor.org/rfc/rfc9111.html (2022-06)
- **[R-cache-2]** Cache-aside: on a miss load and fill; on a write update the store first, then delete the cached item; set expiries; not for sensitive data in a shared cache. — https://learn.microsoft.com/en-us/azure/architecture/patterns/cache-aside (2025-09-11)
- **[R-log-1]** Go's `log/slog` (standard library since 1.21) logs a message, a level and key-value attributes. — https://pkg.go.dev/log/slog (2026-11-10)
- **[R-log-2]** Python: one logger per module (`logging.getLogger(__name__)`), with values passed as arguments (`logger.info('user %s', id)`), not formatted into the string. — https://docs.python.org/3/howto/logging.html (2026-11-16)
- **[R-log-3]** OpenTelemetry's log record has `TraceId` and `SpanId` fields, set for logs that are part of request processing, to tie each log line to its trace (status Stable; read 2026-11-17). — https://opentelemetry.io/docs/specs/otel/logs/data-model/ (no date shown)

## Tooling the done-check runs (read 2026-11-17)
- **[R-tool-1]** `go vet` finds likely mistakes and `go test` runs part of it first; golangci-lint's current major is v2. — https://pkg.go.dev/cmd/go (2026-11-10), https://golangci-lint.run/ (no date shown)
- **[R-tool-2]** Ruff lints and formats Python (0.17.5); mypy 2.4.1; pytest 9.2.0. — https://pypi.org/project/ruff/ (2026-11-12), https://pypi.org/project/mypy/ (2026-10-28), https://pypi.org/project/pytest/ (2026-10-27)
- **[R-tool-3]** Composer runs scripts from composer.json's `scripts` (`composer test`); PHPStan has levels 0 to 10, raised step by step with a baseline; PHPUnit 13 is current and needs PHP 8.4. — https://getcomposer.org/doc/articles/scripts.md (no date shown), https://phpstan.org/user-guide/rule-levels (no date shown), https://phpunit.de/supported-versions.html (no date shown)
- **[R-tool-4]** Node 26, 24 and 22 are LTS lines; `node:test` is stable. — https://nodejs.org/en/about/previous-releases (no date shown), https://nodejs.org/api/test.html (no date shown)
- **[R-tool-5]** `cargo test` runs unit, integration and doc tests; `cargo clippy -- -D warnings` fails on any lint. — https://doc.rust-lang.org/cargo/commands/cargo-test.html (no date shown), https://doc.rust-lang.org/clippy/usage.html (no date shown)

## Not verified
- OpenAPI 3.2.0's exact release day: only a search snippet (2025-09-23) was seen.
- No page naming "N+1" was read; [R-db-15] describes the fix without the name.
- Pyright's docs and the OpenTelemetry logs data model: not read.
- Which Node LTS line is Active and which Maintenance: the page read does not say.
- Prisma's newer `db migrate` command, which a Prisma page says replaces `migrate deploy` after Prisma 7: read, not relied on; use the installed version's docs.
- MySQL and SQLite online-DDL rules: not read; [R-db-2] to [R-db-4] are PostgreSQL's. For another database, read its own docs before a migration on a large table.

## Method [R-method]
The lines tagged `[R-method]` in `stacks.md` (one schema per endpoint at the boundary; the four tests per endpoint; a real local database in tests; the contract file as the single place clients read; a job enqueued only after commit) are our own working choices, not claims from an outside source. They come from the same test-first method as `discipline.md`.

`discipline.md` (test first at agreed seams, vertical slices, deep modules, a throwaway prototype) is a way of working, not a standard. Its ideas are from mattpocock/skills (MIT), credited in `CREDITS.md`, and written in our own words. The qa-web hand-off follows qa-web's `formats.md` v1, summarised in this plugin's `formats.md`.
