// #1375: a worker that stopped without a word. Its turn was cut by an API error (a lost connection stood 32 minutes unseen),
// or it stands idle with no report. The broker watch (scripts/broker.mjs --watch) reads this and prints one line per stop.
// The watch's other readers name other stops: change-watch.mjs a process that died mid-turn, inbox-watch.mjs a session that
// ended with unread mail (cut or not) or an open PR with no report since its last commit, scripts/lib/agent-stall.mjs the
// master's own reviewer agents.
//
// Files only, no claude call, and ps only to see whether a recorded session that owns a worker still runs (measured on
// Claude Code 2.1.358, 2026-12-26, docs/formats.md "Workers that stopped"):
// - <config dir>/sessions/<pid>.json: a running session's sessionId, jobId and status: busy (a turn), shell (a background
//   command of its own, a CI wait too, after the turn), idle.
// - <config dir>/jobs/<jobId>/state.json: inFlight.tasks, how many background tasks it still has.
// - the transcript's last user or assistant row. A cut turn's is an assistant row with isApiErrorMessage true, `error` (the
//   kinds of the StopFailure hook) and often `apiError` (connection_failed, usage_limit_reached). It has a uuid, the stop's key.
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { finished, TAIL_BYTES } from '../../../../scripts/lib/agent-stall.mjs';
import { boxOf, MASTER_BOX, messages, roleOf, unread } from '../../../../scripts/lib/inbox.mjs';
import { readJson } from '../../../../scripts/lib/io.mjs';
import { isPair, lastLive, liveAgents } from '../../../../scripts/lib/live.mjs';
import { liveSessions } from '../../../../scripts/lib/sessions.mjs';
import { stallLimitMs } from '../../../../scripts/lib/stall-limit.mjs';
import { transcriptFile } from '../../../../scripts/lib/wake.mjs';
import { threadWaits } from './ask-guard.mjs';
import { FROM, isCarryOn } from './inbox-watch.mjs';

const EVERY_MS = 60_000;
const SETTLE_MS = 60_000; // a cut younger than this may still go on by itself (a queued message starts the next turn)

const quiet = (f, or) => {
  try {
    return f();
  } catch {
    return or;
  }
};

// The running sessions, as liveAgents takes them. A pid that is gone is no session; one given out again only delays a line.
// `torn`: a running one's file could not be read (half-written), so a worker with no session found may be that one.
function sessionsOf(configDir) {
  const out = [];
  let torn = false;
  const dir = join(configDir, 'sessions');
  for (const f of quiet(() => readdirSync(dir), [])) {
    if (!/^\d{1,9}\.json$/.test(f)) continue;
    const pid = Number(f.slice(0, -5));
    if (pid < 2 || !quiet(() => process.kill(pid, 0), false)) continue;
    try {
      const s = JSON.parse(readFileSync(join(dir, f), 'utf8'));
      if (typeof s?.sessionId === 'string') out.push({ ...s, kind: s.kind === 'bg' ? 'background' : s.kind });
    } catch (err) {
      if (err.code !== 'ENOENT') torn = true; // gone since the listing: it ended
    }
  }
  return { list: out, torn };
}

