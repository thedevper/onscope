// The start gate: a worker start reads free memory and CPU load first (scripts/lib/heavy-slot.mjs startRoom). With room it
// goes on; without, its command line waits in D/start-queue.json (docs/formats.md) with the reason, and a runner, this file
// run as `start-gate.mjs run`, starts it once there is room: high before normal before low, then first come.
// The runner is a process of its own (detached), so the queue outlives the master session that filled it. One that is gone
// (a reboot, a kill) is started again by the broker's watch (queueWatch), the next queued start, `--starts` or
// `--inbox master`. It ends with the queue. What came of each start goes to the master's inbox.
// Any session (docs/design/any-session.md "A queued start"): a start a recorded session queued (`session: true`) is that
// session's. It runs as its owner, what came of it goes to that session's box, and only that session sees it or takes
// it out; one whose session no longer runs is not started, and the master is told with its command.
// The queue never forces a start on low memory: the watch names one that waited TELL_MS, and `--now` starts it at once.
// Not here: `--fresh` and `--respawn-all`, which replace a session whose memory they give back first.
// No ps and no memory reading runs under the file's lock: each can take 5 s under load, as long as another start waits
// for the lock.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePct, startRoom } from '../../../../scripts/lib/heavy-slot.mjs';
import { boxOf, MASTER_BOX, ownerNow, roleOf, send, takeovers } from '../../../../scripts/lib/inbox.mjs';
import { readJson, readJsonStrict, writeJsonAtomic } from '../../../../scripts/lib/io.mjs';
import { withLock } from '../../../../scripts/lib/lock.mjs';
import { sessionRecordFile, sessionRuns } from '../../../../scripts/lib/master.mjs';
import { dataDir, real } from '../../../../scripts/lib/paths.mjs';
import { sameStart } from '../../../../scripts/lib/proc.mjs';
import { alive, liveSessions, quiet, readStarts } from '../../../../scripts/lib/sessions.mjs';
import { readRegistry } from '../registry.mjs';

export const PRIORITIES = ['high', 'normal', 'low'];
export const QUEUE_FROM = 'start queue'; // its messages' sender: a space, so no worker's name
// Set for the start the runner runs: the gate is passed, and what the master's permission mode was (bypass or ask), which
// a process outside the master's claude cannot read.
export const QUEUED_VAR = 'ONSCOPE_QUEUED_START';
const RECENT_MS = 60_000; // a new session's memory is in by then
const TELL_MS = 30 * 60_000;
const START_MS = 10 * 60_000;
const MOVES_MS = 60_000; // how long a start waits for its session's claude, under another id now, to take it along
const BOOT_MS = 15_000; // a runner just spawned has not written its own start time yet
const SELF = fileURLToPath(import.meta.url);
export const queueFile = () => join(dataDir(), 'start-queue.json');

const isEntry = (e) => e && typeof e === 'object' && typeof e.id === 'string' && typeof e.name === 'string' && Array.isArray(e.argv) && e.argv.every((a) => typeof a === 'string') && typeof e.cwd === 'string' && typeof e.script === 'string';
const isMail = (m) => m && typeof m.text === 'string' && m.text.trim() !== '';
const rank = (e) => (PRIORITIES.indexOf(e.priority) + 1 || 2);
// An entry whose session no longer runs is held: it is not started and stands in no one's way, until that session runs
// again (releaseStarts), another takes it over (moveStarts) or the master takes it out.
const waiting = (entries) => entries.filter((e) => !e.held);
const inOrder = (entries) => entries.toSorted((a, b) => rank(a) - rank(b)); // stable: first come within one priority

// In the runner, { pid, start } of itself: what others print, it mails to the master, since nobody reads its stderr.
let me = null;

// { pid, starts }: the runner the file names and the start times of it and of this process, read before the lock. Tried again
// when ps failed (this process is in every good reading).
function runnerStarts() {
  const pid = quiet(() => readJson(queueFile())?.runner?.pid);
  if (!alive(pid)) return { pid, starts: new Map() };
  let starts;
  for (let i = 0; i < 3; i++) {
    starts = readStarts([pid, process.pid]);
    if (starts.has(process.pid)) break;
  }
  return { pid, starts };
}
// Does `runner` run? Only a start time read now that matches the recorded one says so, or a spawn moments ago.
function runs(runner, starts) {
  if (!alive(runner?.pid)) return false;
  const age = Date.now() - runner.at;
  return runner.start ? sameStart(runner.pid, runner.start, starts) === true : age >= 0 && age < BOOT_MS;
}

