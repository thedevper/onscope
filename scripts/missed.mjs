// #823: the missed ledger. The owner is often away for hours; a worker's request that no one answered within the
// broker's wait is denied and drops out of the queue, so by the time the owner is back nothing shows what was missed.
// The broker appends each such deny here (D/missed.jsonl, one JSON object a line, 0600); the master's UserPromptSubmit
// hook (skills/master/scripts/pane-watch.mjs) shows the lines the owner has not seen as one block on the owner's next
// prompt in the master chat, then marks them seen (D/missed-seen.json, the byte offset read to). Only the owner's own
// prompt marks them, never a worker's re-ask. Node built-ins only: the broker loads this file.
import { appendFileSync, closeSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';

export const MISSED_FILE = 'missed.jsonl';
const SEEN_FILE = 'missed-seen.json';
const MAX_SHOWN = 20; // a day away can deny many; the block names how many more there are
const TAIL = 256 * 1024; // only the file's end is read (a line cut there does not parse): the hook runs at every prompt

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
  const file = join(D, MISSED_FILE);
  const { last } = tail(file, 1);
  appendFileSync(file, `${last !== undefined && last !== 10 ? '\n' : ''}${JSON.stringify(rec)}\n`, { mode: 0o600 });
}

// The records after the byte `from`, oldest first, and where they end. A line that is no object with an ISO `at` is
// skipped. The mark is a byte offset, not a time: a deny that lands in the same millisecond as the last one shown, or
// with an earlier clock, is still new.
function records(D, from) {
  const { text, end } = tail(join(D, MISSED_FILE), TAIL, from);
  const recs = text.split('\n').flatMap((l) => {
    try {
      const r = l.trim() ? JSON.parse(l) : null;
      return r && typeof r === 'object' && Number.isFinite(Date.parse(r.at)) ? [r] : [];
    } catch {
      return [];
    }
  });
  return { recs, end };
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
  return `onscope: while the owner was away, ${fresh.length} worker request(s) waited past the broker's wait and were denied unanswered${more > 0 ? ` (the oldest ${more} not listed)` : ''}:\n${rows.join('\n')}\nBefore the rest of your reply, show the owner this list in one short block ("while you were away"), with what still waits now (worker.mjs --pending). For each one the owner still wants, tell that worker with worker.mjs --wake to run it again: it then asks once more and the owner answers it.`;
}
