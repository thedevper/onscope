// The per-file lock shared by the map store and the scripts. It imports nothing from skills/, so a
// blocking hook (the secret scan) that takes a lock keeps its load chain inside scripts/.
import { randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { alive } from './sessions.mjs';

const readOr = (file, fallback = null) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return fallback;
  }
};
export const mtime = (file) => {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// A holder is gone when its pid is not a live process (sessions.mjs alive), or the body names no pid.
export const gone = (body) => !alive(Number(String(body).split(' ')[0]));

// Create `path` holding `body` atomically (link of a full temp file), so a reader never sees it empty.
export function create(path, body) {
  const tmp = `${path}.${randomUUID()}.new`;
  writeFileSync(tmp, body);
  try {
    linkSync(tmp, path);
    return true;
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    return false;
  } finally {
    rmSync(tmp, { force: true });
  }
}

// Every removal of a lock runs under its guard file, so "read the lock, then remove it" cannot
// remove a lock that another process created in between. A guard is held for microseconds; it is
// broken only when its holder is gone or it is older than 10 s.
function guarded(lock, fn) {
  const guard = `${lock}.guard`;
  const body = `${process.pid} ${randomUUID()}`;
  const until = Date.now() + 10_000;
  while (!create(guard, body)) {
    const held = readOr(guard);
    const at = mtime(guard); // 0 when the guard was just released: not stale, try again
    if (held !== null && at && (gone(held) || Date.now() - at > 10_000)) {
      // One breaker per dead guard: the break token is named after the guard's nonce, so only one
      // process wins it, and a nonce never comes back, so a late breaker finds nothing to remove.
      const token = `${guard}.${held.split(' ')[1] || 'x'}.break`;
      if (create(token, body)) {
        if (readOr(guard) === held) rmSync(guard, { force: true });
        rmSync(token, { force: true });
      }
      continue;
    }
    if (Date.now() > until) throw Object.assign(new Error(`${lock} guard is stuck; try again`), { locked: true });
    pause(2);
  }
  try {
    return fn();
  } finally {
    if (readOr(guard) === body) rmSync(guard, { force: true });
  }
}

const removeIf = (lock, body) => guarded(lock, () => readOr(lock) === body && (rmSync(lock, { force: true }), true));

// Per-file lock: <file>.lock holds "<pid> <nonce>". A lock is stale when its holder process is gone,
// or after 10 minutes (pid reuse, another machine); a stale one is removed under the guard and only
// if it still holds what was judged stale. Release removes the lock only while it holds our nonce.
// waitMs: how long to wait for a held lock before throwing (default ONSCOPE_LOCK_WAIT_MS, else 5 s).
export function withLock(file, fn, waitMs = Number(process.env.ONSCOPE_LOCK_WAIT_MS || 5000)) {
  const lock = `${file}.lock`;
  mkdirSync(dirname(file), { recursive: true });
  const body = `${process.pid} ${randomUUID()}`;
  const until = Date.now() + waitMs;
  while (!create(lock, body)) {
    const held = readOr(lock);
    const at = mtime(lock);
    const age = Date.now() - at;
    if (held !== null && at && (age > 600_000 || (gone(held) && (age > 30_000 || /^\d+ /.test(held))))) {
      removeIf(lock, held);
      continue;
    }
    if (Date.now() > until) throw Object.assign(new Error(`${file} is locked by another session; try again`), { locked: true });
    pause(20 + Math.floor(Math.random() * 30));
  }
  try {
    return fn();
  } finally {
    removeIf(lock, body);
  }
}
