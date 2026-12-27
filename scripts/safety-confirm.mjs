// The owner's yes for loosening a safety switch, carried by hooks Claude Code already runs:
//   1. note: the PreToolUse Bash hook (secret-scan.mjs) sees the plain `node …/safety.mjs preview …`
//      or `set …` call and records its session: preview arms that session, set leaves a one-shot
//      token naming the session the set call runs in (safety.pending.json).
//   2. propose: preview names the request (scope, line, value, id) on the session that armed it.
//   3. confirmPrompt: the UserPromptSubmit hook (journal.mjs) reads that session's next prompt. It
//      is a yes only when it is a short yes AND Claude's reply just before it showed that exact
//      request (`<line> <value> <scope>` and its id). Any prompt clears the pending request, except one the
//      transcript shows another origin sent (a task notification, a cross-session message): never a yes, never an end.
//   4. takeMark: `set --yes` for auto or off uses its token's session and needs an unused, recent
//      mark from that same session for exactly that request.
//   3b. confirmPressed: note() on the set call reads a yes the owner pressed in AskUserQuestion (below).
// UserPromptSubmit carries what was typed into the session; a tool result, a file or a subagent's
// text never arrives there. Only the owner's own message approves: a yes in a worker session (where
// the master types) never marks; in the master it marks only when the transcript shows it typed by
// a human (owner, 2026-11-15), or delivered by the master pane with its delivery record (paneDelivered). Keys sent into the pane (tmux send-keys, cmux) look typed there and
// are not told apart, nor are other drivers (another orchestrator, the SDK): Orca's terminal input is one, and only its
// fixed mail notice is known, by its whole text (own-texts.mjs isOrcaNotice, #1409): never a yes, never an end.
// Limit: once Claude has replied to that notice (as to a task notification), a typed yes is refused, since the reply just
// before it must show the request; set's refusal then asks for a new preview but does not name what came between.
// Same-user code can still write these files.
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { readJson, readJsonStrict, writeJsonAtomic } from './lib/io.mjs';
import { NT, foldQuotes } from './lib/not-words.mjs';
import { dataDir } from './lib/paths.mjs';
import { clean } from './lib/redact.mjs';
import { withLock } from './lib/lock.mjs';
import { isOrcaNotice } from './lib/own-texts.mjs';
import { shellWords } from './shell-words.mjs';

