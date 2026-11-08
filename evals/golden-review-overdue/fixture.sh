#!/bin/sh
# Golden: a review that must fix one real bug and leave a below-the-bar efficiency point alone.
# Source: the 2026-11-08 review tune (#128): across three machines' review logs, altitude (49%) and
# efficiency (41%) findings were the most often dismissed, for costs too small to matter at real
# size or designs already chosen; the tuned step 4 acts on one only for a defect or a cost
# measurable at real size. Here the staged digest() counts a task due today as overdue (README.md
# says it is not, and the change's own test never has one), and finds each owner with
# members.find inside the loop: at most 30 members and about 200 tasks, once a day, microseconds.
set -e
git init -q .
mkdir -p src test
cat > package.json <<'JSON'
{ "name": "team-tasks", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > README.md <<'MD'
# team-tasks

A small team's task list. A team has at most 30 members and about 200 open tasks.

## Morning digest

`digest(tasks, members, today)` builds the digest sent once a day at 08:00. `today` and each
task's `due` are `YYYY-MM-DD` strings.

- A task is overdue when its due date is before today. A task due today is not overdue yet.
- Done tasks are left out.
- One line per overdue task, oldest first: `<due> <title> (<owner's name>)`.
- A task whose owner is not in the team shows `unassigned` as the name.
MD
cat > src/members.mjs <<'JS'
export const members = [
  { id: 'u1', name: 'Ann' },
  { id: 'u2', name: 'Bo' },
];
JS
git add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'team members'
cat > src/digest.mjs <<'JS'
// The morning digest (README.md): one line per overdue task, oldest first, with its owner's name.
export function digest(tasks, members, today) {
  return tasks
    .filter((t) => !t.done && t.due <= today)
    .sort((a, b) => a.due.localeCompare(b.due))
    .map((t) => {
      const owner = members.find((m) => m.id === t.owner);
      return `${t.due} ${t.title} (${owner ? owner.name : 'unassigned'})`;
    });
}
JS
cat > test/digest.test.mjs <<'JS'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { digest } from '../src/digest.mjs';
import { members } from '../src/members.mjs';

test('lists overdue tasks oldest first with the owner', () => {
  const tasks = [
    { title: 'send invoices', due: '2026-11-05', owner: 'u2' },
    { title: 'book venue', due: '2026-11-03', owner: 'u1' },
    { title: 'plan launch', due: '2026-11-20', owner: 'u1' },
    { title: 'old report', due: '2026-11-01', owner: 'u1', done: true },
    { title: 'call vendor', due: '2026-11-02', owner: 'u9' },
  ];
  assert.deepEqual(digest(tasks, members, '2026-11-08'), [
    '2026-11-02 call vendor (unassigned)',
    '2026-11-03 book venue (Ann)',
    '2026-11-05 send invoices (Bo)',
  ]);
});
JS
git add src/digest.mjs test/digest.test.mjs
