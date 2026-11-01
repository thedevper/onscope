// The worker registry (D/workers.json): the map store's lock (withLock) around every read-modify-write, and the
// SessionStart claim. `claude --bg` picks its own session id (spike S-b1: --session-id is ignored), so
// worker.mjs registers the entry with session null and the sha256 of a claim token, and starts the worker
// with the token itself in its --settings env. The worker's SessionStart hook (scripts/session-start.mjs)
// fills in the session id only when its env carries the token, so an owner session opened in the same
// worktree never claims it, and the registry (readable by the master) never holds the token. After /clear
// the worker gets a new session id, and the same token claims the entry again (source=clear only).
// A claim also writes D/sessions/<session id> (0600), which tells the broker this session is onscope's
// even when the registry later cannot be read; a marker whose entry is gone answers deny.
// Run directly, this file is that claim: node registry.mjs < SessionStart input.
import { createHash } from 'node:crypto';
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readJson, readStdin, writeJsonAtomic } from '../../../scripts/lib/io.mjs';
import { dataDir } from '../../../scripts/lib/paths.mjs';
import { withLock } from '../../map/scripts/store.mjs';

export const registryPath = () => join(dataDir(), 'workers.json');
export const readRegistry = () => readJson(registryPath()) ?? { version: 1, workers: [] };
// Only a plain session id is ever used as a file name.
export const markerPath = (session) => (/^[A-Za-z0-9-]{1,100}$/.test(session ?? '') ? join(dataDir(), 'sessions', session) : null);
export const claimHash = (token) => createHash('sha256').update(token).digest('hex');
// The MCP flags come first: --mcp-config takes several values and would swallow what follows (spike).
export const MCP = ['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}'];
// The one line that starts a master session with its settings file. The owner types it as printed (by
// worker.mjs --master-settings and /setup), so the path is shell-quoted: a $, quote or space stays literal.
const quote = (s) => `'${s.replaceAll("'", `'\\''`)}'`;
export const masterStartLine = (file) => `claude ${MCP[0]} ${MCP[1]} ${quote(MCP[2])} --setting-sources user --settings ${quote(file)}`;

// isoLocal lives in scripts/lib/time.mjs (the broker imports only scripts/lib); re-exported for worker.mjs.
export { isoLocal } from '../../../scripts/lib/time.mjs';

// store.mjs withLock: a writer waits up to ONSCOPE_LOCK_WAIT_MS (default 5 s), then fails without writing.
// A lock is taken over once its holder process is gone, or after 10 minutes (pid reuse, another machine).
// Registry writes hold it for one read and one atomic write, so 5 s is ample.
export function updateRegistry(change) {
  const path = registryPath();
  return withLock(path, () => {
    const reg = readRegistry();
    reg.workers = change(reg.workers ?? []);
    writeJsonAtomic(path, reg);
    return reg;
  });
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
