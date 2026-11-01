// The domain map on disk (docs/formats.md): paths, frontmatter, journal files, facts, inbox, locks.
// Shared by map.mjs, the journal hook and the session-start hook. Stdlib only.
import { randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { clean } from '../../../scripts/lib/redact.mjs';
import { dataDir } from '../../../scripts/lib/paths.mjs';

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

// Text that may be stored: private spans and credential lines removed, then one line.
export function oneLine(raw, max = Infinity) {
  const text = clean(String(raw ?? '')).split('\n').map((l) => l.trim()).filter(Boolean).join(' ⏎ ');
  return [...text].slice(0, max).join('');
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

export function setFrontmatter(text, key, value) {
  const end = text.indexOf('\n---', 4);
  const head = text.slice(0, end);
  const re = new RegExp(`^${key}:.*$`, 'm');
  const line = `${key}: ${value}`;
  return (re.test(head) ? head.replace(re, line) : `${head}\n${line}`) + text.slice(end);
}

const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};
const expand = (p) => real(String(p).replace(/^~(?=\/|$)/, process.env.HOME || homedir()));

export function domainFolders(d) {
  const file = join(domainDir(d), 'domain.md');
  if (!existsSync(file)) return [];
  const f = frontmatter(readFileSync(file, 'utf8')).folders;
  return Array.isArray(f) ? f.map(expand) : [];
}

// Domains whose bound folders hold cwd. One folder may belong to several domains.
export function boundDomains(cwd) {
  if (!cwd) return [];
  const here = real(cwd);
  return listDomains().filter((d) => domainFolders(d).some((f) => here === f || here.startsWith(f + sep)));
}

export const journalDir = (d) => join(domainDir(d), 'journal');

export const listFiles = (dir) => (existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.md')) : []);
export const journalFiles = (d) => listFiles(journalDir(d));
export function mtime(file) {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

// The session's domain: where its journal already lives, else the one domain bound to cwd, else _unsorted.
export function domainForSession(session, cwd) {
  const tail = `-${sessionSlug(session)}.md`;
  const named = listDomains();
  const found = session && named.find((d) => journalFiles(d).some((n) => n.endsWith(tail)));
  if (found) return found;
  const hits = boundDomains(cwd);
  return hits.length === 1 ? hits[0] : '_unsorted';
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

// A lock is stale when its holder process is gone, or after 10 minutes (pid reuse, another machine).
function stale(lock, body) {
  const pid = Number(String(body).split(' ')[0]);
  if (Date.now() - mtime(lock) > 600_000) return true;
  if (!Number.isInteger(pid) || pid <= 0) return Date.now() - mtime(lock) > 30_000;
  try {
    process.kill(pid, 0);
    return false;
  } catch (err) {
    return err.code === 'ESRCH';
  }
}

// Move the lock aside under a unique name, then confirm it still held `body`. Only one process
// can win the rename, so a lock is never removed on the strength of an old read. If it no longer
// held `body`, it is put back.
function claim(lock, body) {
  const aside = `${lock}.${randomUUID()}.aside`;
  try {
    renameSync(lock, aside);
  } catch {
    return false;
  }
  if (readOr(aside) === body) {
    rmSync(aside, { force: true });
    return true;
  }
  try {
    linkSync(aside, lock);
  } catch {}
  rmSync(aside, { force: true });
  return false;
}

// Per-file lock: <file>.lock holds "<pid> <nonce>", created whole with link() so readers never
// see it empty. A stale lock is taken over through claim(); release removes the lock only while
// it still holds our nonce.
export function withLock(file, fn) {
  const lock = `${file}.lock`;
  mkdirSync(dirname(file), { recursive: true });
  const body = `${process.pid} ${randomUUID()}`;
  const tmp = `${lock}.${randomUUID()}.new`;
  writeFileSync(tmp, body);
  const until = Date.now() + Number(process.env.ONSCOPE_LOCK_WAIT_MS || 5000);
  try {
    for (;;) {
      try {
        linkSync(tmp, lock);
        break;
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
      }
      const held = readOr(lock);
      if (held !== null && stale(lock, held) && claim(lock, held)) continue;
      if (Date.now() > until) throw new Error(`${file} is locked by another session; try again`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 + Math.floor(Math.random() * 30));
    }
  } finally {
    rmSync(tmp, { force: true });
  }
  try {
    return fn();
  } finally {
    claim(lock, body);
  }
}

// Move a journal file into another (append), claiming it by rename first so two movers never
// both copy it. Used by `map bind` and by the journal hook for a stray left by a bind race.
export function mergeJournal(from, to) {
  const aside = `${from}.${randomUUID()}.moving`;
  try {
    renameSync(from, aside);
  } catch {
    return false;
  }
  mkdirSync(dirname(to), { recursive: true });
  appendFileSync(to, readFileSync(aside));
  rmSync(aside, { force: true });
  return true;
}

// Fact lines: `- [from → to] text`, an indented `source:` and optional `superseded-by:` below.
export const FACT = /^- \[(\d{4}-\d{2}-\d{2}) → (\d{4}-\d{2}-\d{2})?\s*\] (.*)$/;

export function nodeFile(d, id) {
  const m = /^([a-z0-9][a-z0-9_-]*):(.+)$/i.exec(id || '');
  if (!m) throw new Error(`bad node id: ${JSON.stringify(id)} (type:name)`);
  const name = m[2].toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '');
  return join(domainDir(d), 'nodes', `${m[1].toLowerCase()}-${checkName(name, 'node name')}.md`);
}

// Facts ending between today and today+days, not struck through, across every domain.
export function expiringFacts(days = 7, today = stamp().date) {
  const last = addDays(today, days);
  const out = [];
  for (const d of listDomains()) {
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

export function writeInbox(d, items) {
  const text = items.map(({ id, ...rest }) => `- id: ${id}\n` + Object.entries(rest).map(([k, v]) => `  ${k}: ${v}\n`).join('')).join('');
  writeText(join(domainDir(d), 'inbox.md'), text);
}

export const inboxFile = (d) => join(domainDir(d), 'inbox.md');
