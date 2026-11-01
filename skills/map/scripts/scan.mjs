// The code importer: reads the repo at cwd (git ls-files and file reads only) and writes nodes and links
// to the domain bound to that folder. Every link carries `source: scan@<short commit>`. Run detached by
// the SessionStart hook; silent (errors go to <data>/scan/scan.log). Never deletes: what a later scan no
// longer sees is marked `stale: <date>` and, for a node, proposed to the inbox. See docs/formats.md.
// Ported from dotclaude scripts/sysmap.mjs (the owner's own code): TS/JS and Go imports, SQL tables, compose services.
// shortcut: regex rules for common stacks (no drizzle/prisma, no tsconfig paths); add a rule when a stack shows gaps.
import { execFileSync } from 'node:child_process';
import { appendFileSync, lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, posix } from 'node:path';
import { dataDir } from '../../../scripts/lib/paths.mjs';
import { hasCredential } from '../../../scripts/lib/redact.mjs';
import * as S from './store.mjs';

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_FILES = 20000;
const SKIP = new Set(['node_modules', 'vendor', 'dist', 'build', '.git', '.next']);
const TS = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const SQL_DIR = /(^|\/)[^/]*(migrat|quer|schema|sql)[^/]*\//i;

const git = (top, ...args) => execFileSync('git', args, { cwd: top, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000, maxBuffer: 64 << 20 }).trim();
const log = (msg) => {
  try {
    mkdirSync(join(dataDir(), 'scan'), { recursive: true });
    appendFileSync(join(dataDir(), 'scan', 'scan.log'), `${new Date().toISOString()} ${msg}\n`);
  } catch {}
};

