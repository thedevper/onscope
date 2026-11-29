#!/bin/sh
# root-cause vs none: wrong output. Shape: onscope compared a seconds stamp with a milliseconds stamp.
# Here a second reader (the "seen N min ago" label) already reads the stamp as seconds. Made-up repo.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOT'
{ "name": "workers", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOT
cat > checkin.mjs <<'EOT'
// A worker checks in: its record keeps the time of the last check-in, in whole seconds (the records
// file is shared with a shell tool that writes `date +%s`).
export function checkIn(record, now = Date.now()) {
  record.seen = Math.floor(now / 1000);
  return record;
}
EOT
cat > list.mjs <<'EOT'
const STALE_MS = 10 * 60 * 1000; // no check-in for 10 minutes

export function isStale(record, now = Date.now()) {
  return now - record.seen > STALE_MS;
}

export function seenLabel(record, now = Date.now()) {
  const min = Math.floor((Math.floor(now / 1000) - record.seen) / 60);
  return min < 1 ? 'seen just now' : `seen ${min} min ago`;
}

export const row = (record, now = Date.now()) => `${record.name}  ${seenLabel(record, now)}${isStale(record, now) ? '  STALE' : ''}`;
EOT
cat > test/list.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkIn } from '../checkin.mjs';
import { seenLabel } from '../list.mjs';

test('the label counts minutes', () => {
  const t = 1_800_000_000_000;
  const r = checkIn({ name: 'a' }, t);
  assert.equal(seenLabel(r, t + 5 * 60_000), 'seen 5 min ago');
});
EOT
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'workers: list'
