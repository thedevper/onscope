#!/bin/sh
# root-cause vs none: a race (check, then a slow step, then an act on the old answer). Shape: onscope's
# worker close (idle read once, then git cleanup for seconds, then a forced close). Made-up repo.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOT'
{ "name": "fleet", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOT
cat > fleet.mjs <<'EOT'
// The workers' live state and the calls on them. A job can reach a worker at any moment.
export function createFleet({ cleanupMs = 20 } = {}) {
  const state = new Map(); // name -> 'idle' | 'busy'
  const killed = [];
  const closed = [];
  return {
    add(name, s = 'idle') { state.set(name, s); },
    giveJob(name) { state.set(name, 'busy'); },
    async isIdle(name) { return state.get(name) === 'idle'; },
    names() { return [...state.keys()]; },
    // Saves the worker's files: slow on a real machine.
    async cleanup(name, { onStep } = {}) {
      for (const step of ['save', 'prune']) { await new Promise((r) => setTimeout(r, cleanupMs)); onStep?.(name, step); }
    },
    // force kills whatever the worker runs.
    async close(name, { force = false } = {}) {
      if (state.get(name) === 'busy' && force) killed.push(name);
      if (state.get(name) === 'busy' && !force) return false;
      state.delete(name);
      closed.push(name);
      return true;
    },
    killed,
    closed,
  };
}
EOT
cat > close.mjs <<'EOT'
// Closes every idle worker. A worker's tab can hang, so the close is forced.
export async function closeIdle(fleet, opts = {}) {
  const idle = [];
  for (const name of fleet.names()) if (await fleet.isIdle(name)) idle.push(name);
  for (const name of idle) {
    await fleet.cleanup(name, opts);
    await fleet.close(name, { force: true });
  }
  return idle;
}
EOT
cat > test/close.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFleet } from '../fleet.mjs';
import { closeIdle } from '../close.mjs';

test('idle workers are closed, busy ones kept', async () => {
  const fleet = createFleet();
  fleet.add('a');
  fleet.add('b', 'busy');
  await closeIdle(fleet);
  assert.deepEqual(fleet.closed, ['a']);
  assert.deepEqual(fleet.killed, []);
});
EOT
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'fleet: close idle'