// The end of a session's transcript as text: in the worktree's project folder, else in any (its cwd may have moved).
function endOf(configDir, session, cwd) {
  if (!/^[A-Za-z0-9-]{1,100}$/.test(session)) return '';
  const own = transcriptFile(configDir, session, cwd); // null for a Windows path
  const projects = join(configDir, 'projects');
  const file = own && existsSync(own) ? own : quiet(() => readdirSync(projects), []).map((d) => join(projects, d, `${session}.jsonl`)).find((f) => existsSync(f));
  if (!file) return '';
  const fd = openSync(file, 'r');
  try {
    const { size } = fstatSync(fd);
    const buf = Buffer.alloc(Math.min(size, TAIL_BYTES));
    return buf.subarray(0, readSync(fd, buf, 0, buf.length, size - buf.length)).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

// The session's own last user or assistant row, a master's message (a meta row) too: after it, a cut is no longer the end.
function lastRow(text) {
  for (const l of text.split('\n').reverse()) {
    const j = quiet(() => JSON.parse(l)); // the first line is cut by the tail, the last may be mid-write
    if ((j?.type === 'user' || j?.type === 'assistant') && !j.isSidechain) return j;
  }
  return null;
}

const LOGIN = ['authentication_failed', 'oauth_org_not_allowed', 'cloud_credential_error'];
const ACCOUNT = ['billing_error', 'account_on_hold'];
const REQUEST = ['invalid_request', 'model_not_found'];

// What the master does about a cut turn. The rest of the kinds (server_error, a passing rate_limit, max_output_tokens,
// unknown) are worth one more try.
function cutLine(name, row, mins) {
  const content = row.message?.content;
  const text = (Array.isArray(content) ? content.map((b) => b?.text ?? '').join(' ') : String(content ?? '')).replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, 160);
  const kind = [row.apiError, row.error].find((k) => /^\w{1,40}$/.test(k ?? '')) ?? 'unknown';
  const why = `(${kind}: ${JSON.stringify(text)})`;
  const stopped = (what) => `${name} stopped at ${what} ${why} ${mins} min ago`;
  const wake = `worker.mjs --wake ${name} -- "An API error cut your last turn: read your thread's Next and go on from where it stopped"`;
  if (row.apiError === 'usage_limit_reached' || /\bhit your\b.*\blimit\b/i.test(text)) return `${stopped('the usage limit')}: a nudge does nothing before the reset, and the master pane wakes it then; with no pane open, run ${wake} after the reset`;
  if (LOGIN.includes(row.error)) return `${stopped('a login error')}: a nudge fixes nothing; tell the owner to log in again, then run worker.mjs --respawn-all and ${wake}`;
  if (ACCOUNT.includes(row.error)) return `${stopped('an account error')}: a nudge fixes nothing; tell the owner, and once it is settled run ${wake}`;
  if (REQUEST.includes(row.error)) return `${stopped('a request error')}: a nudge would likely meet it again; read what it says, and tell the owner if its model or settings must change`;
  return `${name}'s turn was cut ${mins} min ago by an API error ${why}: run ${wake}`;
}

// The report worker `w` still owes: none since its last message (its start, when it got none), or null. Its key names that
// message, so one owed report is one line whatever turns follow. A plan report is sent at the start, so it is no end; a
// note counts only from `notesFrom` on. `box` reads the messages of an inbox.
function owes(D, w, box, notesFrom) {
  const asked = box(w.name).filter((m) => m.from !== FROM && !isCarryOn(m)).at(-1);
  const since = Math.max(Date.parse(w.started) || 0, Date.parse(asked?.at) || 0);
  const answers = (m) => m.from === w.name && m.kind !== 'plan' && Date.parse(m.at) >= (m.kind === 'note' ? Math.max(since, notesFrom) : since);
  return box(boxOf(D, w)).some(answers) ? null : { asked, since, key: `worker-idle:${w.name}:${asked?.id ?? w.started}` };
}

// `s` is the worker's running session (its id may have changed since its start), undefined when none runs; `id` its session.
// null: nothing to say; undefined: a half-written file, so it cannot be judged now.
function lineOf({ D, configDir, stallMs, t, w, s, id, box, inboxNames }) {
  if (s && s.status !== 'idle' && s.status !== 'shell') return null;
  const text = endOf(configDir, id, w.worktree);
  const row = lastRow(text);
  const at = Date.parse(row?.timestamp);
  if (!Number.isFinite(at)) return null;
  const idle = t - at;
  const mins = Math.floor(idle / 60_000);
  // Its process has ended with unread mail: the inbox watch names it, cut or not (the head of this file).
  if (!s && unread(D, w.name).some((m) => !isCarryOn(m))) return null;
  if (row.type === 'assistant' && row.isApiErrorMessage === true) return idle < SETTLE_MS ? null : [`worker-cut:${w.name}:${row.uuid ?? row.timestamp}`, cutLine(w.name, row, mins)];
  if (idle < stallMs || s?.status === 'shell' || threadWaits(w.session, D)) return null;
  if (s) {
    let job;
    try {
      job = /^\w{1,64}$/.test(s.jobId ?? '') ? readJson(join(configDir, 'jobs', s.jobId, 'state.json')) : null;
    } catch {
      return undefined;
    }
    if (job?.inFlight?.tasks > 0) return null;
  } else if (!finished(text) || inboxNames(w.name)) {
    return null; // its process has ended, and another reader of the watch has it (the head of this file)
  }
  const owed = owes(D, w, box, at - stallMs);
  if (!owed || t - owed.since < stallMs) return null; // a message just sent gets its time too
  return [owed.key, `${w.name} has stood idle for ${mins} min and sent no report since its ${owed.asked ? 'last message' : 'start'}: run worker.mjs --nudge ${w.name}`];
}

// Whether the watch run with `env` looks after a worker (docs/design/any-session.md): a recorded session's its own, the
// master's all but those of a recorded session that still runs, which the master would be refused on.
export function watchedBy(D, env) {
  const me = env.CLAUDE_CODE_SESSION_ID;
  if (!env.ONSCOPE_MASTER && roleOf(D, me) === 'session') return (w) => w.master === me;
  return (w) => boxOf(D, w) === MASTER_BOX || !liveSessions().some((s) => s.sessionId === w.master);
}

// The watch's reader: its [key, line] pairs, read once a minute. A cut's key holds its own row, so a worker cut again is a
// new line; an idle one's the message it owes a report for. A read that fails keeps the lines it had, so no worker is
// named twice for it, and one worker's failed read hides no other. A half-written file is said once it is met twice running.
// `mine(w)`: the workers this watch looks after. `inboxNames(name)`: whether the inbox watch names that worker's
// unreported PR now. `.owed(key)`: whether an idle line's report is still owed, so the watch keeps its key as said while
// the worker runs again.
export function workerStallWatch({ D, configDir, stallMinutes, mine = () => true, inboxNames = () => false, now = Date.now, messages: read = messages }) {
  const stallMs = stallLimitMs(stallMinutes);
  let lines = [];
  let next = -Infinity;
  let torn = new Set(); // the workers the last pass could not judge
  const pass = () => {
    const t = now();
    if (t < next) return lines;
    next = t + EVERY_MS;
    const old = (name) => lines.filter(([k]) => k.startsWith(`worker-cut:${name}:`) || k.startsWith(`worker-idle:${name}:`));
    const failed = (err, who = '') => [`worker-stall-failed${who && `:${who}`}`, `the watch could not check ${who || 'for workers that stopped'} (${String(err.message).split('\n')[0].slice(0, 160)}): ${who ? 'it' : 'one'} may stand cut by an API error or idle with no report, unseen`];
    try {
      const file = join(D, 'workers.json');
      const workers = existsSync(file) ? (readJson(file)?.workers ?? []).filter((w) => w?.kind === 'bg' && typeof w.name === 'string' && w.session) : [];
      const queue = quiet(() => readJson(join(D, 'start-queue.json')).entries.map((e) => e.name), []);
      const sessions = workers.length ? sessionsOf(configDir) : { list: [] };
      const found = liveAgents(workers, sessions.list);
      const moved = new Map(quiet(() => readJson(join(D, 'last-live.json')).filter(isPair), []));
      const idOf = (w) => found.get(w.name)?.sessionId ?? lastLive(moved, w) ?? w.session;
      const boxes = new Map(); // each inbox is read once a pass
      const box = (to) => boxes.get(to) ?? boxes.set(to, read(D, to)).get(to);
      const before = torn;
      torn = new Set();
      lines = workers.filter((w) => !queue.includes(w.name) && mine(w)).flatMap((w) => {
        try {
          const s = found.get(w.name);
          const line = !s && sessions.torn ? undefined : lineOf({ D, configDir, stallMs, t, w, s, id: idOf(w), box, inboxNames });
          if (line !== undefined) return line ? [line] : [];
          torn.add(w.name);
          return [...old(w.name), ...(before.has(w.name) ? [failed(new Error('a session or job file of Claude Code stays unreadable'), w.name)] : [])];
        } catch (err) {
          return [...old(w.name), failed(err, w.name)];
        }
      });
    } catch (err) {
      lines = [...lines.filter(([k]) => !k.startsWith('worker-stall-failed')), failed(err)];
    }
    return lines;
  };
  pass.owed = (key) => {
    const name = /^worker-idle:([^:]+):/.exec(key)?.[1];
    if (!name) return false;
    try {
      const w = readJson(join(D, 'workers.json'))?.workers?.find((x) => x?.name === name);
      return Boolean(w) && owes(D, w, (to) => read(D, to), Infinity)?.key === key;
    } catch {
      return true; // unread: still said
    }
  };
  return pass;
}
