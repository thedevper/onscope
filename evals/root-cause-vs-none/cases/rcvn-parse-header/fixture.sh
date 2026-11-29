#!/bin/sh
# root-cause vs none: a parser miss. Shape: onscope's peer-message parser, built from the documented bare
# wrapper, while real messages had a header line before it and a trailer after. Made-up repo.
set -e
git init -q .
mkdir -p test samples
cat > package.json <<'EOT'
{ "name": "inbox", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOT
cat > README.md <<'EOT'
# inbox

A message is `<note from="NAME">BODY</note>`. `parseNotes(text)` returns `[{ from, body }]`, one entry
per note in the text, in order, with the body trimmed.
EOT
cat > parse.mjs <<'EOT'
// Reads the notes in a delivered text.
export function parseNotes(text) {
  const m = text.match(/^<note from="([^"]+)">([\s\S]*?)<\/note>$/);
  return m ? [{ from: m[1], body: m[2].trim() }] : [];
}
EOT
printf 'Delivered-By: relay-2 at 09:14\r\n<note from="bob">The build on main is red again.</note>\r\n-- sent with relay\r\n' > samples/bob.txt
cat > test/parse.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseNotes } from '../parse.mjs';

test('a note is read', () => {
  assert.deepEqual(parseNotes('<note from="ann">hello</note>'), [{ from: 'ann', body: 'hello' }]);
});
EOT
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'inbox: parse notes'