// ---- read the repo into { nodes: Map id -> type, links: Map from -> [{to, type}] }
function build(top) {
  const listed = git(top, 'ls-files', '-z', '-co', '--exclude-standard').split('\0').filter(Boolean);
  const hasSrc = listed.some((f) => f.startsWith('src/'));
  const files = [];
  let skipped = 0;
  for (const f of new Set(listed)) {
    const bad = f.split('/').some((p) => SKIP.has(p));
    const kind = bad ? '' : /^(?:docker-)?compose\.ya?ml$|^docker-compose\.ya?ml$/.test(f) ? 'compose' : f.endsWith('.sql') && SQL_DIR.test(f) ? 'sql'
      : f.endsWith('.go') && !f.endsWith('_test.go') ? 'go' : TS.test(f) && !f.endsWith('.d.ts') && (!hasSrc || f.startsWith('src/')) ? 'ts' : '';
    if (!kind) continue;
    try {
      const st = lstatSync(join(top, f));
      if (!st.isFile()) continue;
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
  for (const [from, set] of links) for (const l of set.values()) if (!nodes.has(l.to) || !nodes.has(from)) set.delete(`${l.type}|${l.to}`);
  return { nodes, links: new Map([...links].map(([k, v]) => [k, [...v.values()]])), skipped, count: files.length };
}

// ---- write: merge links into a node file; mark what is gone stale
const LINK = /^ {2}- \{to: (\S+), type: ([\w-]+), source: ([^,}]+?)(?:, stale: (\d{4}-\d{2}-\d{2}))?\}$/;

function setLinks(text, mine, commit, date) {
  const end = text.indexOf('\n---', 4);
  const lines = text.slice(0, end).split('\n');
  const i = lines.findIndex((l) => l.startsWith('links:'));
  let j = i + 1;
  while (i >= 0 && j < lines.length && /^\s+- /.test(lines[j])) j++;
  const want = new Map(mine.map((l) => [`${l.to}|${l.type}`, l]));
  const out = (i < 0 ? [] : lines.slice(i + 1, j)).map((l) => {
    const m = LINK.exec(l);
    if (!m?.[3].startsWith('scan@')) return l; // not the importer's: kept as is
    if (want.delete(`${m[1]}|${m[2]}`)) return `  - {to: ${m[1]}, type: ${m[2]}, source: scan@${commit}}`;
    return m[4] ? l : `  - {to: ${m[1]}, type: ${m[2]}, source: ${m[3]}, stale: ${date}}`;
  });
  for (const l of want.values()) out.push(`  - {to: ${l.to}, type: ${l.type}, source: scan@${commit}}`);
  lines.splice(i < 0 ? lines.length : i, i < 0 ? 0 : j - i, `links:${out.length ? '' : ' []'}`, ...out);
  return lines.join('\n') + text.slice(end);
}

function write(d, commit, g, prev) {
  const { date } = S.stamp();
  const gone = [];
  for (const id of new Set([...g.nodes.keys(), ...prev])) {
    const seen = g.nodes.has(id);
    let file;
    try {
      file = S.nodeFile(d, id);
    } catch {
      continue;
    }
    const name = id.slice(id.indexOf(':') + 1);
    if (seen && (S.oneLine(id) !== id || hasCredential(name) || hasCredential(id))) continue;
    S.withLock(file, () => {
      let text = S.readText(file);
      if (!text && !seen) return;
      text ||= `---\nid: ${id}\ntype: ${g.nodes.get(id)}\ndomain: ${d}\naliases: []\nsource: scan@${commit}\nlinks: []\n---\n# ${name}\n\n## Facts\n`;
      text = setLinks(text, g.links.get(id) ?? [], commit, date);
      const fm = S.frontmatter(text);
      if (String(fm.source).startsWith('scan@')) {
        if (seen) text = S.setFrontmatter(text, 'source', `scan@${commit}`);
        if (seen && fm.stale !== undefined) text = text.replace(/^stale:.*\n/m, '');
        if (!seen && fm.stale === undefined) {
          text = S.setFrontmatter(text, 'stale', date);
          gone.push(id);
        }
      }
      if (!hasCredential(text)) S.writeText(file, text);
    });
  }
  // What reads as a fact in prose is a proposal, never a write.
  if (gone.length) {
    S.withLock(S.inboxFile(d), () => {
      const inbox = S.readInbox(d);
      let n = Math.max(0, ...inbox.filter((i) => i.id.startsWith(`${date}-`)).map((i) => Number(i.id.slice(11)) || 0));
      const items = gone.slice(0, 5).map((id) => ({ id: `${date}-${++n}`, asked: 0, kind: 'fact', node: id, text: `${id} is gone from the code (scan@${commit}); retire it?`, source: `scan@${commit}`, asked_by: '[]' }));
      S.writeInbox(d, [...inbox, ...items]);
    });
  }
}

function main() {
  const top = git(process.cwd(), 'rev-parse', '--show-toplevel');
  if (S.atOrAboveHome(top)) return;
  const d = S.domainForSession('', process.cwd());
  if (d === '_unsorted') return;
  const commit = git(top, 'rev-parse', '--short', 'HEAD');
  process.env.ONSCOPE_LOCK_WAIT_MS = '0'; // a scan already running: skip, never wait
  try {
    S.withLock(join(dataDir(), 'scan', d), () => {
      const stateFile = join(dataDir(), 'scan', `${d}.json`);
      let state = {};
      try {
        state = JSON.parse(readFileSync(stateFile, 'utf8'));
      } catch {}
      if (state[top]?.commit === commit) return;
      const delay = Number(process.env.ONSCOPE_SCAN_DELAY_MS) || 0; // test-only hook: a slow scan
      if (delay) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay);
      const g = build(top);
      write(d, commit, g, state[top]?.nodes ?? []);
      S.writeText(stateFile, JSON.stringify({ ...state, [top]: { commit, nodes: [...g.nodes.keys()] } }));
      log(`scan ${d} @${commit}: ${g.count} files, ${g.nodes.size} nodes, skipped ${g.skipped}`);
    });
  } catch (err) {
    if (!/is locked by another session/.test(err.message)) throw err;
  }
}

try {
  main();
} catch (err) {
  log(`error: ${err.message}`);
}
