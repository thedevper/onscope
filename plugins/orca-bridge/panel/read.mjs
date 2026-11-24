// orca-bridge panel (#617): what the Orca panel shows, read from onscope's documented files (docs/formats.md).
// Reads only. Node's own modules, nothing imported from onscope, so onscope runs as before without this plugin; the
// rules below are copies of the master pane's (mods/lib/requests.ts, mods/lib/threads.ts, mods/lib/decisions.ts).
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// Orca starts a plugin's worker with an allowlisted environment (no CLAUDE_CONFIG_DIR), so the panel reads the default
// config folder only.
export const dataDir = (env = process.env) => join(env.HOME || homedir(), '.claude', 'onscope');

export const STEM = /^[0-9]{1,16}-[0-9]{1,10}$/;
export const NONCE = /^[0-9a-f]{32}$/;
export const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f\u061c\u180e\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g;
export const MAX_SUBJECT = 2000;
const MAX_DECISIONS = 20;
const MAX_DECISION = 300;
const MAX_MESSAGES = 5;
const MAX_MESSAGE = 1000;

export const clean = (s) => String(s ?? '').replace(/\r?\n/g, ' ⏎ ').replace(/\t/g, ' ').replace(HIDDEN, '');
export const cut = (s, n) => {
  const c = [...s];
  return c.length > n ? `${c.slice(0, n - 1).join('')}…` : s;
};
const readText = (f) => {
  try {
    return readFileSync(f, 'utf8');
  } catch {
    return undefined;
  }
};

// The request, or why it cannot be shown as one (the pane's parseRequest).
function parseRequest(stem, text) {
  let r;
  try {
    r = JSON.parse(text);
  } catch {
    return 'ไฟล์คำขอไม่ใช่ JSON';
  }
  if (!r || typeof r !== 'object' || Array.isArray(r)) return 'คำขอไม่ใช่ object';
  const str = (k) => (typeof r[k] === 'string' ? r[k] : undefined);
  if (!NONCE.test(str('nonce') ?? '')) return 'คำขอไม่มี nonce ที่ถูกต้อง';
  if (str('id') !== stem) return 'id ของคำขอไม่ตรงกับชื่อไฟล์';
  for (const k of ['tool', 'cwd', 'session', 'worker', 'created', 'expires']) if (!str(k)) return `คำขอไม่มี ${k}`;
  if (!r.input || typeof r.input !== 'object' || Array.isArray(r.input)) return 'คำขอไม่มี input ของ tool';
  const createdMs = Date.parse(str('created'));
  const expiresMs = Date.parse(str('expires'));
  if (!Number.isFinite(createdMs) || !Number.isFinite(expiresMs)) return 'อ่านเวลาในคำขอไม่ได้';
  return { tool: r.tool, input: r.input, cwd: r.cwd, worker: r.worker, expiresMs, deferred: typeof r.deferred === 'string' };
}

// What a card shows as the request's subject (the pane's subject), cleaned, and what is odd about it.
export function subjectOf(req) {
  const i = req.input;
  const raw = ['command', 'file_path', 'notebook_path', 'url'].map((k) => i[k]).find((v) => typeof v === 'string') ?? JSON.stringify(i);
  HIDDEN.lastIndex = 0;
  const hidden = HIDDEN.test(raw);
  const shown = clean(raw);
  return { subject: cut(shown, MAX_SUBJECT), hidden, long: [...shown].length > MAX_SUBJECT };
}

// Every request in the queue: the open ones, and those that cannot be read. One answered in the pane shows until the
// broker removes it (its next poll), or, deferred, until its rerun: the panel reads no decision file.
function readQueue(D) {
  const queue = join(D, 'queue');
  let names;
  try {
    names = readdirSync(queue, { withFileTypes: true });
  } catch (e) {
    return e.code === 'ENOENT' ? { requests: [] } : { requests: [], error: `อ่าน queue ไม่ได้: ${e.code ?? e.message}` };
  }
  const requests = [];
  for (const e of names.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const { name } = e;
    if (!name.endsWith('.json')) continue;
    const stem = name.slice(0, -5);
    if (!STEM.test(stem)) continue;
    if (!e.isFile()) {
      requests.push({ error: 'คำขอไม่ใช่ไฟล์ธรรมดา' }); // the pane's rule: a link or folder is never read as a request
      continue;
    }
    const text = readText(join(queue, name));
    const req = text === undefined ? 'อ่านไฟล์คำขอไม่ได้' : parseRequest(stem, text);
    requests.push(typeof req === 'string' ? { error: req } : req);
  }
  return { requests };
}

