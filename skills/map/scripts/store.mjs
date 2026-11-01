// The domain map on disk (docs/formats.md): paths, frontmatter, journal files, facts, inbox, locks.
// Shared by map.mjs, the journal hook and the session-start hook. Stdlib only.
import { randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { clean, hasCredential } from '../../../scripts/lib/redact.mjs';
import { atOrAboveHome, dataDir, home, real } from '../../../scripts/lib/paths.mjs';

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function stamp(d = new Date()) {
  return { date: ymd(d), time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}

export function addDays(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  return ymd(new Date(y, m - 1, d + n));
}

export const domainsDir = () => join(dataDir(), 'domains');
export const domainDir = (d) => join(domainsDir(), d);

// Domain, thread and node-name slugs: no path parts, no leading dot or underscore.
export function checkName(name, what = 'name') {
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(name || '')) throw new Error(`bad ${what}: ${JSON.stringify(name)} (letters, digits, . _ - only)`);
  return name;
}

export const sessionSlug = (s) => String(s || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'nosession';

// A journal file of this session: `<date>-<slug>.md` exactly, so session `a` never matches `<date>-b-a.md`.
// The slug holds only [A-Za-z0-9_-], so it needs no escaping.
export const isJournalOf = (name, slug) => new RegExp(`^\\d{4}-\\d{2}-\\d{2}-${slug}\\.md$`).test(name);

// Text that may be stored: private spans and credential lines removed, then one line.
export function oneLine(raw, max = Infinity) {
  const text = clean(String(raw ?? '')).split('\n').map((l) => l.trim()).filter(Boolean).join(' ⏎ ');
  return hasCredential(text) ? '' : [...text].slice(0, max).join('');
}

export function listDomains() {
  if (!existsSync(domainsDir())) return [];
  return readdirSync(domainsDir(), { withFileTypes: true }).filter((e) => e.isDirectory() && /^[a-z0-9]/i.test(e.name)).map((e) => e.name).sort();
}

// Minimal YAML frontmatter: `key: value`, `key: [a, b]`, and `key:` followed by `  - item` lines.
export function frontmatter(text) {
  const fm = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '';
  const out = {};
  let list = null;
  for (const line of fm.split('\n')) {
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && list) list.push(item[1].trim());
    const kv = /^([\w-]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const v = kv[2].trim();
    if (v === '') out[kv[1]] = list = [];
    else {
      list = null;
      out[kv[1]] = /^\[.*\]$/.test(v) ? v.slice(1, -1).split(',').map((s) => s.trim()).filter(Boolean) : v;
    }
  }
  return out;
}

// Set one frontmatter key. A text without a closing `---` is returned unchanged (there is no frontmatter to
// write into); a key held as a block list (`key:` then `  - item` lines) is replaced as a whole.
export function setFrontmatter(text, key, value) {
  const end = text.indexOf('\n---', 4);
  if (end < 0) return text;
  const lines = text.slice(0, end).split('\n');
  const i = lines.findIndex((l) => l.startsWith(`${key}:`));
  const line = `${key}: ${value}`;
  if (i < 0) lines.push(line);
  else {
    let j = i + 1;
    while (j < lines.length && /^\s+- /.test(lines[j])) j++;
    lines.splice(i, j - i, line);
  }
  return lines.join('\n') + text.slice(end);
}

export { atOrAboveHome, real };
export const expand = (p) => real(String(p).replace(/^~(?=\/|$)/, home()));

export function domainFolders(d) {
  const file = join(domainDir(d), 'domain.md');
  if (!existsSync(file)) return [];
  const f = frontmatter(readFileSync(file, 'utf8')).folders;
  // A folder at or above HOME (a hand edit, an older domain) would claim every project below it: ignored.
  return Array.isArray(f) ? f.map(expand).filter((p) => !atOrAboveHome(p)) : [];
}

// Domains whose bound folders hold cwd, the one with the longest (closest) matching folder first.
function bound(cwd) {
  if (!cwd) return [];
  const here = real(cwd);
  return listDomains()
    .map((d) => ({ d, len: Math.max(-1, ...domainFolders(d).filter((f) => here === f || here.startsWith(f + sep)).map((f) => f.length)) }))
    .filter((x) => x.len >= 0)
    .sort((a, b) => b.len - a.len);
}
export const boundDomains = (cwd) => bound(cwd).map((x) => x.d);

export const journalDir = (d) => join(domainDir(d), 'journal');

export const listFiles = (dir) => (existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.md')) : []);
// A `<name>.md.<pid>.<uuid>.moving` file is a journal file claimed by a mover (mergeJournal). When that
// mover is gone (or the name has no pid, the old format) it is a leftover of a crash, listed under its own name so the next merge finishes it.
const MOVING = /^(.+\.md)\.(?:(\d+)\.)?[0-9a-f-]{36}\.moving$/; // the pid is absent in the old format: a gone mover
export function journalFiles(d) {
  const dir = journalDir(d);
  const names = new Set(listFiles(dir));
  if (existsSync(dir)) for (const n of readdirSync(dir)) if (MOVING.test(n) && gone(MOVING.exec(n)[2])) names.add(MOVING.exec(n)[1]);
  return [...names];
}
export function mtime(file) {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

// The session's domain: where its journal already lives, else the domain whose bound folder is closest
// to cwd, else _unsorted.
export function domainForSession(session, cwd) {
  const slug = sessionSlug(session);
  const found = session && listDomains().find((d) => journalFiles(d).some((n) => isJournalOf(n, slug)));
  if (found) return found;
  const [first, second] = bound(cwd);
  return first && first.len !== second?.len ? first.d : '_unsorted'; // two domains on one folder: ambiguous
}

// Atomic text write: temp file beside the target, fsynced, then rename and fsync the folder.
export function writeText(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = join(dirname(file), `.${basename(file)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    const fd = openSync(tmp, 'wx');
    try {
      writeFileSync(fd, text);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, file);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
  try {
    const dir = openSync(dirname(file), 'r');
    fsyncSync(dir);
    closeSync(dir);
  } catch {} // some file systems refuse a directory fsync; the rename is still atomic
}

export const readText = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '');
const readOr = (file, fallback = null) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return fallback;
  }
};

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const gone = (body) => {
  const pid = Number(String(body).split(' ')[0]);
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return false;
  } catch (err) {
    return err.code === 'ESRCH';
  }
};

// Create `path` holding `body` atomically (link of a full temp file), so a reader never sees it empty.
function create(path, body) {
  const tmp = `${path}.${randomUUID()}.new`;
  writeFileSync(tmp, body);
  try {
    linkSync(tmp, path);
    return true;
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    return false;
  } finally {
    rmSync(tmp, { force: true });
  }
}

// Every removal of a lock runs under its guard file, so "read the lock, then remove it" cannot
// remove a lock that another process created in between. A guard is held for microseconds; it is
// broken only when its holder is gone or it is older than 10 s.
function guarded(lock, fn) {
  const guard = `${lock}.guard`;
  const body = `${process.pid} ${randomUUID()}`;
  const until = Date.now() + 10_000;
  while (!create(guard, body)) {
    const held = readOr(guard);
    const at = mtime(guard); // 0 when the guard was just released: not stale, try again
    if (held !== null && at && (gone(held) || Date.now() - at > 10_000)) {
      // One breaker per dead guard: the break token is named after the guard's nonce, so only one
      // process wins it, and a nonce never comes back, so a late breaker finds nothing to remove.
      const token = `${guard}.${held.split(' ')[1] || 'x'}.break`;
      if (create(token, body)) {
        if (readOr(guard) === held) rmSync(guard, { force: true });
        rmSync(token, { force: true });
      }
      continue;
    }
    if (Date.now() > until) throw new Error(`${lock} guard is stuck; try again`);
    pause(2);
  }
  try {
    return fn();
  } finally {
    if (readOr(guard) === body) rmSync(guard, { force: true });
  }
}

const removeIf = (lock, body) => guarded(lock, () => readOr(lock) === body && (rmSync(lock, { force: true }), true));

// Per-file lock: <file>.lock holds "<pid> <nonce>". A lock is stale when its holder process is gone,
// or after 10 minutes (pid reuse, another machine); a stale one is removed under the guard and only
// if it still holds what was judged stale. Release removes the lock only while it holds our nonce.
export function withLock(file, fn) {
  const lock = `${file}.lock`;
  mkdirSync(dirname(file), { recursive: true });
  const body = `${process.pid} ${randomUUID()}`;
  const until = Date.now() + Number(process.env.ONSCOPE_LOCK_WAIT_MS || 5000);
  while (!create(lock, body)) {
    const held = readOr(lock);
    const at = mtime(lock);
    const age = Date.now() - at;
    if (held !== null && at && (age > 600_000 || (gone(held) && (age > 30_000 || /^\d+ /.test(held))))) {
      removeIf(lock, held);
      continue;
    }
    if (Date.now() > until) throw new Error(`${file} is locked by another session; try again`);
    pause(20 + Math.floor(Math.random() * 30));
  }
  try {
    return fn();
  } finally {
    removeIf(lock, body);
  }
}

// Move a journal file into another (append), claiming it by rename first so two movers never
// both copy it. Used by `map bind` and by the journal hook for a stray left by a bind race. A failed
// append puts the file back under its name (when that name is free) and throws; a leftover claim of
// a mover that is gone is finished first.
export function mergeJournal(from, to) {
  const dir = dirname(from);
  const own = `${basename(from)}.`;
  const claim = (src) => {
    const aside = `${from}.${process.pid}.${randomUUID()}.moving`;
    try {
      renameSync(src, aside);
    } catch {
      return false;
    }
    try {
      mkdirSync(dirname(to), { recursive: true });
      appendFileSync(to, readFileSync(aside));
    } catch (err) {
      try {
        linkSync(aside, from);
        rmSync(aside, { force: true });
      } catch {} // the name is taken again: the claim stays, and is finished once this process is gone
      throw err;
    }
    rmSync(aside, { force: true });
    return true;
  };
  let moved = false;
  if (existsSync(dir)) {
    for (const n of readdirSync(dir).sort()) {
      const m = n.startsWith(own) && MOVING.exec(n);
      if (m && gone(m[2]) && claim(join(dir, n))) moved = true;
    }
  }
  return claim(from) || moved;
}

// Fact lines: `- [from → to] text`, an indented `source:` and optional `superseded-by:` below.
export const FACT = /^- \[(\d{4}-\d{2}-\d{2}) → (\d{4}-\d{2}-\d{2})?\s*\] (.*)$/;

// A link the importer no longer sees: its own `stale:` field, never prose.
export const STALE_LINK = /^ {2}- \{to: \S+, type: [\w-]+, source: [^,}]+, stale: \d{4}-\d{2}-\d{2}\}$/;

// A node file as a reader prints it: a stale node and each stale link line say so.
export function markStale(text) {
  const since = frontmatter(text).stale;
  const body = text.split('\n').map((l) => (STALE_LINK.test(l) ? `${l} [stale]` : l)).join('\n');
  return typeof since === 'string' ? `[stale since ${since}: the importer no longer sees this node]\n${body}` : body;
}

export function nodeFile(d, id) {
  const m = /^([a-z0-9][a-z0-9_-]*):(.+)$/i.exec(id || '');
  if (!m) throw new Error(`bad node id: ${JSON.stringify(id)} (type:name)`);
  const name = m[2].toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '');
  return join(domainDir(d), 'nodes', `${m[1].toLowerCase()}-${checkName(name, 'node name')}.md`);
}

// Facts ending between today and today+days, not struck through, across every domain.
export function expiringFacts(days = 7, today = stamp().date, tick = () => {}) {
  const last = addDays(today, days);
  const out = [];
  for (const d of listDomains()) {
    tick();
    const dir = join(domainDir(d), 'nodes');
    for (const n of listFiles(dir)) {
      const text = readText(join(dir, n));
      const id = frontmatter(text).id || n.slice(0, -3);
      for (const line of text.split('\n')) {
        const m = FACT.exec(line);
        if (m && m[2] && !m[3].startsWith('~~') && m[2] >= today && m[2] <= last) out.push({ domain: d, node: id, until: m[2], text: m[3] });
      }
    }
  }
  return out.sort((a, b) => a.until.localeCompare(b.until));
}

// Inbox blocks: `- id: …` then `  key: value` lines (docs/formats.md).
export function readInbox(d) {
  const items = [];
  for (const line of readText(join(domainDir(d), 'inbox.md')).split('\n')) {
    const first = /^- id:\s*(.*)$/.exec(line);
    if (first) items.push({ id: first[1].trim() });
    const kv = /^\s+([\w-]+):\s*(.*)$/.exec(line);
    if (kv && items.length) items.at(-1)[kv[1]] = kv[2].trim();
  }
  return items;
}

// Text outside the item blocks (a heading, a note the owner typed): a line that is neither `- id:` nor an
// indented `key: value` of an item. Kept, in order, above the items on every rewrite.
const strayInbox = (d) => {
  let inItem = false;
  const out = [];
  for (const line of readText(join(domainDir(d), 'inbox.md')).split('\n')) {
    if (/^- id:/.test(line)) inItem = true;
    else if (inItem && /^\s+[\w-]+:/.test(line)) continue;
    else if (line.trim()) out.push(line);
  }
  return out;
};

export function writeInbox(d, items) {
  const stray = strayInbox(d).map((l) => `${l}\n`).join('');
  const text = stray + items.map(({ id, ...rest }) => `- id: ${id}\n` + Object.entries(rest).map(([k, v]) => `  ${k}: ${v}\n`).join('')).join('');
  writeText(join(domainDir(d), 'inbox.md'), text);
}

export const inboxFile = (d) => join(domainDir(d), 'inbox.md');

// The next inbox id of the day, `<date>-<n>`, never reused: n goes past every item in the inbox and past the
// last id handed out (kept in `inbox.seq` as `<date> <n>`), so an answered item's id does not come back when
// the inbox empties. Call it under the inbox lock; each call records the id it hands out.
export function inboxIds(d, inbox, date) {
  const seqFile = join(domainDir(d), 'inbox.seq');
  const [sd, sn] = readText(seqFile).trim().split(' ');
  let n = Math.max(0, sd === date ? Number(sn) || 0 : 0, ...inbox.filter((i) => i.id.startsWith(`${date}-`)).map((i) => Number(i.id.slice(11)) || 0));
  return () => {
    n++;
    writeText(seqFile, `${date} ${n}\n`);
    return `${date}-${n}`;
  };
}

// Sessions that asked an item (`asked_by: [s1, s2]`); a proposal made without a session counts as "nosession".
export const askedBy = (item) => [...new Set(String(item.asked_by ?? '').replace(/^\[|\]$/g, '').split(',').map((x) => x.trim()).filter(Boolean))];

// An item asked in 2 sessions leaves the inbox 24 h after its last ask (`asked_at:`), so the session
// that asked it last can still answer. An item without asked_at counts as old.
export function askExpired(item, now = Date.now()) {
  return askedBy(item).length >= 2 && !(now - Date.parse(item.asked_at || '') <= 24 * 3600_000);
}

// An item is open for a session until 2 distinct sessions have asked it; a session that asked it keeps it.
export function openFor(item, session) {
  const by = askedBy(item);
  return by.length < 2 || by.includes(sessionSlug(session));
}

// Length in budget units: a Latin (ASCII) character is 1, any other is 2. Non-Latin text such as
// Thai costs about twice the tokens per character, and B1 caps startup context in tokens, so a Thai
// resume gets about 1,000 characters. Units are never fewer than characters, so B3 (≤2,000 chars) holds.
export const units = (s) => [...String(s)].reduce((n, c) => n + (c.codePointAt(0) < 0x80 ? 1 : 2), 0);
const graphemes = new Intl.Segmenter('th', { granularity: 'grapheme' });

// A cut to at most n units that never splits a grapheme (a Thai letter keeps its vowel and tone
// marks); '…' costs 2 units, so with n < 2 nothing fits and the result is ''.
export function cut(s, n) {
  s = String(s);
  if (units(s) <= n) return s;
  if (n < 2) return '';
  let out = '';
  for (const { segment } of graphemes.segment(s)) {
    if (units(out) + units(segment) > n - 2) break;
    out += segment;
  }
  return out + '…';
}

// top + body + end within max units, the body cut to fit; '' when the frame alone reaches max.
export function memoryBlock(top, body, end, max) {
  const room = max - units(top) - units(end);
  return room <= 0 ? '' : top + cut(body, room) + end;
}
