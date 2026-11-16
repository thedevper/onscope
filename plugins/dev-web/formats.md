# The files dev-web reads and writes

dev-web shares two files with whoever writes the requirements and whoever does QA. They are qa-web's formats (version 1). qa-web's own `formats.md` is the full spec; this page holds what building needs, so dev-web works without qa-web installed. Both are Markdown with front matter between `---` lines: flat `key: value` lines, lists as `[a, b]`, `#` starts a comment.

## Requirements file: `qa/requirements.md`

```markdown
---
qa-web: 1                      # format version, required
app: A booking app for a small practice
url: http://localhost:3000     # the local dev server (optional)
start: npm run dev             # how to start it (optional)
pages: [/, /book]              # pages QA's screenshot checks visit (optional)
---

# Requirements

## R1 Book an appointment
> "Patients book a slot without calling us." (the owner, 2026-11-16)

- AC1.1 A signed-out visitor sees the open slots of the next 7 days on /book.
- AC1.2 Choosing a slot and entering a name and phone number confirms the booking and shows a booking number.
```

- A requirement is `## R<n> <title>`; quote the asker's own words under it (`>`) when there are any.
- A criterion is `- AC<n>.<m> <one checkable sentence>`, numbered under its requirement. A leading `[ ]` or `[x]` is ignored.
- Ids never change. A dropped criterion is struck (`- ~~AC1.4 …~~`), never renumbered or deleted.
- A test names the criteria it checks in its title: `test('AC1.2 booking shows a number', …)`.
- Add a page you build to `pages`, so QA's screenshot checks visit it.

## Bug report: `qa/bugs/BUG-<n>-<slug>.md`

QA writes it; dev-web reads it and changes only `status`.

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
- The regression test's title starts with the bug id (`BUG-3 AC1.3 refuses a booking with no phone`). Its expected-to-fail mark (`test.fail`, `test.failing`, `xfail`, `{ todo }`) comes off only when the test passes without it; its assertions stay as QA wrote them.
