// The owner's approval given in the master chat (owner 2026-11-16: "คำสั่งผ่าน master ถือเป็นคำสั่งของฉัน"; the owner
// works over remote control and cannot open a worker's session). Since #425 the pane is the one place to answer, and
// this path stays only for a yes the owner types in the master unasked. worker.mjs --pending lists what
// every worker waits on (a PermissionRequest the broker queued, an [อนุมัติ] question in its thread), each with an id;
// --approve <worker> <id> allow|deny decides one. An allow needs the master's own transcript to show the owner gave it:
// the latest prompt that is not a peer's message or a task notification is the owner's (as safety-confirm reads it:
// origin human, promptSource typed or queued, so a remote-control prompt counts; or one typed mid-turn, #763), is
// recent, says yes, and names the id or follows the master's reply that showed it.
// A worker's or peer's message, a task notification or a tool result is never that prompt; the owner's press in the
// master's own AskUserQuestion that holds the id is the other proof (pressedProof, #352). A deny needs no proof.
// Every decision is one line of D/approvals.jsonl (docs/formats.md), and a worker acts on a relayed approval only
// once that file holds it.
import { createHash } from 'node:crypto';
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { entries, isNo, isResult, isYes, plainAnswer, textOf, typedByOwner } from '../../../../scripts/safety-confirm.mjs';

import { APPROVALS_FILE, RELAY_MS, WAKE_FAILED } from './approvals.mjs';
import { NT, foldQuotes } from '../../../../scripts/lib/not-words.mjs';
import { LEASE_FLAG, leaseNames } from '../../../../scripts/lib/lease.mjs';
import { PRESSED, isOrcaNotice, isOwnText } from '../../../../scripts/lib/own-texts.mjs';
import { APPROVAL, askedWords, choiceLabel, choicesOf, isMerge, mergeLabel, mergeYes, unTagged } from '../../../../scripts/lib/merge-ask.mjs';

export { entries, APPROVALS_FILE, RELAY_MS, WAKE_FAILED, choiceLabel, choicesOf, isMerge, mergeLabel, mergeYes, unTagged };
const WINDOW_MS = 15 * 60 * 1000; // as long as a safety switch's yes stays good

// An [อนุมัติ] question's id: its text's hash, so it stays the same while the worker keeps the question word for word.
export const questionId = (q) => `a-${createHash('sha256').update(String(q).trim()).digest('hex').slice(0, 8)}`;
export const approvalsOf = (waiting) => String(waiting ?? '').split(' ;; ').map((q) => q.trim()).filter((q) => APPROVAL.test(q));

