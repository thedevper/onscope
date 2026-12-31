---
name: dev
description: Use this skill before writing or changing application code on any surface, even when the user never names one - the browser side of a web app (a page, component, layout, form, user flow, data fetching, SEO, page speed LCP/INP/CLS, accessibility, robots.txt and AI crawlers; Next.js, React, Vite, Astro, SvelteKit); the server side in any language (an endpoint, route, handler, resolver or RPC and its OpenAPI, GraphQL or gRPC contract, a table, column, index or migration, a backfill or repair script, a slow query or N+1, a webhook, job, queue, retry or idempotency key, caching, input validation, JWT or session checks, per-row authorization, two requests racing for one row); or a mobile or desktop app client (Flutter, React Native or Expo, SwiftUI, Kotlin/Compose, Electron, Tauri: a screen, navigation, state, offline storage, secure token storage, push, permissions, Sign in with Google or Apple, large text, simulator tests, signing, TestFlight and Play review); and any bug QA reported. Builds from the acceptance criteria in qa/requirements.md, test first, one vertical slice at a time, and finishes on the repo's own checks. Thai asks too - ทำหน้าเว็บ, แก้ layout, เพิ่มฟอร์ม, หน้าเว็บโหลดช้า, ทำ SEO, เพิ่ม API, ทำ endpoint, เขียน migration, สคริปต์แก้ข้อมูล, query ช้า, ตรวจ JWT, กันจองซ้ำ, ทำหน้าจอแอป, เก็บ token ในแอป, ทำ push notification, ล็อกอินด้วย Google/Apple, ส่งขึ้น TestFlight, แก้บั๊กจาก QA. Not for CI, deploy pipelines or infrastructure.
---

# dev

Build what was asked, proven by tests, in slices the user can see working. CI, deploy, infrastructure and monitoring are the dev-ops role's.

## 0. Pick the surface, load only its reference

| The task touches | Read before the first slice |
|---|---|
| the browser side of a web app: pages, components, layout, SEO, page speed | [web.md](references/web.md) |
| the server side: endpoints, the contract, the database and migrations, jobs, webhooks | [backend.md](references/backend.md) |
| a mobile or desktop app client | [app.md](references/app.md) |

A task across surfaces (a field from the table to the screen) reads each surface it touches, one slice at a time. Each surface file holds its scope, its contract rules, its stack steps, its script and its review questions; each step there is tagged with a dated source in its `<surface>-research.md`: open that only to check a step. How to pick seams, prototype and shape modules: [discipline.md](references/discipline.md).

The scripts are in `${CLAUDE_PLUGIN_ROOT}/scripts/`, run from the repo root; each prints JSON: `check.mjs` (the done-check: it picks `app.mjs`, `backend.mjs` or `build.mjs` from the repo's files; `--surface web|backend|app` picks one; `--changed <base>` checks only the Go modules touched since `<base>` and their dependents, and lists the rest as `skipped: not touched`; a Markdown or `qa/requirements/` file outside every module does not widen that, and a test that reads one from another folder is not run), and each surface's own script as its file says.

## 1. Know what "done" means

Read `qa/requirements.md` (format: [formats.md](../../formats.md)). Pick the acceptance criteria (`AC<n>.<m>`) this task covers and say them back in one line.
Read every `qa/requirements/*.md` with it.
- **No file, or no criterion for this task:** ask the user what it must do, in their words, and turn the answer into criteria, one checkable sentence each, naming what is observed (the page and what it shows, the endpoint and its status, field or row, the screen and what the user sees). Write a new feature's in its own `qa/requirements/<feature>.md` (front matter `qa-web: 1` only, so two branches do not conflict), else in the file that holds the story, and build after their yes: QA tests against those files, so a criterion only in your head is one nobody checks.
- **Done when** every criterion you build has an id you can name in a test title.

## 2. Contracts first

The API contract (OpenAPI, GraphQL schema or `.proto`, [formats.md](../../formats.md#the-api-contract-server-work)) is the hand-off between server and clients. The backend surface changes it before the code, in the same PR; web and app call only what it describes, and a missing field is a request named in your report, never a guess in code. An app or page with a design contract (from the product role) builds each state it names.

## 3. Plan vertical slices

One slice = one criterion working through every layer it needs, small enough to finish in one sitting. The first slice is the thinnest path that runs end to end; build one at a time, never all of one layer first. A design question reading cannot answer: a throwaway prototype first ([discipline.md](references/discipline.md#prototype)).

## 4. Each slice: test first at an agreed seam

1. Name the seam the test drives and what it will not catch ([discipline.md](references/discipline.md#tests)); tell the user in one line when it is not obvious.
2. Write one failing test titled with the criterion: `AC1.2 booking shows a number`. Run it and see it fail for the right reason.
3. Write the least code that passes. Run it green.
4. Add the surface's extra tests (its file says which), then refactor with everything green.

Done when the slice's criteria and the earlier tests pass. Keep modules deep ([discipline.md](references/discipline.md#design)).

## 5. Fix QA's bug reports

`build.mjs bugs` or `app.mjs bugs` lists the reports in `qa/bugs/` and whether each regression test is still marked to fail (`test.fail`, `test.failing`, `xfail`, `todo`). For each open report naming your criterion:
1. Run its regression `test` with the mark removed and see it fail.
2. Fix the code until it passes unmarked. Change only the mark: QA's assertions, titles and files stay as written.
3. In the same commit set the report's `status: fixed`.
- A test you believe is wrong keeps its mark and its file: tell the user which line and why; QA decides.

## 6. Finish

Run `node ${CLAUDE_PLUGIN_ROOT}/scripts/check.mjs`; in a Go monorepo add `--changed <the PR's base branch>`, and `GOFLAGS=-p=1` where a service's CI runs `go test -p 1`. Done when it exits 0 with `"ok": true`; exit 3 means no test ran, so write the tests first; exit 2 and the rest of what each surface's check runs are in its file. A failing step is fixed in the code: the check, its config, the lint rules and the tests stay as strict as you found them. Name any step reported `missing` in your summary.

Hand off in one line: the PR, the criteria built (ids), the bugs set fixed, and what the surface's file says its hand-off carries. With the qa plugin installed, the user says "QA PR <n>".
