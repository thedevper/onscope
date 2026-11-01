// The worker registry (D/workers.json): an O_EXCL lock around every read-modify-write, and the
// SessionStart claim. `claude --bg` picks its own session id (spike S-b1: --session-id is ignored), so
// worker.mjs registers the entry with session null and the worker's SessionStart hook fills it in
// before the first turn, matching the entry by its worktree = the session's cwd.
// Run directly, this file is that hook: node registry.mjs < SessionStart input.
import { closeSync, mkdirSync, openSync, realpathSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readJson, readStdin, writeJsonAtomic } from '../../../scripts/lib/io.mjs';
import { dataDir } from '../../../scripts/lib/paths.mjs';

const STALE_MS = 30000;
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
export const registryPath = () => join(dataDir(), 'workers.json');
export const readRegistry = () => readJson(registryPath()) ?? { version: 1, workers: [] };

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
      if (Date.now() - statSync(lockPath).mtimeMs > STALE_MS) {
        rmSync(lockPath, { force: true });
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
  if (input.hook_event_name !== 'SessionStart' || !input.session_id || !input.cwd) return;
  let cwd;
  try {
    cwd = realpathSync(input.cwd);
  } catch {
    return;
  }
  const open = (w) => !w.session && w.worktree === cwd;
  if (!(readRegistry().workers ?? []).some(open)) return;
  updateRegistry((ws) => ws.map((w) => (open(w) ? { ...w, session: input.session_id } : w)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    claimWorker(await readStdin());
  } catch (err) {
    process.stderr.write(`onscope registry: ${err.message}\n`);
    process.exit(1);
  }
}
