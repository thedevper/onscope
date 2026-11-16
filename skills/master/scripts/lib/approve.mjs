// The owner's approval given in the master chat (owner 2026-11-16: "คำสั่งผ่าน master ถือเป็นคำสั่งของฉัน"; the owner
// works over remote control and cannot press the pane or open a worker's session). worker.mjs --pending lists what
// every worker waits on (a PermissionRequest the broker queued, an [อนุมัติ] question in its thread), each with an id;
// --approve <worker> <id> allow|deny decides one. An allow needs the master's own transcript to show the owner gave it:
// the latest prompt is the owner's (as safety-confirm reads it: origin human, promptSource typed or queued, so a
// remote-control prompt counts), is recent, says yes, and names the id or follows the master's reply that showed it.
// A worker's or peer's message, a task notification or a tool result is never that prompt. A deny needs no proof.
// Every decision is one line of D/approvals.jsonl (docs/formats.md), and a worker acts on a relayed approval only
// once that file holds it.
import { createHash } from 'node:crypto';
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { entries, isResult, isYes, plainAnswer, textOf, typedByOwner } from '../../../../scripts/safety-confirm.mjs';

export { entries };
export const APPROVALS_FILE = 'approvals.jsonl';
const WINDOW_MS = 15 * 60 * 1000; // as long as a safety switch's yes stays good
export const APPROVAL_FROM = 'Approval from the owner, given in the master chat and recorded by worker.mjs --approve';
export const DENIAL_FROM = 'Not approved: a no from the master chat, recorded by worker.mjs --approve';
const APPROVAL = /^\s*\[อนุมัติ\]\s*/;
// The question as the owner reads it, without its [อนุมัติ] tag.
export const unTagged = (q) => q.replace(APPROVAL, '');
// The choices a question offers in its last `[a | b]`, first the one a plain yes picks; [] when it offers none.
export const choicesOf = (q) => (/\[([^\]]*\|[^\]]*)\][^[]*$/.exec(unTagged(q))?.[1] ?? '').split('|').map((c) => c.replace(/\(แนะนำ\)/g, '').trim()).filter(Boolean);

// An [อนุมัติ] question's id: its text's hash, so it stays the same while the worker keeps the question word for word.
export const questionId = (q) => `a-${createHash('sha256').update(String(q).trim()).digest('hex').slice(0, 8)}`;
export const approvalsOf = (waiting) => String(waiting ?? '').split(' ;; ').map((q) => q.trim()).filter((q) => APPROVAL.test(q));

// The broker's open requests in D/queue: `<id>.json` with no `<id>.decision` yet, not expired, with the id and nonce
// the broker writes (the pane's parseRequest checks the same, mods/lib/requests.ts).
const STEM = /^[0-9]{1,16}-[0-9]{1,10}$/;
const NONCE = /^[0-9a-f]{32}$/;
export function queued(D, now = Date.now()) {
  const dir = join(D, 'queue');
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const all = new Set(names);
  return names.filter((n) => n.endsWith('.json')).flatMap((n) => {
    const id = n.slice(0, -5);
    if (!STEM.test(id) || all.has(`${id}.decision`)) return [];
    try {
      const r = JSON.parse(readFileSync(join(dir, n), 'utf8'));
      if (!r || r.id !== id || !NONCE.test(r.nonce) || !(Date.parse(r.expires) > now)) return [];
      return [r];
    } catch {
      return [];
    }
  });
}

// What a request asks, in one line for the chat: its tool and the command or file.
export const requestLine = (r) => {
  const i = r.input ?? {};
  const what = typeof i.command === 'string' ? i.command : typeof i.file_path === 'string' ? i.file_path : JSON.stringify(i);
  return `${r.tool}: ${String(what).replace(/\s+/g, ' ').slice(0, 200)}`;
};

// A prompt the session got: a user entry that is no tool result. Claude Code's own meta lines with no origin (hook
// context, reminders) are not prompts; a peer's message is (isMeta with origin peer), so it counts as the latest.
const isPrompt = (e) => e?.type === 'user' && !isResult(e) && !(e.isMeta === true && e.origin == null);
// Approval-shaped: a yes, or one of these, once every id, the worker's name and the choice are taken out.
const APPROVE_WORDS = new Set(['อนุมัติ', 'อนุมัติเลย', 'อนุมัติทั้งหมด', 'อนุญาต', 'approve', 'approved', 'approve all', 'allow', 'ทั้งหมด', 'all']);
const approves = (text, drop) => {
  let t = String(text);
  for (const d of drop.filter((x) => String(x).length >= 3)) t = t.split(d).join(' ');
  t = t.replace(/\b(?:[0-9]{1,16}-[0-9]{1,10}|a-[0-9a-f]{8})\b/g, ' ').replace(/[\s,]+/g, ' '); // any id, decided or not
  return isYes(t) || APPROVE_WORDS.has(plainAnswer(t));
};

// The owner's allow for `id` (of worker `name`) in the master transcript `all`: { ok: true, entry, text } or { ok: false, why }.
// A `choice` other than the one a plain yes picks must be in the owner's own words too. `others` are the other ids
// waiting now: a prompt may name several, and one that names none approves only the one id the master's reply showed.
export function ownerProof(all, id, name, now = Date.now(), { choice, plain, others = [] } = {}) {
  const at = all.findLastIndex(isPrompt);
  if (at < 0) return { ok: false, why: 'the master transcript holds no prompt' };
  const e = all[at];
  const text = textOf(e.message?.content).trim();
  if (!typedByOwner(e)) return { ok: false, why: `the latest prompt in the master is not the owner's own (origin ${e.origin?.kind ?? 'none'}, promptSource ${e.promptSource ?? 'none'}): a worker's or peer's message, a notification or Claude's own text never approves` };
  if (!(now - Date.parse(e.timestamp) < WINDOW_MS)) return { ok: false, why: 'the owner\'s latest prompt is older than 15 minutes' };
  if (choice !== undefined && choice !== plain && !text.includes(choice)) return { ok: false, why: `the owner's latest prompt ("${text.slice(0, 80)}") does not name the choice "${choice}"` };
  if (!approves(text, [name, ...(choice === undefined ? [] : [choice])])) return { ok: false, why: `the owner's latest prompt ("${text.slice(0, 80)}") is not a plain yes` };
  if (text.includes(id)) return { ok: true, entry: e, text };
  const shown = all.slice(0, at).findLast((x) => x?.type === 'assistant' && textOf(x.message?.content).trim());
  const reply = shown ? textOf(shown.message.content) : '';
  const also = others.filter((x) => reply.includes(x));
  if (reply.includes(id) && !also.length) return { ok: true, entry: e, text };
  if (also.length) return { ok: false, why: `the master's reply showed ${id} with ${also.join(', ')}, and the owner's yes names none: ask again with the id, or have the owner name it` };
  return { ok: false, why: `neither the owner's latest prompt nor the master's reply just before it shows ${id}` };
}

export function record(D, rec) {
  appendFileSync(join(D, APPROVALS_FILE), `${JSON.stringify(rec)}\n`, { mode: 0o600 });
}
// The last decision recorded for worker `name` and `id`, or undefined (from the file's last 4 MiB: some 10,000 decisions).
export const lastDecision = (D, name, id) => entries(join(D, APPROVALS_FILE)).filter((r) => r?.worker === name && r.id === id).at(-1);
// How long a relayed approval stays good for --approved: a question's id is its text's hash, so the same question
// asked again later is a new ask, never approved by an old record.
export const RELAY_MS = 60 * 60 * 1000;
