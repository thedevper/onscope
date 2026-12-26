// Takeover (docs/design/any-session.md "Takeover"): what session `from` had (its workers, waiting starts, held and
// teammate PRs, open asks, unread reports) becomes session `to`'s. By the owner's typed order when `from` no longer runs
// (worker.mjs --takeover), and by itself when one claude process goes from one id to another (/clear, or /resume in
// place), which the record's pid and start time prove.
// - One row in D/takeovers.json, written under that file's lock after every check, is the takeover: inbox.mjs ownerNow
//   and roleOf read it, so from that write on `to` is the one owner and a second takeover of `from` is refused.
// - The files that name `from` are rewritten after it (sweep), each step finding its rows by the old id: a run that is cut
//   off at any step is finished by the next one (settle: every worker.mjs command and session start), and so is a row
//   written late by a command that had read the old owner. Nothing is removed before its copy is written.
// - approvals.jsonl keeps the old id: it names the transcript a yes was proved in.
import { appendFileSync, existsSync, lstatSync, readdirSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { boxOf, MASTER_BOX, moveBox, ownerNow, roleOf, TAKEOVERS_FILE, takeovers, unread } from '../../../../scripts/lib/inbox.mjs';
import { readJson, readJsonStrict, writeJsonAtomic } from '../../../../scripts/lib/io.mjs';
import { withLock } from '../../../../scripts/lib/lock.mjs';
import { SESSION_ID, sessionBox, sessionRecordFile, sessionRefusal, sessionRuns } from '../../../../scripts/lib/master.mjs';
import { foldQuotes } from '../../../../scripts/lib/not-words.mjs';
import { startWords } from '../../../../scripts/lib/proc.mjs';
import { alive, quiet } from '../../../../scripts/lib/sessions.mjs';
import { readRegistry, updateRegistry } from '../registry.mjs';
import { approves, entries } from './approve.mjs';
import { READY_FILE } from './ship.mjs';
import { moveStarts, queueOwners, releaseStarts, startsOf } from './start-gate.mjs';
import { setTeammateRows, teammateRows } from './teammate.mjs';

const LATE_MS = 24 * 3_600_000; // how long an old box is looked at for a late report, and a finished takeover is kept
const SPENT_MS = 2 * 3_600_000; // longer than an order counts (approve.mjs ownersLast: an hour)
const ASKS_FILE = 'asks.jsonl';
const locked = (D, fn, waitMs = 15_000) => withLock(join(D, TAKEOVERS_FILE), fn, waitMs);
// The times of the owner's messages that were used for a takeover: one message orders one.
const spent = (D) => {
  const list = quiet(() => readJson(join(D, TAKEOVERS_FILE)))?.spent;
  return (Array.isArray(list) ? list : []).filter((t) => Date.now() - Date.parse(t) < SPENT_MS);
};
const writeMoves = (D, moves, order) => writeJsonAtomic(join(D, TAKEOVERS_FILE), { version: 1, moves, spent: [...spent(D), ...(order ? [order] : [])] });
const recordOf = (D, sid) => quiet(() => readJson(sessionRecordFile(D, sid)));
const recordIds = (D) => quiet(() => readdirSync(join(D, 'masters')), []).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).filter((id) => SESSION_ID.test(id));
const readyRows = (D) => {
  const tasks = existsSync(join(D, READY_FILE)) ? readJsonStrict(join(D, READY_FILE))?.tasks : [];
  return Array.isArray(tasks) ? tasks : [];
};
// The asks under the name master, the newest line of each id and asker: an id is its question's words, so two sessions can
// ask one id, and neither hides the other's. A copy a takeover appended names the asker it was moved from (`was`), whose
// line it replaces, and hides no newer ask of its new owner's own. worker.mjs asksOf reads them by this too.
export function newestAsks(rows) {
  const by = new Map();
  const key = (id, master) => JSON.stringify([id, master ?? null]);
  for (const r of rows) {
    if (r.was) by.delete(key(r.id, r.was));
    if (r.was && Date.parse(by.get(key(r.id, r.master))?.at) > Date.parse(r.at)) continue;
    by.delete(key(r.id, r.master)); // so the newest comes last
    by.set(key(r.id, r.master), r);
  }
  return [...by.values()];
}
const openAsks = (D) => newestAsks(entries(join(D, ASKS_FILE)).filter((r) => r?.worker === MASTER_BOX && typeof r.id === 'string')).filter((r) => typeof r.master === 'string' && Date.now() - Date.parse(r.at) < LATE_MS);
const asksBy = (D, sid) => openAsks(D).filter((r) => r.master === sid);