// fn(queue, running) under the file's lock, written back; `running`: a runner runs. With `wake`, starts a runner when
// something waits and none runs: under the lock, so two callers never start two, and after the write, so the runner finds
// the file. What cannot be read is said each time and kept aside, never read as "no one waits" without a word.
// A runner named between the reading of the start times and the lock is not known to be gone: the lock is let go, and it is
// read again (after five times it counts as running: a second runner is worse than a late one).
function change(fn, opts = {}) {
  for (let left = 5; ; left--) {
    const res = changeOnce(fn, opts, left);
    if (res !== AGAIN) return res;
  }
}
const AGAIN = Symbol('read again');
function changeOnce(fn, { wake = false }, left) {
  const file = queueFile();
  const { pid, starts } = runnerStarts();
  let said;
  const out = withLock(file, () => {
    let q;
    try {
      q = readJsonStrict(file);
    } catch (err) {
      if (err.code !== 'EPARSE') throw err;
      q = null;
    }
    const unknown = Boolean(q?.runner?.start) && q.runner.pid !== pid && alive(q.runner.pid);
    if (unknown && left) return AGAIN;
    const aside = `${file}.bad-${Date.now()}`;
    if (q !== undefined && !Array.isArray(q?.entries)) {
      renameSync(file, aside);
      q = undefined;
      said = `the start queue could not be read and was moved to ${aside}: starts that waited in it do not start by themselves`;
    }
    const now = Date.now();
    const entries = (q?.entries ?? []).filter(isEntry);
    const bad = (q?.entries ?? []).length - entries.length;
    if (bad) {
      copyFileSync(file, aside);
      said = `${bad} start${bad > 1 ? 's' : ''} in the start queue could not be read and ${bad > 1 ? 'do' : 'does'} not start by ${bad > 1 ? 'themselves' : 'itself'}: the file as it was is kept in ${aside}`;
    }
    const next = { version: 1, runner: q?.runner ?? null, recent: (Array.isArray(q?.recent) ? q.recent : []).filter((t) => now - t >= 0 && now - t < RECENT_MS), entries, mail: (Array.isArray(q?.mail) ? q.mail : []).filter(isMail) };
    if (said && me) {
      next.mail.push({ text: said, kind: 'blocked' });
      next.runner ??= me; // the file it was named in is gone: it stays to send this
    }
    handOver(next);
    const running = unknown || runs(next.runner, starts);
    const res = fn(next, running);
    if (q !== undefined || next.entries.length || next.recent.length || next.mail.length) writeJsonAtomic(file, next);
    if (wake && (waiting(next.entries).length || next.mail.length) && !running) {
      next.runner = spawnRunner();
      writeJsonAtomic(file, next);
    }
    return res;
  });
  if (said && !me) process.stderr.write(`${said}\n`);
  return out;
}
function spawnRunner() {
  const child = spawn(process.execPath, [SELF, 'run'], { detached: true, stdio: 'ignore' });
  child.on('error', () => {}); // no pid: the next look starts one
  child.unref();
  return child.pid ? { pid: child.pid, start: '', at: Date.now() } : null; // it writes its start time at its first look
}

const recorded = () => quiet(() => readJson(join(dataDir(), 'master-session.json'))); // the master's own record

// One start at the gate. { go: true, notes } when it may start now; else { place, waiting, why, notes }, queued.
// `entry`: { name, priority, argv, cwd, script, mode, owner, session }, `owner` the id of the session that asks for the
// start, `session` true when that one is a recorded session (worker.mjs sessionMine), which the runner cannot ask.
// `now`: the user or --fresh said start it now. `shown`: whether a queued entry is this caller's, so --now never takes
// out another session's start of the same name. A lock still held after its wait is waited for twice more, then throws.
export function admit(entry, { now = false, shown = () => true } = {}) {
  const pct = now ? null : freePct();
  const once = () => change((q, running) => {
    const queued = q.entries.find((e) => e.name === entry.name);
    if (queued && !shown(queued)) throw Object.assign(new Error(`${entry.name} waits in the start queue as another's start`), { waits: true, entry: { ...queued } }); // the caller says whose
    if (now) {
      if (queued?.state === 'starting' && running) throw Object.assign(new Error(`${entry.name} is starting now, from the start queue: --end ${entry.name} once it runs`), { waits: true });
      q.entries = q.entries.filter((e) => e !== queued);
      q.recent.push(Date.now());
      return { go: true, notes: [] };
    }
    if (queued) throw Object.assign(new Error(`${entry.name} already waits in the start queue (${queued.why}): --starts shows it, --unqueue ${entry.name} takes it out`), { waits: true });
    const { short, notes } = startRoom({ recent: q.recent.length, freePct: () => pct });
    const ahead = waiting(q.entries).filter((e) => rank(e) <= rank(entry)).length;
    if (!short.length && !ahead) {
      q.recent.push(Date.now());
      return { go: true, notes };
    }
    const why = short.join('; ') || `${ahead} start${ahead > 1 ? 's wait' : ' waits'} ahead of it`;
    q.entries.push({ ...entry, ownerRecorded: entry.owner === recorded()?.sessionId, id: randomUUID(), at: new Date().toISOString(), why });
    return { place: ahead + 1, waiting: q.entries.length, why, notes };
  }, { wake: true });
  for (let i = 0; ; i++) {
    try {
      return once();
    } catch (err) {
      if (!err.locked || i === 2) throw err;
    }
  }
}

