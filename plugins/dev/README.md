# dev

A Claude Code plugin that builds apps the way a careful developer does, on whichever surface the work is:

- **Web:** the browser side of web apps (pages, components, routing, forms, data fetching from an API, SEO, page speed, accessibility).
- **Backend:** the server side in any language (Node/TypeScript, Go, Python, PHP, Rust): endpoints and the contract every client reads, input validation and per-row authorization, the database with safe, reversible migrations, background jobs and caching.
- **App:** the client side of mobile and desktop apps (Flutter/Dart, React Native and Expo, SwiftUI and Kotlin/Jetpack Compose first; Electron, Tauri and Flutter desktop as a smaller mode): screens, navigation and state, offline storage, secure tokens, push and permissions, Sign in with Google and Apple, accessibility and large text, signing and store readiness.

It builds from the acceptance criteria, test first, one working slice at a time, and is finished only when the repo's own checks pass. It is the builder beside [qa-web](../qa-web): both read the same requirements file, QA writes bug reports, dev fixes them. It works alone and needs no other plugin. CI, deploy, infrastructure and monitoring are [dev-ops](../dev-ops).

dev replaces the three plugins dev-web, dev-backend and dev-app (onscope 0.4.27). If you had any of them, uninstall them and install dev.

## What it does

| Step | How |
|---|---|
| Pick the surface | The skill loads only the reference for the surface the task touches (`web.md`, `backend.md`, `app.md`); a task across surfaces reads each one it touches. |
| Know what "done" means | Reads the acceptance criteria in `qa/requirements.md` and `qa/requirements/*.md`. With no file, it asks you for them and writes the file with you. |
| Contracts first | The server adds an endpoint to the repo's OpenAPI, GraphQL or protobuf contract before the code (a breaking change gets a new version beside the old one); pages and apps call only what it describes, and build each state the design contract names (loading, empty, error, offline). |
| Vertical slices | Each criterion goes through every layer it needs (screen or page, logic, the API, the query, the database), thinnest end-to-end path first. |
| Test first at agreed seams | It names the seam and what it misses, writes a failing test titled with the criterion id, then the least code. Each surface adds its own tests: an endpoint gets the happy path, a bad input, no credentials and another user's row against a real local database; a new app screen gets its states and an accessibility test (labels, 48x48 dp and 44x44 pt targets, 200% text). |
| Deep modules, prototypes | Small interfaces over real work; a throwaway `prototype/` branch answers a design question reading cannot. |
| Web | Next.js and React (security releases, Cache Components, hydration, bundle analysis), technical SEO, Core Web Vitals with the evidence named, accessibility, forms, mobile layout, AI search crawlers and llms.txt. |
| Backend | Schema-parsed input, authentication and row checks, one error shape, bounded lists, idempotent retries, rate limits, verified webhooks, parameterized queries, no N+1, `EXPLAIN` before an index; migrations with a way back, safe on large tables; jobs enqueued after commit with bounded retries; per-user responses never in a shared cache. |
| App | Tokens in the Keychain or Keystore, sign-in through the system with the server checking the token, permissions asked in context, push on FCM and APNs, verified links, offline writes kept until synced; store builds, the privacy manifest and Data safety form, TestFlight review and Play's closed test planned in. |
| Fix QA's bugs | Reads `qa/bugs/`, fixes the code until QA's regression test passes, then removes only its expected-to-fail mark and sets `status: fixed`. |
| Finish | `scripts/check.mjs` runs the repo's own checks for its surface: lint, typecheck, build and tests from `package.json`; every server ecosystem at the root plus the migrations check; `dart format`, `flutter analyze` and `flutter test`. A test step with no tests counts as none. A stack it does not automate (Java, Kotlin, .NET, Ruby, Elixir on the server; Swift, Xcode and Gradle apps) exits 2: run its checks by hand as the surface's reference lists, and report each one. |