// The broker's open requests in D/queue: `<id>.json` with no `<id>.decision` yet, not expired, with the id and nonce
// the broker writes (the pane's parseRequest checks the same, mods/lib/requests.ts).
export const STEM = /^[0-9]{1,16}-[0-9]{1,10}$/;
export const NONCE = /^[0-9a-f]{32}$/;
// #1488: a missing folder is empty; any other failed read of it throws, its message saying READ FAILED, so no reader takes
// it for "nothing waits". A request file that cannot be read goes to `unread` as [key, line]; the others are still given.
export function queued(D, now = Date.now(), unread = []) {
  const dir = join(D, 'queue');
  let names = [];
  try {
    names = readdirSync(dir);
  } catch (err) {
    if (err.code !== 'ENOENT') throw Object.assign(new Error(`READ FAILED: the request queue ${dir} could not be read (${err.code ?? err.message}): requests may wait there unseen`), { code: err.code });
  }
  const all = new Set(names);
  return names.filter((n) => n.endsWith('.json')).flatMap((n) => {
    const id = n.slice(0, -5);
    if (!STEM.test(id) || all.has(`${id}.decision`)) return [];
    let text = '';
    try {
      text = readFileSync(join(dir, n), 'utf8');
    } catch (err) {
      if (err.code !== 'ENOENT') unread.push([`queue-unread:${id}`, `READ FAILED: the request file ${join(dir, n)} could not be read (${err.code ?? err.message}): a request may wait in it unseen`]);
      return []; // ENOENT: answered and removed meanwhile
    }
    try {
      const r = JSON.parse(text);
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

// #679: why push auto asks about a worker's own push (the broker's pushAsks), as a lead-in for the chat line, or ''.
// #724: a reason from the go rule or a push grant (the request's asksBy) is not the push switch's, so it has its own lead-in.
export const asksLead = (by) => (by === 'go' ? 'the merge push waits for a go' : by === 'grant' ? 'the granted push asks' : by === 'tag' ? 'the tag push waits for its yes' : by === 'line' ? 'the joined line asks' : 'push auto asks');
// #1255: `asks`, a reason that is no push's, leads itself.
const reasonOf = (s) => oneLine(s).replace(/[\x00-\x1f\x7f-\x9f]/g, '').slice(0, 200);
export const pushAsksLine = (r) => (typeof r?.pushAsks === 'string' && r.pushAsks ? `${asksLead(r.asksBy)}: ${reasonOf(r.pushAsks)}; ` : typeof r?.asks === 'string' && r.asks ? `${reasonOf(r.asks)}; ` : '');

// A prompt the session got: a user entry that is no tool result. Claude Code's own meta lines with no origin (hook
// context, reminders) are not prompts; a peer's message is (isMeta with origin peer), so it counts as the latest.
// #425: a harness task notification (a background job ended) is Claude Code's, not anyone's message: no prompt, so one
// that lands after the owner's yes or press never hides it.
// #1276: nor is a compaction: its summary (isCompactSummary, whatever its text says), and the two rows a typed /compact
// leaves after it, the command and its output, which carry no origin (an owner's or a peer's own text always has one).
// A /compact with words after it is a prompt: they are the owner's, and may take the yes back.
const COMPACT_ROW = /^(?:<command-name>\/compact<\/command-name>\s*<command-message>compact<\/command-message>\s*<command-args>\s*<\/command-args>\s*$|<local-command-stdout>(?:\x1b\[\d+m)*Compacted\b)/;
const isCompaction = (e) => e.isCompactSummary === true || (e.origin == null && e.promptSource === undefined && COMPACT_ROW.test(textOf(e.message?.content)));
const isPrompt = (e) => e?.type === 'user' && !isResult(e) && !(e.isMeta === true && e.origin == null) && e.origin?.kind !== 'task-notification' && !isCompaction(e);
// Approval-shaped: a yes, or one of these, once every id, the worker's name and the choice are taken out.
const APPROVE_WORDS = new Set(['อนุมัติ', 'อนุมัติเลย', 'อนุมัติทั้งหมด', 'อนุญาต', 'approve', 'approved', 'approve all', 'allow', 'ทั้งหมด', 'all']);
const ANY_ID = /\b(?:[0-9]{1,16}-[0-9]{1,10}|a-[0-9a-f]{8})\b/g;
export const approves = (text, drop) => {
  let t = String(text);
  for (const d of drop.filter((x) => String(x).length >= 3)) t = t.split(d).join(' ');
  t = t.replace(ANY_ID, ' ').replace(/[\s,]+/g, ' '); // any id, decided or not
  // #601: "อนุมัติ <id> อนุมัติ <id>" leaves the same word once per id: one word said again and again is that word.
  const words = [...new Set(t.split(' ').map(plainAnswer).filter(Boolean))];
  if (words.length === 1) t = words[0];
  return isYes(t) || APPROVE_WORDS.has(plainAnswer(t));
};

// The master's last reply before entry `at` that holds text: what the owner saw when typing it. A prompt typed mid-turn
// is written when a tool ends, after text the master wrote since (#763): `until`, its typed time, leaves that out.
const lastReplyBefore = (all, at, until) => {
  const shown = all.slice(0, at).findLast((x) => x?.type === 'assistant' && textOf(x.message?.content).trim() && !(Date.parse(x.timestamp) > until));
  return shown ? textOf(shown.message.content) : '';
};

// #611: a prompt that carries other orders too ("push 12, worker-a and worker-b (a-1234abcd) อนุมัติ") is a yes for an
// item it names, by its id or by its worker's name, beside one approval word, and holds no no. The worker's name alone is
// no name while that worker waits on another id too (`siblings`): which one it means is then the owner's to say.
// It fails closed: anything that holds, takes back, doubts or asks anywhere in the prompt makes it no yes.
const APPROVAL_WORD = /^(?:อนุมัติ|approved?|yes)$/;
export const ACCEPTED_FORM = (id, name) => `a plain yes, or a message naming ${id} or ${name} beside อนุมัติ, yes or approve ("${name} อนุมัติ", "yes ${id}")`;
// A word that holds or puts off ("อนุมัติ a-1 อนุมัติ a-2 later"), takes the yes back ("worker-a อนุมัติ. ยกเลิก",
// "worker-a yes, never mind"), doubts it ("maybe"), a question ("worker-a อนุมัติไหม", "is it approved?") or an exception
// ("approve all except worker-a") makes it no yes at all, as a no does. Thai has no spaces between words: รอ, แต่ and ยัง
// are not read inside รอบ/รอง/รอด/รอย (a round, second, ...), แต่ง (to edit) or ยังไง.
// #1310: the n't words are one list (not-words.mjs), and each reader folds the apostrophes of its text first.
const HOLD = new RegExp(String.raw`\?|(?<![\w-])(?:later|wait|hold|not|${NT}|stop|but|except|unless|if|cancel|revoke|decline|abort|never|nevermind|undo|maybe|perhaps|scratch)(?![\w-])|ทีหลัง|รอ(?![บงดย])|ไม่|ยัง(?!ไง)|อย่า|หยุด|ไหม|มั้ย|หรือ|เหรอ|ยกเว้น|แต่(?!ง)|ยกเลิก|เดี๋ยว|ก่อน|พัก|มั้ง|อาจ`, 'i');
// A name inside a path ("~/work/worker-a/log", "src/worker-a/x") names a folder, not the worker; "worker-a/worker-b" is
// two names.
const unpathed = (text) => text.replace(/(?<!\S)(?:[~./]\S*\/|\S*\/\S*\/)\S*/g, ' ');
// The yes is tied to the item: clauses split at , ; . ! and new lines, and the clause that names it holds nothing but
// workers' names, ids, connectors and one approval word, as a plain yes does ("worker-a and worker-b (a-1234abcd)
// อนุมัติ"), or holds only names and ids and the next such clause holds the word ("worker-a, worker-b อนุมัติ").
// "worker-a failed again, worker-b yes" is worker-b's yes only; "yes worker-a finished the refactor" and "worker-a ok"
// are no yes. A clause that names a worker beside another worker's id ("worker-a (a-1234abcd) yes", a-1234abcd being
// worker-b's) is no yes for either: which item it means is the owner's to say.
// Returns true, or why not (null when it names no item beside the word).
const CONNECTOR = /(?<![\w-])(?:and|&|และ|กับ|\+)(?![\w-])|[()[\]:/]/gi;
const namedYes = (said, id, name, { siblings, workers, others, owners, byName = true }) => {
  const text = foldQuotes(said);
  const no = text.match(NO);
  if (no) return `it holds a no ("${no[0]}")`;
  const hold = text.match(HOLD);
  if (hold) return `it holds "${hold[0]}", which holds, takes back, doubts or asks`;
  // An id that is neither this item's nor another waiting one's (an old wording, a decided id, a range such as 441-452)
  // is no yes for this one.
  const stray = (text.match(ANY_ID) ?? []).find((x) => x !== id && !others.includes(x));
  if (stray) return `"${stray}" reads as an id (a-<8 hex>, or digits-digits as in a range) and nothing waits on it`;
  const all = [...new Set([name, ...workers])];
  const theirs = (x) => (x === id ? name : owners[x]);
  const names = (c) => holdsWord(c, id) || (byName && !siblings.length && holdsWord(c, name));
  // What is left of a clause once every worker's name, every id and the connectors are taken out.
  const rest = (c) => all.reduce((t, n) => t.replace(new RegExp(`(?<![\\w-])${escape(n)}(?![\\w-])`, 'g'), ' '), c).replace(ANY_ID, ' ').replace(CONNECTOR, ' ').trim();
  const clauses = unpathed(text).split(/[,;.!\n]+/);
  let yes = false;
  for (let i = 0; i < clauses.length; i++) {
    let k = i;
    while (!rest(clauses[k]) && k + 1 < clauses.length) k++;
    if (!APPROVAL_WORD.test(plainAnswer(rest(clauses[k])))) continue;
    const group = clauses.slice(i, k + 1).join(' ');
    const who = all.filter((n) => holdsWord(group, n));
    const foreign = who.length ? (group.match(ANY_ID) ?? []).find((x) => !who.includes(theirs(x))) : undefined;
    if (foreign) return `it names ${who.join(' and ')} beside ${foreign}, which is ${theirs(foreign) ? `${theirs(foreign)}'s` : 'no listed worker\'s'}: which item it means is the owner's to say`;
    if (names(clauses[i])) yes = true;
  }
  return yes || null;
};

// The owner's allow for `id` (of worker `name`) in the master transcript `all`: { ok: true, entry, text } or { ok: false, why }.
// A `choice` other than the one a plain yes picks must be in the owner's own words too. `others` are the other ids
// waiting now: a prompt may name several, and one that names none approves only the one id the master's reply showed.
// `siblings`: those of them this same worker waits on.
// `workers`: every worker's name, so a clause that names two workers ("worker-a and worker-b อนุมัติ") is still a plain yes.
// `owners`: the worker of each id waiting now ({ id: name }).
// `since`: the id's last decision; a prompt typed at or before it is no yes for the id (#819).
// `byName: false` (#1109, the master's own question under the name master, the word the owner calls the master by):
// the name never picks the item, so "master อนุมัติ" is no yes; only a yes naming the id, or a plain yes after a
// reply that showed the id alone.
export function ownerProof(all, id, name, now = Date.now(), { choice, plain, others = [], siblings = [], workers = [], owners = {}, since, byName = true } = {}) {
  // #763: the newest prompt that is not a peer's message or a notification, as its own entry or typed mid-turn. A peer's
  // message never approves, and one landing after the owner's yes no longer hides it (as with a press, #352).
  let at = all.length;
  let p;
  // `skipped`: a peer's message, a notification (as a prompt or as a user entry isPrompt drops) or a meta line came after
  // it, so the caller knows the yes is not the transcript's last user row.
  let skipped = false;
  for (let x; --at >= 0;) {
    x = all[at];
    p = promptOf(x);
    if (p && !OTHERS.has(p.e.origin?.kind)) break;
    if (p || isQueued(x) || (x?.type === 'user' && !isResult(x))) skipped = true;
  }
  if (at < 0) return { ok: false, why: 'the master transcript holds no prompt' };
  const { text } = p;
  const e = { ...p.e, timestamp: p.at };
  // `at`: the prompt's row, for a caller that reads what came before it (push-grant's idShown).
  const yes = { ok: true, entry: e, text, at, skipped };
  const source = e.promptSource ?? e.inputSource;
  if (!ownerTyped(e)) return { ok: false, why: `the latest prompt in the master is not the owner's own (origin ${e.origin?.kind ?? 'none'}, promptSource ${source ?? 'none'}): a worker's or peer's message, a notification or Claude's own text never approves${source === 'suggestion_accepted' ? '. It is an accepted suggestion, Claude\'s own text: say so in your reply and have the owner type the yes in full' : ''}` };
  if (!(now - Date.parse(e.timestamp) < WINDOW_MS)) return { ok: false, why: 'the owner\'s latest prompt is older than 15 minutes' };
  if (since !== undefined && !(Date.parse(e.timestamp) > Date.parse(since))) return { ok: false, why: `the owner's latest prompt is from before ${id}'s last decision (${since})` };
  if (choice !== undefined && choice !== plain && !text.includes(choice)) return { ok: false, why: `the owner's latest prompt ("${text.slice(0, 80)}") does not name the choice "${choice}"` };
  // A path is no word of the yes ("./worker-a yes" is a plain yes: the name there is a folder's).
  if (!approves(unpathed(text), [...(byName ? [name] : []), ...(choice === undefined ? [] : [choice])])) {
    const named = namedYes(text, id, name, { siblings, workers, others, owners, byName });
    if (named === true) return yes;
    const two = !holdsWord(text, id) && holdsWord(text, name) && siblings.length ? `; ${name} waits on ${siblings.join(', ')} too, so its name alone does not say which` : '';
    return { ok: false, why: `the owner's latest prompt ("${text.slice(0, 80)}") is not a plain yes, nor a yes that names ${id}${named ? `: ${named}` : ''}${two}. Accepted: ${ACCEPTED_FORM(id, name)}` };
  }
  if (holdsWord(text, id)) return yes; // whole: a longer id that holds it is another id
  // Any id the prompt names, waiting or not (decided, mistyped): a yes that names ids but not this one is not its yes.
  const named = text.match(ANY_ID) ?? [];
  if (named.length) return { ok: false, why: `the owner's yes names ${named.join(', ')}, not ${id}` };
  // "worker-a อนุมัติ": the worker's name picks its one item, whatever else the master's reply showed. A plain yes that
  // names the worker in another word ("ok worker-a", "worker-a yes yes") is read as before: by what the reply showed.
  if (byName && holdsWord(unpathed(text), name)) {
    const named = namedYes(text, id, name, { siblings, workers, others, owners });
    if (named === true) return yes;
    if (named || siblings.length) return { ok: false, why: `the owner's yes names ${name}${named ? `, but ${named}` : `, which waits on ${siblings.join(', ')} too, so its name alone does not say which`}. Accepted: ${ACCEPTED_FORM(id, name)}` };
  }
  const reply = lastReplyBefore(all, at, Date.parse(p.at));
  const also = others.filter((x) => reply.includes(x));
  if (holdsWord(reply, id) && !also.length) return yes;
  if (also.length) return { ok: false, why: `the master's reply showed ${id} with ${also.join(', ')}, and the owner's yes names none: ask again with the id, or have the owner name it` };
  return { ok: false, why: `neither the owner's latest prompt nor the master's reply just before it shows ${id}` };
}

// #352: the owner's press in the master's own AskUserQuestion, read the way safety-confirm's confirmPressed reads a
// pressed safety answer: a question Claude asked (no answers filled into its input) whose text starts with the worker's
// name and the id as `<name> (<id>)` (a question's id is its text's hash, so two workers can share one, and a name
// anywhere else in the text, "rebuild the web bundle", is no name: #371) and holds no other id waiting now, its
// result pressed by the owner (permissionDecision accept, source user_temporary; a hook's or the input's answer is not),
// under 15 minutes old and newer than the id's last decision (`since`), answered with the allow choice (`choice`, else
// the one a plain yes picks, case aside; a request, which offers none, a yes or approve word). Only the newest press
// about the id counts, so a later deny undoes an earlier allow, and an owner's own prompt after it that reads as a stop
// or a no refuses. A peer's message after the press does not hide it. On a refusal that is the owner's own no (another
// choice pressed, or a stop or no typed after the press) `noAt` is its time, so the caller lets it refuse every other
// proof older than it.
const NO = /\b(?:no|deny|denied|reject|nope)\b|ปฏิเสธ|ไม่อนุมัติ/i;
// #371: a pressed label is the choice `want` when it is that choice, case aside, or holds it as whole words with only a
// plain yes beside it ("Yes, run it", "อนุมัติ: run it"): the master may label an option in its own words. Anything else
// beside it ("No, don't run it", "run it later", "run it or skip", "run it all") is not that choice.
const LABEL_YES = new Set(['อนุมัติ', 'อนุมัติเลย', 'อนุญาต', 'approve', 'approved', 'allow', 'recommended', 'แนะนำ']);
const labelIs = (label, want) => {
  const l = label.toLowerCase().trim();
  const w = want.toLowerCase().trim();
  if (l === w) return true;
  if (!w || !holdsWord(l, w)) return false;
  const rest = l.split(w).join(' ').replace(/[\s\p{P}\p{S}]+/gu, ' ').trim();
  return !rest || isYes(rest) || LABEL_YES.has(plainAnswer(rest));
};
const AID = /(?<![\w-])a-[0-9a-f]{8}(?![\w-])/g;
// #424: a label the master built from a plain yes and what the question already holds, its id or the worker's name
// ("yes a-1234", "Yes", "อนุมัติ refund"), is the plain yes: it picks the choice a plain yes picks, and no other.
const yesBuilt = (label, name, id) => {
  const word = (w) => new RegExp(`(?<![\\w-])${escape(w.toLowerCase())}(?![\\w-])`, 'g');
  const rest = label.toLowerCase().replace(word(id), ' ').replace(word(name), ' ').replace(/[\s\p{P}\p{S}]+/gu, ' ').trim();
  return Boolean(rest) && (isYes(rest) || (LABEL_YES.has(plainAnswer(rest)) && !/recommended|แนะนำ/.test(rest)));
};
// Whose question a press answered: the `<name> (<id>)` the master starts the question with, nowhere else (#371).
const headOf = (q) => /^\s*(\S+) \((a-[0-9a-f]{8}|[0-9]{1,16}-[0-9]{1,10})\)/.exec(q)?.slice(1, 3) ?? [];
const isHead = (q, name, id) => { const [w, x] = headOf(q); return w === name && x === id; };
// A `--pending` run as the skill writes it, alone: `node <worker command> --pending`, `2>&1` at most, where the worker
// command is one of `paths` (the master's own worker.mjs, as worker.mjs builds its PENDING_LINE), plain or quoted (a
// `~` path plain only: quoted, the shell does not expand it). A
// pipe, a redirect, another command or another worker.mjs (a copy in a worktree, any script so named) can cut or
// change the rows it printed (`| tail -1` drops a worker's row).
const pendingRun = (paths = []) => {
  const runs = new Set(paths.flatMap((p) => (p.startsWith('~') ? [p] : [p, `"${p}"`, `'${p}'`])).flatMap((p) => [`node ${p} --pending`, `node ${p} --pending 2>&1`]));
  // The master skill gives the same file from the plugin's data folder (<config>/plugins/data/<id>/../../../onscope/…).
  return (command) => runs.has(command.replace(/^[ \t]+|[ \t]+$/g, '').replace(/plugins\/data\/[A-Za-z0-9][\w.-]*\/\.\.\/\.\.\/\.\.\/(?=onscope\/bin\/)/, ''));
};
// The master's own last `--pending` run (`isRun`) before entry `at`: when it started (the entry that ran it) and its
// rows `<worker> <id> question <text>`, each kept only when its text hashes to its id, so it was that worker's question
// with that wording.
const pendingBefore = (all, at, isRun) => {
  const runs = new Map(all.slice(0, at).flatMap((e) => (e?.type === 'assistant' && Array.isArray(e.message?.content) ? e.message.content : [])
    .filter((b) => b?.type === 'tool_use' && b.name === 'Bash' && isRun(String(b.input?.command ?? ''))).map((b) => [b.id, e])));
  const out = all.slice(0, at).findLast((e) => e?.type === 'user' && isResult(e, (x) => runs.has(x)));
  const ran = out && runs.get(out.message.content.find((b) => b?.type === 'tool_result' && runs.has(b.tool_use_id))?.tool_use_id);
  const rows = String(out?.toolUseResult?.stdout ?? '').split('\n').map((l) => /^(\S+) (a-[0-9a-f]{8}) question (.+)$/.exec(l))
    .filter((m) => m && questionId(m[3]) === m[2]).map(([, worker, qid, text]) => ({ worker, id: qid, text }));
  return { rows, at: ran?.timestamp };
};
// A question's whole text after its [อนุมัติ] tag, choices and what follows them included, with runs of spaces, tabs
// and line breaks made one space outside `code` spans (an unclosed one runs to the end); a span stays as written, and
// every other character counts, an invisible one too (U+FEFF, a no-break space: `/\uFEFFtmp` is no `/ tmp`). A rewording may change only
// spacing: any other character, its case too, can change what it asks ("./cache" to "/cache", "-1" to "1", "/srv/Data"
// to "/srv/data", "staging only" to "production"), and in a command spacing too (`echo 'a  b'`).
const wordingOf = (q) => unTagged(q).replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '').split(/(`[^`]*`?)/).map((t, i) => (i % 2 ? t : t.replace(/[ \t\r\n]+/g, ' '))).join('');
const holdsWord = (t, w) => new RegExp(`(?<![\\w-])${escape(w)}(?![\\w-])`).test(t);
export function pressedProof(all, id, name, now = Date.now(), { choice, plain, others = [], since, reworded } = {}) {
  const asked = new Set(all.flatMap((e) => (e?.type === 'assistant' && Array.isArray(e.message?.content) ? e.message.content : [])
    .filter((b) => b?.type === 'tool_use' && b.name === 'AskUserQuestion' && b.input && !('answers' in b.input)).map((b) => b.id)));
  const pressed = all.flatMap((e) => (e?.type === 'user' && isResult(e, (x) => asked.has(x)) && Array.isArray(e.toolUseResult?.questions)
    ? e.toolUseResult.questions.map((q) => ({ e, question: String(q?.question ?? '') })) : []));
  let last = pressed.filter((p) => holdsWord(p.question, id)).at(-1);
  // #371: the worker reworded its question (a new id) while the owner answered the old one. The newest press about
  // `name`'s old id (its `<name> (<id>)` head) that the master's last `--pending` run before it listed as `name`'s question
  // carries to `id` when the press holds that one id only, gone now (not waiting), that run listed the id for no other
  // worker (two workers share an id on the same text) and had not shown `id` (a sibling waiting then is no rewording),
  // no worker asked anything between that run and the press (`reworded.asks`, `[{ worker, id, at }]` of every open one,
  // `at` in ms: a row the run could not show), the choice words are the same as the new one's (`reworded.choices`, in
  // order), the new text (`reworded.text`) differs only in spacing, the press is newer than every decision recorded
  // for the worker (`reworded.since`), so one press carries once, and it is the newest press about that old id (a later
  // one, a skip or one --pending could not tie to the worker, decides). `reworded.worker` lists the worker command's
  // paths a --pending run may name.
  let from;
  if (!last && reworded?.choices?.length) {
    const isRun = pendingRun(reworded.worker);
    const listed = (p) => pendingBefore(all, all.indexOf(p.e), isRun);
    const near = pressed.findLast((p) => listed(p).rows.some((r) => r.worker === name && isHead(p.question, name, r.id)));
    const { rows, at: ran } = near ? listed(near) : { rows: [] };
    const ids = near ? [...new Set(near.question.match(AID))] : [];
    const was = ids.length === 1 && !others.includes(ids[0]) ? rows.find((r) => r.worker === name && r.id === ids[0])?.text : undefined;
    if (was !== undefined && choicesOf(was).join('\n') === reworded.choices.join('\n')) {
      const whose = [...new Set(rows.filter((r) => r.id === ids[0]).map((r) => r.worker))];
      if (pressed.findLast((p) => isHead(p.question, name, ids[0])) !== near) return { ok: false, why: `the owner pressed about ${name}'s ${ids[0]} again after the press that --pending ties to it: the newest press decides, so ask the owner` };
      if (whose.length > 1) return { ok: false, why: `--pending listed ${ids[0]} for ${whose.join(', ')} when the owner pressed about it: a press about a shared id carries to no rewording, so ask the owner` };
      // A question --pending already showed before the press is a sibling the owner was not asked, not a rewording.
      if (rows.some((r) => r.worker === name && r.id === id)) return { ok: false, why: `${id} was waiting already when the owner pressed about ${ids[0]}: that press answers ${ids[0]} only` };
      const [t0, t1] = [Date.parse(ran), Date.parse(near.e.timestamp)];
      const late = (reworded.asks ?? []).filter((x) => !(x.worker === name && x.id === id) && !(x.at <= t0) && !(x.at > t1));
      if (late.length) return { ok: false, why: `${late.map((x) => `${x.worker}'s ${x.id}`).join(', ')} came after the --pending run the owner's press about ${ids[0]} rests on: that run may not show whose question it was, so ask the owner` };
      if (wordingOf(was) !== wordingOf(reworded.text ?? '')) return { ok: false, why: `${name}'s ${id} changes the question the owner pressed about (${ids[0]}): only spacing may change, so ask the owner` };
      if (reworded.since !== undefined && !(Date.parse(near.e.timestamp) > Date.parse(reworded.since))) return { ok: false, why: `the owner's press about ${ids[0]} is older than ${name}'s last recorded decision (${reworded.since}): it carries to no reworded question` };
      [last, from] = [near, ids[0]];
    }
  }
  if (!last) return { ok: false, why: `no AskUserQuestion of the master's own holds ${id} with the owner's press${reworded ? `, nor one about ${name}'s earlier wording of it that --pending showed with the same choices` : ''}` };
  const { e, question } = last;
  const no = (why, noAt) => ({ ok: false, why: from ? `${why} (the press about ${from}, which ${name} reworded as ${id})` : why, ...(noAt ? { noAt } : {}) });
  const { decision, source } = e.permissionDecision ?? {};
  if (decision !== 'accept' || source !== 'user_temporary') return no(`the answer to the master's question about ${id} was not pressed by the owner`);
  const t = Date.parse(e.timestamp);
  if (!(now - t < WINDOW_MS)) return no(`the owner's press about ${id} is older than 15 minutes`);
  if (since !== undefined && !(t > Date.parse(since))) return no(`the owner's press about ${id} is older than its last decision (${since})`);
  if (!isHead(question, name, from ?? id)) return no(`the master's question about ${from ?? id} does not start with "${name} (${from ?? id})", the worker it asks for`);
  const also = others.filter((x) => holdsWord(question, x));
  if (also.length) return no(`the master's question about ${id} also holds ${also.join(', ')}: ask each id in its own question`);
  const answer = choiceLabel(e.toolUseResult.answers?.[question] ?? '');
  const want = choice ?? plain;
  if (want !== undefined ? !(labelIs(answer, want) || (want === plain && yesBuilt(answer, name, from ?? id))) : !approves(answer, [name])) return no(`the owner pressed "${answer.slice(0, 80)}", not ${want === undefined ? 'a yes' : `"${want}"`}`, e.timestamp);
  const after = all.slice(all.indexOf(e) + 1).map(promptOf).find((p) => p && ownerTyped(p.e) && (isStop(p.text) || NO.test(p.text)));
  if (after) return no(`the owner's prompt "${after.text.slice(0, 80)}" after the press reads as a stop or a no`, after.at);
  return { ok: true, entry: { timestamp: e.timestamp, promptSource: 'pressed' }, text: answer, ...(from ? { via: 'reworded', from } : {}) };
}

// #295, #299: the owner's merge order typed in the master chat before the worker asks ("merge 1 2" on the master's
// list) is the yes for that worker's merge question and for its merge's push request. Only the owner's own prompts
// (typedByOwner) within the hour count, a peer's or Claude's text never; the newest order decides, and an owner prompt
// after it that reads as a stop, or an order that does, refuses. It must name the worker: by name, by its PR number,
// by a number on the list the master's reply showed, or "all" of a list that shows it; a bare "merge" only when that
// reply showed it alone.
const WAIT = String.raw`รอ(?!บ(?:นี้|แรก|เดียว|(?:ที่)?\s*\d|\s*$))`;
// An exception ("merge all except refund") reads as a stop too: the order names the worker only to leave it out; so do
// a condition, a deferral, a question and a conflict: none is an order to merge now.
// #1122: รอ waits, but not inside รอบ when the round is this one or a numbered one (WAIT, the one token mergeYes reads too).
// The words that are a stop by themselves, one list for this and the stop of an early ship yes (ship.mjs, #1327).
export const STOP_EN = 'stop|cancel|hold|wait|skip';
export const STOP_TH = 'หยุด|ยกเลิก|พัก|ห้าม';
const STOP = new RegExp(String.raw`\b(?:${STOP_EN}|no|not|never|${NT}|except|but|without|later|next|after|until|unless|when|if|conflicts?)\b|\?|${STOP_TH}|อย่า(?!ง)|${WAIT}|ถ้า|หลัง|ไม่|ยกเว้น|เว้น`, 'i');
// #1201: a typed order to merge nothing, or on a later day, is no order to merge now; in any other prompt these words say
// nothing about a merge, so they are no STOP. The list is not whole: a delay in other words is still read as an order.
const NOT_NOW = new RegExp([
  String.raw`\bmerge[\s,]+(?:none|nothing)\b|\b(?:tomorrow|tonight|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b`,
  String.raw`\bin\s+(?:\d+|an?|half an|one|two|three|a few)\s+(?:min(?:ute)?|h(?:ou)?r|day|week|month)s?\b`,
  String.raw`\b(?:next|this)\s+(?:week|weekend|month|afternoon|evening)\b|(?:\bat|ตอน|เวลา)\s*(?:[01]?\d|2[0-3]):[0-5]\d`,
  String.raw`อีก\s*(?:\d+|ครึ่ง|หนึ่ง|สอง|สาม|สัก|ไม่กี่)\s*(?:นาที|ชั่วโมง|ชม|วัน|สัปดาห์|อาทิตย์|เดือน)`,
  'พรุ่งนี้|มะรืน|คืนนี้|เย็นนี้|บ่ายนี้|(?:สัปดาห์|อาทิตย์|เดือน|รอบ|คราว|ครั้ง)หน้า|วัน(?:จันทร์|อังคาร|พุธ|พฤหัส|ศุกร์|เสาร์|อาทิตย์)',
].join('|'), 'i');
const ALL = /\ball\b|ทั้งหมด|ทุกตัว|ทุกอัน/i;
// A numbered line of the master's reply ("1. refund PR #3"): the list an order's numbers pick from.
const LIST = /^\s*(?:[-*]\s*)?(\d{1,3})[.)]\s+(.*)$/m;
// #1201: a freeze on merges or on the code is a stop ("code freeze", "freeze merges", "main is still frozen"), but for a
// plain clause that it is over ("the code freeze is over", "code freeze จบแล้ว") in a text with no word that may bound it
// (once, will, tomorrow). In doubt it is a stop, which only asks again. A limit after a comma ("is over, at 5") is not seen.
const FROZEN = '(?:merg(?:e|es|ing)|deploy(?:s|ment|ments|ing)?|releas(?:e|es|ing)|PRs?|main|master|code|everything|all)';
const FREEZE = new RegExp(String.raw`(?<![\w-])(?:${FROZEN}[\s-]+freeze|freeze\s+(?:(?:all|any|every|the|our|on)\s+)*${FROZEN}|${FROZEN}\s+(?:is|are|stays?)\s+(?:(?:now|still)\s+)?frozen)(?![\w-])|^\s*(?:freeze|frozen)[\s.!]*$`, 'i');
const FREEZE_OVER = new RegExp(String.raw`(?<=^|[.,;!\n])[ \t]*(?:(?:ok|okay|so|and|now)[ \t,]+)*(?:(?:the|our|this)\s+)?${FROZEN}[\s-]+freeze(?:\s+(?:(?:is|has|has been)\s+)?(?:now\s+)?(?:over|lifted|ended|finished)|\s*(?:จบ|ปลด|หมด|เลิก)\s*แล้ว)(?=\s*(?:$|[.,;!\n]))`, 'gi');
const MAY_BOUND = /\b(?:once|when|whenever|while|until|till|after|before|if|unless|will|would|may|might|should|can|could|soon|then|by)\b|ถ้า|หาก|เมื่อ|พอ|จน|หลัง|ก่อน|ค่อย|เดี๋ยว|จะ|อาจ|คง|ตอน/i;
// Read by the stop of an early ship yes too (ship.mjs).
export const isFreeze = (text) => {
  const t = foldQuotes(text);
  return FREEZE.test(t) && (MAY_BOUND.test(t) || NOT_NOW.test(t) || FREEZE.test(t.replace(FREEZE_OVER, ' ; ')));
};
export const isStop = (text) => STOP.test(foldQuotes(text)) || isFreeze(text);
// #1135: when a merge yes lapses, as ms, if its question names a window: a range ("05:00-12:00", "05:00 ถึง 12:00")
// ends at its end, "until"/"ถึง"/"ก่อน" a time at that time, "at"/"ตอน"/"เวลา" a time an hour after it. Times are the
// master's local time (as the owner reads the pane), HH:MM only; the day is a YYYY-MM-DD before the time, else a weekday
// or tomorrow/พรุ่งนี้ in the question, else the next time that clock time comes after the yes. Capped at 24 h after the
// yes (`at`); null when the question names no window or only one already over: the one-hour rule (RELAY_MS) stays.
const DAY_MS = 24 * 3_600_000;
const CLOCK = String.raw`(?<![\d:.])(?:(\d{4})-(\d{2})-(\d{2})[ T])?([01]?\d|2[0-3]):([0-5]\d)(?![\d:])`;
const WINDOW_FORMS = [
  [new RegExp(`${CLOCK}\\s*(?:-|–|—|~|\\bto\\b|ถึง)\\s*${CLOCK}`, 'gi'), 'range'],
  [new RegExp(`(?:\\b(?:until|till|by|before)\\b|ถึง|ก่อน|ภายใน)\\s*${CLOCK}`, 'gi'), 'until'],
  [new RegExp(`(?:\\bat\\b|ตอน|เวลา)\\s*${CLOCK}`, 'gi'), 'at'],
];
const WEEKDAYS = [/\bsun(?:day)?\b|อาทิตย์/i, /\bmon(?:day)?\b|จันทร์/i, /\btue(?:s|sday)?\b|อังคาร/i, /\bwed(?:nesday)?\b|พุธ/i, /\bthu(?:rs|rsday)?\b|พฤหัส/i, /\bfri(?:day)?\b|ศุกร์/i, /\bsat(?:urday)?\b|เสาร์/i];
export function mergeUntil(question, at) {
  // A time in a choice ("[merge | wait until 23:00]") is no window the question names (the master's review of #1140).
  let text = askedWords(question);
  const yes = new Date(at);
  if (!Number.isFinite(at)) return null;
  const week = WEEKDAYS.findIndex((w) => w.test(text));
  const shift = /\btomorrow\b|พรุ่งนี้/i.test(text) ? 1 : week >= 0 ? (week - yes.getDay() + 7) % 7 : null;
  // A clock time on its own date, else on the day `day` gives ([y, m, d] of the range's start, or the yes's day shifted).
  const clock = (m, i, day) => {
    const [y, mo, d, h, mi] = m.slice(i, i + 5);
    const [Y, M, D] = y ? [+y, +mo - 1, +d] : day ?? [yes.getFullYear(), yes.getMonth(), yes.getDate() + (shift ?? 0)];
    // own: its own date; fixed: on a set day (its own or the range start's), so never moved to the next coming.
    return { t: new Date(Y, M, D, +h, +mi).getTime(), own: !!y, fixed: !!(y || day), ymd: [Y, M, D] };
  };
  const ends = [];
  for (const [form, kind] of WINDOW_FORMS) {
    for (const m of text.matchAll(form)) {
      const first = clock(m, 1);
      // A range's end with no date of its own is on its start's day, dated or not.
      const end = kind === 'range' ? clock(m, 6, first.own ? first.ymd : undefined) : first;
      let t = end.t + (kind === 'at' ? RELAY_MS : 0);
      // Over midnight: an end with no date of its own at or before its start is the next day's when the day is set (a
      // dated start, a weekday, tomorrow); with no day named it is the next 02:00 after the yes (below), so a yes at
      // 00:30 inside a 23:00-02:00 window ends that same night.
      if (kind === 'range' && !end.own && end.t <= first.t && (end.fixed || shift !== null)) {
        t += DAY_MS;
        // #1122: the weekday named was yesterday (shift 6) and the yes came after midnight, before that night's end: the
        // window is the one that began yesterday, not next week's.
        const tonight = new Date(first.ymd[0], first.ymd[1], first.ymd[2] - 6, +m[9], +m[10]).getTime();
        if (!first.own && week >= 0 && shift === 6 && tonight > at) t = tonight;
      }
      // A clock time with no day named is its next coming after the yes.
      if (!end.fixed && shift === null && t <= at) t += DAY_MS;
      ends.push(t);
    }
    // A range's own words ("ถึง", a time) are no second window.
    text = text.replace(form, ' ');
  }
  const end = Math.max(...ends.filter((t) => t > at));
  return Number.isFinite(end) ? Math.min(end, at + DAY_MS) : null;
}
// #1264: the one tag push an [อนุมัติ] question asks for, { tag, commit } (the commit as written, 7 to 40 hex), when its own
// words (never a choice's) are, whole, one of these shapes: anything else in them ("to my fork only", "once CI is green", a
// second tag) can change what a yes means, so it is no match. The first is the wording worker-rules.md gives; the signed one
// and the Thai one are as release workers wrote them and the owner answered yes to.
export const TAG = /^(?![-.\/])(?!.*(?:\.\.|\/\/|\/\.|\.lock$|[.\/]$))[\w.\/-]{1,100}$/;
const TAG_NAMED = String.raw`tag (?<tag>[\w./-]+)`;
const TAG_COMMIT = '(?<commit>[0-9a-f]{7,40})';
const TAG_WINDOW = String.raw`(?: (?:until|till|by|before|ถึง|ก่อน|ภายใน) (?<until>(?:\d{4}-\d\d-\d\d[ T])?(?:[01]?\d|2[0-3]):[0-5]\d))?`;
const TAG_ASKS = [
  String.raw`push (?:the )?${TAG_NAMED} at ${TAG_COMMIT}(?: to origin)?(?: and publish (?:the )?(?:GitHub )?release(?: \k<tag>)?)?`,
  String.raw`push signed ${TAG_NAMED} \(at ${TAG_COMMIT}(?:, already created locally)?\) to origin(?:; the broker's push line asked and got no answer in \d+ s)?`,
  String.raw`(?:หลังแก้ให้ [\w-]{1,40} ผ่าน: )?push ${TAG_NAMED} \(ชี้ (?:main )?${TAG_COMMIT}\)(?: อีกครั้ง)?(?: แล้ว publish (?:GitHub )?release(?: \k<tag>)?)?`,
].map((x) => new RegExp(`^${x}${TAG_WINDOW} ?\\??$`, 'i'));
export function tagPushOf(question) {
  // Only choices that end the question come off: words after them ("[push | not yet] to my fork only") are the question's too.
  const text = oneLine(unTagged(String(question ?? '')).replace(/\[[^\][]*\|[^\][]*\]\s*$/, ''));
  const m = TAG_ASKS.map((re) => re.exec(text)).find(Boolean)?.groups;
  return m && TAG.test(m.tag) ? { tag: m.tag, commit: m.commit.toLowerCase(), ...(m.until && { until: m.until }) } : undefined;
}
// A plain push of the tag: a yes to a step before the push, or to another push, is no yes to it.
const TAG_CHOICE = /^(?:push(?: (?:it|the tag|tag (?<tag>[\w.\/-]+)))?(?: (?:and|และ) publish(?: (?:it|the release))?)?|publish(?: (?:it|the release))?)$/i;
// The tag push a recorded answer is the owner's yes to, as tagPushOf gives it: the first choice was chosen, and it is that push.
export function tagYes(r) {
  if (r?.kind !== 'question' || r.by !== 'owner' || r.decision !== 'allow' || typeof r.what !== 'string') return undefined;
  const push = tagPushOf(r.what);
  // A window that was over before the yes is no hour of its own.
  if (push?.until && mergeUntil(r.what, Date.parse(r.via === 'pane' ? r.promptAt : r.at)) === null) return undefined;
  const first = choicesOf(r.what)[0] ?? '';
  const m = TAG_CHOICE.exec(first);
  return push && m && (m.groups.tag ?? push.tag) === push.tag && (r.choice === undefined || choiceLabel(r.choice) === first) ? push : undefined;
}
// #1261: when a recorded decision stops counting, as ms: an hour after it (after the press, for a pane one), or for the
// owner's yes to a merge or tag push question that names a window, that window's end (mergeUntil).
export function yesEnds(r) {
  const at = Date.parse(r.via === 'pane' ? r.promptAt : r.at);
  const windowed = r.kind === 'question' && r.decision === 'allow' && typeof r.what === 'string' && (mergeYes(r.what, r.choice ?? choicesOf(r.what)[0]) || tagYes(r));
  return (windowed ? mergeUntil(r.what, at) : null) ?? at + RELAY_MS;
}
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// What an order points at: PR numbers ("#3", "PR 3") and, apart from them, numbers on the master's list.
const PR_REF = /(?:\bPR\s*#?|#)(\d{1,5})(?![\w-])/gi;
const refsOf = (text) => ({ prs: [...text.matchAll(PR_REF)].map((m) => m[1]), nums: text.replace(PR_REF, ' ').match(/(?<![\w-])\d{1,5}(?![\w-])/g) ?? [] });
const listOf = (reply) => new Map([...reply.matchAll(new RegExp(LIST, 'gm'))].map((m) => [m[1], m[2]]));
const hasPr = (t, n) => new RegExp(`#${n}(?!\\d)`).test(t);
function covers(text, reply, name, pr) {
  const named = (t) => new RegExp(`(?<![\\w-])${escape(name)}(?![\\w-])`).test(t);
  const shows = (t) => named(t) || (pr !== undefined && hasPr(t, pr));
  const list = listOf(reply);
  const { prs, nums } = refsOf(text);
  // By name: only for the PR the master showed with it ("merge refund" while refund's #3 was shown never merges a #5
  // it opens later); a reply that showed no PR beside the name leaves the question's PR unchecked.
  if (named(text)) {
    const lines = reply.split('\n').filter((l) => named(l) && /#\d/.test(l));
    return pr === undefined || prs.includes(pr) || (!prs.length && (!lines.length || lines.some((l) => hasPr(l, pr))));
  }
  // By PR number: the question's own, or one the list shows beside the worker's name.
  if (prs.some((n) => n === pr || [...list.values()].some((l) => named(l) && hasPr(l, n)))) return true;
  if (nums.length) return list.size ? nums.some((n) => list.has(n) && shows(list.get(n))) : pr !== undefined && nums.includes(pr);
  if (prs.length) return false;
  if (ALL.test(text)) return shows(reply);
  return shows(reply) && list.size < 2;
}
// An owner prompt as the transcript has it: its own entry, or the queued_command attachment it was absorbed as when it
// arrived while a tool ran (as safety-confirm reads it), so a stop typed while the master was busy still counts.
// `at`: when the owner typed it; for a mid-turn one that is the attachment's own time, not the entry's (when it was
// absorbed, maybe minutes later), so the 15-minute window, an ask's time and a later no are read against the typing (#763).
// #1409: Orca's mail notice is nobody's prompt, though both shapes show it as the owner's typing.
const isQueued = (x) => x?.type === 'attachment' && x.attachment?.type === 'queued_command';
const promptOf = (x) => {
  const p = isPrompt(x) ? { e: x, text: textOf(x.message?.content).trim(), at: x.timestamp }
    : isQueued(x) ? { e: x.attachment, text: textOf(x.attachment.prompt).trim(), at: x.attachment.timestamp ?? x.timestamp } : undefined;
  return p && !isOrcaNotice(p.text) ? p : undefined;
};
// #763: the owner's typing, as its own prompt (typedByOwner) or absorbed mid-turn. Claude Code (2.1.33x) writes a
// mid-turn message only as that attachment: origin human, humanTurn, commandMode prompt and no promptSource; an
// accepted suggestion there carries inputSource suggestion_accepted (measured on real transcripts, 2026-11-30).
// safety-confirm.mjs typedByOwner does not read that shape yet: when it does, this folds into it.
const OTHERS = new Set(['peer', 'task-notification']);
const ownerTyped = (e) => typedByOwner(e) || (e?.type === 'queued_command' && e.isMeta !== true && e.origin?.kind === 'human' && e.humanTurn === true
  && e.commandMode === 'prompt' && e.promptSource === undefined && (e.inputSource === undefined || e.inputSource === 'typed' || e.inputSource === 'queued'));
// `since`: the id's last decision; an order typed at or before it is no yes for the id (#819, as ownerProof).
export function orderProof(all, name, now = Date.now(), { pr, since } = {}) {
  for (let at = all.length - 1; at >= 0; at--) {
    const p = promptOf(all[at]);
    if (!p || !ownerTyped(p.e)) continue;
    if (!(now - Date.parse(p.at) < RELAY_MS)) break;
    const { text } = p;
    const e = { ...p.e, timestamp: p.at };
    const reply = lastReplyBefore(all, at, Date.parse(p.at));
    const mine = covers(text, reply, name, pr);
    // Newest first: a stop (in an order or after it) refuses before any older order is read, unless its numbers pick
    // only other workers on the list the reply just before it showed ("don't merge 2" leaves item 1 merged); a stop
    // with no number, with a number not on that list ("wait 30 minutes") or with no list, stops every worker.
    if (isStop(text)) {
      const { prs, nums } = refsOf(text);
      const list = listOf(reply);
      const onList = nums.every((n) => list.has(n)) && prs.every((n) => [...list.values()].some((l) => hasPr(l, n)));
      if (mine || !(prs.length || nums.length) || !list.size || !onList) return { ok: false, why: `the owner's prompt "${text.slice(0, 80)}" reads as a stop, and no merge order follows it` };
      continue;
    }
    if (!isMerge(text)) continue;
    if (NOT_NOW.test(text)) return { ok: false, why: `the owner's latest merge order ("${text.slice(0, 80)}") is not for now` };
    if (!mine) return { ok: false, why: `the owner's latest merge order ("${text.slice(0, 80)}") does not name ${name}` };
    if (since !== undefined && !(Date.parse(p.at) > Date.parse(since))) return { ok: false, why: `the owner's merge order ("${text.slice(0, 80)}") is from before the id's last decision (${since})` };
    return { ok: true, entry: e, text };
  }
  return { ok: false, why: `no merge order of the owner's own for ${name} in the master chat within the last hour` };
}

// #1327: the owner's words in a transcript row, [{ text, at }]: typed, mid-turn, an accepted suggestion, or typed in the pane
// for this worker; their answer to a question (`to`, with its first choice as `first`), typed or a choice they pressed (then `asked`
// too); what they typed beside one (`beside`), or as the reason they turned a tool call down. Never a peer's, a notification or a
// text onscope itself puts in.
const REFUSED = "The user doesn't want to "; // how Claude Code starts the result of a call the user turned down, with words or none
const TURNED_DOWN = new RegExp(`^${REFUSED}[\\s\\S]*?the user said:\\s*([\\s\\S]+)`);
export function saidByOwner(x) {
  if (x?.type === 'user' && isResult(x)) {
    const { questions, answers, annotations } = x.toolUseResult ?? {};
    const at = x.timestamp;
    const labels = (q) => (Array.isArray(questions) ? questions : []).filter((y) => y?.question === q).flatMap((y) => y.options ?? []).map((y) => y?.label);
    // Several choices of one question come as one text, joined by commas; one part of their own typing makes it their words.
    const pressed = (q, a) => labels(q).includes(a) || String(a).split(', ').every((y) => labels(q).includes(y));
    return [
      ...Object.entries(answers ?? {}).map(([q, a]) => ({ text: String(a), at, to: q, first: labels(q)[0], ...(pressed(q, a) && { asked: q }) })),
      ...Object.entries(annotations ?? {}).filter(([, n]) => n?.notes).map(([q, n]) => ({ text: String(n.notes), at, beside: q })),
      ...x.message.content.map((c) => TURNED_DOWN.exec(textOf(c?.content))?.[1]).filter(Boolean).map((text) => ({ text, at })),
    ];
  }
  const p = x && promptOf(x);
  const e = p?.e;
  if (!p || !(ownerTyped(e) || e.origin?.kind === 'human' || (e.origin?.kind === 'plugin' && e.origin.name === 'onscope' && e.origin.asUser === true)) || isOwnText(p.text)) return [];
  return [{ text: p.text, at: p.at }];
}
// #1264: the owner's own order to release `tag`, for the master's tag go: the owner's newest prompt, typed within
// the last hour, must be the order and nothing more, a release verb and this version ("release 1.2.3 now", "ปล่อย v1.2.3
// เลยครับ"). Whatever the owner said after it ("พักไว้ก่อน", a question, another task) may put it off, so there is no order then;
// the worker's question is the way for that and for any other wording. A tag that holds no version ("now") is a word of the
// order, not its name.
export function releaseOrder(all, tag, now = Date.now()) {
  if (!/\d+\.\d+/.test(tag)) return { ok: false, why: `${tag} holds no version, so no release order can name it` };
  const version = `v?${escape(tag.replace(/^v(?=\d)/, ''))}`;
  const order = new RegExp(`^(?:(?:ok|okay|yes|please|go ahead and|โอเค|ช่วย),? *)?(?:release|publish|ship|ปล่อย|ออก|รีลีส) *(?:(?:version|tag|release|เวอร์ชัน|เวอร์ชั่น) *)?${version}(?:[ ,]*(?:now|please|เลย|ได้เลย|ครับ|ค่ะ|คะ|นะ))*[.!]?$`, 'i');
  const { p, off, old, typed } = newestPrompt(all, now);
  if (off) return { ok: false, why: `the owner ${off} after the prompt "${p.text.slice(0, 80)}", which may put a release off` };
  if (old) return { ok: false, why: `no release order of the owner's own that names ${tag} in the master chat within the last hour` };
  if (!typed || !order.test(p.text)) return { ok: false, why: `the owner's latest prompt ("${p.text.slice(0, 80)}") is no plain order to release ${tag}` };
  return { ok: true, entry: { ...p.e, timestamp: p.at }, text: p.text };
}
// The owner's newest prompt `p` in the master chat (at `at`), and what keeps it from being an order: `off` (what they did after it),
// `old`, not `typed`. The one reader of it, for a release order and a ship order alike.
function newestPrompt(all, now) {
  // A person's prompt that was not typed (an accepted suggestion) is no order, but it does come after one.
  const at = all.findLastIndex((x) => { const q = promptOf(x); return q && (ownerTyped(q.e) || q.e.origin?.kind === 'human'); });
  const p = at < 0 ? undefined : promptOf(all[at]);
  // So does an answer pressed on a question of the master's own ("CI is red, release anyway?"), and any other word of theirs: sent
  // through the pane, typed as the reason they turned a tool call down, or the turning down alone.
  const after = p ? all.slice(at + 1) : [];
  const results = after.filter((e) => e?.type === 'user' && isResult(e));
  const more = after.flatMap(saidByOwner)[0];
  const off = results.some((e) => e.toolUseResult?.answers) ? 'answered a question'
    : more ? `said "${more.text.slice(0, 80)}"`
      : results.some((e) => e.message.content.some((c) => textOf(c?.content).startsWith(REFUSED))) ? 'turned a tool call down' : '';
  return { p, at, off, old: !p || !(now - Date.parse(p.at) < RELAY_MS), typed: Boolean(p) && ownerTyped(p.e) };
}
// #1327: the owner's newest typed message, for worker.mjs --ship, by the same proof: { text, at, reply } with the master's text just
// before it, or { why }. Whether it is an order to ship is shipOrder's to say (lib/ship.mjs).
export function ownersLast(all, now = Date.now()) {
  const { p, at, off, old, typed } = newestPrompt(all, now);
  if (off) return { why: `the owner ${off} after typing "${p.text.slice(0, 80)}", which may put it off` };
  if (old || !typed) return { why: 'the newest message in the master chat is not one the owner typed within the last hour' };
  return { text: p.text, at: p.at, reply: lastReplyBefore(all, at, Date.parse(p.at)) };
}
// The pushes a merge makes, and no other: one plain `git push` to origin of a branch or `<branch>:<branch>`, with at
// most one --force-with-lease (the broker's form, scripts/lib/lease.mjs, #962) and -u; no other flag (--force,
// --mirror, --delete), no `+` refspec, no shell operator. A ref never starts with "-" (an option after the remote), a
// tag (refs/tags/, v1.2) is a release, and a forced push is only of the PR branch to itself, never to main, with a
// lease that names that branch.
const MERGE_PUSH = new RegExp(String.raw`^git push(?: (?:-u|--set-upstream))*(?: (?<lease>${LEASE_FLAG})(?: (?:-u|--set-upstream))*)? origin (?<src>(?!-)[\w./-]+)(?::(?<dst>(?!-)[\w./-]+))?$`);
export function mergePush(req) {
  if (req?.tool !== 'Bash') return false;
  const m = MERGE_PUSH.exec(oneLine(req.input?.command ?? ''));
  if (!m) return false;
  const { lease, lr, src, dst = src } = m.groups;
  // #1122: git's tags/v1.2 shorthand resolves to refs/tags/v1.2, as heads/main does to the branch below.
  if ([src, dst].some((r) => /^(?:refs\/)?tags\/|^v?\d+(?:\.\d+)+$/.test(r))) return false;
  // #1033: a branch by its full ref name (refs/heads/main) or git's heads/main shorthand, which a push resolves to
  // refs/heads/main, is that branch, for the main check and the self-push check.
  const [s, d] = [src, dst].map((r) => r.replace(/^(?:refs\/)?heads\//, ''));
  return !lease || (d === s && !/^(?:main|master|HEAD)$/.test(d) && leaseNames(lr, d));
}
const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim();
// #356: the owner's press in the master pane, as the worker's own transcript has it. The pane wakes a background worker
// with the chosen choice as a prompt (`claude --resume <id> --bg "<text>"`: the owner's own, origin human, typed) or
// hands it to a running one (an onscope plugin prompt, counted only with the pane's delivery record in `deliveries`,
// D/pane-deliveries.jsonl, for this worker, the same text, at most 2 minutes before it). The answer is the prompt
// alone (a choice of `q`), or one `<question> → <choice>` item of it (`1. … ;; 2. …`, the question as the pane shows it,
// cut to 80 characters). Only a prompt newer than `since` (when the question was asked) and within the hour counts, and
// the newest one that answers `q` decides. Only the question's first choice is an allow, as `--approve` takes it (its
// plain yes is choices[0]); any other choice, ไม่ทำ and เก็บไว้ทำทีหลัง too, is a deny. A bare choice (the pane names no
// question when it sends one alone) counts only when no other open question in `others` offers that label, since it
// does not say which it answers. `sessions`: the worker's ids (the registry's and the pane's last live one).
// { decision: 'allow' | 'deny', choice, entry, text } or { why }.
// As the pane's parseQuestion and aboutOf make it (mods/master-pane.tsx): every leading mark off, the last [choices]
// off, cut to 79 characters and … past 80, line breaks as spaces.
// MARKS as mods/lib/marks.mjs has it: this file runs from a plugin folder without mods/ (tests/master-open.test.mjs).
export const MARKS = /^(?:\s*\[(?:อนุมัติ|รีวิว)\])+\s*/;
// isGate and isReview as mods/lib/marks.mjs has them (only the leading marks count), for the same reason.
const leadOf = (line) => MARKS.exec(String(line))?.[0] ?? '';
export const isGate = (line) => leadOf(line).includes('[อนุมัติ]');
export const isReview = (line) => leadOf(line).includes('[รีวิว]') && !isGate(line);
const about = (q) => {
  const t = q.replace(MARKS, '').replace(/\s*\[[^\]]*\]\s*$/, '');
  return ([...t].length > 80 ? `${[...t].slice(0, 79).join('')}…` : t).replace(/[\r\n]+/g, ' ').trim();
};
// #676: the question's words in full (marks and its last [choices] off, spacing folded), as Claude's reply shows them.
const wordsOf = (q) => q.replace(MARKS, '').replace(/\s*\[[^\]]*\]\s*$/, '').replace(/\s+/g, ' ').trim();
const ASKS = /\?|\[[^\]]*\|[^\]]*\]|ไหม|มั้ย|หรือเปล่า|รึเปล่า/;
// The reply's last ask is q: it shows q's words or its id, and nothing after the last of them asks anything else (q's
// own [choices] aside). A question with no words of its own matches nothing.
const lastAskIs = (reply, q) => {
  const w = wordsOf(q);
  if (!w) return false;
  const t = reply.replace(/\s+/g, ' ');
  const id = questionId(q);
  const byId = [...t.matchAll(new RegExp(`(?<![\\w-])${escape(id)}(?![\\w-])`, 'g'))].at(-1);
  const at = t.lastIndexOf(w);
  const end = Math.max(at < 0 ? -1 : at + w.length, byId ? byId.index + id.length : -1);
  return end >= 0 && !ASKS.test(t.slice(end).replace(/^\s*\[[^\]]*\]/, ''));
};
// An owner prompt that is itself a stop or a no ("wait, hold off", "no"); one that merely holds an "if" or a "?" (or
// the master's --wake text, typed as the owner's words are) is none.
const OWNER_STOP = new RegExp(String.raw`^(?:n$|no\b|nope|wait|hold|stop|cancel|don'?t|(?:${NT})\b|not (?:now|yet)|หยุด|พัก|รอ|ยกเลิก|อย่า|ไม่|ยังไม่|ห้าม)`);
const PANE_MS = 2 * 60 * 1000;
// One prompt's items as the pane shapes them: one answer, or its header (`คำตอบทุกข้อ (2): `) and numbered items.
const itemsOf = (text) => {
  const head = /^[^:\n]{0,80}\(\d+(?:\/\d+)?\)[^:\n]*:\s*(?=1\.\s)/.exec(text);
  return { head, items: (head ? text.slice(head[0].length) : text).split(' ;; ').map((x) => (head ? x.replace(/^\d+\.\s+/, '') : x).trim()) };
};
// #1323: whether the owner's message `p` ({ text, at }, saidByOwner) in the worker's session leaves the yes `r` as it is: whole, the pane's
// copy of that yes, or one answer on record to another [อนุมัติ] question with no merge word. `answers`: answersOf. Anything else does not.
const bare = (text) => String(text ?? '').replace(PRESSED, '').trim();
const yesTexts = (r) => [choiceLabel(r.choice), ...[about(r.what), String(r.what).trim()].map((q) => `${q} → ${choiceLabel(r.choice)}`)];
export function leavesYes(p, r, answers, byPane) {
  const text = bare(p.text);
  if (p.to !== undefined || p.beside !== undefined || text.includes(' ;; ')) return false;
  if (byPane && yesTexts(r).includes(text)) return true;
  const t = Date.parse(p.at);
  return answers.some((a) => (a.what === r.what ? choiceLabel(a.choice ?? '') === choiceLabel(r.choice) : isGate(a.what) && !isMerge(a.what))
    && (a.press ? t >= Date.parse(a.at) && t - Date.parse(a.at) < RELAY_MS && bare(a.text) === text : a.promptAt === p.at && a.prompt === p.text.slice(0, 200)));
}
// #1323: whether a message about a worker or its PR holds any word of no: in doubt it does, and the owner is asked again.
const NO_WORDS = new RegExp(String.raw`(?<![\w-])(?:no|nope|nah|not|never|${NT})(?![\w-])|ไม่|อย่า|ห้าม|ยัง`, 'i');
export const saysNo = (text) => isStop(text) || NO_WORDS.test(foldQuotes(String(text)));
// The owner's answers to worker `name`'s [อนุมัติ] questions, recorded (approvals.jsonl) or pressed (pane-presses.jsonl): a
// question answered since a yes has left the thread, so only these say its answer was no word on that yes (#1318).
// pane-deliveries.jsonl names no question, and an answer to a closed [รีวิว] is in no file: that one asks again.
export const answersOf = (D, name) => [
  ...entries(join(D, APPROVALS_FILE)).filter((r) => r?.kind === 'question'),
  ...entries(join(D, 'pane-presses.jsonl')).filter((r, i, rows) => r?.by === 'pane' && !rows.slice(i).some((x) => x?.withdrawn && x.worker === r.worker && x.what === r.what)).map((r) => ({ ...r, press: true })),
].filter((r) => r.worker === name && typeof r.what === 'string' && Number.isFinite(Date.parse(r.at)));
// #1312, #1318: which of the prompts in `all` take back a yes to `q`: the owner's own (typed, mid-turn or an accepted
// suggestion; never a peer's, the pane's delivery or a notification) that is not itself a yes, the pressed choice, an
// answer to another question or onscope's own text. No list of stop words: one was always a word short ("please stop",
// "abort", เดี๋ยวก่อน). An ordinary message (ขอบคุณ, a new instruction) counts too: a yes in doubt is asked again, never
// acted on. `others`: the worker's other open questions; `answers`: answersOf.
const takesBack = (all, q, others, answers) => {
  const [mine, choices] = [about(q), choicesOf(q)];
  const labels = others.flatMap(choicesOf);
  const prompts = answers.length ? all.map(promptOf).filter(Boolean) : [];
  const near = (r, t) => Math.abs(t - Date.parse(r.at)) < RELAY_MS;
  // The prompt a pressed answer came in with: the first after the press that is the very text the pane sent (its
  // press-time mark aside). Nothing looser: a stop typed while the pane holds a set is no late copy of the set, and a
  // row with no text on file matches no prompt. A record alone (approvals.jsonl) names no such prompt: --approved on
  // the other question records a bare stop as that question's answer, and it is a stop here all the same.
  const holds = (p, r) => typeof r.text === 'string' && r.text.trim() !== '' && p.text.replace(PRESSED, '').trim() === r.text.trim();
  const answeredAt = new Set(answers.filter((r) => r.press && r.what !== q && r.choice !== undefined)
    .map((r) => prompts.find((p) => Date.parse(p.at) >= Date.parse(r.at) && near(r, Date.parse(p.at)) && holds(p, r))?.at));
  return (p) => {
    if ((!ownerTyped(p.e) && p.e?.origin?.kind !== 'human') || isOwnText(p.text)) return false;
    const asked = [...others, ...answers.filter((r) => near(r, Date.parse(p.at))).map((r) => r.what)].filter((x) => about(x) !== mine);
    const { head, items } = itemsOf(p.text.replace(PRESSED, ''));
    const parts = items.map((x) => {
      const i = x.lastIndexOf(' → ');
      return { x, left: i < 0 ? undefined : x.slice(0, i).trim(), right: x.slice(i + 3).trim() };
    });
    // The pane's own set of answers that holds this yes: its other items answer the questions they name.
    const withYes = head && parts.some((a) => a.left === mine && choiceLabel(a.right) === choices[0]);
    return parts.some(({ x, left, right }) => {
      const said = left === mine ? right : x;
      const label = choiceLabel(said);
      if (label === choices[0]) return false;
      // This very prompt is the known answer to another question, a bare "no" too.
      if (left === undefined && items.length === 1 && answeredAt.has(p.at)) return false;
      if (choices.includes(label)) return true;
      // An item that names another question answers that one, whatever its words.
      if (left !== undefined && left !== mine && !labels.includes(label)) return !asked.some((o) => about(o) === left) && !withYes;
      // A stop holds even where another open question offers that word as a choice ("wait").
      return OWNER_STOP.test(plainAnswer(said)) || !(approves(said, []) || (left !== mine && labels.includes(label)));
    });
  };
};
const backBy = (p) => ({ decision: 'deny', takenBack: true, entry: { timestamp: p.at, promptSource: p.e.promptSource }, text: p.text });
// The owner's newest such prompt after `after` (ISO), as paneProof's deny, or undefined: for a press that only the
// pane's own row shows (worker.mjs pressOf), and for an allow recorded already (#1316: worker.mjs, broker.mjs quietYes).
export function stopAfter(all, q, after, others = [], answers = []) {
  const back = takesBack(all, q, others, answers);
  const p = all.map(promptOf).filter((x) => x && Date.parse(x.at) > Date.parse(after) && back(x)).at(-1);
  return p && backBy(p);
}
// `within`: how old a press may be (the hour by default). Only worker.mjs --pending passes a wider one, to tell the
// master that a press it can no longer take was made (#1098); it records nothing from it.
export function paneProof(all, q, name, now = Date.now(), { since, deliveries = [], sessions, others = [], answers = [], within = RELAY_MS } = {}) {
  const takes = takesBack(all, q, others, answers);
  const choices = choicesOf(q);
  const shared = new Set(others.flatMap(choicesOf));
  const mine = about(q);
  const delivered = (p) => deliveries.some((d) => d?.by === 'pane' && d.worker === name && (sessions === undefined || sessions.includes(d.session))
    && String(d.text ?? '').trim() === p.text && Date.parse(d.at) <= Date.parse(p.at) + 1000 && Date.parse(p.at) - Date.parse(d.at) < PANE_MS);
  const byPane = (e) => e?.origin?.kind === 'plugin' && e.origin.name === 'onscope' && e.origin.asUser === true;
  let stopped = false; // a prompt newer than this one is a stop or a no (a plain yes then "wait"); whoever sent it, it holds
  let undone; // #1318: what took back a plain yes, which leaves the question open: named in `why`
  let back; // #1312: the owner's newest prompt that takes a yes back, whatever kind of yes it was
  for (let at = all.length - 1; at >= 0; at--) {
    const p = promptOf(all[at]);
    if (!p) continue;
    const t = Date.parse(p.at);
    if (!Number.isFinite(t)) continue;
    if (!(now - t < within) || (since !== undefined && !(t > Date.parse(since)))) break;
    const [later, taken] = [stopped, back];
    if (!back && takes(p)) back = p;
    if (OWNER_STOP.test(plainAnswer(p.text))) stopped = true;
    if (!typedByOwner(p.e) && !(byPane(p.e) && delivered(p))) continue;
    // The pane's own shapes only: one answer, or its header (`คำตอบทุกข้อ (2): `) and numbered items; a message that
    // merely holds such an item (the master's --wake text) is none.
    const { head, items } = itemsOf(p.text);
    if (items.length > 1 && !head) continue;
    const answer = items.map((x) => {
      const i = x.lastIndexOf(' → ');
      if (i < 0) return items.length === 1 && !shared.has(choiceLabel(x)) ? x : undefined;
      return x.slice(0, i).trim() === mine ? x.slice(i + 3).trim() : undefined;
    }).find((x) => x !== undefined);
    if (answer === undefined) continue;
    const choice = choiceLabel(answer);
    // #676: a plain yes or no the owner typed in the worker's own session, the one question open (with another open it
    // says not which): the yes picks the first choice, the no is a deny. Claude's text, a peer's or the pane's never.
    // It answers what Claude's reply just before it asked last (lastAskIs), and a later stop of the owner's takes back a yes, never a no.
    if (!others.length && !choices.includes(choice) && typedByOwner(p.e) && lastAskIs(lastReplyBefore(all, at), q)) {
      const decision = isYes(p.text) || plainAnswer(p.text) === 'อนุมัติ' ? 'allow' : isNo(p.text) ? 'deny' : undefined;
      if (decision === 'allow' && taken) undone ??= taken;
      if (decision && !((later || taken) && decision === 'allow')) return { decision, ...(decision === 'allow' && choices.length ? { choice: choices[0] } : {}), entry: { timestamp: p.at, promptSource: p.e.promptSource }, text: p.text };
    }
    if (!choices.includes(choice) && !/^(?:ไม่ทำ|เก็บไว้ทำทีหลัง):/.test(choice)) continue; // a free-text reply is no press
    const allow = choices.length && choice === choices[0];
    // #1312: a press taken back is a deny dated at the stop, not "no proof": the pane's own row of the press
    // (pane-presses.jsonl) would then still count as the yes, and the worker would not be told.
    if (allow && taken) return backBy(taken);
    return { decision: allow ? 'allow' : 'deny', choice, entry: { timestamp: p.at, promptSource: p.e.promptSource ?? (byPane(p.e) ? 'pane' : undefined) }, text: p.text };
  }
  if (undone) return { why: `the owner's "${undone.text.replace(/\s+/g, ' ').slice(0, 80)}" came after the yes typed in ${name}'s own session and took it back: ask again if the step is still wanted` };
  return { why: `no press of the owner's on it in ${name}'s own session${since ? ` since it was asked (${since})` : ''} within the hour` };
}

// #573: the master's merge go for one worker, written by worker.mjs --go (`head` the reviewed commit): the broker
// passes that worker's next fast-forward push of its branch to main (`git push origin <branch>:main`) once
// (scripts/broker.mjs, goPush).
export const GO = 'go';
// #1264: the master's tag go (worker.mjs --go <worker> <commit> --tag <t>), read by scripts/broker.mjs tagPush alone.
export const TAG_GO = 'tag-go';

// #1327: a go on the owner's early ship yes, and the kind of that yes's other lines here. A `ship` deny is a hold (worker.mjs --hold).
export const SHIP = 'ship';
// A go the approvals judge gave before it was taken out: no yes now. Kept so an old line is never read as a question's id.
export const JUDGED = 'judged';
// Whether two of them are the same task: one repo, and a worker name, a branch or a PR number in common. The one test of it, for
// a ship question's row (ready.json), a hold and a go alike. One repo: the same folder, or the same owner/name of origin on GitHub
// (`github`), so a second registered clone of it is no way round a hold.
const meet = (a = [], b = []) => a.some((v) => b.includes(v));
export const sameRepo = (a, b) => a.repoPath === b.repoPath || (Boolean(a.github) && a.github === b.github);
export const sameTask = (a, b) => sameRepo(a, b) && (meet(a.names, b.names) || meet(a.branches, b.branches) || meet(a.prs, b.prs));
// #1201: whether a no that `holds` picks came after `yes` (given at `at`), in the rows of approvals.jsonl: dated at or after it, or on a
// later line, since the clock may have been set back in between. The one test of it for a go, a merge yes and a tag yes; the answers
// to a ship question go through laterAnswer and datedBack (lib/ship.mjs), by the same rule.
export const noSince = (rows, yes, at, holds) => {
  const line = rows.findLastIndex((r) => r?.id === yes.id && r.kind === yes.kind && r.decision !== 'deny');
  return rows.some((r, i) => r?.decision === 'deny' && (Date.parse(r.at) >= at || (line >= 0 && i > line)) && holds(r));
};
// The later of two answers about a tag, `b` on the later line, `when` each was given: a no there always is.
export const laterTagAnswer = (when) => (a, b) => (a && b.decision !== 'deny' && when(a) > when(b) ? a : b);
// Why a recorded go carries no merge any more, or '': its task was put on hold since, the owner said no since to a ship question it
// rests on, or it rests on the early ship yes and is over an hour old (a stop typed after it is seen by no code). `rows`: approvals.jsonl.
export function goVoid(go, rows, now = Date.now()) {
  const at = Date.parse(go.at);
  // A question asked since voids a merge go alone: a tag is no part of it.
  const holds = (r) => (r?.kind === SHIP && !(r.asked && go.kind !== GO) && (go.repoPath ? sameTask(r, { repoPath: go.repoPath, github: go.github, names: [go.worker], branches: [go.branch], prs: [go.pr] }) : r.worker === go.worker || meet(r.names, [go.worker]))) || (go.asks ?? []).includes(r?.id);
  if (noSince(rows, go, at, holds)) return `the go ${go.id} is void: it was put on hold, or the owner was asked about it, after it`;
  if (go.deploys === SHIP && !(now - at < RELAY_MS)) return `the go ${go.id} rests on the owner's early yes and is over an hour old`;
  return '';
}
// #1323: the question a merge that deploys is asked with (worker-brief.md), its choices aside.
export const mergeAsk = (pr, into) => `[อนุมัติ] merge PR #${pr} into ${into} (deploys to live)`;
// Only that question, for this PR and base, answered by the bare choice alone may outlive its hour: any other word in the question, the
// choice or what the owner typed may bound the yes, so it is asked again.
const BARE_YES = /^(?:(?:approve|yes)[\s,]+|(?:อนุมัติ|ใช่|ตกลง)[\s,]*)?(?:squash and merge|merge|squash|เมิร์จ|เมิร์ส)(?:[\s,]*(?:it|please|(?:this )?PR(?:\s*#?\d+)?|#\d+|(?:to|into) (?:production|live|main|master|(?:the )?default branch)|(?:ขึ้น|เข้า)\s*(?:production|live|main|master)|ได้เลย|ได้|เลย|นะ|ครับ|ค่ะ)(?![A-Za-z0-9]))*[.!]*$/i;
function plainYes(yes, { pr, into }) {
  const label = choiceLabel(yes.choice ?? '');
  const ids = label.match(/\d+/g) ?? [];
  const asked = /^(.*?)\s*\[[^\][]*\|[^\][]*\]$/.exec(String(yes.what).trim())?.[1];
  return asked === mergeAsk(pr, into) && BARE_YES.test(label) && (!ids.length || (ids.length === 1 && ids[0] === String(pr))) && yesTexts(yes).includes(choiceLabel(bare(yes.prompt)));
}
// #1323: the owner's yes to a merge past its hour, for the same reviewed change rebased: { go }, the first go recorded on that very
// press, whose head is the change the yes was for, or { why } it does not carry over. `at`: when the owner gave it (ms); `to`: { worker,
// repoPath, github, pr, into } of the new go; `asks`: the questions unanswered or dropped since, { worker, what, at }. The caller compares
// the two heads and reads the transcripts for a stop. A go is on that press by its yesAt: a question's id is only its text's hash.
export function yesCarries(rows, yes, at, to, asks = [], now = Date.now()) {
  if (!(now >= at && now - at < DAY_MS)) return { why: 'it is not from the last 24 hours' };
  if (!plainYes(yes, to)) return { why: `it is no bare yes to "${mergeAsk(to.pr, to.into)}", so other words may bound it` };
  const on = rows.filter((r) => r?.kind === GO && r.worker === to.worker && r.deploys === yes.id && Date.parse(r.yesAt) === at);
  if (!on.length) return { why: 'no go is recorded on it for an earlier head, so nothing shows which change it was for' };
  const other = on.find((g) => !(sameRepo(g, to) && g.pr === to.pr && g.into === to.into));
  if (other) return { why: 'it was for another PR, repo or base' };
  const spent = on.find((g) => rows.some((r) => r?.carried === g.id && r.proof === 'go-merge'));
  if (spent) return { why: `it is used: the merge on its go ${spent.id} was let through` };
  const gone = on.map((g) => goVoid({ ...g, at: yes.promptAt ?? yes.at }, rows, now)).find(Boolean);
  if (gone) return { why: gone };
  const here = (r) => !r.repoPath || sameRepo(r, to);
  const worker = new RegExp(`(?<![\\w-])${escape(to.worker)}(?![\\w-])`, 'i');
  const names = (r) => here(r) && (refsOf(String(r.what ?? '')).prs.includes(String(to.pr)) || (r.worker !== to.worker && worker.test(String(r.what ?? ''))));
  // A no --approve records is by the master; the broker's own denials (an old judge's, a wait that ended) are no word of the owner's.
  if (noSince(rows, yes, at, (r) => r.via !== 'broker' && (r.worker === to.worker || names(r)))) return { why: 'the owner said no since' };
  const asksIt = (r) => names(r) || (r.worker === to.worker && isMerge(askedWords(r.what)));
  const answered = rows.filter((r) => r?.kind === 'question' && r.id !== yes.id && Date.parse(r.promptAt ?? r.at) > at);
  if (answered.some(asksIt) || asks.some((r) => !(Date.parse(r.at) <= at) && asksIt(r))) return { why: 'the owner was asked about the merge again since: that answer counts' };
  return { go: on[0] };
}
// #1201: the base a go's PR has on GitHub now, or a throw. Loaded when asked for: the pane loads this file too, and reads no GitHub.
export async function baseNow(go) {
  const { ghRead } = await import('../../../../scripts/lib/merge-facts.mjs');
  return ghRead(`repos/${go.github}/pulls/${go.pr}`, { deadline: Date.now() + 20_000 })?.base?.ref;
}
export function record(D, rec) {
  appendFileSync(join(D, APPROVALS_FILE), `${JSON.stringify(rec)}\n`, { mode: 0o600 });
}
// The last decision recorded for worker `name` and `id` (any id when it is left out), or undefined (from the file's last 4 MiB: some 10,000 decisions).
// A failed wake's line (kind wake), the master's merge go (kind go, #573) and the push switch's own allow (by switch,
// #625) are no decision. Nor is a line about shipping (kind ship, #1327): a hold, or the owner's order, which only --go reads.
// #756: an allow the broker gives itself (via broker: a switch's, a go's or a grant's) is no decision on a request or question.
// #1516: onscope 0.6.0 and older stored the owner's other choice as an allow: every reader gets it as the no it is.
export const lastDecision = (D, name, id) => {
  const r = entries(join(D, APPROVALS_FILE)).filter((r) => r?.worker === name && r.kind !== WAKE_FAILED && r.kind !== GO && r.kind !== TAG_GO && r.kind !== SHIP && r.by !== 'switch' && r.via !== 'broker' && (id === undefined || r.id === id)).at(-1);
  return r?.kind === 'question' && r.decision === 'allow' && otherChoice(r.what, r.choice) ? { ...r, decision: 'deny' } : r;
};
// #1516: whether `choice` of question `q` is one that does not approve: any but its first (worker-rules.md Approvals). No
// choice, a question that offers none, or a stored row without its question is a plain yes, as before.
export function otherChoice(q, choice) {
  const [yes] = choice === undefined ? [] : choicesOf(String(q ?? ''));
  return yes !== undefined && choiceLabel(choice) !== yes;
}
