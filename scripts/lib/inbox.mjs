// #572: the durable inbox between the master and its workers. A socket message (SendMessage) or a wake is only a
// nudge: the words themselves wait here until a session of the addressee reads them, so nothing is lost when either
// session dies (a worker whose session ended before its report, a master restarted mid-handoff).
// - One append-only JSON-lines file per addressee, all in D/inbox: <worker>.jsonl for a worker, .master.jsonl for the
//   master (no worker name starts with a dot; worker.mjs refuses a worker named master, the master's box on the
//   command line). The master pane appends its answers outside the
//   lock (a mod has no node:fs; each line starts on a line of its own, so a torn line never eats it).
// - A message line: {id, at, from, text, session?, question?, kind?}; a read line: {read: "<id>", at, session?, moved?}. Nothing is rewritten: a message is unread while no read line names its id.
// - #628: an answer the master pane writes names the questions it answers (`question`, a list). A later message from
//   the same sender naming every one of them supersedes it: unread, it is never handed to a reader; read, it stays read.
// - #1278: `kind` says what a message is, apart from its words: a report's plan, blocked or note (none: done), or the
//   watch's own carry-on note to a worker (skills/master/scripts/lib/inbox-watch.mjs).
// - Every append and every read-and-mark runs under the file's lock (lib/lock.mjs), so one reader at a time takes a
//   batch and marks it, and two readers never both take the same message.
// It imports nothing from skills/: a worker's --report and the master's tools share it.
import { randomBytes } from 'node:crypto';
import { appendFileSync, closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { withLock } from './lock.mjs';

export const MASTER_BOX = 'master';
// Any session (docs/design/any-session.md): the box registry entry `w` reports to, for every writer of a report
// (worker.mjs --report, a headless run's harness). The session's own, `master.<session id>`, when the session that
// started it (`w.master`) is recorded in D/masters/<id>.json with `session: true` (docs/formats.md); else the
// master's, also when that record cannot be read, so a report is never left in a box no one reads.
export function boxOf(D, w) {
  return boxOfOwner(D, ownerNow(D, w?.master));
}
const boxOfOwner = (D, sid) => (roleOf(D, sid) === 'session' ? `master.${sid}` : MASTER_BOX);
const json = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
};
// The takeovers (skills/master/scripts/lib/takeover.mjs, docs/formats.md takeovers.json), oldest first: session `from`'s
// workers and rows are session `to`'s. The row is what makes it so; the files that name `from` are rewritten after it.
export const TAKEOVERS_FILE = 'takeovers.json';
const isMove = (m) => [m?.from, m?.to].every((x) => typeof x === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(x));
export const takeovers = (D) => {
  const list = json(join(D, TAKEOVERS_FILE))?.moves;
  return Array.isArray(list) ? list.filter(isMove) : [];
};
// The session that has now what session `sid` had: itself, or the one that took it over, or the one that took over that one.
export function ownerNow(D, sid) {
  const to = new Map(takeovers(D).map((m) => [m.from, m.to]));
  for (let i = to.size; i > 0 && to.has(sid); i--) sid = to.get(sid);
  return sid;
}
// Who session `sid` is, said at this one place and read at each use, in this order (docs/design/any-session.md "Who
// a session is"): 'master', the one master, by the id D/master-session.json names; 'worker', a registered worker's
// session (D/workers.json) or one with a worker marker (D/sessions/<id>); 'session', one worker.mjs --session-master
// recorded (D/masters/<id>.json); else ''. So a record left under the id of a session that is the master or a worker
// now gives it no second identity: its workers report to the master's box, and it reads no session box. A record whose
// session was taken over is none either, also when the takeover was cut off before it removed the file.
export function roleOf(D, sid) {
  if (typeof sid !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(sid)) return '';
  if (json(join(D, 'master-session.json'))?.sessionId === sid) return 'master';
  const workers = json(join(D, 'workers.json'))?.workers;
  if ((Array.isArray(workers) && workers.some((w) => w?.session === sid)) || lstatSync(join(D, 'sessions', sid), { throwIfNoEntry: false })) return 'worker';
  const r = json(join(D, 'masters', `${sid}.json`));
  return r?.session === true && r.sessionId === sid && !takeovers(D).some((m) => m.from === sid) ? 'session' : '';
}
// The same by the worker's registry name (D/workers.json), for a writer that holds only the name.
export function boxOfName(D, name) {
  try {
    return boxOf(D, (JSON.parse(readFileSync(join(D, 'workers.json'), 'utf8')).workers ?? []).find((w) => w?.name === name));
  } catch {
    return MASTER_BOX;
  }
}
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
// The file of one addressee: the master's, or a worker's by its registry name.
export function inboxFile(D, to) {
  if (to === MASTER_BOX) return join(D, 'inbox', '.master.jsonl');
  if (!NAME.test(String(to)) || to.includes('..')) throw new Error(`"${String(to).slice(0, 40)}" is no worker name`);
  return join(D, 'inbox', `${to}.jsonl`);
}

