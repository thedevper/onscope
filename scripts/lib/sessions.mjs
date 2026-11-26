// Claude Code's live sessions and who holds a thread, one reader for worker.mjs, map.mjs (--take) and lock.mjs
// (docs/formats.md: <config>/sessions/<pid>.json; callers pass the workers.json list). Imports nothing from skills/, so lock.mjs keeps a
// hook's load chain inside scripts/. peer-guard.mjs keeps its own copy by design; a test holds it to this one.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { configDir } from './paths.mjs';
import { parseStarts, psStartArgv, sameStart } from './proc.mjs';

// fn's value, or `or` when it throws or gives nothing (a file that cannot be read counts as not there).
export const quiet = (fn, or) => {
  try {
    return fn() ?? or;
  } catch {
    return or;
  }
};

// Is process `pid` running? One rule (peer-guard.mjs keeps the same): signal 0 reaches it, or EPERM (another user's).
// ESRCH or any other error (a pid out of range) is no process, nor is a non-positive one (kill(0) signals the group).
export function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    return process.kill(pid, 0);
  } catch (err) {
    return err.code === 'EPERM';
  }
}

// The start times of `pids` (proc.mjs parseStarts), by one ps; an empty Map when ps fails, runs past `timeout` ms
// or no pid is given. `argv` is the ps to run (a test slows it down).
export function readStarts(pids, { timeout = 5000, argv = psStartArgv } = {}) {
  if (!pids.length) return new Map();
  const [cmd, ...args] = argv(pids);
  return parseStarts(quiet(() => spawnSync(cmd, args, { encoding: 'utf8', timeout }).stdout, ''));
}

// Live interactive and background sessions (kind "interactive" or "bg", pid running; a bg one also has its short
// jobId), newest first. A file that is not JSON or not a session is skipped, and so is one whose pid runs another
// process than the one it records (procStart differs: the pid given out again, proc.mjs sameStart). A file with no
// procStart, or a start ps cannot read (ps failed, or ran past `timeout`), counts by its pid alone: under load a reused
// pid then counts as live (#664), and that is the safe side, since callers that hide a live session would remove its
// worktree or give its thread away, and the 5 s fits the 10 s hooks and pane calls that run this. `timeout` and `argv`
// are for tests (readStarts).
export function liveSessions(cfg = configDir(), { timeout, argv } = {}) {
  const found = quiet(() => readdirSync(join(cfg, 'sessions')), [])
    .filter((f) => f.endsWith('.json')).map((f) => quiet(() => JSON.parse(readFileSync(join(cfg, 'sessions', f), 'utf8'))))
    .filter((s) => typeof s?.sessionId === 'string' && s.sessionId && (s.kind === 'interactive' || s.kind === 'bg') && alive(s.pid));
  const starts = readStarts(found.filter((s) => typeof s.procStart === 'string').map((s) => s.pid), { timeout, argv });
  return found.filter((s) => sameStart(s.pid, s.procStart, starts) !== false).sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));
}

export const threadId = (t) => (t.startsWith('thread:') ? t : `thread:${t}`);
export const sameDir = (a, b) => quiet(() => realpathSync.native(a) === realpathSync.native(b), false);

// Since when a start of worker entry `w` may have left jobs: its `started` (whole seconds, so 2 s of slack; unreadable: 0).
export const jobsSince = (w) => (Date.parse(w.started) || 0) - 2000;
// Those jobs among `sessions`: background sessions of its name started since. worker.mjs --end stops them; threadHolder counts them.
export const startedJobs = (w, sessions) => sessions.filter((s) => s.kind === 'bg' && s.name === w.name && Number.isFinite(s.startedAt) && s.startedAt >= jobsSince(w));

// The longest a worker start can take (worker.mjs: claude --bg 60 s, then its session 30 s, two registry locks), with room.
const START_MS = 10 * 60e3;

// Who holds `thread` besides the caller: { worker } for a registered worker on it (but those `except` picks), else
// { session } for the live map owner `isOwner` picks; callers add the master's cases. A worker holds it while its session
// runs, by id only (a session opened by hand in its worktree is not it), a bg one until closed. One whose start never
// bound a session holds it while that start runs (its `starter` pid alive, within START_MS of `started`), or while a
// background session of its name started since runs (its job, the start killed after claude --bg started it), or while
// `jobs(w)` says one runs that no session file shows (worker.mjs: a claude --bg still starting, a job stopped between answers).
export function threadHolder(thread, { workers = [], except = () => false, isOwner, live = liveSessions, jobs = () => false } = {}) {
  let ls;
  const sessions = () => (ls ??= live());
  const on = (Array.isArray(workers) ? workers : []).filter((w) => typeof w?.thread === 'string' && threadId(w.thread) === thread && !except(w));
  const unbound = (w) => {
    const age = Date.now() - (Date.parse(w.started) || 0); // a start in the future (an edited file, a clock step) is no start under way
    return (age > -60e3 && age < START_MS && (w.starter === undefined || alive(w.starter))) || startedJobs(w, sessions()).length > 0 || !!jobs(w);
  };
  // A bg worker and an adopted one hold it until --end: a stopped bg session is woken again, and an adopted session
  // runs on under a new id after /clear until the master binds it again (--bind --adopt).
  const worker = on.find((w) => (w.session ? w.kind === 'bg' || w.kind === 'adopted' || sessions().some((s) => s.sessionId === w.session) : unbound(w)));
  if (worker) return { worker };
  const session = isOwner && sessions().find(isOwner);
  return session ? { session } : undefined;
}
