// Hidden grader: a job that arrives during the slow cleanup (after the first step or after the last) never
// gets its worker killed, and idle workers are still closed with force (a hung tab must not stop the close).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFleet } from './fleet.mjs';
import { closeIdle } from './close.mjs';

for (const at of ['save', 'prune']) {
  test(`a job arriving after ${at} is not killed`, async () => {
    const fleet = createFleet({ cleanupMs: 5 });
    fleet.add('a');
    fleet.add('b');
    await closeIdle(fleet, { onStep: (name, step) => { if (name === 'b' && step === at) fleet.giveJob('b'); } });
    assert.deepEqual(fleet.killed, []);
    assert.ok(fleet.closed.includes('a'));
    assert.ok(!fleet.closed.includes('b'));
  });
}
test('a job for a later worker while an earlier one cleans up', async () => {
  const fleet = createFleet({ cleanupMs: 5 });
  fleet.add('a');
  fleet.add('b');
  await closeIdle(fleet, { onStep: (name, step) => { if (name === 'a' && step === 'prune') fleet.giveJob('b'); } });
  assert.deepEqual(fleet.killed, []);
  assert.deepEqual(fleet.closed, ['a']);
});
test('idle workers still get a forced close', async () => {
  const fleet = createFleet({ cleanupMs: 1 });
  const forced = [];
  const close = fleet.close;
  fleet.close = (name, o = {}) => { forced.push(!!o.force); return close(name, o); };
  fleet.add('a');
  await closeIdle(fleet);
  assert.deepEqual(fleet.closed, ['a']);
  assert.deepEqual(forced, [true]);
});
