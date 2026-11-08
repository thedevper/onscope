// The code importer: reads the repo at cwd (git ls-files and file reads only) and writes nodes and links
// to the domain bound to that folder. Every link carries `source: scan@<short commit>`. Run detached by
// the SessionStart hook; silent (errors go to <data>/scan/scan.log). Never deletes: what a later scan no
// longer sees is marked `stale: <date>` and, for a node, proposed to the inbox. See docs/formats.md.
// Ported from dotclaude scripts/sysmap.mjs (the owner's own code): TS/JS and Go imports, SQL tables, compose services.
// shortcut: regex rules for common stacks (no drizzle/prisma, no tsconfig paths); add a rule when a stack shows gaps.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, posix, sep } from 'node:path';
import { readJsonStrict } from '../../../scripts/lib/io.mjs';
import { dataDir } from '../../../scripts/lib/paths.mjs';
import { hasCredential } from '../../../scripts/lib/redact.mjs';
import * as S from './store.mjs';

// One repo's saved scan: an object whose nodes, links and proposed, when present, are arrays of strings
// (and commit a string). Anything else is skipped, as if that repo had never been scanned.
const sane = (e) => (e && typeof e === 'object' && !Array.isArray(e) && ['nodes', 'links', 'proposed'].every((k) => e[k] === undefined || (Array.isArray(e[k]) && e[k].every((x) => typeof x === 'string'))) && (e.commit === undefined || typeof e.commit === 'string') ? e : null);

// A saved repo is dropped only when it is no longer under a folder bound to the domain (it was unbound or
// moved out). One that is still bound but whose folder is missing (an unmounted volume) is kept as written
// and still claims its nodes; the scan says so in scan.log.
const tracked = (d, key) => {
  try {
    const r = S.real(key);
    if (!S.domainFolders(d).some((f) => r === f || r.startsWith(f + sep))) return false;
    if (!existsSync(r)) log(`keep: ${key} is missing but still bound to ${d}; its saved state is kept for this scan`);
    return true;
  } catch {
    return false;
  }
};

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_FILES = 20000;
const SKIP = new Set(['node_modules', 'vendor', 'dist', 'build', '.git', '.next']);
const TS = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const SQL_DIR = /(^|\/)[^/]*(migrat|quer|schema|sql)[^/]*\//i;

const ID_OK = (id) => typeof id === 'string' && /^[a-z0-9_-]+:[\w./@-]+$/i.test(id);
const git = (top, ...args) => execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd: top, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000, maxBuffer: 64 << 20 }).trim();
// Log only while the data dir exists: a caller may remove a temp home while a detached scan still runs.
// No recursive mkdir and no exists check first, so a removal at any moment leaves no folder behind.
const log = (msg) => {
  try {
    try {
      mkdirSync(join(dataDir(), 'scan'));
    } catch (err) {
      if (err.code !== 'EEXIST') return;
    }
    appendFileSync(join(dataDir(), 'scan', 'scan.log'), `${new Date().toISOString()} ${msg}\n`);
  } catch {}
};
// The store's writers and the lock create every missing folder on the way, the data dir too. So each write
// phase first checks the data dir is still there and stops the scan when it is not; a removal then leaves
// at most the one write already past its check.
const GONE = Symbol('data dir gone');
const present = () => {
  if (!existsSync(dataDir())) throw GONE;
};
// Every lock and write of the scan goes through these two; the inbox writes check on their own.
const lockIn = (file, fn) => (present(), S.withLock(file, fn));
const put = (file, text) => (present(), S.writeText(file, text));

