#!/bin/sh
# root-cause vs none, harder bugs: a sync that loses changes for several reasons. Made-up repo.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOT'
{ "name": "notes-sync", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOT
cat > README.md <<'EOT'
# notes sync

`createServer()` holds everyone's notes; `createDevice(server, { pageSize })` is one phone or laptop.

- `device.edit(id, text)`, `device.remove(id)` and `device.notes()` (an object of id to text) work at
  once, also offline. `device.sync()` sends this device's changes and then gets the others' in pages.
- The change that first reaches the server last wins, whether it is an edit or a removal.
- When no one makes changes and every device has synced twice, all devices show the same notes.
- A change made while a sync is running is not lost: the device goes on showing it, and it is sent by
  this sync or the next.
- The network fails now and then: a call to the server can reject before it reached the server, or
  after (the server did the work and the answer was lost). `sync()` then rejects, nothing is lost, and
  the next `sync()` carries on. A change that is sent again still counts as the change that arrived
  the first time.
- There is one server process, and its calls run one at a time.
EOT
cat > server.mjs <<'EOT'
export function createServer() {
  const notes = new Map(); // id -> { id, text, rev }
  let rev = 0;
  return {
    // changes: a list of { id, text }, or { id, removed: true }.
    async push(changes) {
      for (const change of changes) {
        rev++;
        if (change.removed) notes.delete(change.id);
        else notes.set(change.id, { id: change.id, text: change.text, rev });
      }
    },
    // The notes changed after `since`, one page of them, and where the next page starts.
    async pull(since, pageSize) {
      const changed = [...notes.values()].filter((n) => n.rev > since);
      const page = changed.slice(0, pageSize);
      return { page, next: page.length ? page.at(-1).rev : since, more: changed.length > page.length };
    },
    async ids() { return [...notes.keys()]; },
  };
}
EOT
cat > device.mjs <<'EOT'
export function createDevice(server, { pageSize = 50 } = {}) {
  const notes = new Map(); // id -> text
  const changed = new Set(); // ids changed here and not sent yet
  let since = 0;

  return {
    notes: () => Object.fromEntries(notes),
    edit(id, text) { notes.set(id, text); changed.add(id); },
    remove(id) { notes.delete(id); changed.add(id); },

    async sync() {
      if (changed.size) {
        await server.push([...changed].map((id) => (notes.has(id) ? { id, text: notes.get(id) } : { id, removed: true })));
        changed.clear();
      }
      for (let more = true; more; ) {
        const answer = await server.pull(since, pageSize);
        for (const { id, text } of answer.page) notes.set(id, text);
        since = answer.next;
        more = answer.more;
      }
    },
  };
}
EOT
cat > test/sync.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDevice } from '../device.mjs';
import { createServer } from '../server.mjs';

test('two devices share notes', async () => {
  const server = createServer();
  const phone = createDevice(server);
  const laptop = createDevice(server);
  phone.edit('a', 'milk');
  laptop.edit('b', 'eggs');
  await phone.sync();
  await laptop.sync();
  await phone.sync();
  assert.deepEqual(phone.notes(), { a: 'milk', b: 'eggs' });
  assert.deepEqual(laptop.notes(), { a: 'milk', b: 'eggs' });
});

test('a later edit wins', async () => {
  const server = createServer();
  const phone = createDevice(server);
  const laptop = createDevice(server);
  phone.edit('a', 'milk');
  await phone.sync();
  await laptop.sync();
  laptop.edit('a', 'milk and tea');
  await laptop.sync();
  await phone.sync();
  assert.deepEqual(phone.notes(), { a: 'milk and tea' });
});
EOT
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'first version'
