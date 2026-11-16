# qa-web file formats (version 1)

Two files carry work between roles: the **requirements file** (who asks for the work writes it; the developer
builds from it; QA tests against it) and the **bug report** (QA writes it; the developer fixes from it). Any tool
or plugin may read and write them; nothing else is needed to hand work over. `scripts/qa.mjs requirements` and
`scripts/qa.mjs bugs` check a file against this page; `bugs` also checks that each id matches its file name and is used once, and prints the next free number.

Both are Markdown with a small front matter block between `---` lines. Front matter is a flat list of
`key: value` lines; a list is `[a, b, c]`; `#` starts a comment. Nothing else of YAML is read.

## Requirements file: `qa/requirements.md`

```markdown
---
qa-web: 1                      # format version, required
app: A booking app for a small practice
url: http://localhost:3000     # the local dev server's address (default http://localhost:3000)
start: npm run dev             # how to start it (default: the package.json "dev" script, then "start")
pages: [/, /book, /login]      # pages the UI checks visit (default [/])
---

# Requirements

## R1 Book an appointment
> "Patients book a slot without calling us." (the owner, 2026-11-16)

- AC1.1 A signed-out visitor sees the open slots of the next 7 days on /book.
- AC1.2 Choosing a slot and entering a name and phone number confirms the booking and shows a booking number.
- AC1.3 A booking with no phone number is refused with a message next to the phone field.

## R2 Sign in
- AC2.1 …
```

- **A requirement** is a `## R<n> <title>` heading. Under it, quote the asker's own words (`>`) when there are any:
  QA tests what was asked, not what was built.
- **An acceptance criterion** is a list line `- AC<n>.<m> <one checkable sentence>`, numbered under its
  requirement. A leading checkbox (`- [ ] AC1.1 …`, `- [x] AC1.1 …`) is allowed and ignored.
- **Ids are stable.** Never renumber; a dropped criterion is struck (`- ~~AC1.4 …~~`) and skipped.
- **Tests name the criteria they check** in their title, such as `test('AC1.2 booking shows a number', …)`. That
  is how QA knows which criteria have no test yet.
- Everything else in the file (notes, tables, pictures) is kept and read by people, not by the scripts.

## Bug report: `qa/bugs/BUG-<n>-<slug>.md`

```markdown
---
qa-web-bug: 1                  # format version, required
id: BUG-3                      # required, unique in the repo
title: A booking with no phone number is confirmed   # required
severity: high                 # required: critical | high | medium | low
status: open                   # required: open | fixed | wontfix
criteria: [AC1.3]              # the criteria it breaks; [] when it breaks none (say why under Actual)
found: 2026-11-16              # date found
pr: 42                         # the pull request it was found on, when there is one
url: http://localhost:3000/book
viewport: mobile               # desktop | mobile
test: qa/e2e/bug-3.spec.mjs    # the regression test that now guards it
screenshots: [qa/bugs/BUG-3-1.png]
---

## Steps
1. Open /book signed out.
2. Choose the first open slot, enter a name, leave the phone empty.
3. Press Book.

## Expected
The booking is refused with a message next to the phone field (AC1.3).

## Actual
The booking is confirmed with booking number 1042.
```

- **Required:** the five front matter keys marked required, and the three sections Steps (a numbered list),
  Expected and Actual.
- **Severity:** critical = data loss, security, or the main flow cannot be done; high = a criterion fails;
  medium = works with a workaround, or a clear accessibility fault; low = cosmetic.
- **One bug, one file.** The developer sets `status: fixed` in the fix; QA confirms it on the next run.
- **Every bug gets a regression test** in the e2e folder, titled with the bug id and the criterion
  (`BUG-3 AC1.3 refuses a booking with no phone`), so it can never come back unseen.