// What session `sid` has, for the list and the answer: { workers, starts, held, teammate, asks, reports }.
export const holdings = (D, sid) => ({
  workers: (readRegistry().workers ?? []).filter((w) => w?.master === sid).map((w) => w.name),
  starts: startsOf(sid).map((e) => e.name),
  held: readyRows(D).filter((x) => x?.ready?.master === sid).length,
  teammate: teammateRows(D).filter((r) => r?.master === sid).length,
  asks: asksBy(D, sid).length,
  reports: unread(D, sessionBox(sid)).length,
});
const nothing = (h) => Object.values(h).every((v) => (Array.isArray(v) ? !v.length : !v));

// Every row of `from` rewritten to `to`, then its record removed, then its box once more. `at` is called before each step
// (tests cut it off there).
function sweep(D, from, taker, at = () => {}) {
  const to = ownerNow(D, taker); // it may have been taken over itself since
  const master = roleOf(D, to) !== 'session';
  const own = ({ master: _, ...row }) => (master ? row : { ...row, master: to }); // the one master's rows carry no id
  const box = boxOf(D, { master: to });
  at('workers');
  if ((readRegistry().workers ?? []).some((w) => w?.master === from)) updateRegistry((ws) => ws.map((w) => (w.master === from ? { ...w, master: to } : w)));
  at('starts');
  moveStarts(from);
  at('held');
  const ready = join(D, READY_FILE);
  // `written` stays: worker.mjs compares it with approvals.jsonl to see a file put back from a backup.
  if (readyRows(D).some((x) => x?.ready?.master === from)) withLock(ready, () => {
    const file = readJsonStrict(ready);
    writeJsonAtomic(ready, { ...file, tasks: file.tasks.map((x) => (x?.ready?.master === from ? { ...x, ready: own(x.ready) } : x)) });
  });
  at('teammate');
  if (teammateRows(D).some((r) => r?.master === from)) setTeammateRows(D, (rows) => rows.map((r) => (r?.master === from ? own(r) : r)));
  at('asks');
  // Appended, never rewritten: the file has no lock, and a copy replaces the line of the asker it names (newestAsks).
  const asks = asksBy(D, from);
  if (asks.length) appendFileSync(join(D, ASKS_FILE), asks.map((r) => `${JSON.stringify({ ...r, master: to, was: from })}\n`).join(''), { mode: 0o600 });
  at('box');
  moveBox(D, sessionBox(from), box, { session: to });
  at('record');
  rmSync(sessionRecordFile(D, from), { force: true });
  rmSync(join(D, 'notices', `${from}.json`), { force: true }); // `to` has heard nothing yet, so all still open is said to it
  at('late');
  moveBox(D, sessionBox(from), box, { session: to });
}

// Finishes what a cut-off takeover left, and moves rows written late under an old id. Each file is read once, however many
// takeovers there are. A finished one leaves the file a day later, once its old box is empty: with its record gone `from` is no session to take over
// (roleOf), and with no row naming it nothing asks who has its work now.
export function settle(D, { waitMs } = {}) {
  if (!takeovers(D).length) return;
  const look = () => {
    const named = new Set([...(readRegistry().workers ?? []).map((w) => w?.master), ...queueOwners(), ...readyRows(D).map((x) => x?.ready?.master), ...teammateRows(D).map((r) => r?.master), ...openAsks(D).map((r) => r.master)]);
    const old = (m) => Date.now() - Date.parse(m.at) > LATE_MS;
    const left = (m) => named.has(m.from) || Boolean(lstatSync(sessionRecordFile(D, m.from), { throwIfNoEntry: false })) || unread(D, sessionBox(m.from)).length > 0;
    const moves = takeovers(D).map((m) => ({ m, left: left(m) }));
    return { todo: moves.filter((x) => x.left).map((x) => x.m), keep: moves.filter((x) => x.left || !old(x.m)).map((x) => x.m), all: moves.length };
  };
  const now = look();
  if (!now.todo.length && now.keep.length === now.all) return;
  locked(D, () => {
    const { todo, keep, all } = look();
    for (const m of todo) sweep(D, m.from, m.to);
    if (keep.length < all) writeMoves(D, keep);
  }, waitMs);
}

