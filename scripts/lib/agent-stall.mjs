// #822: a reviewer agent of the master whose transcript stopped moving. The master starts its review-lens agents (the
// lens and the second reviewer) in the background with the Agent tool; one whose tool call hung for hours held the go,
// and nothing woke the master. The broker watch (broker.mjs --watch) reads this and prints one line per stalled agent.
//
// What Claude Code keeps for a session's subagents (measured on 2.1.333 and 2.1.334, 2026-12-02, docs/formats.md "Reviewer agents"):
// - <config dir>/projects/<cwd slug>/<session>/subagents/agent-<id>.jsonl, its transcript, appended at every step
//   (each model request, tool call and tool result), and agent-<id>.meta.json beside it: { agentType, description, model, … }.
// - A finished agent's last user or assistant entry is an assistant message whose stop_reason is not tool_use
//   (end_turn); a running one's is a tool result, or an assistant tool_use whose result has not come back (the hang).
// - When an agent ends (completed, failed or killed by TaskStop), the parent's transcript, <session>.jsonl beside that
//   folder, gets a task-notification naming it: `<task-id><id></task-id>`, in entries timestamped at the end (endedAt).
// - `claude agents --json` lists sessions only, never a session's subagents, so it cannot see them.
// A Bash call is capped at 10 minutes and a model request runs well under that, so a running agent whose transcript
// has not changed for stallMinutes (default 15) is stuck. Not measured: whether Claude Code writes an entry while it
// retries an overloaded API; if it does not, a long outage reads as a stall too, and the retry rule covers it. An agent started before the master's process (a master
// restart ends its agents with no notification; its start is startedAt in <config dir>/sessions/<pid>.json) is no
// longer running and is left out.
import { closeSync, fstatSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';

const REVIEWER = /(^|:)review-lens$/;
const TAIL_BYTES = 1024 * 1024; // past a final report of any size (a whole transcript is about 1 MB)

// The last `bytes` of a file as text (its first, cut line dropped when cut), or null when it cannot be read.
function tail(path, bytes = TAIL_BYTES) {
  let fd;
  try {
    fd = openSync(path, 'r');
    const size = fstatSync(fd).size;
    const n = Math.min(size, bytes);
    const buf = Buffer.alloc(n);
    readSync(fd, buf, 0, n, size - n);
    const text = buf.toString('utf8');
    return n < size ? text.slice(text.indexOf('\n') + 1) : text;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// True when the transcript's last user or assistant entry is a final assistant message (its stop_reason not tool_use).
export function finished(text) {
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    let j;
    try {
      j = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (j?.type === 'user') return false;
    if (j?.type === 'assistant') {
      const why = j.message?.stop_reason;
      return typeof why === 'string' && why !== 'tool_use';
    }
  }
  return false;
}

// The folder of a session's subagents and its transcript: <config dir>/projects/<slug>/<session>(/subagents|.jsonl).
// The slug is the session's start folder with every character but A-Z a-z 0-9 as -; any project folder holding the
// session is taken, so a session moved to another cwd is still found. null when no project folder holds it.
export function sessionPaths(configDir, session) {
  if (!/^[A-Za-z0-9-]{1,100}$/.test(session ?? '')) return null;
  const projects = join(configDir, 'projects');
  let dirs;
  try {
    dirs = readdirSync(projects);
  } catch {
    return null;
  }
  for (const d of dirs) {
    const subagents = join(projects, d, session, 'subagents');
    try {
      if (statSync(subagents).isDirectory()) return { subagents, transcript: join(projects, d, `${session}.jsonl`) };
    } catch {}
  }
  return null;
}

// Every reviewer agent of the session that runs and has not moved for stallMs: [{ id, description, agentType, model,
// idleMs }], oldest first. `since`: the master process's start (ms); an agent whose meta was written before it is gone.
export function stalledReviewers({ subagents, transcript, now = Date.now(), stallMs, since = 0 }) {
  let names;
  try {
    names = readdirSync(subagents);
  } catch {
    return [];
  }
  const out = [];
  for (const f of names) {
    const m = /^agent-([A-Za-z0-9]{1,64})\.meta\.json$/.exec(f);
    if (!m) continue;
    const id = m[1];
    const metaFile = join(subagents, f);
    const file = join(subagents, `agent-${id}.jsonl`);
    let meta;
    let idleMs;
    try {
      if (statSync(metaFile).mtimeMs < since) continue;
      idleMs = now - statSync(file).mtimeMs;
      if (idleMs < stallMs) continue;
      meta = JSON.parse(readFileSync(metaFile, 'utf8'));
    } catch {
      continue; // no transcript yet, or a meta being written: nothing to judge
    }
    if (!REVIEWER.test(String(meta?.agentType ?? ''))) continue;
    const text = tail(file);
    if (text === null || finished(text)) continue;
    out.push({ id, description: String(meta.description ?? ''), agentType: String(meta.agentType), model: String(meta.model ?? ''), idleMs });
  }
  if (!out.length) return out;
  // Only now the parent's transcript (megabytes): an agent it was told has ended is no longer running.
  let parent;
  try {
    parent = readFileSync(transcript, 'utf8');
  } catch {
    return []; // unread, it cannot tell an ended agent from a stalled one: no line rather than a false one
  }
  return out.filter((a) => !(endedAt(parent, a.id) >= now - a.idleMs - NOTICE_SLACK_MS)).sort((a, b) => b.idleMs - a.idleMs);
}

// An agent continued by SendMessage after its end keeps its id: it is ended only when a notification naming it is at
// least as new as its transcript's last change. Measured: the notification's entry (a queue-operation or attachment)
// carries a timestamp within a second of that change; the slack keeps a slow write from reading as a new run.
const NOTICE_SLACK_MS = 2000;

// The newest timestamp of a parent-transcript entry naming `<task-id>id</task-id>`, -Infinity when none has one. Echoes
// of the conversation (api-request-blob lines) carry no timestamp and are passed over.
export function endedAt(parent, id) {
  const needle = `<task-id>${id}</task-id>`;
  let at = -Infinity;
  for (let i = parent.indexOf(needle); i !== -1; i = parent.indexOf(needle, i + needle.length)) {
    const start = parent.lastIndexOf('\n', i) + 1;
    const end = parent.indexOf('\n', i);
    try {
      const t = Date.parse(JSON.parse(parent.slice(start, end === -1 ? undefined : end))?.timestamp);
      if (t > at) at = t;
    } catch {}
  }
  return at;
}

// The watch's line for one stalled agent: what it is, how long, and what the master does (skills/review/SKILL.md step 3).
export function stallLine(a) {
  const what = [a.description && JSON.stringify(a.description.slice(0, 80)), a.agentType, a.model && `model ${a.model}`].filter(Boolean).join(', ');
  return `reviewer agent ${a.id} (${what}) has not moved for ${Math.floor(a.idleMs / 60_000)} min: stop it with TaskStop ${a.id} and start it once more as the review skill says (the second reviewer on the other model); if that run stalls too, skip it with its reason and tell the owner one line`;
}

// When the master process started (ms): `startedAt` of Claude Code's <config dir>/sessions/<pid>.json, when that file
// names this session. 0 when it cannot be read (then no agent is left out for its age).
export function sessionStart(configDir, pid, session) {
  if (!/^\d{1,9}$/.test(String(pid ?? ''))) return 0;
  try {
    const s = JSON.parse(readFileSync(join(configDir, 'sessions', `${pid}.json`), 'utf8'));
    return s?.sessionId === session && Number.isFinite(s.startedAt) ? s.startedAt : 0;
  } catch {
    return 0;
  }
}