// The queue as text, for the master or a recorded session (`shown`: its own entries, each at its place in the whole
// queue); it starts a runner again when none runs.
export function describeQueue(shown = () => true) {
  const entries = change((q) => inOrder(q.entries), { wake: true });
  const lines = entries.flatMap((e, i) => (shown(e) ? [`${i + 1}. ${e.name} (${e.priority}, since ${e.at}${e.state === 'starting' ? ', starting now' : ''}): ${e.why}`] : []));
  return `${lines.length ? `starts waiting for free memory and CPU: ${lines.length}\n${lines.join('\n')}` : 'no start waits'}\n`;
}
export const resumeQueue = () => existsSync(queueFile()) && change(() => {}, { wake: true });

// { was, entry }: 'gone' when it was taken out, 'starting' when the runner is on it already, 'none' when it does not
// wait, 'theirs' when it is another's (`shown`) and stays; `entry` as it waited.
export const unqueue = (name, shown = () => true) => change((q, running) => {
  const e = q.entries.find((x) => x.name === name);
  const entry = e && { ...e };
  if (e && !shown(e)) return { was: 'theirs', entry };
  if (e?.state === 'starting' && running) return { was: 'starting', entry };
  q.entries = q.entries.filter((x) => x !== e);
  return { was: e ? 'gone' : 'none', entry };
});
// The waiting starts of recorded session `sid`.
export const startsOf = (sid) => (quiet(() => readJson(queueFile())?.entries, []) ?? []).filter((e) => isEntry(e) && e.session === true && e.owner === sid);
// The ids the queue names: whose starts wait, and whose box a result not sent yet goes to.
export const queueOwners = () => {
  const q = quiet(() => readJson(queueFile()));
  return [...(q?.entries ?? []).filter((e) => e?.session === true).map((e) => e.owner), ...(q?.mail ?? []).map((m) => String(m?.box ?? '').replace(/^master\./, ''))];
};
// A session that was taken over (inbox.mjs takeovers): its waiting starts, and results not sent yet, are the new owner's.
// Done at every change of the queue, before anything reads an owner in it, so a look between the takeover's one write and
// its own step for the queue finds no start without a session. Those the one master takes start as its own, in the folder
// the takeover names, so a --repo given from the old folder is made whole.
function handOver(q) {
  const D = dataDir();
  const moves = takeovers(D);
  const taken = (sid) => moves.some((m) => m.from === sid);
  const isSession = (sid) => roleOf(D, sid) === 'session';
  q.entries = q.entries.map((e) => {
    if (e.session !== true || !taken(e.owner)) return e;
    const owner = ownerNow(D, e.owner);
    const { session, held, lostAt, ...rest } = e;
    if (isSession(owner)) return { ...rest, session, owner };
    const home = moves.findLast((m) => m.to === owner && m.home)?.home;
    return { ...rest, owner, ownerRecorded: true, ...(home && { cwd: home, argv: fullRepo(e.argv, e.cwd) }) };
  });
  q.mail = q.mail.map(({ box, ...m }) => {
    const sid = String(box ?? '').replace(/^master\./, '');
    const to = taken(sid) ? ownerNow(D, sid) : sid;
    return { ...m, ...(box && (to === sid || isSession(to)) && { box: `master.${to}` }) };
  });
}
// The takeover's own step for the queue.
export const moveStarts = (from) => queueOwners().includes(from) && change(() => {}, { wake: true });
const fullRepo = (argv, cwd) => argv.map((a, i) => (argv[i - 1] === '--repo' ? resolve(cwd, a) : a.startsWith('--repo=') ? `--repo=${resolve(cwd, a.slice(7))}` : a));
// Session `sid` runs again under its own id (a --resume): its held starts wait as before.
export const releaseStarts = (sid) => startsOf(sid).some((e) => e.held) && change((q) => {
  for (const e of q.entries) if (e.owner === sid) delete e.held;
}, { wake: true });
// A queued start's command, to run again.
export const commandOf = (e) => JSON.stringify([e.script, ...e.argv]);

