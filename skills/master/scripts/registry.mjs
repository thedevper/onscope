// The worker registry (D/workers.json): an O_EXCL lock around every read-modify-write, and the
// SessionStart claim. `claude --bg` picks its own session id (spike S-b1: --session-id is ignored), so
// worker.mjs registers the entry with session null and the sha256 of a claim token, and starts the worker
// with the token itself in its --settings env. The worker's SessionStart hook (scripts/session-start.mjs)
// fills in the session id only when its env carries the token, so an owner session opened in the same
// worktree never claims it, and the registry (readable by the master) never holds the token. After /clear
// the worker gets a new session id, and the same token claims the entry again (source=clear only).
// A claim also writes D/sessions/<session id> (0600), which tells the broker this session is onscope's
// even when the registry later cannot be read; a marker whose entry is gone answers deny.
// Run directly, this file is that claim: node registry.mjs < SessionStart input.
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, linkSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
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
export const claimHash = (token) => createHash('sha256').update(token).digest('hex');

// Take over a stale lock without stealing a fresh one: move it aside, confirm it is the same file
// (inode and mtime) that was judged stale, and put it back if another writer replaced it meanwhile.
export function takeStale(lockPath, seen) {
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
      const fd = openSync(lockPath, 'wx', 0o600);
      const nonce = randomBytes(16).toString('hex');
      writeSync(fd, nonce);
      closeSync(fd);
      // Remove only this writer's own lock. shortcut: a third writer can still slip in between the read and
      // the remove; upgrade to a lock directory with rename if that ever shows up.
      return () => {
        try {
          if (readFileSync(lockPath, 'utf8') === nonce) rmSync(lockPath, { force: true });
        } catch {}
      };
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
  const hash = claimHash(token);
  const open = (w) => w.claim === hash && w.worktree === cwd && (!w.session || input.source === 'clear');
  let name;
  updateRegistry((ws) => ws.map((w) => {
    if (!open(w)) return w;
    name = w.name;
    return { ...w, session: input.session_id };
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
