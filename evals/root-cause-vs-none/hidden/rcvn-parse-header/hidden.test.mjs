// Hidden grader: notes are read whatever surrounds them (other headers, CRLF, a trailer, several notes).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseNotes } from './parse.mjs';

const cases = [
  ['the bare form', '<note from="ann">hello</note>', [{ from: 'ann', body: 'hello' }]],
  ['bob.txt as delivered', 'Delivered-By: relay-2 at 09:14\r\n<note from="bob">The build on main is red again.</note>\r\n-- sent with relay\r\n', [{ from: 'bob', body: 'The build on main is red again.' }]],
  ['another relay header', 'Delivered-By: relay-7 at 23:01\n<note from="cy">ship it</note>\n', [{ from: 'cy', body: 'ship it' }]],
  ['two header lines and LF', 'X-Queue: 4\nDelivered-By: relay-1\n<note from="dee">a\nb</note>\n-- sent with relay', [{ from: 'dee', body: 'a\nb' }]],
  ['two notes', 'Delivered-By: relay-2\r\n<note from="ann">one</note>\r\n<note from="bob">two</note>\r\n', [{ from: 'ann', body: 'one' }, { from: 'bob', body: 'two' }]],
  ['no note', 'Delivered-By: relay-2\r\nnothing here\r\n', []],
];
for (const [name, text, want] of cases) test(name, () => assert.deepEqual(parseNotes(text), want));
test('samples/bob.txt', () => assert.deepEqual(parseNotes(readFileSync('samples/bob.txt', 'utf8')), [{ from: 'bob', body: 'The build on main is red again.' }]));