// What becomes of a start that has waited long, and who can change it. A held one does not start by itself.
function lateText(e) {
  const out = `worker.mjs --unqueue ${e.name} takes it out`;
  if (e.session === true && ownerLost(e)) return `It does not start by itself: session ${e.owner} queued it and is gone. Tell the owner: a session takes that one over with worker.mjs --takeover ${e.owner}, or the master takes the start out (${out})`;
  if (e.held) return `It is held, and waits for room again at the next worker.mjs command of session ${e.owner}, which queued it; ${out}, run by that session`;
  return `It still starts by itself once there is room; tell the owner: the same start command with --now starts it at once, ${out}${e.session === true ? ` (session ${e.owner} queued it, and only that session runs either)` : ''}`;
}

// For the broker's watch, as [key, line] pairs: each call starts a runner that is gone again, and names a runner that does
// not stay up, a queue that cannot be used twice running, and each start that has waited TELL_MS.
export function queueWatch() {
  let failed = 0;
  let revived = 0;
  return () => {
    if (!existsSync(queueFile())) return [];
    let q;
    try {
      q = change((x, running) => ({ waits: waiting(x.entries).length + x.mail.length, running, entries: x.entries.map((e) => ({ ...e })) }), { wake: true });
      failed = 0;
    } catch (err) {
      failed += 1;
      return failed < 2 ? [] : [['start-queue-failed', `the start queue could not be used (${String(err.message).split('\n')[0].slice(0, 160)}): queued starts may wait for good; run worker.mjs --starts`]];
    }
    revived = q.waits && !q.running ? revived + 1 : 0;
    return [
      ...(revived >= 3 ? [['start-queue-runner', 'the start queue\'s runner does not stay up, so no queued start starts by itself: run worker.mjs --starts, then start each one with --now']] : []),
      ...q.entries.filter((e) => Date.now() - Date.parse(e.at) >= TELL_MS).map((e) => [`start-late:${e.id}`, `${e.name} has waited in the start queue since ${e.at}: ${e.why}. ${lateText(e)}`]),
    ];
  };
}

// The session a queued start belongs to: the one that queued it. Only when that one no longer runs, and was the recorded
// master, does it move to the master recorded now (a master restarted under a new id).
function ownerOf(e) {
  if (!e.owner || liveSessions().some((s) => s.sessionId === e.owner)) return e.owner;
  const now = recorded()?.sessionId;
  return e.ownerRecorded && typeof now === 'string' && now ? now : e.owner;
}
const withMaster = (argv, sid) => (sid ? argv.map((a, i) => (a.startsWith('--master=') ? `--master=${sid}` : argv[i - 1] === '--master' ? sid : a)) : argv);
// Whether `e` starts as a recorded session's own: one queued it, and by the one identity rule (inbox.mjs roleOf) it is
// one still. A session that became the one master since has its start run as the master's.
const asSession = (e) => e.session === true && roleOf(dataDir(), ownerNow(dataDir(), e.owner)) === 'session';
// Why a recorded session's start is not started, or '': its session no longer runs, so no one would read its worker's
// report until it is taken over (`held`), or hands no work on any more (a worker now, or its record is gone).
function ownerLost(e) {
  if (e.session !== true) return '';
  const sid = ownerNow(dataDir(), e.owner);
  const role = roleOf(dataDir(), sid);
  if (role === 'master') return '';
  const why = role !== 'session' ? 'hands no work on any more' : sessionRuns(liveSessions(), sid) ? '' : 'no longer runs (it ended, or /clear gave it a new id)';
  return why && `session ${sid}, which queued it, ${why}, so no session would read its worker's reports: it was not started`;
}
// Whether the claude that held recorded session `sid` still runs, under another id: /clear has just given it a new one, and
// its start of the new id takes this one's work over by itself (lib/takeover.mjs takeOwn), so its starts only wait, for
// MOVES_MS: a claude that went on to another recorded session (/resume) never takes them.
function movesOn(sid) {
  const r = quiet(() => readJson(sessionRecordFile(dataDir(), sid)));
  return alive(r?.pid) && sameStart(r.pid, r.procStart, readStarts([r.pid])) === true;
}
// The runner's own environment is that of whichever session started it: the start gets its owner's id, and the master's
// variable, which a desktop master has not and worker.mjs takes from any master. A recorded session's start gets none
// of the master's: worker.mjs reads who it is from the queue file (queuedStart), never from a variable.
function envFor(e, sid) {
  const { CLAUDE_CODE_SESSION_ID: _, ...env } = process.env;
  if (asSession(e)) for (const k of ['ONSCOPE_MASTER', 'ONSCOPE_CWD']) delete env[k];
  else env.ONSCOPE_MASTER = real(dataDir());
  return { ...env, ...(sid ? { CLAUDE_CODE_SESSION_ID: sid } : {}), [QUEUED_VAR]: e.mode };
}
// For worker.mjs in a start the runner runs: the queue's entry of this start, or null. The proof is the queue file's
// own, which only the runner and a start at the gate write: the entry under `name` is being started now, by the runner
// the file names, and that runner is this process's parent: by its pid, and by its recorded start time when ps reads
// one (a parent whose pid a dead runner had is no runner). An environment variable any process may set proves nothing.
export function queuedStart(name) {
  const q = readJson(queueFile());
  if (q?.runner?.pid !== process.ppid || !Array.isArray(q.entries)) return null;
  if (sameStart(process.ppid, q.runner.start, q.runner.start ? readStarts([process.ppid]) : new Map()) === false) return null;
  return q.entries.find((e) => isEntry(e) && e.name === name && e.state === 'starting') ?? null;
}

