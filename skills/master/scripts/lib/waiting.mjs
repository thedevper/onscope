// What waits on the owner, for the master to say in its chat (owner 2027-01-02: no pane opens by itself): the mark of a
// request its one line does not show whole, and the open questions in workers' threads. Display only: nothing here
// decides what the owner's yes is (approve.mjs). Loaded by worker.mjs (--pending) and by scripts/broker.mjs's watch.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { frontmatter, sessionSlug } from '../../../map/scripts/store.mjs';
import { isPair, lastLive } from '../../../../scripts/lib/live.mjs';
import { readJson } from '../../../../scripts/lib/io.mjs';
import { RELAY_MS } from './approvals.mjs';
import { entries, isGate, isReview, lastDecision, questionId } from './approve.mjs';

// The characters the pane calls hidden: HIDDEN of mods/lib/requests.ts, which a .mjs cannot load (tests/pane-off.test.mjs
// holds the two alike).
export const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f\u061c\u180e\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/;

// requestLine shows at most 200 characters, folded to one line, and only a file's path, and the owner judges from the
// chat line: say when there is more to the call, and where the master reads it whole.
export function cutLine(D, r) {
  const i = r.input ?? {};
  const command = typeof i.command === 'string' ? i.command : undefined;
  const file = command === undefined && typeof i.file_path === 'string';
  const shown = (command ?? (file ? i.file_path : JSON.stringify(i))).replace(/[ \t\r\n]+$/, '');
  const more = [
    ...(shown.replace(/\s+/g, ' ').length > 200 ? ['longer than shown'] : []),
    ...(shown.includes('\n') ? ['it has several lines, shown as one'] : []),
    ...(file && Object.keys(i).length > 1 ? ['the change itself is not shown'] : []),
    ...(HIDDEN.test(shown.replace(/\r\n/g, '\n')) ? ['it holds characters that do not show'] : []),
  ];
  return more.length ? `; cut: ${more.join(', ')}, read the whole call in ${join(D, 'queue', `${r.id}.json`)} before you say it` : '';
}

// Whether a decision or press `d` answers a question's current ask: made at or after its own stamp, else within the hour.
export const answersAsk = (d, stamp) => (stamp ? Date.parse(d?.at) >= Date.parse(stamp) : Date.now() - Date.parse(d?.at) < RELAY_MS);

const headerLine = (text, k) => new RegExp(`^${k}:[ \\t]*(.*)$`, 'm').exec(/^---\n([\s\S]*?)\n---/.exec(text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'))?.[1] ?? '')?.[1].trim() ?? '';
const items = (line) => line.split(' ;; ').map((x) => x.trim());

// The open questions of `workers` as { worker, id, what, at, gate }, from each one's registered thread and any its session
// wrote that no worker of `reg` holds (worker.mjs heldTexts). Left out: a [รีวิว] question, whose recommended choice the
// worker takes itself; a plain question of a done thread; an [อนุมัติ] one answered since it was asked, by a recorded
// decision or a press the pane holds. What cannot be read goes to `unread` as a [key, line], as approve.mjs queued does
// (#1488), and hides no other worker's question; only what is gone (or no folder) reads as empty. A plain
// question has no record of its answer: it is open until its thread drops it.
export function openQuestions(D, workers, reg = workers, unread = []) {
  if (!workers.length) return [];
  const tryRead = (path, read, none) => {
    try {
      return read(path);
    } catch (err) {
      if (!['ENOENT', 'ENOTDIR'].includes(err.code)) unread.push([`ask-unread:${path}:${err.code ?? 'error'}`, `${path} could not be read (${err.code ?? err.message}): a worker's question for the owner may wait there unseen; fix the read, then run worker.mjs --pending`]);
      return none;
    }
  };
  const registered = new Set(reg.map((w) => w?.thread).filter(Boolean));
  const moved = new Map(tryRead(join(D, 'last-live.json'), (p) => (readJson(p) ?? []).filter(isPair), []));
  const threads = tryRead(join(D, 'domains'), (p) => readdirSync(p), []).flatMap((d) => {
    const dir = join(D, 'domains', d, 'threads');
    return tryRead(dir, (p) => readdirSync(p), []).filter((f) => f.endsWith('.md')).flatMap((f) => {
      const text = tryRead(join(dir, f), (p) => readFileSync(p, 'utf8'), '');
      const front = text && headerLine(text, 'waiting_on_owner') ? frontmatter(text) : undefined;
      return front ? [{ text, front }] : [];
    });
  });
  const presses = entries(join(D, 'pane-presses.jsonl'));
  return workers.flatMap((w) => {
    const ids = new Set([w.session, lastLive(moved, w)].filter(Boolean).map(sessionSlug));
    const held = threads.filter(({ front }) => (front.id === w.thread && w.thread) || (ids.has(front.session) && !registered.has(front.id)));
    const open = held.flatMap(({ text, front }) => {
      const all = items(headerLine(text, 'waiting_on_owner'));
      const stamps = items(headerLine(text, 'waiting_stamps'));
      const [asked, tag] = [headerLine(text, 'waiting_at'), headerLine(text, 'waiting_stamps_at')];
      return all.flatMap((what, n) => {
        if (/^(?:null|\[\])?$/.test(what) || isReview(what)) return [];
        const gate = isGate(what);
        if (!gate && front.status === 'done') return [];
        const at = [stamps.length === all.length && (!tag || tag === asked) ? stamps[n] : '', asked].find((x) => Number.isFinite(Date.parse(x))) ?? '';
        const id = questionId(what);
        const press = presses.filter((p) => p?.by === 'pane' && p.worker === w.name && p.what === what && answersAsk(p, at)).at(-1);
        if (gate && (answersAsk(lastDecision(D, w.name, id), at) || (press && !press.withdrawn))) return [];
        return [{ worker: w.name, id, what, at, gate }];
      });
    });
    return [...new Map(open.map((q) => [q.id, q])).values()];
  });
}

// The watch's [key, line] for one: said once per id and stamp, so a question asked again is said again.
export function askLine({ worker, id, what, at, gate }) {
  const shown = what.replace(new RegExp(HIDDEN, 'g'), '');
  return [`ask:${worker}:${id}:${at}`, gate
    ? `${worker} ${id} question ${shown}: say it to the owner now in one line, with the words to type, พิมพ์: อนุมัติ ${id}; it waits until answered; on their typed yes, worker.mjs --approve ${worker} ${id} allow "<choice>"`
    : `${worker} asks the owner ${shown}: no approval, but its step waits: say it to the owner now in one line with its choices, and the words to type, พิมพ์: @${worker} <answer>`];
}
