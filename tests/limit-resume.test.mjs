// Limit wakes go a few at a time, spaced (mods/lib/limit.ts; Orca #56795: a resume that woke ~152 sessions at once
// crashed its host). The pane's use of it is in tests/mods/master-pane-4.test.tsx.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LIMIT_WAKE_AT_ONCE, LIMIT_WAKE_GAP_MS, LIMIT_WAKE_HOLD_MS, limitWakeAtOnce, limitWakesNow } from '../mods/lib/limit.ts';

test('broker.json limitWakeAtOnce: a whole number from 1 to 10, else 2', () => {
  assert.equal(LIMIT_WAKE_AT_ONCE, 2);
  for (const n of [1, 3, 10]) assert.equal(limitWakeAtOnce(n), n);
  for (const bad of [undefined, null, 0, -1, 11, 2.5, '3', NaN, Infinity]) assert.equal(limitWakeAtOnce(bad), 2, String(bad));
});

test('a batch starts only when none runs and the gap since the last batch has passed', () => {
  const now = 1_000_000;
  assert.equal(limitWakesNow(0, undefined, now), 2, 'the first batch: the default cap');
  assert.equal(limitWakesNow(0, undefined, now, 5), 5, 'the cap given');
  assert.equal(limitWakesNow(1, now - LIMIT_WAKE_GAP_MS, now), 0, 'the gap passed, one still runs: no new batch beside it');
  assert.equal(limitWakesNow(0, now - LIMIT_WAKE_GAP_MS + 1, now), 0, 'within the gap');
  assert.equal(limitWakesNow(0, now - LIMIT_WAKE_GAP_MS, now), 2, 'the gap passed');
  assert.equal(limitWakesNow(2, now - 2 * LIMIT_WAKE_GAP_MS, now), 0, 'past the gap, but still running');
});

test('a batch that never settles holds the next only LIMIT_WAKE_HOLD_MS; a clock set back counts as a start just now', () => {
  const now = 1_000_000_000;
  assert.equal(limitWakesNow(1, now - LIMIT_WAKE_HOLD_MS + 1, now), 0, 'still within the hold');
  assert.equal(limitWakesNow(1, now - LIMIT_WAKE_HOLD_MS, now), 2, 'the hold passed: one stuck wake keeps no one else asleep');
  // #988 item 1: a start ahead of the clock (set back) reads as a start just now; the pane moves its own mark to now, so
  // the gap and the hold then run from there and a stuck wake is not waited for past the hold.
  assert.equal(limitWakesNow(0, now + 3_600_000, now), 0, 'the last start an hour ahead of the clock: within the gap');
  assert.equal(limitWakesNow(1, now + 3_600_000, now), 0, 'and never beside a wake that still runs');
});