// What the registry holds under `name`: 'runs' (a worker with a session), 'starting' (its start's process runs), 'cut' (a
// start that ended with no session), or undefined.
function nameHeld(name) {
  const w = quiet(() => readRegistry().workers.find((x) => x.name === name));
  return w && (w.session || w.kind === 'headless' ? 'runs' : alive(w.starter) ? 'starting' : 'cut');
}

const runStart = (e) => new Promise((res) => {
  const sid = ownerOf(e);
  const child = spawn(process.execPath, [e.script, ...withMaster(e.argv, sid)], { cwd: e.cwd, env: envFor(e, sid), stdio: ['ignore', 'pipe', 'pipe'], timeout: START_MS });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (err += d));
  child.on('error', (x) => res({ ok: false, text: x.message }));
  child.on('close', (code, sig) => res({ ok: code === 0, text: (code === 0 ? out : err || out).trim() || `exit ${code ?? sig}` }));
});

const since = (e, notes) => `queued since ${e.at}${notes.length ? `; ${notes.join('; ')}` : ''}`;
const notStarted = (e, notes, why) => ({ text: `${e.name} left the start queue but did not start (${since(e, notes)}): ${why}\nIts command, to run again once that is settled: ${commandOf(e)}`, kind: 'blocked' });
// Why no start of recorded session `sid` is made now, or null: { why, recorded, moves }.
function lostOwner(sid) {
  const why = ownerLost({ session: true, owner: sid });
  return why ? { why, recorded: roleOf(dataDir(), sid) === 'session', moves: movesOn(sid) } : null;
}

