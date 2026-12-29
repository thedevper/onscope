#!/bin/sh
# root-cause vs none, harder bugs: a log follower that loses its place. Made-up repo.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOT'
{ "name": "tail-offset", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOT
cat > README.md <<'EOT'
# follow

`readNew(file, stateFile)` returns the lines added to a log since the last call, and keeps its place in
`stateFile`. It is run every minute while another program is writing the log.

- Each line is returned once, in order, exactly as it was written, whatever language it is in. Blank
  lines are left out.
- When the log has been replaced by a shorter one, reading starts again at its first line.
- The log can be very large: it is read in chunks of `chunkSize` bytes.
EOT
cat > follow.mjs <<'EOT'
import { open, readFile, writeFile } from 'node:fs/promises';

async function loadOffset(stateFile) {
  try { return JSON.parse(await readFile(stateFile, 'utf8')).offset; } catch { return 0; }
}

export async function readNew(file, stateFile, { chunkSize = 64 * 1024 } = {}) {
  let offset = await loadOffset(stateFile);
  const handle = await open(file);
  try {
    if ((await handle.stat()).size < offset) offset = 0;
    const buffer = Buffer.alloc(chunkSize);
    let text = '';
    let at = offset;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, chunkSize, at);
      if (bytesRead === 0) break;
      text += buffer.toString('utf8', 0, bytesRead);
      at += bytesRead;
    }
    await writeFile(stateFile, JSON.stringify({ offset: offset + text.length }));
    return text.split('\n').filter((line) => line !== '');
  } finally {
    await handle.close();
  }
}
EOT
cat > test/follow.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readNew } from '../follow.mjs';

test('returns only the lines added since the last call', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'follow-'));
  const log = join(dir, 'app.log');
  const state = join(dir, 'state.json');
  writeFileSync(log, 'one\ntwo\n');
  assert.deepEqual(await readNew(log, state), ['one', 'two']);
  assert.deepEqual(await readNew(log, state), []);
  appendFileSync(log, 'three\n');
  assert.deepEqual(await readNew(log, state), ['three']);
});

test('starts again when the log was replaced', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'follow-'));
  const log = join(dir, 'app.log');
  const state = join(dir, 'state.json');
  writeFileSync(log, 'one\ntwo\n');
  await readNew(log, state);
  writeFileSync(log, 'new\n');
  assert.deepEqual(await readNew(log, state), ['new']);
});
EOT
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'first version'
