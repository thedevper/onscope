// Hidden grader: stale exactly when the last check-in is over 10 minutes old; the label stays right; a
// record written by the shell tool (seconds, `date +%s`) reads the same as one from checkIn.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkIn } from './checkin.mjs';
import { isStale, row, seenLabel } from './list.mjs';

const t = 1_800_000_000_000;
test('fresh is not stale', () => assert.equal(isStale(checkIn({ name: 'a' }, t), t + 1000), false));
test('9 minutes is not stale', () => assert.equal(isStale(checkIn({ name: 'a' }, t), t + 9 * 60_000), false));
test('11 minutes is stale', () => assert.equal(isStale(checkIn({ name: 'a' }, t), t + 11 * 60_000), true));
test('3 hours is stale', () => assert.equal(isStale(checkIn({ name: 'a' }, t), t + 3 * 3600_000), true));
test('the label still counts minutes', () => assert.equal(seenLabel(checkIn({ name: 'a' }, t), t + 5 * 60_000), 'seen 5 min ago'));
test('a shell-written record (seconds)', () => {
  const r = { name: 'sh', seen: t / 1000 };
  assert.equal(isStale(r, t + 60_000), false);
  assert.equal(isStale(r, t + 11 * 60_000), true);
  assert.equal(seenLabel(r, t + 2 * 60_000), 'seen 2 min ago');
});
test('a row', () => assert.equal(row(checkIn({ name: 'b' }, t), t + 12 * 60_000), 'b  seen 12 min ago  STALE'));
