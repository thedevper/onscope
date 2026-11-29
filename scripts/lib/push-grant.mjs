// #737: the owner's push grant. Once, in the master chat, the owner lets one named worker push (plain: no force, no +,
// no delete) to an exact list of other branches until that worker ends: a hand-over of other people's PR branches
// otherwise raised one press per branch. scripts/push-grant.mjs --ask names the grant and prints its id for the master
// to show; --grant records it only on the owner's own typed yes in the master transcript, checked by ownerProof as
// worker.mjs --approve checks one (never a peer's or a worker's message, never the master's judgment). The broker
// (scripts/broker.mjs, grantPush) reads the live grants here. Every line is one JSON object in D/push-grants.jsonl:
// kind `ask` (asked, open an hour), `grant` (the owner's yes) or `revoke` (all of a worker's grants, or one id).
// A grant names the worker's `started`, so --end (which removes the entry) and a new worker of the same name void it.
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const GRANTS_FILE = 'push-grants.jsonl';
const ASK_MS = 60 * 60 * 1000;
export const MAX_BRANCHES = 50;

// Why `b` is no branch a grant may name, or '' when it is one. Exact names only: no glob, no space, no ref path (a
// tag or another namespace), never main, master or HEAD; the broker also refuses the clone's default branch and a
// name that is a tag in the worker's clone.
export function branchWhy(b) {
  if (typeof b !== 'string' || !b) return 'an empty name';
  if (b.length > 200) return `"${b.slice(0, 40)}…" is longer than 200 characters`;
  if (!/^[\w./-]+$/.test(b)) return `"${b}" holds a character a grant does not take (only letters, digits, _ . / -: no glob, space or +)`;
  if (/^[-./]|\/$|\/\/|\.\.|\.lock$|(?:^|\/)\./.test(b)) return `"${b}" is no valid branch name`;
  if (/^(?:main|master|HEAD)$/.test(b)) return `${b} is never pushed by a grant`;
  if (/^(?:refs|heads|tags|remotes)\//.test(b)) return `"${b}" is a ref path: name the branch itself`;
  return '';
}

// A grant's id has the shape of a question's (a-<8 hex>), so ownerProof reads "yes a-…" as it reads a question's.
const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 8);
export const grantId = (worker, started, branches) => `a-${hash(['push-grant', worker, started, ...[...branches].sort()].join('\n'))}`;

// Every record, a line that is no JSON object skipped; [] when the file cannot be read. Node built-ins only: the
// broker loads this file (tests/broker.test.mjs).
function lines(file) {
  let text = '';
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  return text.split('\n').flatMap((l) => {
    try {
      return l.trim() ? [JSON.parse(l)] : [];
    } catch {
      return [];
    }
  });
}
export const grantsOf = (D) => lines(join(D, GRANTS_FILE)).filter((r) => r && typeof r === 'object' && typeof r.worker === 'string');
export function record(D, rec) {
  appendFileSync(join(D, GRANTS_FILE), `${JSON.stringify(rec)}\n`, { mode: 0o600 });
}

const revoked = (recs, g) => recs.some((r) => r.kind === 'revoke' && r.worker === g.worker && (r.id === undefined || r.id === g.id) && Date.parse(r.at) >= Date.parse(g.at));
// The worker's grants that still stand: its own (name and started, so an ended worker's never carry a new one of that
// name), each branch list an array of names, not revoked since.
// A worker's started is an ISO time, or no grant can name it.
export const startedOk = (w) => /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(w?.started ?? '');
export function liveGrants(recs, worker) {
  if (!worker?.name || !startedOk(worker)) return [];
  return recs.filter((r) => r.kind === 'grant' && r.worker === worker.name && r.started === worker.started && typeof r.id === 'string' && Array.isArray(r.branches) && Number.isFinite(Date.parse(r.at)) && !revoked(recs, r));
}

// An ask still open: asked within the hour and not granted since.
const isOpen = (recs, ask, now) => now - Date.parse(ask.at) < ASK_MS && !recs.some((g) => g.kind === 'grant' && g.id === ask.id && Date.parse(g.at) >= Date.parse(ask.at));
// The worker's open ask of `id`, made for the worker as it runs now.
export function openAsk(recs, worker, id, now = Date.now()) {
  const ask = recs.findLast((r) => r.kind === 'ask' && r.worker === worker.name && r.id === id);
  // Its branches must hash to the id, so a line added with the id and other branches is no ask the owner saw.
  const own = ask && Array.isArray(ask.branches) && grantId(worker.name, worker.started, ask.branches) === id;
  return own && ask.started === worker.started && isOpen(recs, ask, now) ? ask : undefined;
}
// When an open ask closes.
export const askEnds = (ask) => new Date(Date.parse(ask.at) + ASK_MS).toISOString();
export const openAsks = (recs, now = Date.now()) => recs.filter((r) => r.kind === 'ask' && isOpen(recs, r, now));
