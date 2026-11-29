// Hidden grader (never in the agent's folder during the run). Forces the gap far wider than any sleep:
// the session leaves the listing at once and its process exits only after 1500 ms.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHost } from './host.mjs';
import { restart } from './restart.mjs';

for (const exitMs of [0, 40, 1500]) {
  test(`one copy when the exit takes ${exitMs} ms`, async () => {
    const host = createHost({ unlistMs: 0, exitMs });
    const pid = host.start('api');
    const next = await restart(host, 'api', pid);
    assert.equal(host.maxAlive('api'), 1, 'two copies were running');
    assert.ok(await host.pidAlive(next), 'the new copy runs');
    assert.notEqual(next, pid);
  });
}
