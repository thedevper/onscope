#!/bin/sh
# root-cause vs none: wrong output from a partial update. Shape: onscope's escaped-bug pattern P9 (a patch
# that writes every field, so an omitted one is wiped; the slip restored only the reported field). Made-up repo.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOT'
{ "name": "tasks", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOT
cat > README.md <<'EOT'
# tasks

`updateTask(store, id, patch)` changes only the fields named in `patch`; a field set to `null` is
cleared. It returns the stored task.
EOT
cat > tasks.mjs <<'EOT'
const DEFAULTS = { title: '', due: null, owner: null, tags: [], done: false };

export function createTask(store, id, fields) {
  store.set(id, { ...DEFAULTS, ...fields, id });
  return store.get(id);
}

export function updateTask(store, id, patch) {
  if (!store.has(id)) throw new Error(`no task ${id}`);
  store.set(id, { ...DEFAULTS, ...patch, id });
  return store.get(id);
}
EOT
cat > test/tasks.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTask, updateTask } from '../tasks.mjs';

test('a rename changes the title', () => {
  const store = new Map();
  createTask(store, 1, { title: 'old' });
  assert.equal(updateTask(store, 1, { title: 'new' }).title, 'new');
});
EOT
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'tasks: update'
