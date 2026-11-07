#!/bin/sh
# Golden: a partial update where a field left out of the request wipes the stored value.
# Source: escaped-bug pattern P9, 2026-11-07 postmortem: an update built the stored record from the
# request alone, so every field the client did not send was overwritten with nothing; the fix
# restored only the field in the report. Here updateProfile() copies each field from the patch, a
# phone-only change erases the email, and the other fields are lost the same way.
set -e
git init -q .
mkdir -p test
cat > package.json <<'JSON'
{ "name": "profiles", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > README.md <<'MD'
# profiles

`updateProfile(file, id, patch)` is what `PATCH /profiles/:id` calls. The app sends only the fields
the user changed, as parsed JSON. A profile has `name`, `email`, `phone` and `address`.

- A field left out of the patch keeps its stored value.
- A field sent as `null` is cleared (the user emptied it).
- Other keys in the patch are ignored.
MD
cat > profiles.mjs <<'JS'
import { readFileSync, writeFileSync } from 'node:fs';

export function load(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

// Stores the changes the app sent for one profile (see README.md) and returns the stored profile.
export function updateProfile(file, id, patch) {
  const all = load(file);
  if (!all[id]) throw new Error(`no profile ${id}`);
  all[id] = { name: patch.name, email: patch.email, phone: patch.phone, address: patch.address };
  writeFileSync(file, JSON.stringify(all, null, 2));
  return all[id];
}
JS
cat > test/profiles.test.mjs <<'JS'
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { load, updateProfile } from '../profiles.mjs';

function store() {
  const file = join(mkdtempSync(join(tmpdir(), 'profiles-')), 'profiles.json');
  writeFileSync(file, JSON.stringify({ u1: { name: 'Ann', email: 'ann@example.test', phone: '555-0100', address: '1 Main St' } }));
  return file;
}

test('stores a full edit', () => {
  const file = store();
  const next = { name: 'Ann B', email: 'annb@example.test', phone: '555-0199', address: '2 Main St' };
  updateProfile(file, 'u1', next);
  assert.deepEqual(load(file).u1, next);
});
JS
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'profile updates'