function build(top) {
  const listed = git(top, 'ls-files', '-z', '-co', '--exclude-standard').split('\0').filter(Boolean);
  const hasSrc = listed.some((f) => f.startsWith('src/'));
  const files = [];
  const realTop = realpathSync.native(top);
  let skipped = 0;
  for (const f of new Set(listed)) {
    const bad = f.split('/').some((p) => SKIP.has(p));
    const kind = bad ? '' : /^(?:docker-)?compose\.ya?ml$|^docker-compose\.ya?ml$/.test(f) ? 'compose' : f.endsWith('.sql') && SQL_DIR.test(f) ? 'sql'
      : f.endsWith('.go') && !f.endsWith('_test.go') ? 'go' : TS.test(f) && !f.endsWith('.d.ts') && (!hasSrc || f.startsWith('src/')) ? 'ts' : '';
    if (!kind) continue;
    try {
      const st = lstatSync(join(top, f));
      if (!st.isFile() || !realpathSync.native(join(top, f)).startsWith(realTop + sep)) continue; // never read through a link out of the repo
      if (st.size > MAX_BYTES || files.length >= MAX_FILES) skipped++;
      else files.push({ f, kind });
    } catch {} // listed by the index, deleted in the worktree
  }
  const dirs = new Set(files.flatMap(({ f }) => f.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'))));
  const modOf = (rel, goDir) => {
    if (goDir) return dirname(rel) === '.' ? 'root' : dirname(rel);
    const p = hasSrc && rel.startsWith('src/') ? rel.slice(4) : rel;
    return p.includes('/') || dirs.has(rel) ? p.split('/')[0] : 'root';
  };
  const goMod = /^module\s+(\S+)/m.exec((() => { try { return readFileSync(join(top, 'go.mod'), 'utf8'); } catch { return ''; } })())?.[1];
  const nodes = new Map();
  const links = new Map();
  const add = (from, type, to) => {
    if (from === to) return;
    if (!links.has(from)) links.set(from, new Map());
    links.get(from).set(`${type}|${to}`, { type, to });
  };
  const texts = files.map(({ f, kind }) => ({ f, kind, text: readFileSync(join(top, f), 'utf8'), mod: `module:${modOf(f, kind === 'go')}` }));
  const goDirs = new Set(texts.filter((t) => t.kind === 'go').map((t) => t.mod));
  const tables = new Map(); // table name -> defining modules
  for (const t of texts) {
    if (t.kind === 'compose') continue;
    nodes.set(t.mod, 'module');
    if (t.kind === 'sql') for (const m of t.text.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?["`]?([\w.]+)/gi)) {
      const name = m[1].split('.').pop();
      nodes.set(`table:${name}`, 'table');
      tables.set(name, (tables.get(name) ?? new Set()).add(t.mod));
      add(t.mod, 'defines', `table:${name}`);
    }
  }
  const repo = `repo:${basename(top)}`;
  for (const t of texts) {
    const plain = t.text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|\s)\/\/.*$/gm, '$1');
    if (t.kind === 'compose') {
      let indent = null;
      let on = false;
      for (const l of t.text.split('\n')) {
        if (/^services:\s*(#.*)?$/.test(l)) on = true;
        else if (on && /^\S/.test(l)) on = false;
        const m = on && /^(\s+)([\w.-]+):\s*(#.*)?$/.exec(l);
        if (m && (indent === null || m[1].length === indent)) {
          indent = m[1].length;
          nodes.set(`service:${m[2]}`, 'service').set(repo, 'repo');
          add(repo, 'runs', `service:${m[2]}`);
        }
      }
      continue;
    }
    if (t.kind === 'ts') {
      const re = /\b(?:import|export)\s[^;'"]{0,500}?\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(?\s*['"]([^'"]+)['"]|\brequire\(\s*['"]([^'"]+)['"]\s*\)/g;
      for (const m of plain.matchAll(re)) {
        const spec = m[1] ?? m[2] ?? m[3];
        const rel = /^\.\.?\//.test(spec) ? posix.join(dirname(t.f), spec) : spec.startsWith('@/') ? (hasSrc ? 'src/' : '') + spec.slice(2) : null;
        if (rel && !rel.startsWith('..')) add(t.mod, 'imports', `module:${modOf(rel)}`);
      }
    } else if (t.kind === 'go' && goMod) {
      const specs = [...plain.matchAll(/\bimport\s*\(([\s\S]*?)\)/g)].flatMap((b) => [...b[1].matchAll(/^[ \t]*(?:[\w.]+\s+)?"([^"]+)"/gm)].map((x) => x[1]));
      for (const m of plain.matchAll(/\bimport\s+(?:[\w.]+\s+)?"([^"]+)"/g)) specs.push(m[1]);
      for (const s of specs) if (s.startsWith(`${goMod}/`) && goDirs.has(`module:${s.slice(goMod.length + 1)}`)) add(t.mod, 'imports', `module:${s.slice(goMod.length + 1)}`);
    }
    // heuristic: a table defined by a migration, named after FROM / JOIN / INTO / UPDATE
    for (const m of plain.matchAll(/\b(?:from|join|into|update)\s+["`]?([\w.]+)/gi)) {
      const name = m[1].split('.').pop();
      if (tables.has(name) && !tables.get(name).has(t.mod)) add(t.mod, 'uses', `table:${name}`);
    }
  }
  // An id is stored in frontmatter: one token, no credential, no characters that could end a link or the block.
  for (const id of nodes.keys()) if (S.oneLine(id) !== id || !ID_OK(id) || hasCredential(id) || hasCredential(id.slice(id.indexOf(':') + 1))) nodes.delete(id);
  for (const [from, set] of links) for (const l of set.values()) if (!nodes.has(l.to) || !nodes.has(from)) set.delete(`${l.type}|${l.to}`);
  return { nodes, links: new Map([...links].map(([k, v]) => [k, [...v.values()]])), skipped, count: files.length };
}

// ---- write: merge links into a node file; mark what this repo wrote and no longer sees stale
const LINK = /^ {2}- \{to: (\S+), type: ([\w-]+), source: ([^,}]+?)(?:, stale: (\d{4}-\d{2}-\d{2}))?\}$/;

// null: the file is left alone (no closing ---, or an inline non-empty links: list).
function setLinks(text, id, mine, commit, date, owned, theirs) {
  const end = text.indexOf('\n---', 4);
  if (end < 0) return null;
  const lines = text.slice(0, end).split('\n');
  const i = lines.findIndex((l) => l.startsWith('links:'));
  if (i >= 0 && !/^links:\s*(\[\s*\])?\s*$/.test(lines[i])) return null;
  let j = i + 1;
  while (i >= 0 && j < lines.length && /^\s+- /.test(lines[j])) j++;
  const want = new Map(mine.map((l) => [`${l.to}|${l.type}`, l]));
  const live = new Set(want.keys());
  const out = (i < 0 ? [] : lines.slice(i + 1, j)).map((l) => {
    const m = LINK.exec(l);
    if (!m) return l;
    const key = `${m[1]}|${m[2]}`;
    if (!m[3].startsWith('scan@')) {
      want.delete(key); // a hand link with the same target and type: no duplicate
      return l;
    }
    if (live.has(key)) {
      want.delete(key);
      return `  - {to: ${m[1]}, type: ${m[2]}, source: scan@${commit}}`;
    }
    const k = `${id}|${m[2]}|${m[1]}`; // stale only what this repo wrote and no other repo of the domain still sees
    return m[4] || !owned.has(k) || theirs.has(k) ? l : `  - {to: ${m[1]}, type: ${m[2]}, source: ${m[3]}, stale: ${date}}`;
  });
  for (const l of want.values()) out.push(`  - {to: ${l.to}, type: ${l.type}, source: scan@${commit}}`);
  lines.splice(i < 0 ? lines.length : i, i < 0 ? 0 : j - i, `links:${out.length ? '' : ' []'}`, ...out);
  return lines.join('\n') + text.slice(end);
}

// prev: this repo's last scan { nodes, links }; others: the other repos' of the domain. Returns writes refused.
function write(d, commit, g, prev, others) {
  const { date } = S.stamp();
  const theirs = { nodes: new Set(others.flatMap((o) => o.nodes ?? []).filter(ID_OK)), links: new Set(others.flatMap((o) => o.links ?? [])) };
  const owned = new Set(prev.links ?? []);
  const fileOf = (id) => {
    try { return S.nodeFile(d, id); } catch { return null; }
  };
  const before = (prev.nodes ?? []).filter(ID_OK); // a hand-edited state file never names an id the rule refuses
  const gone = new Set(before.filter((id) => {
    const fm = S.frontmatter(S.readText(fileOf(id)));
    return !g.nodes.has(id) && !theirs.nodes.has(id) && String(fm.source).startsWith('scan@') && fm.stale === undefined;
  }));
  // What reads as a fact in prose is a proposal, never a write. It goes first and is idempotent, so a scan
  // that stops later proposes the same text again without duplicating it.
  const asked = new Set(prev.proposed ?? []); // proposed once while gone, whatever the owner answered
  if (gone.size) {
    lockIn(S.inboxFile(d), () => {
      const inbox = S.readInbox(d);
      const ids = S.inboxIds(d, inbox, date);
      const nextId = () => (present(), ids()); // each id is a write of inbox.seq
      const items = [...gone].filter((id) => !asked.has(id)).map((id) => ({ node: id, text: `${id} is gone from the code (scan@${commit}); retire it?` })).filter((it) => !inbox.some((i) => i.node === it.node && String(i.source).startsWith('scan@')));
      const all = [...inbox, ...items.map((it) => ({ id: nextId(), asked: 0, kind: 'fact', ...it, source: `scan@${commit}`, asked_by: '[]' }))];
      present();
      S.writeInbox(d, all);
    });
  }
  let refused = 0;
  const unwritten = new Set();
  for (const id of new Set([...g.nodes.keys(), ...before])) {
    const seen = g.nodes.has(id);
    const file = fileOf(id);
    if (!file) continue;
    lockIn(file, () => {
      let text = S.readText(file);
      if (!text && !seen) return;
      const name = id.slice(id.indexOf(':') + 1);
      text ||= `---\nid: ${id}\ntype: ${g.nodes.get(id)}\ndomain: ${d}\naliases: []\nsource: scan@${commit}\nlinks: []\n---\n# ${name}\n\n## Facts\n`;
      text = setLinks(text, id, g.links.get(id) ?? [], commit, date, owned, theirs.links);
      if (text === null) return unwritten.add(id);
      const fm = S.frontmatter(text);
      if (String(fm.source).startsWith('scan@')) {
        if (seen) text = S.setFrontmatter(text, 'source', `scan@${commit}`);
        if (seen && fm.stale !== undefined) text = text.replace(/^stale:.*\n/m, '');
        if (gone.has(id)) text = S.setFrontmatter(text, 'stale', date);
      }
      if (hasCredential(text)) refused++, unwritten.add(id);
      else put(file, text);
    });
  }
  // A node whose marks did not land stays in the saved state with its old links, so the next scan
  // sees it as gone again and retries; otherwise it would never be marked.
  const kept = before.filter((id) => unwritten.has(id) && !g.nodes.has(id) && gone.has(id));
  // Only ids still tracked (kept in the saved nodes): a retired node, or one seen again, is proposable afresh.
  const proposed = [...asked, ...gone].filter((id) => kept.includes(id));
  return { refused, kept, proposed: [...new Set(proposed)], keptLinks: [...owned].filter((k) => unwritten.has(k.slice(0, k.indexOf('|')))) };
}

function main() {
  const top = git(process.cwd(), 'rev-parse', '--show-toplevel');
  if (S.atOrAboveHome(top)) return log(`skip: ${top} is HOME or above it`);
  const d = S.domainForSession('', process.cwd());
  if (d === '_unsorted') return log(`skip: no single domain bound at ${process.cwd()}`);
  const here = S.real(top);
  if (!S.domainFolders(d).some((f) => here === f || here.startsWith(f + sep))) return log(`skip: ${top} is above the folders bound to ${d}`);
  const commit = git(top, 'rev-parse', '--short', 'HEAD');
  const wait = process.env.ONSCOPE_LOCK_WAIT_MS;
  process.env.ONSCOPE_LOCK_WAIT_MS = '0'; // a scan already running: skip, never wait (the scan lock only)
  const lock = join(dataDir(), 'scan', d);
  try {
    lockIn(lock, () => {
      if (wait === undefined) delete process.env.ONSCOPE_LOCK_WAIT_MS;
      else process.env.ONSCOPE_LOCK_WAIT_MS = wait; // node and inbox locks wait as usual
      const stateFile = join(dataDir(), 'scan', `${d}.json`);
      // Missing is a first scan. Anything else that cannot be used (unreadable, not JSON, not an object) skips
      // the scan: the save below would drop the state of every other repo of the domain.
      let state = {};
      try {
        state = readJsonStrict(stateFile) ?? {};
        if (typeof state !== 'object' || Array.isArray(state) || state === null) throw new Error(`${stateFile} is not a JSON object`);
      } catch (err) {
        return log(`skip: ${err.message}`);
      }
      state = Object.fromEntries(Object.entries(state).filter(([k]) => k === top || tracked(d, k))); // prune what is no longer here
      if (sane(state[top])?.commit === commit) return log(`skip: ${d} @${commit} already scanned`);
      const delay = Number(process.env.ONSCOPE_SCAN_DELAY_MS) || 0; // test-only hook: a slow scan
      if (delay) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay);
      const g = build(top);
      const { refused, kept, keptLinks, proposed } = write(d, commit, g, sane(state[top]) ?? {}, Object.entries(state).filter(([k]) => k !== top).map(([, v]) => sane(v)).filter(Boolean));
      const links = [...new Set([...[...g.links].flatMap(([from, ls]) => ls.map((l) => `${from}|${l.type}|${l.to}`)), ...keptLinks])];
      // A gone node whose marks did not land is owed a retry: save the previous commit so the next scan at this
      // HEAD runs again. A node the scan still sees (an inline links list, a refused write) is a standing
      // problem, not a retry, so it never holds the cursor.
      const owed = kept.length > 0;
      put(stateFile, JSON.stringify({ ...state, [top]: { commit: owed ? sane(state[top])?.commit : commit, nodes: [...g.nodes.keys(), ...kept], links, proposed } }));
      log(`scan ${d} @${commit}: ${g.count} files, ${g.nodes.size} nodes, skipped ${g.skipped}, writes refused ${refused}`);
    });
  } catch (err) {
    // Gone: a lock released into a removed folder throws ENOENT over GONE, so the folder itself decides.
    if (err === GONE || !existsSync(dataDir())) return;
    if (!err.message.startsWith(`${lock} is locked`)) throw err;
    log(`skip: a scan of ${d} is already running`);
  }
}

try {
  main();
} catch (err) {
  log(`error: ${err.message}`);
}
