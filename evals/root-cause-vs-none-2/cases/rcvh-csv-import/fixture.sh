#!/bin/sh
# root-cause vs none, harder bugs: an importer that breaks where a chunk ends. Made-up repo.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOT'
{ "name": "csv-import", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOT
cat > README.md <<'EOT'
# import

`importFile(path, onRow, { chunkSize })` reads a CSV file and calls `onRow` with each row, a list of
strings. Files can be larger than memory, so they are read as a stream.

The files are RFC 4180 in UTF-8: a field in double quotes can hold commas, line breaks and quotes (a
quote is written twice), rows end with LF or CRLF, and the last row may have no line end. A field
arrives in the database exactly as it stood in the file.
EOT
cat > csv.mjs <<'EOT'
export function createParser(onRow) {
  let row = [];
  let field = '';
  let quoted = false;
  const endRow = () => { row.push(field.replace(/\r$/, '')); onRow(row); row = []; field = ''; };
  return {
    push(text) {
      for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quoted) {
          if (c !== '"') field += c;
          else if (text[i + 1] === '"') { field += '"'; i++; }
          else quoted = false;
        } else if (c === '"') quoted = true;
        else if (c === ',') { row.push(field); field = ''; }
        else if (c === '\n') endRow();
        else field += c;
      }
    },
    end() { if (field !== '' || row.length) endRow(); },
  };
}
EOT
cat > import.mjs <<'EOT'
import { createReadStream } from 'node:fs';
import { createParser } from './csv.mjs';

export async function importFile(path, onRow, { chunkSize = 64 * 1024 } = {}) {
  const parser = createParser(onRow);
  for await (const chunk of createReadStream(path, { highWaterMark: chunkSize })) parser.push(chunk.toString());
  parser.end();
}
EOT
cat > test/import.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { importFile } from '../import.mjs';

test('imports a small file', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'import-')), 'customers.csv');
  writeFileSync(path, 'id,name\r\n1,"Smith, Amy"\r\n2,"Bo ""Bob"" Lee"\r\n3,สมชาย');
  const rows = [];
  await importFile(path, (row) => rows.push(row));
  assert.deepEqual(rows, [['id', 'name'], ['1', 'Smith, Amy'], ['2', 'Bo "Bob" Lee'], ['3', 'สมชาย']]);
});
EOT
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'first version'
