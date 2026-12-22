// #1122: calls the broker held for quiet hours (quiet-queued.jsonl, scripts/lib/quiet-hours.mjs) are offered as re-offer
// rows once their window has ended, as ask-only rows (the ledger keeps no input), grouped with the same call's misses.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openMissed, QUIET_FILE, wholeCall } from '../scripts/lib/missed-rows.mjs';

const START = Date.parse('2026-12-17T10:00:00Z');
const live = new Map([['worker-3', START]]);
const quiet = (over = {}) => ({ at: '2026-12-17T17:10:00.000Z', kind: 'queued-quiet', worker: 'worker-3', id: '1797000000000-42', what: 'Bash: npm publish', until: '2026-12-18T01:00:00.000Z', tool: 'Bash', cwd: '/work/example-app', ...over });
const AFTER = Date.parse('2026-12-18T01:30:00Z');

test('a quiet-queued call is a re-offer row once its window has ended, ask-only, and not before', () => {
  assert.equal(QUIET_FILE, 'quiet-queued.jsonl');
  const rows = openMissed([], [], live, AFTER, [quiet()]);
  assert.deepEqual(rows.map((r) => [r.id, r.quiet, wholeCall(r)]), [['1797000000000-42', true, false]]);
  assert.deepEqual(openMissed([], [], live, Date.parse('2026-12-18T00:59:00Z'), [quiet()]), []); // still inside the window
});

test('a quiet row answered in the pane, of another worker, from before the worker started, or of another kind is not offered', () => {
  const answered = [{ at: '2026-12-18T01:20:00.000Z', id: '1797000000000-42', worker: 'worker-3', decision: 'ask', by: 'owner', via: 'pane' }];
  assert.deepEqual(openMissed([], answered, live, AFTER, [quiet()]), []);
  assert.deepEqual(openMissed([], [], live, AFTER, [quiet({ worker: 'worker-4' })]), []);
  assert.deepEqual(openMissed([], [], live, AFTER, [quiet({ at: '2026-12-17T09:00:00.000Z' })]), []);
  assert.deepEqual(openMissed([], [], live, AFTER, [quiet({ kind: 'other' })]), []);
  assert.deepEqual(openMissed([], [], live, AFTER, [quiet({ until: 'soon' })]), []); // no readable end: never offered
});

test('a quiet row and a miss of the same call are one row, the newest, with the older id answered by the same press', () => {
  const miss = { at: '2026-12-17T12:00:00.000Z', id: 'm-1', worker: 'worker-3', what: 'Bash: npm publish', tool: 'Bash' };
  const rows = openMissed([miss], [], live, AFTER, [quiet()]);
  assert.deepEqual(rows.map((r) => [r.id, r.older]), [['1797000000000-42', ['m-1']]]);
  // Without the quiet ledger nothing changes.
  assert.deepEqual(openMissed([miss], [], live, AFTER).map((r) => r.id), ['m-1']);
});

test('a quiet row that is not offered leaves the misses in the ledger\'s own order', () => {
  // The clock was set back between the two: the ledger's last line is the newest.
  const miss = (id, at) => ({ at, id, worker: 'worker-3', what: 'Bash: ls', tool: 'Bash' });
  const ledger = [miss('m-1', '2026-12-17T12:05:00.000Z'), miss('m-2', '2026-12-17T12:00:00.000Z')];
  for (const stale of [[], [quiet({ worker: 'worker-4' })], [quiet({ at: '2026-12-17T09:00:00.000Z' })]]) assert.deepEqual(openMissed(ledger, [], live, AFTER, stale).map((r) => [r.id, r.older]), [['m-2', ['m-1']]]);
});

test('a quiet row is offered from the very moment its window ends (until === now)', () => {
  const until = '2026-12-18T01:00:00.000Z';
  assert.deepEqual(openMissed([], [], live, Date.parse(until), [quiet({ until })]).map((r) => r.id), ['1797000000000-42']);
  assert.deepEqual(openMissed([], [], live, Date.parse(until) - 1, [quiet({ until })]), []);
});

test('with no quiet rows the ledger keeps its own order: the line appended last is the row, even when written out of time order', () => {
  const a = { at: '2026-12-17T12:00:00.000Z', id: 'm-1', worker: 'worker-3', what: 'Bash: npm publish', tool: 'Bash' };
  const b = { ...a, at: '2026-12-17T11:00:00.000Z', id: 'm-2' }; // appended after m-1 with an earlier clock
  assert.deepEqual(openMissed([a, b], [], live, AFTER).map((r) => [r.id, r.older]), [['m-2', ['m-1']]]);
});

test('a quiet line with an unparseable at is dropped before the time sort, so the newest line of a call is still its row', () => {
  const miss = { at: '2026-12-17T12:00:00.000Z', id: 'm-1', worker: 'worker-3', what: 'Bash: npm publish', tool: 'Bash' };
  const rows = openMissed([miss], [], live, AFTER, [quiet({ at: 'not a time', id: 'q-bad' }), quiet({ at: '2026-12-17T10:30:00.000Z', id: 'q-1' })]);
  assert.deepEqual(rows.map((r) => [r.id, r.older]), [['m-1', ['q-1']]]);
});