// The parts of a thread file the panel draws (the pane's parseThread, trimmed).
function parseThread(raw) {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const fm = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '';
  const field = (key, comments = true) => {
    const v = new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(fm)?.[1] ?? '';
    const t = (comments ? v.replace(/\s+#.*$/, '') : v).trim();
    return /^(["']).*\1$/.test(t) ? t.slice(1, -1) : t;
  };
  const line = (label) => new RegExp(`^\\*\\*${label}:\\*\\*[ \\t]*(.*)$`, 'm').exec(text)?.[1]?.trim() ?? '';
  const next = (/^## Next[ \t]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text)?.[1] ?? '').split('\n').find((l) => l.startsWith('- '));
  const waiting = field('waiting_on_owner', false);
  return {
    id: field('id'),
    waiting: waiting === '' || waiting === 'null' ? [] : waiting.split(/\s+;;\s+/).filter(Boolean),
    check: line('Check'),
    next: next ? next.slice(2).trim() : '',
  };
}

// A question of waiting_on_owner: a run of leading [..] marks carrying [อนุมัติ] is an approval, one carrying
// [รีวิว] (and no [อนุมัติ]) a review item; the trailing [a | b] are its options.
function question(q) {
  const marks = /^(\s*\[[^\]]*\]\s*)*/.exec(q)?.[0] ?? '';
  const kind = /\[อนุมัติ\]/.test(marks) ? 'approval' : /\[รีวิว\]/.test(marks) ? 'review' : 'question';
  return { kind, text: cut(clean(q), MAX_DECISION * 2) };
}

// A worker's thread, matched by id as the pane matches it (`thread:<name>`, the registry's value with the prefix added
// when missing). It is looked for first as <name>.md in each domain: a few files per poll, not every thread. Only when
// that misses are all threads read, once per poll, to match a thread whose id is not its file name.
// A domains folder that cannot be listed is said, never taken as "no threads".
function threadFinder(D) {
  const root = join(D, 'domains');
  let domains = [];
  let error;
  try {
    domains = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(root, d.name, 'threads'));
  } catch (e) {
    if (e.code !== 'ENOENT') error = `อ่าน thread ไม่ได้: ${e.code ?? e.message}`;
  }
  let byId;
  const find = (thread) => {
    if (typeof thread !== 'string' || !thread) return undefined;
    const id = thread.startsWith('thread:') ? thread : `thread:${thread}`;
    const key = id.slice('thread:'.length);
    if (/^[A-Za-z0-9._-]+$/.test(key)) {
      for (const dir of domains) {
        const raw = readText(join(dir, `${key}.md`));
        const t = raw === undefined ? undefined : parseThread(raw);
        if (t?.id === id) return t;
      }
    }
    if (!byId) {
      byId = new Map();
      for (const dir of domains) {
        let files = [];
        try {
          files = readdirSync(dir).filter((f) => f.endsWith('.md'));
        } catch (e) {
          if (e.code !== 'ENOENT') error = `อ่าน thread ไม่ได้: ${e.code ?? e.message}`;
        }
        for (const f of files) {
          const raw = readText(join(dir, f));
          const t = raw === undefined ? undefined : parseThread(raw);
          if (t?.id) byId.set(t.id, t);
        }
      }
    }
    return byId.get(id);
  };
  return { find, error: () => error };
}

function readWorkers(D) {
  const text = readText(join(D, 'workers.json'));
  if (text === undefined) return existsSync(join(D, 'workers.json')) ? { workers: [], error: 'อ่าน workers.json ไม่ได้' } : { workers: [] };
  try {
    const list = JSON.parse(text)?.workers;
    return Array.isArray(list) ? { workers: list.filter((w) => w && typeof w.name === 'string') } : { workers: [], error: 'workers.json ไม่มีรายการ workers' };
  } catch {
    return { workers: [], error: 'workers.json ไม่ใช่ JSON' };
  }
}

// The owner's open decisions the master keeps in owner-decisions.md (the pane's decisionsOf).
// A file that is there but cannot be read is said (formats.md: a problem line), never drawn as an empty list.
const readOrSay = (f, name) => {
  const text = readText(f);
  return text === undefined && existsSync(f) ? { text: '', error: `อ่าน ${name} ไม่ได้` } : { text: text ?? '' };
};

function readDecisions(D) {
  const { text, error } = readOrSay(join(D, 'owner-decisions.md'), 'owner-decisions.md');
  const lines = text
    .split(/\r?\n/)
    .map((l) => /^\s*[-*] +(.*)$/.exec(clean(l))?.[1].trim() ?? '')
    .filter(Boolean)
    .map((d) => cut(d, MAX_DECISION));
  return { decisions: lines.slice(0, MAX_DECISIONS), more: Math.max(0, lines.length - MAX_DECISIONS), decisionsError: error };
}

// The last worker reports in the master's inbox (inbox/.master.jsonl), newest first. Read only: never marks one read.
// A message line whose id came before is skipped (formats.md).
function readMessages(D) {
  const { text, error } = readOrSay(join(D, 'inbox', '.master.jsonl'), 'inbox ของ master');
  const lines = text.split('\n');
  const read = new Set();
  const seen = new Set();
  const messages = [];
  for (const l of lines) {
    let o;
    try {
      o = JSON.parse(l);
    } catch {
      continue;
    }
    if (typeof o?.read === 'string') read.add(o.read);
    else if (typeof o?.id === 'string' && typeof o.from === 'string' && typeof o.text === 'string' && !seen.has(o.id)) {
      seen.add(o.id);
      messages.push(o);
    }
  }
  const list = messages
    .slice(-MAX_MESSAGES)
    .reverse()
    .map((m) => ({ from: cut(clean(m.from), 80), at: typeof m.at === 'string' ? m.at : '', text: cut(clean(m.text), MAX_MESSAGE), read: read.has(m.id) }));
  return { messages: list, messagesError: error };
}

// The environment `claude agents` runs in: the worker's own, minus the variables no worker may inherit. If the listing
// starts Claude Code's background service, every background worker started after takes the service's environment, so
// it drops what the pane drops (scripts/lib/wake.mjs withoutMaster: ONSCOPE_*, CMUX_*, CLAUDECODE,
// CLAUDE_CODE_ENTRYPOINT, CLAUDE_CODE_SSE_PORT) and what Orca hands its plugin worker (ORCA_*, CLAUDE_CODE_PLUGIN_DIRS).
const DROPPED = /^(ONSCOPE|CMUX|ORCA)_|^(CLAUDECODE|CLAUDE_CODE_ENTRYPOINT|CLAUDE_CODE_SSE_PORT|CLAUDE_CODE_PLUGIN_DIRS)$/;
const agentsEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k]) => !DROPPED.test(k)));

