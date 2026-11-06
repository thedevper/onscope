// The owner's yes for loosening a safety switch, carried by hooks Claude Code already runs:
//   1. note: the PreToolUse Bash hook (secret-scan.mjs) sees the plain `node …/safety.mjs preview …`
//      or `set …` call and records its session: preview arms that session, set leaves a one-shot
//      token naming the session the set call runs in (safety.pending.json).
//   2. propose: preview names the request (scope, line, value, id) on the session that armed it.
//   3. confirmPrompt: the UserPromptSubmit hook (journal.mjs) reads that session's next prompt. It
//      is a yes only when it is a short yes AND Claude's reply just before it showed that exact
//      request (`<line> <value> <scope>` and its id). Any prompt clears the pending request.
//   4. takeMark: `set --yes` for auto or off uses its token's session and needs an unused, recent
//      mark from that same session for exactly that request.
// UserPromptSubmit carries what was typed into the session; a tool result, a file or a subagent's
// text never arrives there. Only the owner's own message approves, so a yes in a master or worker
// session of onscope's own master (where the master may type) never marks. Other prompt drivers
// (tmux send-keys, another orchestrator, the SDK) are not told apart. Same-user code can still
// write these files.
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { readJson, readJsonStrict, writeJsonAtomic } from './lib/io.mjs';
import { dataDir } from './lib/paths.mjs';
import { withLock } from './lib/lock.mjs';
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
  return { sessions, sets };
};
const write = (path, value) => {
  mkdirSync(dirname(path), { recursive: true });
  writeJsonAtomic(path, value);
};
const save = (p) => (Object.keys(p.sessions).length || Object.keys(p.sets).length ? write(pendingPath(), p) : rmSync(pendingPath(), { force: true }));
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
}

// True when a session armed this preview (same words) in the last minute, so that session's next
// prompt can confirm it.
export function propose(request, args) {
  return withLock(pendingPath(), () => {
    const p = pending();
    const [sid] = Object.entries(p.sessions).filter(([, e]) => e.args === args && Date.now() - e.armed < 60_000).sort(([, a], [, b]) => b.armed - a.armed)[0] ?? [];
    if (!sid) return false;
    p.sessions[sid] = { ...p.sessions[sid], request, at: Date.now() };
    save(p);
    return true;
  });
}

const YES = new Set(['yes', 'y', 'yep', 'yeah', 'ok', 'okay', 'sure', 'confirm', 'confirmed', 'apply', 'apply it', 'do it', 'go ahead', 'yes please', 'ใช่', 'ยืนยัน', 'ตกลง', 'โอเค', 'ได้', 'ได้เลย', 'เอา', 'เอาเลย']);
export const isYes = (prompt) => YES.has(String(prompt ?? '').toLowerCase().replace(/(ครับ|ค่ะ|คะ|จ้า|นะ)+/g, '').replace(/[\s.!,]+$/u, '').trim());

// Claude's last reply in a transcript (JSONL): the text of the assistant entries in the last turn
// that has any, a turn starting at each prompt typed into the session (not a tool result).
export function lastReply(path) {
  let text = '';
  try {
    text = readFileSync(path, 'utf8').slice(-4 * 1024 * 1024);
  } catch {
    return '';
  }
  let turn = [];
  let last = [];
  for (const line of text.split('\n')) {
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    const content = e?.message?.content;
    if (e?.type === 'user' && (typeof content === 'string' || (Array.isArray(content) && !content.some((b) => b?.type === 'tool_result')))) turn = [];
    else if (e?.type === 'assistant' && Array.isArray(content)) {
      turn.push(...content.filter((b) => b?.type === 'text').map((b) => String(b.text)));
      if (turn.length) last = turn;
    }
  }
  return last.join('\n');
}

// A master or worker session: a prompt there may be typed by the master, never the owner's own
// message. Known by the env the master and worker settings set (ONSCOPE_MASTER, ONSCOPE_CLAIM),
// by the session marker a worker's claim writes (D/sessions/<id>, kept as a tombstone after
// --end, so it covers the id before a /clear too), and by the worker registry (workers.json, an
// entry's session or master). A marker or registry that cannot be read, or a registry that is not
// {workers: [objects]}, counts as listed. The files and variables are a contract (docs/formats.md, "The
// master's data the core reads"): the core imports nothing of the master and honours them without it.
export function orchestrated(sid) {
  if (process.env.ONSCOPE_MASTER || process.env.ONSCOPE_CLAIM) return true;
  try {
    // The marker name rule of the contract in docs/formats.md ("The master's data the core reads").
    if (/^[A-Za-z0-9-]{1,100}$/.test(sid ?? '') && lstatSync(join(dataDir(), 'sessions', sid), { throwIfNoEntry: false })) return true;
    const file = join(dataDir(), 'workers.json');
    if (!existsSync(file)) return false;
    const workers = readJson(file)?.workers;
    return !Array.isArray(workers) || workers.some((w) => !w || typeof w !== 'object' || w.session === sid || w.master === sid);
  } catch {
    return true;
  }
}

export function confirmPrompt(input) {
  const sid = input?.session_id;
  const entry = withLock(pendingPath(), () => pending().sessions[sid]);
  if (!entry?.request) return;
  // Any prompt clears the session's pending request, but only after the mark is written: set waits while
  // the request is pending, so clearing first would let it give up in the window before the mark lands.
  try {
    record(entry, sid, input);
  } finally {
    withLock(pendingPath(), () => {
      const p = pending();
      delete p.sessions[sid];
      save(p);
    });
  }
}

function record(entry, sid, input) {
  const r = entry.request;
  const reply = lastReply(input.transcript_path);
  if (!(Date.now() - entry.at < WINDOW) || !isYes(input.prompt) || !reply.includes(`${r.line} ${r.to} ${r.scope}`) || !reply.includes(r.request)) return;
  if (orchestrated(sid)) return;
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
const UNUSABLE = Symbol('unusable marks file');
export function takeMark(request, args) {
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
    try {
      waiting = same(pending().sessions[token.session]?.request, request);
    } catch {} // unreadable now: nothing more to wait for
    if (Date.now() > until || !waiting) return undefined;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  }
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
