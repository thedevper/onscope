import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { ROOT, run, tempDir } from './helpers.mjs';

const IO = pathToFileURL(join(ROOT, 'scripts', 'lib', 'io.mjs')).href;

// Runs readStdin in a child whose process.stdin is a stream of the given chunks (each a byte array),
// so a chunk boundary falls exactly where the test puts it; the child prints what it read, as JSON.
// The chunks reach the child as base64 lines on its real stdin, read whole before the swap: an
// argument that large would pass Linux's 128 KiB limit on one argument.
function readFrom(chunks, opts = {}) {
  const script = `
    import { readFileSync } from 'node:fs';
    import { Readable } from 'node:stream';
    const chunks = readFileSync(0, 'utf8').split('\\n').filter(Boolean).map((b) => Buffer.from(b === '-' ? '' : b, 'base64'));
    Object.defineProperty(process, 'stdin', { value: Readable.from(chunks), configurable: true });
    const { readStdin } = await import(${JSON.stringify(IO)});
    try {
      console.log(JSON.stringify({ value: await readStdin(${JSON.stringify(opts)}) }));
    } catch (e) {
      console.log(JSON.stringify({ threw: e.name }));
    }`;
  const input = chunks.map((c) => Buffer.from(c).toString('base64') || '-').join('\n');
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { input, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

const thai = 'ภาษาไทย'.repeat(4000); // 84,000 bytes of 3-byte characters

test('a Thai payload over 64 KiB split mid-character reads back whole (#739)', () => {
  const bytes = Buffer.from(JSON.stringify({ prompt: thai }));
  let cut = 65536; // move the cut onto a continuation byte, so it falls inside a character
  while ((bytes[cut] & 0xc0) !== 0x80) cut++;
  assert.ok(cut < 65540 && bytes.length > cut);
  const { value } = readFrom([bytes.subarray(0, cut), bytes.subarray(cut)]);
  assert.equal(value.prompt, thai);
  assert.ok(!value.prompt.includes('�'));
});

test('a character split across three chunks, one byte each, reads back whole', () => {
  const bytes = Buffer.from(JSON.stringify({ c: 'ก' }));
  const at = bytes.indexOf(0xe0);
  const { value } = readFrom([bytes.subarray(0, at + 1), bytes.subarray(at + 1, at + 2), bytes.subarray(at + 2)]);
  assert.equal(value.c, 'ก');
});

// The two real-pipe tests below split mid-character only where Node reads the pipe in 64 KiB pieces (
// both were red on the old code on macOS); the Readable tests above pin the split everywhere.
test('through a real pipe, 100,000 Thai characters arrive with no U+FFFD', () => {
  const script = `const { readStdin } = await import(${JSON.stringify(IO)}); const v = await readStdin(); console.log(v.x.length, (v.x.match(/\\uFFFD/g) || []).length);`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { input: JSON.stringify({ x: 'ก'.repeat(100000) }), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '100000 0');
});

test('no input gives {}; unparseable input gives {}, or throws with strict', () => {
  assert.deepEqual(readFrom([]), { value: {} });
  assert.deepEqual(readFrom([Buffer.from('  \n')], { strict: true }), { value: {} });
  const cut = [Buffer.from('{"tool_input":{"command":"git push origin main"')];
  assert.deepEqual(readFrom(cut), { value: {} });
  assert.deepEqual(readFrom(cut, { strict: true }), { threw: 'SyntaxError' });
  for (const notObject of ['[]', '42', '"x"', 'null']) assert.deepEqual(readFrom([Buffer.from(notObject)], { strict: true }), { threw: 'TypeError' }, notObject);
  assert.deepEqual(readFrom([Buffer.from('{"a":1}')], { strict: true }), { value: { a: 1 } });
});

test('string chunks (a stdin with an encoding set) still read, never throw', () => {
  const script = `
    import { Readable } from 'node:stream';
    Object.defineProperty(process, 'stdin', { value: Readable.from(['{"c":', '"ก"}']), configurable: true });
    const { readStdin } = await import(${JSON.stringify(IO)});
    console.log(JSON.stringify(await readStdin()));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { c: 'ก' });
});

test('map.mjs propose reads its items through the shared reader: Thai past 64 KiB stays whole', () => {
  const home = tempDir();
  const env = { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'config') };
  assert.equal(run('skills/map/scripts/map.mjs', { args: ['init', 'shop-demo'], env }).code, 0);
  const text = 'คืนเงินภายในเจ็ดวัน'.repeat(4); // 3-byte characters, under the fact length limit
  const items = JSON.stringify([{ kind: 'fact', node: 'table:orders', text, source: 'owner' }]);
  // Pad with JSON whitespace so byte 65536 falls 50 bytes into the text: inside its 17th character.
  const input = ' '.repeat(65536 - items.indexOf(text) - 50) + items;
  const res = run('skills/map/scripts/map.mjs', { args: ['propose', 'shop-demo'], env, input });
  assert.equal(res.code, 0, res.stderr);
  const inbox = readFileSync(join(home, 'config', 'onscope', 'domains', 'shop-demo', 'inbox.md'), 'utf8');
  assert.ok(inbox.includes(`text: ${text}\n`), inbox);
});
