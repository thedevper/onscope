// UserPromptSubmit hook of the master (issue #415): a master whose mods were unloaded (a Claude Code update installed in
// the background, a lost mod host) has no pane and runs no mod code, so the pane's own life log (#402) cannot say so.
// This hook can: only the mod writes D/pane-events.jsonl (mods/master-pane.tsx), poll.start when its poll starts and
// poll.alive every 10 minutes after, so a newest line older than STALE_MS means the mod stopped. Then one line of
// context tells the master to tell the owner the way back. Silent in any other session, and when the pane is alive.
// Any line counts, not only poll.alive and poll.start: each proves the mod ran then, and a pane from before the
// heartbeat (0.4.5, which logs no poll lines) still counts while it logs anything.
// Cheap: hooks.json runs node only when ONSCOPE_MASTER is set, and only the log's last 64 KB are read.
// The events carry no session id: a previous master's line within STALE_MS hides this one's for that long at most.
// A Mac waking from sleep can see a stale log for the seconds before the pane's next tick writes; the line says to
// ignore it when the pane is on screen.
import { closeSync, fstatSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readStdin } from '../../../scripts/lib/io.mjs';
import { dataDir } from '../../../scripts/lib/paths.mjs';

const ALIVE_MIN = 10; // ALIVE_MS in mods/master-pane.tsx: the poll logs poll.alive this often
export const STALE_MS = (ALIVE_MIN + 5) * 60_000; // and 5 to spare
export const GRACE_MS = 60_000; // a master just started: its pane has not logged poll.start yet
const TAIL = 64 * 1024; // a line is a few KB at most (each field cut to 200 characters)
const FILES = ['pane-events.jsonl', 'pane-events.1.jsonl']; // EVENTS and OLD_EVENTS of mods/lib/events.ts, newest first

// 'alive' when the log's newest line is from the last STALE_MS, 'stale' when older or no log at all, 'unknown' when
// the newest file has bytes but no line in its tail parses (never a notice on a log it cannot judge).
export function paneState(D, now = Date.now()) {
  for (const name of FILES) {
    const at = lastAt(join(D, name));
    if (at === null) return 'unknown';
    if (at !== undefined) return at >= now - STALE_MS ? 'alive' : 'stale';
  }
  return 'stale';
}

// The time of the last whole line in the file's final TAIL bytes; undefined when missing or empty, null when it has
// bytes but none of them parse. Any other open error (a permission, a folder) is thrown: the hook logs it, no notice.
function lastAt(path) {
  let fd;
  try {
    fd = openSync(path, 'r');
  } catch (err) {
    if (err.code === 'ENOENT') return undefined; // missing: the older file, or none
    throw err;
  }
  try {
    const size = fstatSync(fd).size;
    if (size === 0) return undefined; // just turned over
    const len = Math.min(TAIL, size);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        const at = Date.parse(JSON.parse(lines[i]).at);
        if (Number.isFinite(at)) return at;
      } catch {} // blank, torn by an append in flight, or cut by the tail (a line cut mid-way never parses)
    }
    return null;
  } finally {
    closeSync(fd);
  }
}

export const NOTICE = `onscope: the master pane has logged nothing to pane-events.jsonl for ${STALE_MS / 60_000} minutes or more, though its poll logs poll.alive every ${ALIVE_MIN}, so its mods may be unloaded (for one, after Claude Code updated in the background). Unless the pane is on screen, tell the owner in one line, before the rest of your reply: type /master-pane to bring it back; if that answers "Unknown command", type /restart to start the master again with its mods.`;

// When this session became the master, or undefined when it is not the master. The master by its verified key: the
// session id master-start.mjs records in D/master-session.json with the time, only from the foreground claude a
// master start line runs. A session that merely inherits ONSCOPE_MASTER (a worker, a background session, a
// `claude -p` run from the master, issue #401) has another id.
export function masterSince(D, sessionId) {
  if (!sessionId) return undefined;
  let rec;
  try {
    rec = JSON.parse(readFileSync(join(D, 'master-session.json'), 'utf8'));
  } catch {
    return undefined; // no record: no master set up here
  }
  return rec.sessionId === sessionId ? Date.parse(rec.at) : undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const input = await readStdin();
  try {
    const D = dataDir();
    const now = Date.now();
    // undefined (not the master) and NaN (a record with no time) both fail the compare: no notice.
    if (masterSince(D, input.session_id) < now - GRACE_MS && paneState(D, now) === 'stale') {
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: NOTICE } }));
    }
  } catch (err) {
    process.stderr.write(`onscope pane-watch: ${err.message}\n`); // never fails the prompt
  }
}