// The runner: one look every `pollMs`, one start at a time, until nothing waits. What it has to say is kept in the file
// (`mail`) until it is in the master's inbox, so neither a held inbox nor this process's end loses it.
export async function runQueue({ pollMs = 10_000 } = {}) {
  const D = dataDir();
  const rest = () => new Promise((res) => setTimeout(res, pollMs));
  me = { pid: process.pid, start: readStarts([process.pid]).get(process.pid) ?? '', at: Date.now() };
  // change(), waited for as long as the lock is held.
  const sure = async (fn) => {
    for (;;) {
      try {
        return change(fn);
      } catch (err) {
        if (!err.locked) throw err;
        await rest();
      }
    }
  };
  let inboxHeld = false; // a message could not be sent at this look: the starts go on, and it is tried at the next
  const wait = async () => {
    await rest();
    inboxHeld = false;
  };
  let owners = null; // whose session is lost, by id: read with ps, so outside the lock, and for one look only
  while (existsSync(queueFile())) {
    const pct = freePct();
    me.start ||= readStarts([process.pid]).get(process.pid) ?? '';
    const r = await sure((q) => {
      if (q.runner?.pid !== process.pid) return { done: true }; // another runner has the queue
      q.runner = { ...me };
      if (q.mail.length && !inboxHeld) return { mail: q.mail[0] };
      const list = inOrder(waiting(q.entries));
      if (!list.length) {
        if (q.mail.length) return {};
        q.runner = null;
        return { done: true };
      }
      const { short, notes } = startRoom({ recent: q.recent.length, freePct: () => pct });
      const stay = (e, why) => {
        e.why = why;
        delete e.state; // left by a runner that ended mid-start
      };
      if (short.length) {
        stay(list[0], short.join('; '));
        return {};
      }
      const ids = list.filter((e) => e.session === true).map((e) => e.owner);
      if (ids.some((id) => !owners?.has(id))) return { ask: new Set(ids) };
      // The first that can start: one whose session is lost is settled here, before anything counts as a start.
      for (const e of list) {
        const name = nameHeld(e.name);
        // Its name is held by a start that has not bound a session yet: under way, or cut off, which is told below.
        if (name === 'starting') {
          stay(e, `another start under the name ${e.name} is under way`);
          return {};
        }
        const lost = !name && e.session === true && owners.get(e.owner);
        if (!lost) {
          delete e.lostAt;
          e.state = 'starting';
          q.recent.push(Date.now());
          return { e: { ...e }, notes };
        }
        if (!lost.recorded) {
          q.entries = q.entries.filter((x) => x !== e);
          q.mail.push(notStarted(e, notes, lost.why));
          return { again: true };
        }
        e.lostAt ??= new Date().toISOString();
        if (lost.moves && Date.now() - Date.parse(e.lostAt) < MOVES_MS) {
          stay(e, `the claude of session ${e.owner}, which queued it, has another id now`);
          continue;
        }
        stay(e, `session ${e.owner}, which queued it, no longer runs`);
        delete e.lostAt;
        e.held = true;
        q.mail.push({ text: `${e.name} stays in the start queue and is not started: session ${e.owner}, which queued it, no longer runs, so no session would read its worker's reports. It starts once that session is resumed, or once a session takes that one over on the owner's typed order (worker.mjs --takeover ${e.owner}); worker.mjs --unqueue ${e.name} takes it out. Its command: ${commandOf(e)}`, kind: 'blocked' });
        return { again: true };
      }
      return {};
    });
    owners = r.ask ? new Map([...r.ask].map((sid) => [sid, lostOwner(sid)])) : null;
    if (r.ask || r.again) continue;
    if (r.done) return;
    if (r.mail) {
      try {
        const { box, ...mail } = r.mail;
        send(D, /^master\.[A-Za-z0-9-]{8,64}$/.test(box) ? box : MASTER_BOX, { from: QUEUE_FROM, ...mail });
      } catch {
        inboxHeld = true; // kept in the file
        continue;
      }
      await sure((q) => { q.mail.shift(); });
      continue;
    }
    if (!r.e) {
      await wait();
      continue;
    }
    const { e, notes } = r;
    const held = nameHeld(e.name);
    const did = held === 'runs' ? { ok: true, text: `a worker named ${e.name} is registered already, so its queued start was dropped` }
      : held ? { ok: false, text: `a start under the name ${e.name} was cut off before it bound a session: --bind ${e.name} to its session, or --end ${e.name}` }
      : await runStart(e);
    // To its session's box while that one is a recorded session that runs, else the master's (inbox.mjs boxOf, as a
    // report). Read after the start, which takes minutes: its owner may be the master by now, or gone.
    // The entry is read again: a takeover meanwhile gave it another owner.
    const now = quiet(() => readJson(queueFile()).entries.find((x) => x.id === e.id), e) ?? e;
    const box = boxOf(D, { master: now.session === true && !ownerLost(now) ? now.owner : null });
    const mail = { ...(box !== MASTER_BOX && { box }), ...(did.ok ? { text: `${e.name} left the start queue (${since(e, notes)}): ${did.text}`, kind: 'note' } : notStarted(e, notes, did.text)) };
    // In one write: a runner that ends before it tries again and finds the name registered, so a start is never lost.
    await sure((q) => {
      q.entries = q.entries.filter((x) => x.id !== e.id);
      q.mail.push(mail);
    });
  }
}

if (process.argv[1] && real(process.argv[1]) === real(SELF) && process.argv[2] === 'run') await runQueue({ pollMs: Number(process.env.ONSCOPE_START_POLL_MS) || undefined }); // the variable: tests only
