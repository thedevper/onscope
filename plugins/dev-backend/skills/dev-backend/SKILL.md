---
name: dev-backend
description: Use this skill before writing or changing any server-side code, in any language (Node/TypeScript, Go, Python, PHP, Rust), even when the user never says "backend" - adding or changing an API endpoint, route, handler, resolver or RPC; a field in a request or response and its OpenAPI, GraphQL or gRPC contract; a table, column, constraint, index or migration, even NOT NULL on a big table; a one-off backfill or repair script; a slow query or an N+1; a webhook, job, queue, retry or idempotency key; caching; input validation, verifying a JWT or session, per-row authorization, or two requests racing for the same row or seat; or a server-side bug from QA. Builds from the acceptance criteria in qa/requirements.md, test first, and finishes on the repo's own checks plus a way back for every migration. Thai asks too - เพิ่ม API, ทำ endpoint, เพิ่ม field, เขียน migration, สคริปต์แก้ข้อมูล, query ช้า, ตรวจ JWT, กันจองซ้ำ, แก้บั๊กฝั่ง server. Not for pages, layout or browser code, and not for deploy, CI or infrastructure.
---

# dev-backend

Build the server side of what was asked, proven by tests, one endpoint at a time, with the contract every client reads kept true. Browser code is the dev-web role's; CI, deploy, infrastructure and monitoring are the dev-ops role's. The scripts are at `${CLAUDE_PLUGIN_ROOT}/scripts/backend.mjs`, run from the server's repo root; each prints JSON.

## 1. Know what "done" means

Read `qa/requirements.md` (format: [formats.md](../../formats.md)). Pick the acceptance criteria (`AC<n>.<m>`) this task covers and say them back in one line.
- **No file, or no criterion for this task:** ask the user what it must do, in their words, and turn the answer into criteria that name the endpoint and the observable result (status, field, row). Write them into `qa/requirements.md` and build after their yes: QA tests against that file, so a criterion only in your head is one nobody checks.
- **Done when** every criterion you build has an id you can name in a test title.

## 2. Write the contract first

Find the repo's contract: the OpenAPI file, the GraphQL schema or the `.proto` files ([formats.md](../../formats.md#the-api-contract)). Add or change the endpoint there before the code: its inputs, each response status with the error shape, its auth. Ask of each write what happens if it runs twice ([stacks.md](references/stacks.md#each-endpoint-in-this-order)). Web, mobile, desktop and game clients build from this file, so it changes in the same PR as the code.
- A change that removes, renames or retypes something a client uses, or adds a required input, is breaking: add a new version beside the old one instead. The rules: [stacks.md](references/stacks.md#the-contract-the-file-every-client-reads).
- Done when the contract describes every endpoint the criteria name.

## 3. Plan vertical slices

One slice = one criterion working from the contract through the route, the logic and the query to the database, small enough to finish in one sitting. Order them so the first is the thinnest endpoint that runs end to end; build one at a time, never every table first. Facing a question that reading cannot answer (is this query fast enough, does this shape suit the client)? Prototype first: [discipline.md](references/discipline.md#prototype).

## 4. Each slice: test first at an agreed seam

1. Name the seam (an in-process HTTP or RPC call against a real local database, a module function, a job handler) and what it will not catch.
2. Write one failing test titled with the criterion (`AC1.3 refuses a booking with no phone`). Run it; see it fail for the right reason.
3. Write the least code that passes, in this order: parse the input at the boundary, authenticate, check the caller's right to the row, do the work, return only the fields the contract names. Run it green.
4. Add the other three endpoint tests: one invalid input, no credentials, another user's or tenant's row. Where the endpoint takes a limited resource or claims an idempotency key, a fifth: two requests at once, exactly one wins. A webhook receiver has its own tests ([stacks.md](references/stacks.md#inbound-webhooks)). Refactor with everything green.

Done when the slice's criteria and the earlier tests pass. Seams and what to mock: [discipline.md](references/discipline.md#tests). Before the first slice that touches a part of the stack, read its section in [stacks.md](references/stacks.md): each endpoint, inbound webhooks, the database and migrations, one-off data scripts, jobs and caching, configuration, logging, and what the check runs per language. Each step there is tagged with its dated source in [research.md](references/research.md); open that only to check a step. Where the user has the skills, use them for depth: `api-design`, `database-migrations`, `postgres-patterns`, `golang-patterns`, `go-error-handling`, `security-audit`.

## 5. Change the database safely

Every schema change is a migration made with the repo's tool, committed with the code that needs it. With no tool, write numbered files in `migrations/` (`0002_add_created_at.up.sql` and `.down.sql`) and have the app or its tests apply them; never inline in app code, where no check can see it. A `.down.sql` beside the up file is only safe when the runner skips it: read the repo's runner first, and where it applies every `*.sql` in the folder, put the reverse script in the repo's rollback folder instead (`docs/rollback/0002_add_created_at.rollback.sql`). The check finds a folder named `rollback(s)` or `down(s)` by itself, and the done check runs with no flags, so prefer such a name; any other folder needs `--rollback <dir>` on each `backend.mjs` run.
- Give it a way back (a down step, `downgrade()`, a reversible operation) or a comment `forward-only: <why>` on its own line when there can be none. Run `backend.mjs migrations`; done when it prints `"ok": true` with your migration in `files` (an empty `files` after a schema change means the check could not find it).
- On a table that may be large: nullable or constant-default columns, indexes built concurrently, constraints (and, on PostgreSQL 18, NOT NULL) added `NOT VALID` then validated, a short `lock_timeout` retried, and expand-contract for a rename or type change. A migration that has run anywhere shared is never edited; fix it with a new one ([stacks.md](references/stacks.md#database-and-migrations)).
- A migration that rewrites or deletes production data waits for the user's yes, with its rollback written.
- A one-off script that changes stored data (a backfill, a repair, a migration's data step) carries the six points in [stacks.md](references/stacks.md#one-off-data-scripts-backfill-repair-a-migrations-data-step).

## 6. Fix QA's bug reports

Read the open reports in `qa/bugs/` (status `open`) that name a server criterion. For each: run its regression `test` with the expected-to-fail mark removed and see it fail; fix the server until it passes unmarked; then remove only the mark and set `status: fixed` in the same commit. QA's assertions and titles stay as written. A test you believe is wrong keeps its mark: tell the user which line and why; QA decides.

## 7. Finish

Run `backend.mjs check`. It runs the repo's own lint, typecheck, build and tests for every project file at the root (package.json, go.mod, pyproject.toml, composer.json, Cargo.toml), and in each Go module below the root, then the migrations check. A failed step shows its `failures` lines and `tail`; when neither names the failure, read the whole output at its `log` path before a rerun. Done when it exits 0 with `"ok": true`. Exit 3 means no test ran (no test command, or one that found no tests), so write the tests first; exit 2 means the stack is not automated (Java, Kotlin, .NET, Ruby, Elixir; its migrations were still checked), so run the checks for this stack by hand, as [stacks.md](references/stacks.md#by-language-what-the-done-check-runs) lists, and report each one. A failing step is fixed in the code; the check, its config and the tests stay as strict as you found them. Name any step it reports `missing` in your summary.

Hand off in one line: the PR, the criteria built (ids), the contract file changed, the bugs set fixed, and any migration marked forward-only. A client role (dev-web, a mobile or game developer) builds against the contract from here.
