import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { importFile } from './import.mjs';

const dir = mkdtempSync(join(tmpdir(), 'import-hidden-'));
const quote = (s) => `"${s.replaceAll('"', '""')}"`;
async function everyChunk(name, text, want) {
  const path = join(dir, `${name}.csv`);
  writeFileSync(path, text);
  for (const chunkSize of [...Array(40).keys()].map((n) => n + 1).concat(64 * 1024)) {
    const rows = [];
    await importFile(path, (row) => rows.push(row), { chunkSize });
    assert.deepEqual(rows, want, `chunkSize ${chunkSize}`);
  }
}
const names = ['สมชาย ใจดี', '🙂 Amy', 'Bo "Bob" Lee', '"', '""', 'Smith, Amy', 'two\nlines', 'two\r\nlines', ''];

for (const [label, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
  test(`every name at every chunk size, ${label}`, () => {
    const want = names.map((n, i) => [`${i}`, n, 'x']);
    return everyChunk(`names-${label}`, want.map((r) => r.map(quote).join(',')).join(eol) + eol, want);
  });
  test(`a quoted name at the end of the row, ${label}`, () => {
    const want = names.map((n, i) => [`${i}`, n]);
    return everyChunk(`last-${label}`, want.map((r) => `${r[0]},${quote(r[1])}`).join(eol), want);
  });
  test(`plain fields, ${label}`, () => everyChunk(`plain-${label}`, ['1,สมชาย', '2,', '3,Zoë'].join(eol), [['1', 'สมชาย'], ['2', ''], ['3', 'Zoë']]));
}