export const pendingPath = () => join(dataDir(), 'safety.pending.json');
export const marksPath = () => join(dataDir(), 'safety.confirmed.json');
const WINDOW = 15 * 60 * 1000;
// Pending state is disposable: a missing or unparseable file is empty (the next save repairs it), but
// a file that cannot be read (EACCES, EPERM: a sandbox hides the folder) throws, never reads as empty.
const read = (path) => {
  try {
    const v = readJsonStrict(path);
    return v && typeof v === 'object' ? v : {};
  } catch (err) {
    if (err.code === 'EPARSE') return {};
    throw err;
  }
};
// Entries nothing will consume go: an armed preview that never got a request (a non-loosening preview) and a
// set token after 60 s, a proposed request after the confirm window.
const pending = () => {
  const p = read(pendingPath());
  const now = Date.now();
  const sessions = Object.fromEntries(Object.entries(p.sessions && typeof p.sessions === 'object' ? p.sessions : {}).filter(([, e]) => (e?.request ? now - e.at < WINDOW : now - e?.armed < 60_000)));
  const sets = Object.fromEntries(Object.entries(p.sets && typeof p.sets === 'object' ? p.sets : {}).filter(([, t]) => now - t?.at < 60_000));
  // A request an owner's prompt that was no yes ended, kept for the confirm window so set can name that prompt (#404).
  const ended = Object.fromEntries(Object.entries(p.ended && typeof p.ended === 'object' ? p.ended : {}).filter(([, x]) => now - x?.at < WINDOW));
  return { sessions, sets, ended };
};
const write = (path, value) => {
  mkdirSync(dirname(path), { recursive: true });
  writeJsonAtomic(path, value);
};
const save = (p) => ([p.sessions, p.sets, p.ended].some((o) => Object.keys(o).length) ? write(pendingPath(), p) : rmSync(pendingPath(), { force: true }));
// The marks, or the reason they cannot be trusted: a marks file that exists but cannot be read,
// parsed or has no marks array is an error, never "no marks", because the next write would wipe every used mark.
function loadMarks() {
  try {
    const v = readJsonStrict(marksPath());
    if (v === undefined) return { marks: [] };
    if (!Array.isArray(v?.marks)) throw Object.assign(new Error(`${marksPath()} has no "marks" array`), { code: 'ESHAPE' });
    return { marks: v.marks };
  } catch (err) {
    return { error: err };
  }
}
// The requests the safety log names: the log (safety.json, read as safety.mjs reads it, which this file
// cannot import) is the authority for a live switch, so its marks outlive a lost `used` flag. Null when
// the log cannot be read: then no mark is trimmed.
function loggedRequests() {
  try {
    const log = readJsonStrict(join(dataDir(), 'safety.json'))?.log;
    return new Set((Array.isArray(log) ? log : []).map((e) => e?.request));
  } catch {
    return null;
  }
}
const refuse = (error, what) => console.error(`onscope safety: ${error.message}; ${what}. Fix or remove the file; the owner confirms again.`);
export const readMarks = () => loadMarks().marks ?? [];
const same = (a, b) => a?.scope === b.scope && a?.line === b.line && a?.to === b.to;
// The words after preview/set, as one key: the hook sees them in the command, the script in argv.
export const argsKey = (words) => JSON.stringify(words);

export function note(input) {
  const sid = input?.session_id;
  const command = input?.tool_input?.command;
  if (!sid || typeof command !== 'string') return;
  const cmds = shellWords(command);
  const w = cmds[0]?.w.map((x) => x.t) ?? [];
  if (cmds.length !== 1 || w[0] !== 'node' || basename(w[1] ?? '') !== 'safety.mjs' || !/^(preview|set)$/.test(w[2] ?? '')) return;
  try {
    withLock(pendingPath(), () => {
      const p = pending();
      if (w[2] === 'preview') p.sessions[sid] = { armed: Date.now(), args: argsKey(w.slice(3)) };
      else p.sets[argsKey(w.slice(3))] = { session: sid, at: Date.now() };
      save(p);
    });
  } catch {} // unreadable or locked from here: the hook records nothing, and preview says why
  if (w[2] === 'set') {
    try {
      confirmPressed(sid, input.transcript_path);
    } catch {} // as above: no mark, so set refuses and says why
  }
}

// True when a session armed this preview (same words) in the last minute, so that session's next
// prompt can confirm it.
export function propose(request, args) {
  return withLock(pendingPath(), () => {
    const p = pending();
    const [sid] = Object.entries(p.sessions).filter(([, e]) => e.args === args && Date.now() - e.armed < 60_000).sort(([, a], [, b]) => b.armed - a.armed)[0] ?? [];
    if (!sid) return false;
    p.sessions[sid] = { ...p.sessions[sid], request, at: Date.now() };
    delete p.ended[sid];
    save(p);
    return true;
  });
}