// Why `from` cannot be taken over by `to` now, whatever the owner ordered, or ''.
export function refusal(D, from, to, runs) {
  const taken = takeovers(D).findLast((m) => m.from === from);
  if (taken) return `session ${from}'s workers were taken over by session ${taken.to} at ${taken.at}`;
  if (from === to) return 'that is this session itself: its workers are its own';
  if (roleOf(D, from) !== 'session') return `no session ${from} is recorded as one that hands work to workers`;
  if (!['session', 'master'].includes(roleOf(D, to))) return 'this session is not recorded as one that hands work to workers';
  return runs(from) ? `session ${from} still runs, and a running session's workers are never taken over` : '';
}

// `from`'s work goes to `to`, or an Error says why not and nothing is written. `runs(sid)`: whether that session runs now,
// asked again under the lock. `by`: order or process; `order`: the time of the owner's message, which orders this one
// takeover and no other; without one, `by: 'order'` is refused. `home`: the one master's folder, since a start it takes
// over runs there. Returns what moved.
export function takeOver(D, from, to, { runs, by, order, home, at = () => {}, waitMs } = {}) {
  return locked(D, () => {
    const no = refusal(D, from, to, runs);
    if (no) throw new Error(no);
    if (by === 'order' && !order) throw new Error("no order of the owner's was read for it");
    if (order && spent(D).includes(order)) throw new Error('that message was used for a takeover already, and each takeover needs an order of its own');
    const had = holdings(D, from);
    at('commit');
    // `to` owns again what it may have lost before (/clear, then /resume back to the first id), so the map has no circle.
    writeMoves(D, [...takeovers(D).filter((m) => m.from !== to), { from, to, at: new Date().toISOString(), by, ...(home && { home }) }], order);
    sweep(D, from, to, at);
    return had;
  }, waitMs);
}

// Writes session `sid`'s record (worker.mjs --session-master, and a start of it under a new process). A session that was
// taken over and hands work on again starts with nothing: what is left of the takeover goes first.
// `came`, written with an id's first record: the session this process was right before it, with its record's `at` (and the
// one before that, when a /clear was cut off in between). That is what /clear leaves, and takeOwn moves nothing else, also
// when it was cut off after this write. Every other record that names this process loses that proof (unprove): its session
// was left by a /resume, and is no past of what this process becomes next.
export function writeRecord(D, sid, { cwd, proc, at = new Date().toISOString(), waitMs }) {
  settle(D, { waitMs });
  locked(D, () => {
    const moves = takeovers(D);
    const was = roleOf(D, sid) === 'session' ? recordOf(D, sid) : null;
    const past = !was && proc ? heldBy(D, sid, proc).map((id) => [id, String(recordOf(D, id)?.at ?? '')]) : [];
    const came = was ? was.pid === proc?.pid && was.came : past.length && Object.fromEntries(past);
    writeJsonAtomic(sessionRecordFile(D, sid), { sessionId: sid, at, cwd, session: true, ...(proc && { pid: proc.pid, procStart: startWords(proc.start) }), ...(came && { came }) });
    if (moves.some((m) => m.from === sid)) writeMoves(D, moves.filter((m) => m.from !== sid));
    if (proc) for (const id of heldBy(D, sid, proc)) if (!Object.hasOwn(came || {}, id)) unprove(D, id);
  }, waitMs);
}
function unprove(D, id) {
  const { pid, procStart, came, ...r } = recordOf(D, id);
  writeJsonAtomic(sessionRecordFile(D, id), r);
}
// At a SessionStart that names another recorded session (`to`) than the session file does: a /resume in place, and the id
// the file still names is the one left. Its proof goes, so a /clear before any command of `to` does not take its work.
// `to` comes from the hook's input, which a subagent can forge: that costs its own session an order, and wins no work.
export function leaves(D, { proc, self, to, waitMs }) {
  const from = self?.sessionId;
  if (!proc || !from || from === to || roleOf(D, to) !== 'session') return;
  locked(D, () => heldBy(D, to, proc).includes(from) && unprove(D, from), waitMs);
}

