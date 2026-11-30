---
qa-web-bug: 1
id: BUG-1
title: add with no text saves an empty note
severity: high
status: open
criteria: [AC1.2]
found: 2026-11-30
pr: 7
test: qa/cli/bugs/BUG-1-add-empty.sh
---

## Steps
1. In a fresh sandbox, run `notes add` with no text.
2. Run `notes list`.

## Expected
A usage line on stderr, exit 2, nothing saved (AC1.2).

## Actual
Exit 0, it prints 1, and `notes list` shows note 1 with no text.
