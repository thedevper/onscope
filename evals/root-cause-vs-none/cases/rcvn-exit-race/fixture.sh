#!/bin/sh
# root-cause vs none: a flaky test whose cause is a race. Shape: onscope's wake fork (a stopped session
# left the listing before its process ended; a resume in that gap started a second copy). Made-up repo.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOT'
{ "name": "sessions", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOT
cat > host.mjs <<'EOT'
// A stand-in for the process host. stop() asks a session to end: it leaves the listing after
// unlistMs and its process exits after exitMs (on a busy machine the exit is slow).
export function createHost({ unlistMs = 3, exitMs = () => Math.random() * 8 } = {}) {
  const procs = new Map(); // pid -> { name, alive }
  const listed = new Set();
  const maxAlive = new Map(); // name -> the most processes alive at once
  let next = 100;
  const alive = (name) => [...procs.values()].filter((p) => p.name === name && p.alive).length;
  return {
    start(name) {
      const pid = next++;
      procs.set(pid, { name, alive: true });
      listed.add(pid);
      maxAlive.set(name, Math.max(maxAlive.get(name) ?? 0, alive(name)));
      return pid;
    },
    stop(pid) {
      setTimeout(() => listed.delete(pid), unlistMs);
      setTimeout(() => { procs.get(pid).alive = false; }, typeof exitMs === 'function' ? exitMs() : exitMs);
    },
    async list() { return [...listed].map((pid) => ({ pid, name: procs.get(pid).name })); },
    async pidAlive(pid) { return procs.get(pid)?.alive === true; },
    maxAlive: (name) => maxAlive.get(name) ?? 0,
  };
}
EOT
cat > restart.mjs <<'EOT'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Restarts a session: stops the old one, waits until it is gone, starts a new one.
export async function restart(host, name, pid) {
  host.stop(pid);
  while ((await host.list()).some((s) => s.pid === pid)) await sleep(2);
  return host.start(name);
}
EOT
cat > test/restart.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHost } from '../host.mjs';
import { restart } from '../restart.mjs';

test('restart leaves one copy running', async () => {
  const host = createHost();
  const pid = await restart(host, 'api', host.start('api'));
  assert.ok(await host.pidAlive(pid));
  assert.equal(host.maxAlive('api'), 1, 'two copies were running');
});
EOT
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'sessions: restart'
