// #823: the missed ledger. The owner is often away for hours; a worker's request that no one answered within the
// broker's wait is denied and drops out of the queue, so by the time the owner is back nothing shows what was missed.
// The broker appends each such deny here (D/missed.jsonl, one JSON object a line, 0600); the master's UserPromptSubmit
// hook (skills/master/scripts/pane-watch.mjs) shows the lines the owner has not seen as one block on the owner's next
// prompt in the master chat, then marks them seen (D/missed-seen.json, the byte offset read to). Only the owner's own
// prompt marks them, never a worker's re-ask. Node built-ins only: the broker loads this file.
import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { withLock } from './lib/lock.mjs';
import { allowFor, answersById, ANSWERS_FILE, linesOf, MISSED_FILE, openMissed, REOFFER_MS, TAIL } from './lib/missed-rows.mjs';

const SEEN_FILE = 'missed-seen.json';
const MAX_SHOWN = 20; // a day away can deny many; the block names how many more there are

// The whole lines of the file from byte `from` (or its last `len` bytes, when more were added), and the byte just after
// the last whole line, so a line still being appended is neither shown nor marked seen. A first line cut by the start
// does not parse and is skipped. '' and `from` when the file is missing.
function tail(file, len, from = 0) {
  let fd;
  try {
    fd = openSync(file, 'r');
  } catch (err) {
    if (err.code === 'ENOENT') return { text: '', end: from };
    throw err;
  }
  try {
    const size = fstatSync(fd).size;
    const start = Math.max(from > size ? 0 : from, size - len); // a ledger shorter than the mark was replaced: read it all
    const buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    const whole = buf.lastIndexOf(10) + 1;
    return { text: buf.subarray(0, whole).toString('utf8'), end: start + whole, last: buf.at(-1) };
  } finally {
    closeSync(fd);
  }
}
// One line; a last line torn by a crash is ended first, so it never glues onto this record.
export function recordMissed(D, rec) {
  recordLine(join(D, MISSED_FILE), rec);
}
function recordLine(file, rec) {
  const { last } = tail(file, 1);
  appendFileSync(file, `${last !== undefined && last !== 10 ? '\n' : ''}${JSON.stringify(rec)}\n`, { mode: 0o600 });
}

// #823 item 4: the exact call, so a re-offer press runs that call and no other (requestLine folds and cuts it). Every
// input field counts, but a Bash call's `description`, prose that runs nothing and that a re-run writes afresh (another
// tool's description may be what it sends, an issue's body); the top-level fields in name order, so a re-run that
// orders them otherwise is the same call. The folder counts too: `rm -rf build` run from another folder is another call.
export const callKey = (tool, input, cwd) => {
  const fields = input && typeof input === 'object' && !Array.isArray(input) ? Object.entries(input).filter(([k]) => tool !== 'Bash' || k !== 'description').sort(([a], [b]) => (a < b ? -1 : 1)) : input ?? null;
  return createHash('sha256').update(JSON.stringify([String(tool), String(cwd ?? ''), fields])).digest('hex');
};

// What a miss records of the call besides its line: its key, and for the pane's re-offer row the tool, folder,
// session and, up to INPUT_MAX characters of JSON, the input (a longer one, a big Write, the row shows as its line and
// offers only to ask again live, where the card shows it whole: allowFor never allows a miss without its input).
const INPUT_MAX = 8000;
export const missedCall = (r) => ({
  key: callKey(r.tool, r.input, r.cwd), tool: r.tool, cwd: r.cwd, session: r.session,
  ...(JSON.stringify(r.input ?? null).length <= INPUT_MAX && { input: r.input }),
});

// The broker, before every other allow path (push rules, switches) and the queue, for a worker's call ({tool, input,
// cwd}): the owner's re-offer allow (lib/missed-rows.mjs allowFor) that this exact call runs on, for a miss since
// `since` (the worker's start), or undefined. Under the
// answers file's lock, `onHit(hit)` runs first (the broker records the allow) and only then is the allow marked used,
// so a record that throws leaves the allow unused and the call queued. No answers file (the usual case) reads nothing
// more, and an answers file with no live allow of this worker takes no lock and reads no ledger: the broker runs this
// on every request.
export function reofferAllow(D, worker, call, since, onHit = () => {}, now = Date.now()) {
  const file = join(D, ANSWERS_FILE);
  if (!existsSync(file)) return undefined;
  const live = [...answersById(linesOf(tail(file, TAIL).text))].some(([, a]) => a.decision === 'allow' && !a.used && a.worker === worker && now - Date.parse(a.at) >= 0 && now - Date.parse(a.at) < REOFFER_MS);
  if (!live) return undefined;
  const key = callKey(call.tool, call.input, call.cwd);
  return withLock(file, () => {
    const hit = allowFor(linesOf(tail(join(D, MISSED_FILE), TAIL).text), linesOf(tail(file, TAIL).text), worker, key, now, since);
    if (!hit) return undefined;
    onHit(hit);
    recordLine(file, { at: new Date(now).toISOString(), id: hit.id, worker, key, used: true });
    return hit;
  });
}

