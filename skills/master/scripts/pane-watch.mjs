// UserPromptSubmit hook of the master (issue #415): a master whose mods were unloaded (a Claude Code update installed in
// the background, a lost mod host) has no pane and runs no mod code, so the pane's own life log (#402) cannot say so.
// This hook can: only the mod writes D/pane-events.jsonl (mods/master-pane.tsx), poll.start when its poll starts and
// poll.alive every 10 minutes after, so a newest line older than STALE_MS means the mod stopped. Then one line of
// context tells the master to tell the owner the way back. Silent in any other session, and when the pane is alive.
// Any line counts, not only poll.alive and poll.start: each proves the mod ran then, and a pane from before the
// heartbeat (0.4.5, which logs no poll lines) still counts while it logs anything.
// Cheap: hooks.json runs node only when ONSCOPE_MASTER is set or in a desktop session on a machine whose
// master-session.json is a desktop master's (#591: it has no ONSCOPE_MASTER; masterSince tells it apart by id), and
// only each file's last TAIL bytes are read.
// Two live masters write the one log (#457), so the pane stamps its heartbeat with its session id (`master`): once the
// log carries stamps, only this master's own newest stamped line counts, and another master's fresh lines never hide
// this one's lost pane. A log with no stamp (a pane from before them) is judged by its newest line, as before.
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
const TAIL = 1024 * 1024; // the real log wrote at most about 120 KB in 15 minutes (2026-11-21); a line is a few KB at most
const FILES = ['pane-events.jsonl', 'pane-events.1.jsonl']; // EVENTS and OLD_EVENTS of mods/lib/events.ts, newest first

// 'alive' when the line that judges the pane is from the last STALE_MS, 'stale' when older or no log at all, 'unknown'
// when the newest file has bytes but no line in its tail parses (never a notice on a log it cannot judge). The line
// that judges: this master's (`session`) newest stamped line; none while another master's stamp is there: stale; no
// stamp at all: the newest line.
export function paneState(D, now = Date.now(), session) {
  let newest;
  let stamped = false;
  for (const name of FILES) {
    const lines = tailLines(join(D, name));
    if (lines === null && newest === undefined) return 'unknown';
    for (const l of lines ?? []) {
      newest ??= l.at;
      if (session && typeof l.master === 'string') {
        if (l.master === session) return l.at >= now - STALE_MS ? 'alive' : 'stale';
        stamped = true;
      }
    }
  }
  return !stamped && newest >= now - STALE_MS ? 'alive' : 'stale';
}

// The whole lines in the file's final TAIL bytes that parse with a time, newest first ({ at, master }); undefined when
// missing or empty, null when it has bytes but none of them parse. Any other open error (a permission, a folder) is
// thrown: the hook logs it, no notice.
function tailLines(path) {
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
    const out = [];
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        const e = JSON.parse(lines[i]);
        const at = Date.parse(e.at);
        if (Number.isFinite(at)) out.push({ at, master: e.master });
      } catch {} // blank, torn by an append in flight, or cut by the tail (a line cut mid-way never parses)
    }
    return out.length ? out : null;
  } finally {
    closeSync(fd);
  }
}

export const NOTICE = `onscope: the master pane has logged nothing to pane-events.jsonl for ${STALE_MS / 60_000} minutes or more, though its poll logs poll.alive every ${ALIVE_MIN}, so its mods may be unloaded (for one, after Claude Code updated in the background). Unless the pane is on screen, tell the owner in one line, before the rest of your reply: type /master-pane to bring it back; if that answers "Unknown command", type /restart to start the master again with its mods (a desktop master, which nothing restarts: quit the session and open it again in the app).`;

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
    if (masterSince(D, input.session_id) < now - GRACE_MS && paneState(D, now, input.session_id) === 'stale') {
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: NOTICE } }));
    }
  } catch (err) {
    process.stderr.write(`onscope pane-watch: ${err.message}\n`); // never fails the prompt
  }
}
