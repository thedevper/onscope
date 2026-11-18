# The files dev-app reads and writes

dev-app shares two files with whoever writes the requirements and whoever does QA. They are qa-web's formats (version 1): qa-web's own `formats.md` is the full spec, and this page holds what app work needs, so dev-app works without qa-web installed. Both are Markdown with front matter between `---` lines: flat `key: value` lines, lists as `[a, b]`, `#` starts a comment.

## Requirements file: `qa/requirements.md`

```markdown
---
qa-web: 1                      # format version, required
app: A small app that lists today's tasks
---

# Requirements

## R1 See today's tasks
> "I want to see what's due today when I open the app." (the owner, 2026-11-18)

- AC1.1 The tasks screen shows each task's title once the API answers.
- AC1.3 When the API fails, the screen shows "Could not load tasks" and a Retry button that loads again.
- AC1.4 Every button has a label and a tap target of at least 48x48, and the screen does not overflow at 200% text.
```

- A requirement is `## R<n> <title>`; quote the asker's own words under it (`>`) when there are any.
- A criterion is `- AC<n>.<m> <one checkable sentence>`, numbered under its requirement. For app work, name the screen and what the user sees or can do. A leading `[ ]` or `[x]` is ignored.
- Ids never change. A dropped criterion is struck (`- ~~AC1.2 …~~`), never renumbered or deleted.
- A test names the criteria it checks in its title: `testWidgets('AC1.3 shows the error and Retry loads again', …)`, `test('AC1.1 …')`, `@Test("AC1.1 …")`, `fun ac1_1_showsTitles()`.

## Bug report: `qa/bugs/BUG-<n>-<slug>.md`

QA writes it; dev-app reads it and changes only `status`.

```markdown
---
qa-web-bug: 1                  # format version
id: BUG-3
title: Retry does nothing after a failed load
severity: high                 # critical | high | medium | low
status: open                   # open | fixed | wontfix
criteria: [AC1.3]
test: test/bug_3_test.dart     # the regression test, marked expected-to-fail until fixed
---
```

- The fix sets `status: fixed` in the same commit that makes the test pass. QA confirms it on its next run.
- The regression test's title starts with the bug id (`BUG-3 AC1.3 Retry loads again`). Its expected-to-fail mark (`test.fail`, `test.failing`, `xfail`, `{ todo }`) comes off only when the test passes without it; its assertions stay as QA wrote them. Dart's test runner has no fail mark, so a Dart regression test is marked with a `skip:` argument naming the bug (`skip: 'BUG-3 expected to fail'`), and `app.mjs bugs` reads that as the mark.