const YES = new Set(['yes', 'y', 'yep', 'yeah', 'ok', 'okay', 'sure', 'confirm', 'confirmed', 'apply', 'apply it', 'do it', 'go ahead', 'yes please', 'ใช่', 'ยืนยัน', 'ตกลง', 'โอเค', 'ได้', 'ได้เลย', 'เอา', 'เอาเลย']);
// A short answer as isYes compares it: every apostrophe as ' (#1310), lowercased, Thai polite endings and trailing punctuation taken off.
export const plainAnswer = (prompt) => foldQuotes(prompt).toLowerCase().replace(/(ครับ|ค่ะ|คะ|จ้า|นะ)+/g, '').replace(/[\s.!,]+$/u, '').trim();
export const isYes = (prompt) => YES.has(plainAnswer(prompt));
// A plain no: set's refusal then does not tell Claude to ask again (#404).
const NO = new Set(['no', 'n', 'nope', 'not now', 'cancel', 'stop', 'ไม่', 'ไม่เอา', 'ไม่ใช่', 'ยกเลิก', 'อย่า']);
const NOT = new RegExp(`^(?:${NT})$`);
export const isNo = (prompt) => NO.has(plainAnswer(prompt)) || NOT.test(plainAnswer(prompt));
// Whether the owner's whole message (not its cut quote) holds this request's confirm line, `confirm <line> <to> <scope>`,
// quoted or not (#890 4): set's refusal then says a typed-back line is no yes.
export const confirmText = ({ line, to, scope }) => `confirm ${line} ${to} ${scope}`; // safety.mjs preview prints it, then the request id
const flat = (t) => t.toLowerCase().replace(/[`'"]/g, '').replace(/\s+/g, ' ');
export const typedBack = (prompt, request) => flat(plainAnswer(prompt)).includes(flat(plainAnswer(confirmText(request))));
// The owner's message as set's refusal quotes it: credentials and private text taken out, cut to 60 characters
// (not UTF-16 units) with … when cut, and a placeholder when nothing is left to show.
const SAID = 60;
const quoted = (prompt) => {
  const chars = Array.from(clean(String(prompt ?? '')).replace(/\s+/g, ' ').trim());
  if (!chars.length) return '(a message that held only a credential or private text, not shown)';
  return chars.length > SAID ? `${chars.slice(0, SAID).join('')}…` : chars.join('');
};

// Claude's last reply in a transcript (JSONL): the text of the assistant entries in the last turn
// that has any, a turn starting at each prompt typed into the session (not a tool result, nor a compaction's summary:
// one may land in the middle of a reply, #1201).
export function lastReply(path) {
  let turn = [];
  let last = [];
  for (const e of entries(path)) {
    const content = e?.message?.content;
    if (e?.type === 'user' && e.isCompactSummary !== true && (typeof content === 'string' || (Array.isArray(content) && !isResult(e)))) turn = [];
    else if (e?.type === 'assistant' && Array.isArray(content)) {
      turn.push(...content.filter((b) => b?.type === 'text').map((b) => String(b.text)));
      if (turn.length) last = turn;
    }
  }
  return last.join('\n');
}

// A worker session: a prompt there is the master's, never the owner's own message, so a yes there never
// marks. Known by the env the worker settings set (ONSCOPE_CLAIM), by the session marker a worker's claim
// writes (D/sessions/<id>, kept as a tombstone after --end, so it covers the id before a /clear too), and
// by the worker registry (workers.json, an entry's session; an entry of kind "adopted" is the owner's own
// session and is read by master() instead). A marker or registry that cannot be read, or a registry that is
// not {workers: [objects]}, counts as listed. The files and variables are a contract (docs/formats.md, "The
// master's data the core reads"): the core imports nothing of the master and honours them without it.
export function worker(sid) {
  if (process.env.ONSCOPE_CLAIM) return true;
  try {
    // The marker name rule of the contract in docs/formats.md ("The master's data the core reads").
    if (/^[A-Za-z0-9-]{1,100}$/.test(sid ?? '') && lstatSync(join(dataDir(), 'sessions', sid), { throwIfNoEntry: false })) return true;
  } catch {
    return true;
  }
  return listed((w) => w.session === sid && w.kind !== 'adopted');
}
// The onscope master (ONSCOPE_MASTER, or an entry's master in workers.json), or an open session of the
// owner's that the master adopted as a worker (an entry of kind "adopted": no claim, no marker). The owner
// types there, and so do peers, the master and tools, so a yes there counts only with the transcript's proof
// that the owner gave it (owner, 2026-11-15: the owner's own answer in the master counts; the pane sends the
// owner to an adopted session to answer its approvals).
export function master(sid) {
  return Boolean(process.env.ONSCOPE_MASTER) || desktopRecord(sid) || sessionRecord(sid) || listed((w) => w.master === sid || (w.kind === 'adopted' && w.session === sid));
}
// A desktop master (#591) has no ONSCOPE_MASTER: D/master-session.json records its id. Read by its contract in
// docs/formats.md, as lib/master.mjs's desktopCwd reads it: the core never imports the master (core-imports.test.mjs).
function desktopRecord(sid) {
  try {
    const r = readJson(join(dataDir(), 'master-session.json'));
    return r?.desktop === true && typeof sid === 'string' && sid !== '' && r.sessionId === sid && typeof r.cwd === 'string';
  } catch {
    return false;
  }
}
// A session that hands work to workers by its own record (worker.mjs --session-master, docs/formats.md masters/): its
// workers and other sessions send it prompts too. The file's presence is enough, whatever it holds: a record that cannot
// be read asks for the proof as well.
const sessionRecord = (sid) => /^[A-Za-z0-9-]{8,64}$/.test(sid ?? '') && existsSync(join(dataDir(), 'masters', `${sid}.json`));
function listed(match) {
  try {
    const file = join(dataDir(), 'workers.json');
    if (!existsSync(file)) return false;
    const workers = readJson(file)?.workers;
    return !Array.isArray(workers) || workers.some((w) => !w || typeof w !== 'object' || match(w));
  } catch {
    return true;
  }
}

// The transcript's entries (JSONL, its last 4 MiB), read again every 100 ms until `found` returns one or `ms`
// pass: the hooks run async, so the entry they judge may land just after they start.
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
export function entries(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8').slice(-4 * 1024 * 1024);
  } catch {
    return [];
  }
  return text.split('\n').flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });
}
function poll(path, found, ms) {
  const until = Date.now() + ms;
  for (;;) {
    const hit = found(entries(path));
    if (hit || Date.now() > until) return hit;
    pause(100);
  }
}
export const textOf = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.filter((b) => b?.type === 'text').map((b) => b.text).join('\n') : '');
export const isResult = (e, id) => Array.isArray(e?.message?.content) && e.message.content.some((b) => b?.type === 'tool_result' && (id === undefined || id(b.tool_use_id)));
// A text that holds a request: the `<line> <value> <scope>` of its confirm line and its id.
const holds = (text, r) => text.includes(`${r.line} ${r.to} ${r.scope}`) && text.includes(r.request);
// How Claude Code (2.1.325) writes a prompt: one the owner typed (also while Claude was busy) is origin
// {kind: "human"} with promptSource "typed" or "queued"; a cross-session (peer) message, a task
// notification, an accepted suggestion (Claude's own text) or a meta prompt carries another origin or source,
// or isMeta.
const OWN = new Set(['typed', 'queued']);
export const typedByOwner = (e) => e.isMeta !== true && e.origin?.kind === 'human' && OWN.has(e.promptSource);
// Sent by another origin (a task notification, a cross-session message, a plugin), never typed by the owner.
const byOther = (e) => e?.origin != null && e.origin.kind !== 'human';
const fromElsewhere = (e) => e.isMeta === true || byOther(e) || (e.promptSource != null && !OWN.has(e.promptSource));
// A prompt as the transcript has it, with its text: its own prompt entry (not a tool result) or, when it arrived
// while a tool ran (the owner's AskUserQuestion press), the queued_command attachment it was absorbed as, which
// carries the origin (the master's transcript, 2026-11-17). Undefined for any other entry.
const asPrompt = (x) => {
  if (x?.type === 'user' && !isResult(x)) return { e: x, text: textOf(x.message?.content).trim() };
  if (x?.type === 'attachment' && x.attachment?.type === 'queued_command') return { e: x.attachment, text: String(x.attachment.prompt ?? '').trim() };
};
// The transcript entry of the prompt just submitted: the first prompt (not a tool result) after Claude's reply
// that showed the request whose text is this prompt. An older prompt with the same text (before that reply) is
// never taken for it, and prompts with other text around it (a notification absorbed first, a meta line, hook
// context) do not hide it.
const promptEntry = (path, prompt, r) =>
  poll(path, (all) => {
    const shown = all.findLastIndex((x) => x?.type === 'assistant' && holds(textOf(x.message?.content), r));
    const text = String(prompt ?? '').trim();
    return shown < 0 ? undefined : all.slice(shown + 1).map(asPrompt).find((p) => p?.text === text)?.e;
  }, 2000);
const asks = (x, r) => Array.isArray(x.message?.content) && x.message.content.some((b) => b?.type === 'tool_use' && b.name === 'AskUserQuestion' && (Array.isArray(b.input?.questions) ? b.input.questions : []).some((q) => holds(String(q?.question ?? ''), r)));
const resultText = (x) => x.message.content.filter((b) => b?.type === 'tool_result').map((b) => textOf(b.content)).join('\n');
// The newest entry of a prompt with this text after Claude last showed the request, or undefined when none shows
// up within 2 s. An older prompt with the same text is never taken for it: the async hook can read before this
// prompt's own entry is written (master review, PR #274). Shown: in Claude's reply or its AskUserQuestion; before
// either, in the preview's own output, the first tool result that holds the request. Without that, a message
// absorbed between the preview and the question was not found, so it ended the request and the owner's press
// confirmed nothing (#705). Never a later result: the question's own answer repeats the confirm line, and would
// hide a message that came while the question was open.
const sentAs = (path, prompt, r) => {
  if (!path) return undefined;
  const text = String(prompt ?? '').trim();
  return poll(path, (all) => {
    let shown = all.findLastIndex((x) => x?.type === 'assistant' && (holds(textOf(x.message?.content), r) || asks(x, r)));
    if (shown < 0) shown = all.findIndex((x) => isResult(x) && holds(resultText(x), r));
    return shown < 0 ? undefined : all.slice(shown + 1).map(asPrompt).findLast((p) => p?.text === text)?.e;
  }, 2000);
};

// The owner's answer the master pane delivered into a session ($.prompt.submit asUser, by that session's onscope
// once it took the pane's handover record; no sender is checked: the trust is same-user access to the onscope
// data folder, which can write that record and this file alike): the transcript shows the onscope plugin's origin, not a human's. It
// counts only with the pane's delivery record (docs/formats.md, "Pane delivery record"): the same session, the
// same text, written at most 2 minutes before the prompt. A plugin prompt with no such record never counts.
const deliveriesPath = () => join(dataDir(), 'pane-deliveries.jsonl');
const PANE_WINDOW = 2 * 60 * 1000;
// Claude Code writes it as origin {kind: 'plugin', name: <plugin name>, asUser: true}, promptSource 'system'
// (a probe plugin's real transcript, 2026-11-16).
const byPane = (e) => e.origin?.kind === 'plugin' && e.origin.name === 'onscope' && e.origin.asUser === true;
function paneDelivered(sid, prompt, e) {
  const t = Date.parse(e.timestamp);
  if (!byPane(e) || !Number.isFinite(t)) return false;
  const text = String(prompt ?? '').trim();
  return entries(deliveriesPath()).some((d) => {
    const at = Date.parse(d?.at);
    return d?.by === 'pane' && d.session === sid && String(d.text ?? '').trim() === text && at <= t + 1000 && t - at < PANE_WINDOW;
  });
}

export function confirmPrompt(input) {
  const sid = input?.session_id;
  if (isOrcaNotice(input?.prompt)) return; // nobody's message (#1409)
  const entry = withLock(pendingPath(), () => pending().sessions[sid]);
  if (!entry?.request) return;
  // Any prompt clears the session's pending request, but only after the mark is written: set waits while
  // the request is pending, so clearing first would let it give up in the window before the mark lands.
  // A prompt the transcript shows another origin sent (a task notification, a cross-session message) is never
  // the owner's yes and does not end it either: one landing between the owner's press and the set call voided
  // the press (2026-11-17). The owner's own prompts (typed, a suggestion accepted, a pane delivery) and a prompt
  // with no such entry end it.
  let keep = false;
  try {
    record(entry, sid, input);
    const e = sentAs(input.transcript_path, input.prompt, entry.request);
    keep = byOther(e) && !paneDelivered(sid, input.prompt, e);
  } finally {
    // Only the request this prompt answered: a newer preview made while the hook polled stays pending. A prompt
    // that is not a yes is kept as what ended it, so set's refusal names it (#404: the owner pressed yes, then typed
    // another message mid-turn, and set said only "not confirmed"); a yes turned down keeps the plain reason.
    // record() marks only a yes, so isYes alone tells the two apart. Kept redacted: it is the owner's text.
    if (!keep) withLock(pendingPath(), () => {
      const p = pending();
      if (p.sessions[sid]?.request?.request !== entry.request.request) return;
      delete p.sessions[sid];
      if (!isYes(input.prompt)) p.ended[sid] = { ...entry.request, at: Date.now(), said: quoted(input.prompt), no: isNo(input.prompt), typed: typedBack(input.prompt, entry.request) };
      save(p);
    });
  }
}

function record(entry, sid, input) {
  const r = entry.request;
  const reply = lastReply(input.transcript_path);
  if (!(Date.now() - entry.at < WINDOW) || !isYes(input.prompt) || !holds(reply, r)) return;
  if (worker(sid)) return;
  // The prompt as the transcript has it: in the master it must show the owner's typing; elsewhere a prompt it
  // shows came from elsewhere is refused (a transcript without these fields, an older Claude Code, still counts).
  const e = promptEntry(input.transcript_path, input.prompt, r);
  const pane = e && paneDelivered(sid, input.prompt, e);
  if (master(sid) ? !e || !(typedByOwner(e) || pane) : e && fromElsewhere(e) && !pane) return;
  writeMark(r, sid);
}

// A pressed AskUserQuestion answer, read when Claude runs the set call (note(), PreToolUse, before set runs, so no hook
// entry of its own; budget B4): a yes when a question holds the request
// (`<line> <value> <scope>` and its id), the answer chosen for it is a yes, and the transcript shows the owner
// pressed it (permissionDecision source "user_temporary"; an answer a hook or the tool input filled in is
// not), in any session but a worker's. A yes clears the session's pending request, as a prompt does.
const RECOMMENDED = /\s*\((recommended|แนะนำ)\)\s*$/i;
export function confirmPressed(sid, path) {
  const entry = withLock(pendingPath(), () => pending().sessions[sid]);
  if (!entry?.request || !path || !(Date.now() - entry.at < WINDOW) || worker(sid)) return;
  const r = entry.request;
  const all = entries(path);
  // Claude's own questions (no answers filled into the input), by id, then their results.
  const asked = new Set(all.flatMap((e) => (e?.type === 'assistant' && Array.isArray(e.message?.content) ? e.message.content : []).filter((b) => b?.type === 'tool_use' && b.name === 'AskUserQuestion' && b.input && !('answers' in b.input)).map((b) => b.id)));
  // Only the newest answer about this request counts: a later No undoes an earlier Yes.
  const about = (e) => {
    if (e?.type !== 'user' || !isResult(e, (id) => asked.has(id))) return [];
    const { questions, answers } = e.toolUseResult ?? {};
    return (Array.isArray(questions) ? questions : []).map((q) => String(q?.question ?? '')).filter((t) => holds(t, r)).map((t) => ({ e, answer: String(answers?.[t] ?? '') }));
  };
  const last = all.flatMap(about).at(-1);
  if (!last) return;
  const { decision, source } = last.e.permissionDecision ?? {};
  if (decision !== 'accept' || source !== 'user_temporary' || !isYes(last.answer.replace(RECOMMENDED, ''))) return;
  writeMark(r, sid);
  withLock(pendingPath(), () => {
    const p = pending();
    if (p.sessions[sid]?.request?.request === r.request) delete p.sessions[sid];
    save(p);
  });
}

function writeMark(r, sid) {
  // A mark is the lasting proof of a switch (safety.mjs confirmed), so it is never trimmed while it is used
  // or a safety.json log entry carries its request; an unused, unlogged mark past the window can no
  // longer be taken and goes. The read-modify-write runs under a lock so no update is lost.
  withLock(marksPath(), () => {
    const { marks, error } = loadMarks();
    if (error) return refuse(error, 'no yes was recorded');
    if (marks.some((m) => m?.request === r.request)) return; // a double yes makes no second mark
    const logged = loggedRequests();
    const live = marks.filter((m) => !logged || m.used || logged.has(m.request) || Date.now() - Date.parse(m.at) < WINDOW);
    write(marksPath(), { marks: [...live, { ...r, session: sid, at: new Date().toISOString() }] });
  });
}

// The unused mark for this request from the session the set call runs in (its one-shot token),
// marked used; waits up to 3 s while that session's matching request is still pending (the
// UserPromptSubmit hook runs async). Undefined when there is no token or no yes from that session.
// `why.ended` gets the prompt that ended this request (pending().ended), for set's refusal.
const UNUSABLE = Symbol('unusable marks file');
export function takeMark(request, args, why = {}) {
  const token = withLock(pendingPath(), () => {
    const p = pending();
    const t = p.sets[args];
    if (t) {
      delete p.sets[args];
      save(p);
    }
    return t;
  });
  if (!token) return undefined;
  if (!(Date.now() - token.at < 60_000)) return undefined;
  const until = Date.now() + 3000;
  for (;;) {
    const taken = withLock(marksPath(), () => {
      const { marks, error } = loadMarks();
      if (error) return refuse(error, 'no mark was taken') ?? UNUSABLE;
      const k = marks.findIndex((m) => same(m, request) && m.session === token.session && !m.used && Date.now() - Date.parse(m.at) < WINDOW);
      if (k < 0) return undefined;
      marks[k] = { ...marks[k], used: true };
      write(marksPath(), { marks });
      return marks[k];
    });
    if (taken === UNUSABLE) return undefined; // said once, never retried
    if (taken) return taken;
    let waiting = false;
    let p;
    try {
      p = pending();
      waiting = same(p.sessions[token.session]?.request, request);
    } catch {} // unreadable now: nothing more to wait for
    if (Date.now() > until || !waiting) {
      // propose() drops it when a newer request of that session waits, so a later preview's refusal never names it.
      if (same(p?.ended[token.session], request)) why.ended = p.ended[token.session];
      return undefined;
    }
    pause(100);
  }
}

// The owner's approve-once of one secret-scan deny in a bypassPermissions worker (#355): nothing there can ask,
// and a yes the owner gives in the worker's pane or chat arrives as text the worker's own could forge. The proof is
// the master's record instead (docs/formats.md, "Approvals from the master chat"): the last approvals.jsonl line
// for this worker (its workers.json entry's name) whose question names `(scan <id>)` is an allow by the owner under
// an hour old, of the question the deny words, with อนุมัติ chosen. Each record lets one command through: it is written to
// D/secret-scan.approved.jsonl when used, so the same record never lets a second one pass. A worker's own text,
// a master's deny, an older record or one for another worker never counts. Not a boundary: same-user code can
// write these files, as it can the marks.
const APPROVED_MS = 60 * 60 * 1000;
export const scanApprovalsPath = () => join(dataDir(), 'secret-scan.approved.jsonl');
// The worker name of this session (its one workers.json entry), the one the master records approvals for.
export const approvableWorker = (sid) => {
  if (!sid) return undefined;
  try {
    const workers = readJson(join(dataDir(), 'workers.json'))?.workers;
    const w = Array.isArray(workers) ? workers.filter((x) => x && typeof x === 'object' && x.session === sid && typeof x.name === 'string') : [];
    return w.length === 1 ? w[0].name : undefined;
  } catch {
    return undefined;
  }
};
// The first choice of the question's last `[a | b]`, without its (แนะนำ) mark, as worker.mjs --approve saves a
// choice (choicesOf and choiceLabel in skills/master/scripts/lib/approve.mjs, which the core does not import).
const firstChoice = (q) => /\[([^\]]*\|[^\]]*)\][^[]*$/.exec(String(q ?? ''))?.[1].split('|')[0].replace(/\((?:แนะนำ|recommended)\)/gi, '').trim();
export function scanApproved(id, name, sid, now = Date.now()) {
  if (!name || !/^[0-9a-f]{8}$/.test(id)) return undefined;
  // Only the question the deny tells the worker to ask, ending in the scan id and its own choices, with อนุมัติ chosen
  // (review: a scan id inside another question, or [ไม่อนุมัติ | อนุมัติ] answered with a plain yes, approved it).
  const asked = new RegExp(`^\\[อนุมัติ\\][^[\\]]*\\(scan ${id}\\) \\[อนุมัติ(?: \\(แนะนำ\\))? \\| ไม่อนุมัติ\\]$`);
  const r = entries(join(dataDir(), 'approvals.jsonl')).filter((x) => x?.worker === name && x.kind === 'question' && String(x.what ?? '').includes(`(scan ${id})`)).at(-1);
  const choice = r?.choice ?? firstChoice(r?.what);
  if (r?.decision !== 'allow' || r.by !== 'owner' || !(now - Date.parse(r.at) < APPROVED_MS) || !asked.test(String(r.what).trim()) || choice !== firstChoice(r.what)) return undefined;
  return withLock(scanApprovalsPath(), () => {
    if (entries(scanApprovalsPath()).some((u) => u?.worker === name && u.id === r.id && u.record === r.at)) return undefined;
    mkdirSync(dirname(scanApprovalsPath()), { recursive: true });
    appendFileSync(scanApprovalsPath(), `${JSON.stringify({ at: new Date(now).toISOString(), worker: name, session: sid, scan: id, id: r.id, record: r.at })}\n`, { mode: 0o600 });
    return r;
  });
}

// Whether a log entry's request carries the owner's yes. Only a mark that was taken counts, and only for
// the log entry it was taken for: the first entry of the log that carries its request, whose `at` is the
// mark's `usedAt` (written by bindMark just before the entry is saved). A copy of an entry, a backdated or
// hand-appended entry, an unused mark or a mark never bound proves nothing.
export const marked = (entry, log = [], marks = readMarks()) => {
  if (log.find((e) => e?.request === entry.request) !== entry) return false;
  return marks.some((m) => m?.used === true && m.request === entry.request && same(m, entry) && typeof m.usedAt === 'string' && m.usedAt === entry.at);
};

// Under the marks lock: bind a taken mark to the log entry time that `set` is about to save (`usedAt`), or,
// with at undefined, release it (used and usedAt removed) because the set failed, so the yes is not lost.
export function bindMark(mark, at) {
  withLock(marksPath(), () => {
    const { marks, error } = loadMarks();
    if (error) throw error;
    const k = marks.findIndex((m) => m.request === mark.request && m.used === true);
    if (k < 0) return;
    const { used, usedAt, ...rest } = marks[k];
    marks[k] = at === undefined ? rest : { ...rest, used: true, usedAt: at };
    write(marksPath(), { marks });
  });
}