Every step traces to a dated, cited source in the surface's research file. Where you have them, it hands the depth to other skills (Next.js's own skills, `api-design`, `database-migrations`, `postgres-patterns`, `react-native-best-practices`, `swiftui-pro` and others) instead of repeating them.

## Install

```
/plugin marketplace add thedevper/onscope
/plugin install dev@onscope
```

## Use

Say to Claude:
- "Build the booking page" / "ทำหน้า login" / "แก้ layout หน้าจองบนมือถือ"
- "Add a REST endpoint for bookings" / "เพิ่ม API สำหรับการจอง"
- "Write a migration that adds a status column to orders" / "query หน้ารายการช้ามาก"
- "Make the payment webhook safe to retry"
- "Add a tasks screen to the Flutter app" / "เก็บ token ในแอปให้ปลอดภัย"
- "Add Sign in with Apple and Google" / "เตรียมส่งแอปขึ้น TestFlight"
- "Fix the open QA bugs"

When the work is in a PR, hand it to QA: with qa-web installed, say "QA PR 12".

## With onscope

dev works alone. With onscope installed too, an onscope master can start a builder worker with `--role dev`: [onscope-role.json](onscope-role.json) declares what that worker's brief gets (the skill and the rules in [onscope-role.md](onscope-role.md), `scripts/check.mjs` as a done-check that blocks, and review questions by surface: SEO, page speed and secrets in the client bundle; authorization, input validation, migration safety and the contract; tokens, sign-in, screen states and release readiness). Without onscope the two files are never read.

## Files

- [formats.md](formats.md): the requirements file and bug report shared with qa-web (qa-web's format, version 1), Dart's `skip:` mark, and where the API contract lives.
- `skills/dev/SKILL.md`: the shared build flow and the surface table; `references/web.md`, `backend.md`, `app.md` (each surface's steps, stack notes, checks and full review questions, each step tagged with its source), `references/web-ai-search.md` (robots.txt for AI crawlers, llms.txt, IndexNow, measuring AI visibility), `references/<surface>-research.md` (the dated, cited sources) and `references/discipline.md` (tests, design, prototype), read when needed.
- `scripts/check.mjs`: the one done-check; it picks `app.mjs`, `backend.mjs` or `build.mjs` from the repo's files (`--surface web|backend|app` picks one; `--changed <base>` narrows the Go modules to those touched since `<base>` and their dependents, a Markdown or `qa/requirements/` file outside every module does not widen that and is named (with a root `go.mod` it counts as that module's), so a test in one module that reads such a document outside it is not run; the other ecosystems and surfaces still run whole; covered modules with no test exit 3 even when a skipped module has tests). A repo with an app and a server runs both, so stdout then holds two JSON documents one after the other (app first), not one; a reader splits them, and `--base <ref>` goes to each (web accepts and ignores it).
- `scripts/build.mjs`: web `check` (the repo's lint, typecheck, build and test scripts) and `bugs`; `scripts/lib/formats.mjs` is a verbatim copy of qa-web's reader.
- `scripts/backend.mjs`: `check` (lint, typecheck, build and tests across package.json, go.mod, pyproject.toml, composer.json and Cargo.toml, then the migrations check) and `migrations` (each changed migration has a down step or a comment `forward-only: <why>`).
- `scripts/app.mjs`: `check` (format, analyze or lint, typecheck and tests for pubspec.yaml and package.json apps) and `bugs`.
- `onscope-role.json`, `onscope-role.md`: the onscope role file and its rules, read only by onscope.

The scripts use Node's standard library only.

## License

MIT. The build discipline adapts ideas from [mattpocock/skills](https://github.com/mattpocock/skills) (MIT, Matt Pocock), and the web steps take ideas from Addy Osmani's web-quality-skills (MIT), Chrome DevTools MCP and Chrome's modern-web-guidance (Apache-2.0) and Next.js's own docs and skills (MIT); see [CREDITS.md](CREDITS.md).