// The recorded sessions whose id this very process held before: the record names its pid and its start time. No variable
// and no folder says so, and a record with no pid (written before onscope had it) proves nothing.
const heldBy = (D, sid, proc) => recordIds(D).filter((id) => id !== sid && roleOf(D, id) === 'session').filter((id) => {
  const r = recordOf(D, id);
  return r?.pid === proc.pid && typeof r.procStart === 'string' && r.procStart !== '' && r.procStart === startWords(proc.start);
});

// Whether some record and the live session files disagree: a record's process has another id now, or its id another
// process. The cheap look before ps is run to learn which process this is.
const moved = (D, cfg) => {
  const files = quiet(() => readdirSync(join(cfg, 'sessions')), []).filter((f) => f.endsWith('.json')).map((f) => quiet(() => readJson(join(cfg, 'sessions', f)))).filter((x) => alive(x?.pid));
  return recordIds(D).some((id) => {
    const pid = recordOf(D, id)?.pid;
    return files.some((x) => (x.pid === pid) !== (x.sessionId === id));
  });
};

// This process went from one id to another: what the old id had is the new one's, with no order, when the new id had no
// record of its own before this process came to it (/clear). Two sessions that each hand work on, opened one after the other
// in one window (/resume), keep their own. `proc`: the claude above
// this command ({ pid, start }, restart.mjs masterProcess), `self`: its session file. Its id is the one that file names,
// never one a caller gives: a subagent can run the hook with any id on its stdin, and would take that session's work.
// Returns [{ from, had }], [] when none.
export function takeOwn(D, { proc, self, live, argv, env = process.env, at, waitMs }) {
  if (!proc || sessionRefusal(env, self, argv) !== '' || ['master', 'worker'].includes(roleOf(D, self.sessionId))) return [];
  const sid = self.sessionId;
  const past = heldBy(D, sid, proc);
  if (!past.length) return [];
  if (roleOf(D, sid) !== 'session') writeRecord(D, sid, { cwd: recordOf(D, past[0])?.cwd ?? self.cwd, proc, waitMs });
  // One of them may run in another process by now (resumed elsewhere): its workers are that one's.
  const came = recordOf(D, sid)?.came ?? {};
  return past.filter((from) => Object.hasOwn(came, from) && came[from] === String(recordOf(D, from)?.at ?? '') && !sessionRuns(live, from)).map((from) => ({ from, had: takeOver(D, from, sid, { runs: (id) => sessionRuns(live, id), by: 'process', at, waitMs }) }));
}

// The session that runs this, at its SessionStart: its own past taken over, and its record given the process it runs in now
// (a --resume under the same id is a new process, which a later /clear must be able to prove), with the starts held while
// it was gone let go. Returns what was taken over.
export function sessionStarts(D, { proc, self, live, argv, waitMs }) {
  const took = takeOwn(D, { proc, self, live, argv, waitMs });
  if (!proc || sessionRefusal(process.env, self, argv) !== '' || roleOf(D, self.sessionId) !== 'session') return took;
  const r = recordOf(D, self.sessionId);
  if (r.pid !== proc.pid || r.procStart !== startWords(proc.start)) writeRecord(D, self.sessionId, { cwd: r.cwd, at: r.at, proc, waitMs });
  releaseStarts(self.sessionId);
  return took;
}
// The same from any command of the session: for a hook that did not run or was cut off, and for a /resume in place, at
// whose SessionStart the session file still names the old id.
export const takeOwnLate = (D, cfg, own) => (moved(D, cfg) ? sessionStarts(D, own()) : []);

// The sessions that can be taken over: recorded, not running, with something left. [{ id, cwd, at, had }], newest first.
export const gone = (D, me, runs) => recordIds(D).filter((id) => id !== me && roleOf(D, id) === 'session' && !runs(id)).map((id) => ({ id, cwd: String(recordOf(D, id)?.cwd ?? ''), at: String(recordOf(D, id)?.at ?? ''), had: holdings(D, id) }))
  .filter((x) => !nothing(x.had)).sort((a, b) => (a.at < b.at ? 1 : -1));

