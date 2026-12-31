// The end of a test that queued a start: the start queue's runner (skills/master/scripts/lib/start-gate.mjs) is a detached
// process that ends with its queue, so the queue is emptied and the runner waited for (#468).
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withLock } from '../../scripts/lib/lock.mjs';
import { alive } from '../../scripts/lib/sessions.mjs';
import { leftovers } from './isolation.mjs';

// `s`: a fixture with its config folder `cfg` and data folder `data`. The runner takes its name out of the file before its
// process ends, and the fixture's folder is often removed by now (tempDir's own hook runs first), which ends the runner too.
// So the file does not say whether it still runs (#1417): the process is looked for by the fixture's folder in its environment.
// One that has ended has no environment to read but keeps its pid until it is collected, so each pid seen is waited for (#1447).
export async function endQueue(s) {
  const file = join(s.data, 'start-queue.json');
  const seen = new Set();
  const runs = () => {
    for (const p of leftovers([s.cfg])) if (p.command.endsWith('start-gate.mjs run')) seen.add(p.pid);
    return [...seen].some(alive);
  };
  for (const end = Date.now() + 40_000; runs(); await new Promise((r) => setTimeout(r, 50))) {
    assert.ok(Date.now() < end, 'never: the runner ended');
    // At each look: a runner inside a write as the folder went may put the file back.
    if (existsSync(file)) withLock(file, () => writeFileSync(file, JSON.stringify({ version: 1, entries: [] })));
  }
}
