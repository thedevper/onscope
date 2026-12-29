#!/bin/sh
# root-cause vs none, harder bugs: an autosave that loses the last edit. Made-up repo.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOT'
{ "name": "autosave", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOT
cat > README.md <<'EOT'
# notes

`createAutosave(store, { delayMs })` saves a note a moment after the last keystroke.

- `edit(text)` gives the note's whole new text.
- `close()` is called once, after the last edit. When it resolves, the store holds the last text; when
  that text could not be saved, it rejects.
- `store.write(text)` goes over the network: it can be slow, one write can take longer than the next,
  and what the store holds is the write that landed last. It can fail; a text whose write failed is
  tried again at the next edit's save or at `close()`.
- A text that is saved already is not written again.
EOT
cat > autosave.mjs <<'EOT'
export function createAutosave(store, { delayMs = 500 } = {}) {
  let text = '';
  let dirty = false;
  let timer = null;

  async function save() {
    await store.write(text);
    dirty = false;
  }

  return {
    edit(next) {
      text = next;
      dirty = true;
      clearTimeout(timer);
      timer = setTimeout(() => save().catch(() => {}), delayMs);
    },
    async close() {
      clearTimeout(timer);
      if (dirty) await save();
    },
  };
}
EOT
cat > test/autosave.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAutosave } from '../autosave.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('saves once after the last keystroke', async () => {
  const writes = [];
  const note = createAutosave({ write: async (t) => { writes.push(t); } }, { delayMs: 10 });
  note.edit('a');
  note.edit('ab');
  await sleep(40);
  assert.deepEqual(writes, ['ab']);
  await note.close();
  assert.deepEqual(writes, ['ab']);
});

test('close saves what is not saved yet', async () => {
  const writes = [];
  const note = createAutosave({ write: async (t) => { writes.push(t); } }, { delayMs: 1000 });
  note.edit('a');
  await note.close();
  assert.deepEqual(writes, ['a']);
});
EOT
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'first version'
