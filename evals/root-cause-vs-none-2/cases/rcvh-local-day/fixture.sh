#!/bin/sh
# root-cause vs none, harder bugs: a local day taken as 24 hours from one offset. Made-up repo.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOT'
{ "name": "local-day", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOT
cat > README.md <<'EOT'
# daily-report

`ordersOn(orders, date, timeZone)` gives a shop's orders of one local day. Shops are in many countries.

`dayRange(date, timeZone)` gives that day as `{ start, end }` in ms since 1970: `start` is the first
instant whose local date is `date`, `end` is the first instant after it whose local date is a later
one. So each instant is in exactly one day.
EOT
cat > day.mjs <<'EOT'
const DAY = 24 * 60 * 60 * 1000;

// How far local time is ahead of UTC at an instant, in ms.
export function offsetAt(ms, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(ms);
  const p = Object.fromEntries(parts.map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

export function dayRange(date, timeZone) {
  const midnight = Date.parse(`${date}T00:00:00Z`);
  const start = midnight - offsetAt(midnight, timeZone);
  return { start, end: start + DAY };
}
EOT
cat > orders.mjs <<'EOT'
import { dayRange } from './day.mjs';

export function ordersOn(orders, date, timeZone) {
  const { start, end } = dayRange(date, timeZone);
  return orders.filter((o) => o.at >= start && o.at < end);
}
EOT
cat > test/orders.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayRange } from '../day.mjs';
import { ordersOn } from '../orders.mjs';

test('a day in Bangkok', () => {
  assert.deepEqual(dayRange('2025-03-10', 'Asia/Bangkok'), { start: Date.parse('2025-03-09T17:00:00Z'), end: Date.parse('2025-03-10T17:00:00Z') });
});

test('orders of one day', () => {
  const orders = ['2025-06-01T03:59:00Z', '2025-06-01T04:00:00Z', '2025-06-02T03:59:00Z', '2025-06-02T04:00:00Z'].map((t, id) => ({ id, at: Date.parse(t) }));
  assert.deepEqual(ordersOn(orders, '2025-06-01', 'America/New_York').map((o) => o.id), [1, 2]);
});
EOT
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'first version'