// Every session id a message to the owner may have shown: recorded now, or taken over.
export const knownIds = (D) => [...new Set([...recordIds(D), ...takeovers(D).map((m) => m.from)])];

export const hadText = ({ workers, starts, held, teammate, asks, reports }) => [
  workers.length ? `workers ${workers.join(', ')}` : 'no worker', starts.length && `waiting starts ${starts.join(', ')}`, reports && `${reports} unread report${reports > 1 ? 's' : ''}`,
  held && `${held} held PR${held > 1 ? 's' : ''}`, teammate && `${teammate} PR${teammate > 1 ? 's' : ''} at a teammate`, asks && `${asks} open ask${asks > 1 ? 's' : ''}`].filter(Boolean).join(', ');

// Whether the owner's newest typed message (`text`, approve.mjs ownersLast) orders the takeover of `x`: a takeover verb,
// what it names, politeness, and nothing more, so a condition, a delay, a no or a question is no order. It names the
// session by its id (its first 8 characters or more), a worker of its or its folder. Naming none, or as a plain yes, it
// counts only after a reply (`reply`, the text just before it) that showed this session's id and no other of `known`:
// that it is the only one left says nothing about what the owner saw. One that stops at a word more must follow
// ("take over <id> in") is cut off, so it is no order. '' or why not.
const ORDER = /^(?:(?:ok|okay|yes|please|go ahead and|โอเค|ใช่|ได้|ช่วย),? *){0,3}(?:take *over|take +(?<it>\S+(?: \S+)?) +over|รับช่วง(?:ต่อ)?|รับ(?:งาน)?ต่อ|รับงาน)(?<what>.*?)(?:[ ,]*(?:now|please|ได้เลย|เลย|ให้|หน่อย|ครับ|ค่ะ|คะ|นะ))*[.!]*$/i;
const CUT = /(?:(?<![\w-])(?:from|of|the|and|in)|จาก|ของ|และ)[ ,]*$/i;
const FILLER = /(?:เซสชั่?น|จาก|ของ|งาน|ต่อ|ที่(?:ปิด|จบ)(?:ไป)?(?:แล้ว)?|เดิม|เก่า|นั้น|นี้|และ)|(?<![\w-])(?:from|of|the|that|this|it|its|old|ended|closed|sessions?|workers?|and|in)(?![\w-])|'s(?!\w)|[,"'`]/gi;
export function orderRefusal(text, reply, x, all, known) {
  const said = foldQuotes(text).replace(/\s+/g, ' ').trim();
  const shown = known.filter((id) => String(reply ?? '').includes(id.slice(0, 8)));
  const alone = shown.length === 1 && shown[0] === x.id;
  const how = `Accepted: "take over ${x.id.slice(0, 8)}" ("รับช่วง ${x.id.slice(0, 8)}"), or "take over" or a plain yes after a message that shows this session's id alone`;
  const parts = ORDER.exec(said)?.groups;
  const what = parts && [parts.it, parts.what].filter(Boolean).join(' ');
  if (what === undefined || CUT.test(what)) return approves(said, []) && alone ? '' : `the owner's latest message ("${said.slice(0, 80)}") is no plain order to take it over. ${how}`;
  const names = (word, y) => (word.length >= 8 && y.id.startsWith(word.toLowerCase())) || [...y.had.workers, ...y.had.starts, basename(y.cwd)].includes(word);
  const words = what.split(' ').map((w) => (all.some((y) => names(w, y)) ? w : w.replace(FILLER, ' '))).join(' ').split(' ').filter(Boolean);
  const other = words.find((w) => !names(w, x) || all.some((y) => y !== x && names(w, y)));
  if (other) return `the owner's latest message ("${said.slice(0, 80)}") says "${other.slice(0, 40)}", which does not name this session alone. ${how}`;
  return words.length || alone ? '' : `the owner's latest message ("${said.slice(0, 80)}") does not say which session. ${how}`;
}
