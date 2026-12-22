// Why the approvals judge did not allow a request that waits in the master pane (docs/judge.md, "The record:
// approvals.jsonl"). Display only: this file reads lines the broker wrote and never answers, changes or dedupes a
// request. A judge line is `by: "judge"`, `decision: "deny"`, with the broker's `id` (`<epoch ms>-<pid>` of the line),
// `worker`, `what` (`Bash: npm run deploy`), `at`, and `reason` (the model's) or `error` (a failure: `timed out`,
// `claude exited 1`). Where a second model was asked, the top-level `reason` is the first model's allow and the deny is
// in `second` (scripts/judge.mjs judge()).
export const MAX_REASON = 200;

// The broker's `error` for a line where the judge did not fail: it allowed, but the switch had changed (broker.mjs).
export const SWITCH_CHANGED = 'the approvals switch changed while the judge was asked';

const text = (v) => (typeof v === 'string' ? v : '');
// One line, no control (C0 and C1), bidi or zero-width characters, cut at MAX_REASON characters (code points, so no surrogate
// pair is split, #1245).
const oneLine = (s) => {
  const t = s.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u180e\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]+/g, ' ').replace(/\s+/g, ' ').trim();
  const chars = [...t];
  return chars.length > MAX_REASON ? `${chars.slice(0, MAX_REASON - 1).join('')}…` : t;
};

// The judge's deny lines in an approvals.jsonl text, oldest first; a torn or foreign line is skipped. `what` is kept
// as written: it may end in a space, and so may the request's.
export function judgeDenials(file) {
  const out = [];
  for (const l of String(file ?? '').split('\n')) {
    let r;
    try {
      r = l.trim() ? JSON.parse(l) : null;
    } catch {
      continue;
    }
    if (!r || typeof r !== 'object' || Array.isArray(r) || r.by !== 'judge' || r.decision !== 'deny') continue;
    const at = Date.parse(text(r.at));
    const said = r.second && typeof r.second === 'object' ? r.second : r;
    out.push({ id: text(r.id), worker: text(r.worker), what: text(r.what), at: Number.isFinite(at) ? at : NaN, reason: text(said.reason).trim(), error: text(said.error).trim() });
  }
  return out;
}

// The `what` the broker writes for a request (skills/master/scripts/lib/approve.mjs requestLine): the tool, then the
// command or file path, whitespace collapsed, at most 200 characters.
export function requestWhat(tool, input) {
  const i = input && typeof input === 'object' ? input : {};
  const what = typeof i.command === 'string' ? i.command : typeof i.file_path === 'string' ? i.file_path : JSON.stringify(i);
  return `${tool}: ${String(what).replace(/\s+/g, ' ').slice(0, 200)}`;
}

// The broker writes the judge line when the judge returns and the queue file right after, both ids from the same
// process (scripts/broker.mjs): so the line's id is not the request's stem, its pid matches, and its time is within a
// moment of the request's creation (which may be stamped to the second only).
export const JUDGE_NEAR_MS = 10_000;
const pidOf = (id) => /^\d{1,16}-(\d{1,10})$/.exec(id)?.[1];

// The line to show under the request, or undefined. req: { id, worker, createdMs, tool, input }. A line matches by
// worker and the same id, or by worker, the same pid in its id, an equal `what` and a time within JUDGE_NEAR_MS of
// the request's creation. The same id wins, then the nearest in time, then the later line (#1245). No field ties a judge
// line to its queue file: the two ids are made at different moments, and only the pid is shared. So a line of an ended
// broker process whose pid was reused, for the same worker and command within JUDGE_NEAR_MS, still shows when the
// request has no nearer line of its own; it is display only, and a real key would have to be written by the broker.
export function judgeReason(denials, req) {
  const what = requestWhat(req.tool, req.input);
  const pid = pidOf(req.id);
  let hit;
  let near = Infinity;
  for (const d of denials) {
    if (d.worker !== req.worker) continue;
    const own = d.id === req.id;
    const off = own ? -1 : Math.abs(d.at - req.createdMs);
    if ((own || (d.what === what && off <= JUDGE_NEAR_MS && pid !== undefined && pidOf(d.id) === pid)) && off <= near) [hit, near] = [d, off];
  }
  if (!hit) return undefined;
  const why = !hit.error ? hit.reason : hit.error === SWITCH_CHANGED ? hit.error : `judge failed: ${hit.error}`;
  return why ? oneLine(why) : undefined;
}
