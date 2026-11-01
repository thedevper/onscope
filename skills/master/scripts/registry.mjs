// The worker registry (D/workers.json): an O_EXCL lock around every read-modify-write, and the
// SessionStart claim. `claude --bg` picks its own session id (spike S-b1: --session-id is ignored), so
// worker.mjs registers the entry with session null and a one-time claim token, and starts the worker with
// that token in its --settings env. The worker's SessionStart hook (scripts/session-start.mjs) fills in
// the session id only when its env carries the token, so an owner session opened in the same worktree
// never claims it. A claim also writes D/sessions/<session id> (0600), which tells the broker this
// session is onscope's even when the registry later cannot be read.
// Run directly, this file is that claim: node registry.mjs < SessionStart input.
import { closeSync, linkSync, mkdirSync, openSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readJson, readStdin, writeJsonAtomic } from '../../../scripts/lib/io.mjs';
import { dataDir } from '../../../scripts/lib/paths.mjs';

const STALE_MS = 30000;
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
export const registryPath = () => join(dataDir(), 'workers.json');
export const readRegistry = () => readJson(registryPath()) ?? { version: 1, workers: [] };
// Only a plain session id is ever used as a file name.
export const markerPath = (session) => (/^[A-Za-z0-9-]{1,100}$/.test(session ?? '') ? join(dataDir(), 'sessions', session) : null);

// Take over a stale lock without stealing a fresh one: move it aside, confirm it is the same file
// (inode and mtime) that was judged stale, and put it back if another writer replaced it meanwhile.
function takeStale(lockPath, seen) {
  const aside = `${lockPath}.${process.pid}.${Date.now()}`;
  try {
    renameSync(lockPath, aside);
  } catch {
    return;
  }
  const now = statSync(aside);
  if (now.ino !== seen.ino || now.mtimeMs !== seen.mtimeMs) {
    try {
      linkSync(aside, lockPath);
    } catch {}
  }
  rmSync(aside, { force: true });
}

function lock(path) {
  const lockPath = `${path}.lock`;
  const end = Date.now() + Number(process.env.ONSCOPE_LOCK_WAIT_MS || 10000);
  for (;;) {
    try {
      closeSync(openSync(lockPath, 'wx', 0o600));
      return () => rmSync(lockPath, { force: true });
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
    try {
      const seen = statSync(lockPath);
      if (Date.now() - seen.mtimeMs > STALE_MS) {
        takeStale(lockPath, seen);
        continue;
      }
    } catch {}
    if (Date.now() > end) throw new Error(`${lockPath} is held by another writer`);
    sleep(50);
  }
}

export function updateRegistry(change) {
  const path = registryPath();
  mkdirSync(dataDir(), { recursive: true });
  const unlock = lock(path);
  try {
    const reg = readRegistry();
    reg.workers = change(reg.workers ?? []);
    writeJsonAtomic(path, reg);
    return reg;
  } finally {
    unlock();
  }
}

export function claimWorker(input) {
  const token = process.env.ONSCOPE_CLAIM;
  const marker = markerPath(input.session_id);
  if (input.hook_event_name !== 'SessionStart' || !token || !marker || !input.cwd) return;
  let cwd;
  try {
    cwd = realpathSync.native(input.cwd);
  } catch {
    return;
  }
  const open = (w) => !w.session && w.claim === token && w.worktree === cwd;
  let name;
  updateRegistry((ws) => ws.map((w) => {
    if (!open(w)) return w;
    name = w.name;
    const { claim, ...rest } = w;
    return { ...rest, session: input.session_id };
  }));
  if (!name) return;
  mkdirSync(join(dataDir(), 'sessions'), { recursive: true, mode: 0o700 });
  writeJsonAtomic(marker, { worker: name });
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    claimWorker(await readStdin());
  } catch (err) {
    process.stderr.write(`onscope registry: ${err.message}\n`);
    process.exit(1);
  }
}