// Every line that parses as an object; a torn or foreign line is skipped (a crash mid-append leaves at most one).
function lines(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  return text.split('\n').flatMap((l) => {
    try {
      const v = l.trim() ? JSON.parse(l) : null;
      return v && typeof v === 'object' && !Array.isArray(v) ? [v] : [];
    } catch {
      return [];
    }
  });
}
const isMessage = (x) => typeof x.id === 'string' && typeof x.text === 'string' && typeof x.from === 'string' && typeof x.at === 'string';
const questions = (m) => (Array.isArray(m.question) && m.question.length && m.question.every((q) => typeof q === 'string') ? m.question : null);
// Whether `newer` answers every question `older` answered, from the same sender.
const covers = (newer, older) => newer.from === older.from && Boolean(questions(older) && questions(newer)?.length) && questions(older).every((q) => newer.question.includes(q));

// The messages in an inbox, each with `read` (the time of its first read line, or null) and `supersededBy` (the id of
// a later message that answers all its questions, or null), oldest first.
export function messages(D, to) {
  const all = lines(inboxFile(D, to));
  const read = new Map();
  // A message that was moved to another box (moveBox, its read line has `moved`) and written here again came back: unread.
  for (const x of all) {
    if (typeof x.read === 'string') read.has(x.read) || read.set(x.read, x);
    else if (isMessage(x) && read.get(x.id)?.moved) read.delete(x.id);
  }
  const seen = new Set();
  const list = all.filter((x) => isMessage(x) && !seen.has(x.id) && seen.add(x.id));
  return list.map((m, i) => ({ ...m, read: read.has(m.id) ? (read.get(m.id).at ?? '') : null, supersededBy: list.slice(i + 1).findLast((n) => covers(n, m))?.id ?? null }));
}
// A report that asks for a fresh restart (brief.md): `restart me fresh` alone or ending it after `:`, `;`, `.` or `,`,
// so a report that only mentions the words (an Understanding quoting the brief) asks nothing (#1130, the master).
export const asksFresh = (text) => /(?:^|[:;.,]\s*)restart me fresh\s*[.!]?\s*$/i.test(String(text ?? '').trim());
// #1278: a plan or note needs no answer, so no reader is woken for it before HOLD_MS: the time it is held until, or undefined.
export const HOLD_MS = 300_000;
export const isQuiet = (m) => m.kind === 'plan' || m.kind === 'note';
export const heldUntil = (m) => (isQuiet(m) && !asksFresh(m.text) ? Date.parse(m.at) + HOLD_MS : undefined);
export const unread = (D, to) => messages(D, to).filter((m) => m.read === null && m.supersededBy === null);

