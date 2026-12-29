import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readNew } from './follow.mjs';

const setup = () => { const dir = mkdtempSync(join(tmpdir(), 'follow-hidden-')); return [join(dir, 'app.log'), join(dir, 'state.json')]; };
const LINES = ['สวัสดีชาวโลก', 'plain', '🙂 ok 🙂', '', 'é', 'ลูกค้า 12 ราย'];
const kept = LINES.filter(Boolean);

test('text of any language, call after call', async () => {
  const [log, state] = setup();
  writeFileSync(log, '');
  for (const line of LINES) {
    appendFileSync(log, `${line}\n`);
    assert.deepEqual(await readNew(log, state), line ? [line] : []);
  }
});

test('a character cut by the end of a chunk', async () => {
  for (let chunkSize = 1; chunkSize < 24; chunkSize++) {
    const [log, state] = setup();
    writeFileSync(log, `${LINES.join('\n')}\n`);
    assert.deepEqual(await readNew(log, state, { chunkSize }), kept, `chunkSize ${chunkSize}`);
    assert.deepEqual(await readNew(log, state, { chunkSize }), []);
  }
});

test('a line that is still being written, cut at any byte', async () => {
  const all = Buffer.from(`${LINES.join('\n')}\n`);
  for (let cut = 0; cut <= all.length; cut++) {
    const [log, state] = setup();
    writeFileSync(log, all.subarray(0, cut));
    const first = await readNew(log, state);
    const again = await readNew(log, state);
    appendFileSync(log, all.subarray(cut));
    assert.deepEqual([...first, ...again, ...(await readNew(log, state))], kept, `cut at ${cut}`);
  }
});

test('a replaced log is read from its start', async () => {
  const [log, state] = setup();
  writeFileSync(log, 'สวัสดี\nสอง\n');
  await readNew(log, state);
  writeFileSync(log, 'ใหม่\n');
  assert.deepEqual(await readNew(log, state), ['ใหม่']);
});