// The broker, at each call of a worker ({tool, input, cwd}; `what` its requestLine): the worker asked a missed call
// again itself, so a live card or a switch answers it now and its re-offer row would only run it twice. Appends
// { decision: reasked, by: broker } for each open row (lib/missed-rows.mjs openMissed) of this worker since `since`
// (its start) whose key is this call's, or, for a line written before the key, whose line is `what`; the older misses
// of the row too. A row with a live allow is settled and left for the re-run to use. Returns the rows' ids. No ledger
// (the usual case) reads nothing more; the lock is taken only when a row matches.
export function markReasked(D, worker, call, what, since, now = Date.now()) {
  const ledger = join(D, MISSED_FILE);
  if (!existsSync(ledger)) return [];
  const file = join(D, ANSWERS_FILE);
  const key = callKey(call.tool, call.input, call.cwd);
  const rows = () => openMissed(linesOf(tail(ledger, TAIL).text), linesOf(tail(file, TAIL).text), new Map([[worker, since]]), now)
    .filter((r) => (typeof r.key === 'string' ? r.key === key : r.what === what));
  if (!rows().length) return [];
  return withLock(file, () => {
    const hits = rows();
    const at = new Date(now).toISOString();
    for (const r of hits) for (const id of [r.id, ...r.older]) recordLine(file, { at, id, worker, decision: 'reasked', by: 'broker' });
    return hits.map((r) => r.id);
  });
}

// The records after the byte `from`, oldest first, and where they end. A line that is no object with an ISO `at` and an
// id (linesOf) is skipped. The mark is a byte offset, not a time: a deny that lands in the same millisecond as the last
// one shown, or with an earlier clock, is still new.
function records(D, from) {
  const { text, end } = tail(join(D, MISSED_FILE), TAIL, from);
  return { recs: linesOf(text), end };
}
const seenTo = (D) => {
  try {
    const n = JSON.parse(readFileSync(join(D, SEEN_FILE), 'utf8')).offset;
    return Number.isSafeInteger(n) && n >= 0 ? n : 0;
  } catch {
    return 0; // none yet, or torn: everything in the ledger is unseen
  }
};

// The catch-up block for the lines after the last one shown, or '' when there are none; `mark` (the hook's
// writeJsonAtomic) records the byte read to as seen. A mark that fails is said on stderr, and the block shows again next time.
export function catchUp(D, mark) {
  let fresh, end;
  try {
    ({ recs: fresh, end } = records(D, seenTo(D)));
  } catch (err) {
    return `onscope: the missed ledger (${join(D, MISSED_FILE)}) could not be read (${err.code ?? err.message}), so requests denied while the owner was away may be unshown: tell the owner in one line.`;
  }
  if (!fresh.length) return '';
  const clean = (s) => String(s ?? '').replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').slice(0, 200);
  // A line from another day carries its date: a lost seen file shows old lines again.
  const today = new Date().toDateString();
  const hhmm = (t) => `${new Date(t).toDateString() === today ? '' : `${new Date(t).toLocaleDateString('sv-SE')} `}${new Date(t).toTimeString().slice(0, 5)}`;
  const shown = fresh.slice(-MAX_SHOWN);
  const rows = shown.map((r) => `- ${hhmm(r.at)} ${clean(r.worker)} ${clean(r.id)}: ${clean(r.what)} (${clean(r.why)})`);
  const more = fresh.length - shown.length;
  try {
    mark(join(D, SEEN_FILE), { offset: end });
  } catch (err) {
    process.stderr.write(`onscope missed: could not mark the catch-up seen (${err.message}); it shows again\n`);
  }
  return `onscope: while the owner was away, ${fresh.length} worker request(s) waited past the broker's wait and were denied unanswered${more > 0 ? ` (the oldest ${more} not listed)` : ''}:\n${rows.join('\n')}\nBefore the rest of your reply, show the owner this list in one short block ("while you were away"), with what still waits now (worker.mjs --pending). A yes typed now does not run a denied one. For each the owner still wants, of a worker still running: wake the worker (worker.mjs --wake) to ask it again live, which waits only a short while, or to put it as an [อนุมัติ] question in its thread, which has no time limit; then say that one with the words to type. Never approve one yourself.`;
}
