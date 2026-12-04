# dev-backend

A Claude Code plugin that builds the server side of apps the way a careful backend developer does, in any language (Node/TypeScript, Go, Python, PHP, Rust): endpoints and the contract every client reads, input validation and per-row authorization, the database with safe, reversible migrations, background jobs and caching. It builds from the acceptance criteria, test first, one working endpoint at a time, and is finished only when the repo's own checks pass.

The API it builds is the one web, mobile, desktop and game clients all call, so its hand-off is the contract file (OpenAPI, a GraphQL schema or `.proto` files). It works alone and needs no other plugin. Browser code is a separate role, [dev-web](../dev-web); CI, deploy, infrastructure and monitoring are dev-ops.

## What it does

| Step | How |
|---|---|
| Know what "done" means | Reads the acceptance criteria in `qa/requirements.md`. With no file, it asks you for them (each naming an endpoint and its result) and writes the file with you. |
| Contract first | Adds the endpoint to the repo's OpenAPI, GraphQL or protobuf contract before the code; a breaking change gets a new version beside the old one. |
| Vertical slices | Each criterion goes from the contract through the route, the logic and the query to the database, thinnest end-to-end endpoint first. |
| Test first | A failing test titled with the criterion, then the least code. Every endpoint gets four tests: the happy path, a bad input, no credentials, another user's row; a fifth, two requests at once, where it takes a limited resource or an idempotency key. Tests run against a real local database. |
| Each endpoint | Parse input with a schema, authenticate, check the caller's right to the row, return only the contract's fields, one error shape, bounded lists, idempotent retries, rate limits, token checks, safe uploads, config that fails closed. |
| Webhooks | Verified over the raw body before anything else, replays refused, answered fast and processed from a queue, deduped on the event id. |
| Database | Parameterized queries, no N+1, `EXPLAIN` before an index; migrations with a way back, safe on large tables (concurrent indexes, `NOT VALID` constraints and NOT NULL, a retried `lock_timeout`, expand-contract). |
| Jobs and caching | Enqueued after commit, idempotent, bounded retries with backoff; cache-aside with the write first; per-user responses never in a shared cache. |
| Fix QA's bugs | Fixes the server until QA's regression test passes, then removes only its expected-to-fail mark and sets `status: fixed`. |
| Finish | Runs the repo's own lint, typecheck, build and tests for every ecosystem at the root, plus the migrations check. A test step that passes with no tests in it (Go, Rust, pytest, unittest, PHPUnit, `node --test`) counts as none; Jest, Vitest and Mocha already fail when they find none. On a stack it does not automate (Java, Kotlin, .NET, Ruby, Elixir), alone or beside one it does, it still checks the migrations, then exits 2: run that stack's checks by hand, as `references/stacks.md` lists, and report each one. |

Every step traces to a dated, cited source (IETF RFCs, OWASP API Security Top 10 2023 and ASVS 5.0, Google AIPs, Stripe and Standard Webhooks, PostgreSQL and the migration tools' docs) in `references/research.md`. Where you have them, it hands the depth to the skills `api-design`, `database-migrations`, `postgres-patterns`, `golang-patterns`, `go-error-handling` and `security-audit` instead of repeating them.

## Install

```
/plugin marketplace add thedevper/onscope
/plugin install dev-backend@onscope
```

## Use

Say to Claude:
- "Add a REST endpoint for bookings" / "เพิ่ม API สำหรับการจอง"
- "Write a migration that adds a status column to orders" / "เขียน migration เพิ่มคอลัมน์"
- "This query is slow" / "query หน้ารายการช้ามาก"
- "Make the payment webhook safe to retry"
- "Fix the open QA bugs on the API"

## With onscope

dev-backend works alone. With onscope installed too, an onscope master can start a server worker with `--role dev-backend`: [onscope-role.json](onscope-role.json) declares what that worker's brief gets (the skill and the rules in [onscope-role.md](onscope-role.md), the repo's own checks plus the migrations check as a done-check that blocks, and review questions on authorization, input validation, queries, migration safety, the contract and error shape, logs and secrets, breaking changes, writes that run twice, webhooks, and one-off data scripts). Without onscope the two files are never read.

## Files

- [formats.md](formats.md): the requirements file and bug report shared with qa-web (qa-web's format, version 1), and where the API contract lives.
- `skills/dev-backend/SKILL.md`: the build flow; `references/stacks.md` (the contract, each endpoint, inbound webhooks, database and migrations, jobs and caching, logging, the checks per language, each step tagged with its source), `references/research.md` (the dated, cited sources) and `references/discipline.md` (tests, design, prototype), read when needed.
- `scripts/backend.mjs`: `check` (the repo's lint, typecheck, build and tests across package.json, go.mod, pyproject.toml, composer.json and Cargo.toml, then the migrations check) and `migrations` (each changed migration has a down step, by a heuristic that does not prove the step reverses the change, or a comment `forward-only: <why>`). Node's standard library only.
- `onscope-role.json`, `onscope-role.md`: the onscope role file and its rules, read only by onscope.

## License

MIT. The build discipline adapts ideas from [mattpocock/skills](https://github.com/mattpocock/skills) (MIT, Matt Pocock); see [CREDITS.md](CREDITS.md).
