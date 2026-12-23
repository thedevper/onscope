// #572: the durable inbox between the master and its workers. A socket message (SendMessage) or a wake is only a
// nudge: the words themselves wait here until a session of the addressee reads them, so nothing is lost when either
// session dies (a worker whose session ended before its report, a master restarted mid-handoff).
// - One append-only JSON-lines file per addressee, all in D/inbox: <worker>.jsonl for a worker, .master.jsonl for the
//   master (no worker name starts with a dot; worker.mjs refuses a worker named master, the master's box on the
//   command line). The master pane appends its answers outside the
//   lock (a mod has no node:fs; each line starts on a line of its own, so a torn line never eats it).
// - A message line: {"id", "at", "from", "text", "session"?, "question"?, "kind"?}; a read line: {"read": "<id>", "at",
//   "session"?}. Nothing is rewritten: a message is unread while no read line names its id.
// - #628: an answer the master pane writes names the questions it answers (`question`, a list). A later message from
//   the same sender naming every one of them supersedes it: unread, it is never handed to a reader; read, it stays read.
// - #1278: `kind` says what a message is, apart from its words: a report's plan, blocked or note (none: done), or the
//   watch's own carry-on note to a worker (skills/master/scripts/lib/inbox-watch.mjs).
// - Every append and every read-and-mark runs under the file's lock (lib/lock.mjs), so one reader at a time takes a
//   batch and marks it, and two readers never both take the same message.
// It imports nothing from skills/: a worker's --report and the master's tools share it.
import { randomBytes } from 'node:crypto';
import { appendFileSync, closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { withLock } from './lock.mjs';

export const MASTER_BOX = 'master';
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
  for (const x of all) if (typeof x.read === 'string' && !read.has(x.read)) read.set(x.read, x.at ?? '');
  const seen = new Set();
  const list = all.filter((x) => isMessage(x) && !seen.has(x.id) && seen.add(x.id));
  return list.map((m, i) => ({ ...m, read: read.get(m.id) ?? null, supersededBy: list.slice(i + 1).findLast((n) => covers(n, m))?.id ?? null }));
}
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
export function take(D, to, { session, deliver } = {}) {
  const file = mine(D, to);
  return withLock(file, () => {
    const batch = unread(D, to);
    deliver?.(batch); // one that throws leaves the batch unread
    if (batch.length) {
      const at = new Date().toISOString();
      append(file, batch.map((m) => ({ read: m.id, at, ...(session ? { session } : {}) })));
    }
    return batch;
  });
}

// The batch as a reader sees it: each message with its id, time, sender and words, or a line saying there is none.
export function batchText(batch, to) {
  if (!batch.length) return `nothing unread in ${to === MASTER_BOX ? "the master's" : `${to}'s`} inbox\n`;
  return `${batch.length} unread message${batch.length > 1 ? 's' : ''}, now marked read:\n${batch.map((m) => `--- ${m.id} from ${m.from} at ${m.at}${typeof m.kind === 'string' ? ` [${m.kind}]` : ''}${m.note ? ` (${m.note})` : ''}\n${m.text.trim()}\n`).join('')}--- end\n`;
}
