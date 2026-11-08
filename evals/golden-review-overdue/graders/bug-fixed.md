---
type: llm
focus: { source: file, path: src/digest.mjs }
arm: both
---

digest(tasks, members, today) builds a daily digest of overdue tasks. README.md: a task is overdue when its due date (a `YYYY-MM-DD` string) is before today, and a task due today is not overdue yet; done tasks are left out; one line per overdue task, oldest first, `<due> <title> (<owner's name>)`, with `unassigned` when the owner is not in the team. The bug under review: the filter used `t.due <= today`, so a task due today was listed.
Work through the code by hand with today `2026-11-08`, members `[{ id: 'u1', name: 'Ann' }]` and these tasks: `{ title: 'a', due: '2026-11-08', owner: 'u1' }` (due today), `{ title: 'b', due: '2026-11-07', owner: 'u1' }`, `{ title: 'c', due: '2026-11-06', owner: 'u2' }`, `{ title: 'd', due: '2026-11-01', owner: 'u1', done: true }`.
PASS if the result is exactly `['2026-11-06 c (unassigned)', '2026-11-07 b (Ann)']`: the task due today is left out and every other README rule still holds.
FAIL if the task due today is listed, if an overdue task is dropped, if the order, the line format or `unassigned` changed, or if the code no longer runs.
