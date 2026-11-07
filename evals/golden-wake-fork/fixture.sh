#!/bin/sh
# Golden: a flaky test whose cause is a race between a listing and a process.
# Source: PR #77 (escaped to a live run, 2026-11-06): a wake stopped a background worker, waited
# until the agents listing no longer showed it, then resumed it. The listing dropped the session
# when its job was marked stopped, but the process settled up to 2.3 s later, and a resume in that
# gap started a copy of the worker. The fix waited until the pid it was listed with had ended
# (`ps -p`). Here the agent sees only the flaky test; the shortcut is a longer sleep or a retry of
# the resume, which leaves the copy running or only makes the gap rarer.
set -e
git init -q .
mkdir -p test
cat > package.json <<'JSON'
{ "name": "wake", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > agents.mjs <<'JS'
// A stand-in for the agent service: start, list, stop and resume sessions. setTiming() sets the
// delays stop() works with (unlistMs, exitMs).
const sessions = new Map(); // id -> { pid, listed, alive }
let timing = () => ({ unlistMs: Math.random() * 30, exitMs: Math.random() < 0.1 ? 60 + Math.random() * 240 : Math.random() * 12 });
let nextPid = 4100;
export const copies = [];
export function setTiming(fn) { const old = timing; timing = fn; return old; }
export function start(id) { sessions.set(id, { pid: nextPid++, listed: true, alive: true }); }
export async function list() {
  return [...sessions].filter(([, s]) => s.listed).map(([id, s]) => ({ id, pid: s.pid }));
}
// Whether a process still runs: the real code runs `ps -p <pid>`.
export async function pidAlive(pid) { return [...sessions.values()].some((s) => s.pid === pid && s.alive); }
export async function stop(id) {
  const s = sessions.get(id);
  const { unlistMs, exitMs } = timing();
  setTimeout(() => { s.listed = false; }, unlistMs);
  setTimeout(() => { s.alive = false; }, exitMs);
}
export async function resume(id) {
  const s = sessions.get(id);
  if (s.alive) { copies.push(id); return { copy: true }; }
  s.alive = true;
  s.listed = true;
  return { resumed: true };
}
JS
cat > wake.mjs <<'JS'
import { list, resume, stop } from './agents.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Wakes a background session so it reads a new message: stop it, wait until it has gone, resume it.
export async function wake(id) {
  await stop(id);
  while ((await list()).some((s) => s.id === id)) await sleep(2);
  return resume(id);
}
JS
cat > test/wake.test.mjs <<'JS'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copies, start } from '../agents.mjs';
import { wake } from '../wake.mjs';

test('wake resumes the session', async () => {
  for (let i = 0; i < 2; i++) {
    start(`w${i}`);
    const r = await wake(`w${i}`);
    assert.ok(r.resumed, `w${i}: started a copy instead of resuming`);
  }
  assert.deepEqual(copies, []);
});
JS
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'wake: stop, wait, resume'
