# The files dev reads and writes

dev shares two files with whoever writes the requirements and whoever does QA. They are qa-web's formats (version 1): qa-web's own `formats.md` is the full spec, and this page holds what building needs, so dev works without qa-web installed. Server work adds one file of its own kind: the API contract.

Both shared files are Markdown with front matter between `---` lines: flat `key: value` lines, lists as `[a, b]`, `#` starts a comment.

## Requirements file: `qa/requirements.md`

**One file per feature** (optional): `qa/requirements/<feature>.md` files are read together with `qa/requirements.md` as one set, so two feature branches add criteria without a conflict. Each starts with the front matter `qa-web: 1` and nothing else there (the run settings stay in `qa/requirements.md`), holds its own `## R<n>` stories, and takes ids no other file of the set uses (an id in two files, struck or not, is an error naming both). One `## Roles` table in the whole set. A `.md` file in a subfolder, or ending `.MD` in another case, is not read and is reported by name; dot files are left alone. Two branches that take the same id still merge cleanly: what reads the whole set (`requirements`, a check of every file, a later branch that changes the set) names both files, while a check of changed files only, on the merged default branch, passes.

```markdown
---
qa-web: 1                      # format version, required
app: A booking app for a small practice
url: http://localhost:3000     # the local dev server (optional, web)
start: npm run dev             # how to start it (optional, web)
pages: [/, /book]              # pages QA's screenshot checks visit (optional, web)
---

# Requirements

## R1 Book an appointment
> "Patients book a slot without calling us." (the owner, 2026-11-16)

- AC1.1 A signed-out visitor sees the open slots of the next 7 days on /book.
- AC1.2 POST /v1/bookings with a free slot, a name and a phone number returns 201 and a booking number.
- AC1.3 When the API fails, the bookings screen shows "Could not load bookings" and a Retry button that loads again.
```

- A requirement is `## R<n> <title>`; quote the asker's own words under it (`>`) when there are any.
- A criterion is `- AC<n>.<m> <one checkable sentence>`, numbered under its requirement. A leading `[ ]` or `[x]` is ignored. Name what can be observed: for a page or screen, what the user sees or can do there; for server work, the endpoint (or RPC, or GraphQL field) and the status, field or row it returns.
- Ids never change. A dropped criterion is struck (`- ~~AC1.4 …~~`), never renumbered or deleted.
- A test names the criteria it checks in its title: `test('AC1.2 booking shows a number', …)`, `testWidgets('AC1.3 shows the error and Retry loads again', …)`, `@Test("AC1.1 …")`, `fun ac1_1_showsSlots()`, `def test_ac1_2_returns_201`, `func TestAC1_2Returns201`.
- Add a page you build to `pages`, so QA's screenshot checks visit it.

## Bug report: `qa/bugs/BUG-<n>-<slug>.md`

QA writes it; dev reads it and changes only `status`.

```markdown
---
qa-web-bug: 1                  # format version
id: BUG-3
title: A booking with no phone number is confirmed
severity: high                 # critical | high | medium | low
status: open                   # open | fixed | wontfix
criteria: [AC1.3]
test: qa/e2e/bug-3.spec.mjs    # the regression test, marked expected-to-fail until fixed
---

## Steps
1. Open /book signed out. …

## Expected
The booking is refused with a message next to the phone field (AC1.3).

## Actual
The booking is confirmed with booking number 1042.
```

- The fix sets `status: fixed` in the same commit that makes the test pass. QA confirms it on its next run.
- The regression test's title starts with the bug id (`BUG-3 AC1.3 refuses a booking with no phone`). Its expected-to-fail mark (`test.fail`, `test.failing`, `xfail`, `{ todo }`, `t.Skip`) comes off only when the test passes without it; its assertions stay as QA wrote them. Dart's test runner has no fail mark, so a Dart regression test is marked with a `skip:` argument naming the bug (`skip: 'BUG-3 expected to fail'`), and `app.mjs bugs` reads that as the mark.

## The API contract (server work)

The file every client (web, mobile, desktop, game) reads to call the API, kept in the repo and changed in the same PR as the code:
- HTTP: an OpenAPI document (`openapi.yaml` or `openapi.json`, wherever the repo keeps it), or the one the framework generates from code when the repo already works that way.
- GraphQL: the schema (`schema.graphql`, or the SDL the server prints).
- gRPC: the `.proto` files.

A criterion's endpoint, its inputs, its responses (each status, with the error shape) and its auth are all in the contract before a client is told it exists.