// A torn last line (a crash mid-append) gets its own line ended first, so the next row is not glued onto it and lost.
const append = (file, rows) => {
  let torn = false;
  try {
    const fd = openSync(file, 'r');
    try {
      const { size } = fstatSync(fd);
      const b = Buffer.alloc(1);
      torn = size > 0 && readSync(fd, b, 0, 1, size - 1) === 1 && b[0] !== 0x0a;
    } finally {
      closeSync(fd);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  appendFileSync(file, `${torn ? '\n' : ''}${rows.map((r) => `${JSON.stringify(r)}\n`).join('')}`, { mode: 0o600 });
};
// The file, its folder made 0700 first: the lock (lib/lock.mjs) would make it with the default mode.
const mine = (D, to) => {
  const file = inboxFile(D, to);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  return file;
};
export const newId = (now = Date.now()) => `m-${now}-${randomBytes(3).toString('hex')}`;

// Put one message in `to`'s inbox, with a new id; returns it.
export function send(D, to, { from, text, session, kind }) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('an inbox message needs words');
  const file = mine(D, to);
  return withLock(file, () => {
    const m = { id: newId(), at: new Date().toISOString(), from: String(from), text, ...(session ? { session } : {}), ...(kind ? { kind } : {}) };
    append(file, [m]);
    return { ...m, read: null };
  });
}

// Take every unread message of `to` as one batch and mark each read, under the lock: the next reader gets only newer ones.
export function take(D, to, { session, deliver, moved } = {}) {
  const file = mine(D, to);
  return withLock(file, () => {
    const batch = unread(D, to);
    deliver?.(batch); // one that throws leaves the batch unread
    if (batch.length) {
      const at = new Date().toISOString();
      append(file, batch.map((m) => ({ read: m.id, at, ...(session ? { session } : {}), ...(moved ? { moved } : {}) })));
    }
    return batch;
  });
}

// The unread messages of box `from` move to box `to`, each as it was (its id, time and sender). A message is written to
// `to` before it is marked read in `from`, so a crash leaves it in both and never in neither, and a second run adds
// nothing (messages() takes an id once). Returns how many moved.
export const moveBox = (D, from, to, { session } = {}) => take(D, from, {
  session,
  moved: to,
  deliver: (batch) => {
    const file = mine(D, to);
    if (batch.length) withLock(file, () => append(file, batch.map(({ read, supersededBy, ...m }) => m)));
  },
}).length;

// A recorded session's record goes, since `sid` hands work on as a session no longer (it became the one master, or a
// worker): the unread messages of its box move to the master's first (moveBox), then D/masters/<sid>.json is removed,
// then the box is moved once more for a report that came between. Returns how many moved.
export function dropSession(D, sid, { session } = {}) {
  if (typeof sid !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(sid)) return 0;
  const move = () => moveBox(D, `master.${sid}`, MASTER_BOX, { session });
  const moved = move();
  rmSync(join(D, 'masters', `${sid}.json`), { force: true });
  return moved + move();
}
// The same for the one master: a session that ran --session-master and was then opened as the master under the same
// id (restart.mjs --into-master or --self --resume-same, a desktop master) is the master only. Nothing to do, and no
// file written, when the id D/master-session.json names has no record.
export function foldMaster(D) {
  const sid = json(join(D, 'master-session.json'))?.sessionId;
  if (typeof sid !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(sid) || !lstatSync(join(D, 'masters', `${sid}.json`), { throwIfNoEntry: false })) return 0;
  return dropSession(D, sid, { session: sid });
}

// The batch as a reader sees it: each message with its id, time, sender and words, or a line saying there is none.
export function batchText(batch, to) {
  if (!batch.length) return `nothing unread in ${to === MASTER_BOX ? "the master's" : `${to}'s`} inbox\n`;
  return `${batch.length} unread message${batch.length > 1 ? 's' : ''}, now marked read:\n${batch.map((m) => `--- ${m.id} from ${m.from} at ${m.at}${typeof m.kind === 'string' ? ` [${m.kind}]` : ''}${m.note ? ` (${m.note})` : ''}\n${m.text.trim()}\n`).join('')}--- end\n`;
}
