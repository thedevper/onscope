// #823 item 4, the re-offer: what the missed ledger (scripts/missed.mjs, D/missed.jsonl) still offers the owner, and
// what the owner answered there (D/missed-answers.jsonl). No Node imports: the master pane (mods/master-pane.tsx) loads
// this file in the engine, and the broker loads it through missed.mjs.
//
// An answer line is { at, id, worker, key, decision: allow | ask | deny | merged | withdrawn, by: owner, via: pane }, written by the
// pane at the owner's press; the broker adds { at, id, used: true } when the worker's re-run of that one call ran on it.
// `ask`: a miss recorded without its input (the owner never saw the whole call): the worker is woken to ask it again
// live, with no allow. `merged`: an older miss of the same call, answered with the newer one. `withdrawn`: the pane's
// message to the worker did not go, so the row shows again. The broker writes { at, id, worker, decision: reasked,
// by: broker } when the worker asks that call again itself (missed.mjs markReasked): a live card or a switch answers it.
// #1111: worker.mjs --missed-done writes { at, id, worker, decision: done, by: worker } when the worker did that call's
// work another way: the row leaves and no allow runs it.
export const MISSED_FILE = 'missed.jsonl';
export const ANSWERS_FILE = 'missed-answers.jsonl';
export const QUIET_FILE = 'quiet-queued.jsonl'; // as scripts/lib/quiet-hours.mjs, which loads Node modules the pane cannot
export const REOFFER_MS = 30 * 60_000; // an allow the worker does not use this soon lapses: its re-run asks again
export const TAIL = 256 * 1024; // only a file's end is read (a line cut there does not parse): the readers run at every prompt, request and poll
const ANSWERED = new Set(['allow', 'ask', 'deny', 'merged', 'reasked', 'done']);
const FINAL = new Set(['reasked', 'done']); // a close no later answer line undoes

// The JSON lines of a text that are objects with an ISO `at` and a string `id`, in order. A torn line is skipped.
export function linesOf(text) {
  return String(text ?? '').split('\n').flatMap((l) => {
    try {
      const r = l.trim() ? JSON.parse(l) : null;
      return r && typeof r === 'object' && typeof r.id === 'string' && Number.isFinite(Date.parse(r.at)) ? [r] : [];
    } catch {
      return [];
    }
  });
}

// Each missed id's answer as it stands: the last decision line for it, and whether a re-run used it. A reasked or done
// close is final: the worker asked that call again and a live card or a switch answered it, or it did the work another
// way (#1111), so an answer written after it (a press on the row as drawn before the close) never allows it.
export function answersById(answers) {
  const by = new Map();
  for (const r of answers) {
    const was = by.get(r.id) ?? {};
    if (r.used === true) by.set(r.id, { ...was, used: true });
    else if (typeof r.decision === 'string' && !FINAL.has(was.decision)) by.set(r.id, { ...r, ...(was.used ? { used: true } : {}) });
  }
  return by;
}

// Whether a miss still stands answered: its allow was used (the call ran; a withdraw written after it never offers it
// again), or it is allowed, asked, denied, merged, reasked or done. #1111: an allow stays an answer after it lapses
// unused (REOFFER_MS): the owner's message went once, and offering the row again sent "run exactly that call again" at
// every new press, to a worker that had declined it or done the work another way; a re-run it still needs asks live.
const settled = (a) => a?.used === true || ANSWERED.has(a?.decision);

// The rows the pane offers: the newest unsettled miss of each call (worker and key, else worker and its line) of a
// worker in `live` (name -> its start, epoch ms) made since that worker started (a name reused after --end never gets
// the old one's misses), oldest first, each with the older misses of the same call (`older`) that one press answers too.
// #1122: `quiet`, the lines of quiet-queued.jsonl (scripts/lib/quiet-hours.mjs): a call the broker held for quiet hours is
// a row too (`quiet: true`) once its window has ended (`until`), so the owner answers it in the pane when back. The
// ledger keeps no input, so it is never wholeCall: its row asks the worker to ask again, or denies.
export function openMissed(missed, answers, live, now, quiet = []) {
  const by = answersById(answers);
  const rows = new Map();
  // Filtered first, so only lines with a readable `at` are sorted (a NaN in the comparator leaves the order undefined).
  const offered = (r) => live.has(r.worker) && Date.parse(r.at) >= live.get(r.worker) && !settled(by.get(r.id));
  const held = quiet.filter((r) => r?.kind === 'queued-quiet' && Date.parse(r.until) <= now && offered(r)).map((r) => ({ ...r, quiet: true }));
  const open = missed.filter(offered);
  // Merged in time order only when offered quiet rows are there: the ledger's own order (append order) is kept otherwise.
  for (const r of held.length ? [...open, ...held].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)) : open) {
    const call = `${r.worker}\n${typeof r.key === 'string' ? r.key : `line ${r.what}`}`;
    const was = rows.get(call);
    rows.set(call, { ...r, older: was ? [...was.older, was.id] : [] });
  }
  return [...rows.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

// Whether a miss holds the whole call (tool, key and input; missed.mjs keeps an input up to 8000 characters): only
// then does its row show the call as a live card would and offer an allow. Else the row only asks the worker to ask again.
export const wholeCall = (r) => typeof r?.tool === 'string' && typeof r.key === 'string' && Boolean(r.input) && typeof r.input === 'object';

// The owner's allow that a worker's call may run on now: a pane allow, not used, under REOFFER_MS old, whose id is a
// miss in the ledger of this worker and key made since `since` (the worker's start, epoch ms), recorded with its input
// (the row showed the whole call; one stored without it, over 8000 characters, is never allowed). undefined when none.
export function allowFor(missed, answers, worker, key, now, since = 0) {
  const miss = new Set(missed.filter((r) => r.worker === worker && r.key === key && wholeCall(r) && Date.parse(r.at) >= since).map((r) => r.id));
  for (const [id, a] of answersById(answers)) {
    const age = now - Date.parse(a.at);
    if (miss.has(id) && a.decision === 'allow' && !a.used && a.by === 'owner' && a.via === 'pane' && age >= 0 && age < REOFFER_MS) return { id, ...a };
  }
  return undefined;
}