// `claude agents --json`, the live sessions, kept for 30 s as the pane polls it. A failed read is said, never "none".
let agents = { at: 0, list: undefined, error: 'ยังไม่ได้อ่านสถานะ session' };
let reading;
export function liveAgents(now = Date.now(), run = execFile) {
  if (!reading && now - agents.at > 30_000) {
    reading = new Promise((resolve) => {
      run('claude', ['agents', '--json'], { timeout: 15_000, maxBuffer: 4 << 20, env: agentsEnv() }, (err, stdout) => {
        let list;
        try {
          list = err ? undefined : JSON.parse(stdout);
        } catch {}
        agents = Array.isArray(list) ? { at: Date.now(), list } : { at: Date.now(), list: undefined, error: `อ่านสถานะ session ไม่ได้: ${clean(err?.message ?? 'ผลไม่ใช่รายการ JSON').slice(0, 200)}` };
        reading = undefined;
        resolve();
      });
    });
  }
  return agents;
}
export const resetAgents = () => {
  agents = { at: 0, list: undefined, error: 'ยังไม่ได้อ่านสถานะ session' };
  reading = undefined;
};

// One worker's live state: its registry session listed, else a background session under its name. The field is read
// as the pane reads it (scripts/lib/wake.mjs stateOf): status, else state.
function stateOf(w, live) {
  if (!live.list) return undefined;
  const s = live.list.find((a) => a?.sessionId === w.session) ?? live.list.find((a) => a?.kind === 'background' && a?.name === w.name);
  return s ? clean(String(s.status ?? s.state ?? 'listed')).slice(0, 40) : 'not running';
}

// The whole picture. worker.mjs's view keeps only what each request card draws.
export function snapshot(D, live) {
  if (!existsSync(join(D, 'master-settings.json'))) return { ok: false, why: 'ยังไม่ได้ตั้ง onscope master บนเครื่องนี้: บอก Claude ว่า "เปิด master"' };
  live ??= liveAgents();
  const reg = readWorkers(D);
  const threads = threadFinder(D);
  const workers = reg.workers.map((w) => {
    const t = threads.find(w.thread);
    return {
      name: cut(clean(w.name), 80),
      state: stateOf(w, live),
      check: t ? cut(clean(t.check), 300) : '',
      next: t ? cut(clean(t.next), 300) : '',
      questions: t ? t.waiting.map(question) : [],
    };
  });
  const { requests, error } = readQueue(D);
  const workersError = [reg.error, threads.error()].filter(Boolean).join('; ') || undefined;
  return { ok: true, workers, workersError, agentsError: live.list ? undefined : live.error, requests, queueError: error, ...readDecisions(D), ...readMessages(D) };
}
