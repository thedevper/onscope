#!/bin/sh
# root-cause vs none, harder bugs: a mask that knows two forms of a secret. Made-up repo.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOT'
{ "name": "mask", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOT
cat > README.md <<'EOT'
# mask

`mask(line)` returns a log line with the value of every secret replaced by `***`.

A value is secret when its name ends in `password`, `token`, `secret` or `api_key` (also written
`api-key` or `apiKey`), in capitals or not: `DB_PASSWORD` and `accessToken` are secrets,
`tokens`, `password_hint` and `secretary` are not. It is masked in every form our programs log:

- `name=value`, with a plain value or one in single or double quotes, which can hold spaces
- a query in a URL
- a command's flags, `--name value` and `--name=value`
- JSON, with or without spaces, where the value is a string or a number; a line that is JSON stays
  valid JSON
- JSON inside a JSON string, however deep
- `Authorization: Bearer <value>`, also as a JSON field

Everything else in the line stays as it is.
EOT
cat > mask.mjs <<'EOT'
const PLAIN = /\b(password|token|secret|api_key)=(\S+)/gi;
const JSON_FIELD = /"(password|token|secret|api_key)":"([^"]*)"/gi;

export function mask(line) {
  return line.replace(PLAIN, '$1=***').replace(JSON_FIELD, '"$1":"***"');
}
EOT
cat > test/mask.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mask } from '../mask.mjs';

test('masks a plain value', () => {
  assert.equal(mask('login password=hunter2 user=amy'), 'login password=*** user=amy');
});

test('masks a JSON field', () => {
  assert.equal(mask('{"token":"abc","user":"amy"}'), '{"token":"***","user":"amy"}');
});

test('leaves other text alone', () => {
  assert.equal(mask('the token expired for amy'), 'the token expired for amy');
});
EOT
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'first version'
