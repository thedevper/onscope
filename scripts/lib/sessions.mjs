// Claude Code's live sessions and who holds a thread, one reader for worker.mjs, map.mjs (--take) and lock.mjs
// (docs/formats.md: <config>/sessions/<pid>.json; callers pass the workers.json list). Imports nothing from skills/, so lock.mjs keeps a
// hook's load chain inside scripts/. peer-guard.mjs keeps its own copy by design; a test holds it to this one.
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { configDir } from './paths.mjs';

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

// Live interactive and background sessions (kind "interactive" or "bg", pid running; a bg one also has its short
// jobId), newest first. A file that is not JSON or not a session is skipped.
export const liveSessions = (cfg = configDir()) => quiet(() => readdirSync(join(cfg, 'sessions')), [])
  .filter((f) => f.endsWith('.json')).map((f) => quiet(() => JSON.parse(readFileSync(join(cfg, 'sessions', f), 'utf8'))))
  .filter((s) => typeof s?.sessionId === 'string' && s.sessionId && (s.kind === 'interactive' || s.kind === 'bg') && alive(s.pid))
  .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));

export const threadId = (t) => (t.startsWith('thread:') ? t : `thread:${t}`);
export const sameDir = (a, b) => quiet(() => realpathSync.native(a) === realpathSync.native(b), false);

// Who holds `thread` besides the caller: { worker } for a registered worker on it (but those `except` picks), else
// { session } for the live map owner `isOwner` picks; callers add the master's cases. A worker holds it while its start
// is under way (no session yet), a bg one until closed, any other while its session runs, by id or by its worktree.
export function threadHolder(thread, { workers = [], except = () => false, isOwner, live = liveSessions } = {}) {
  let ls;
  const sessions = () => (ls ??= live());
  const on = (Array.isArray(workers) ? workers : []).filter((w) => typeof w?.thread === 'string' && threadId(w.thread) === thread && !except(w));
  const worker = on.find((w) => !w.session || w.kind === 'bg' || sessions().some((s) => s.sessionId === w.session || (w.worktree && s.cwd && sameDir(s.cwd, w.worktree))));
  if (worker) return { worker };
  const session = isOwner && sessions().find(isOwner);
  return session ? { session } : undefined;
}
