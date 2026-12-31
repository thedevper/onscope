// Which Go modules a branch touches (#1416): those holding a changed file and those in the repo that depend on them,
// through any number of steps. A document outside every module is left out and named (#1465). Whatever else cannot be
// told answers "check everything"; a git read that fails throws, so it is never read as "nothing changed".
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { pickBase } from './base.mjs';

// '' only for a file that is not there: any other failed read throws, or a dependency would be silently lost.
const read = (f) => { try { return readFileSync(f, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return ''; throw e; } };
const real = (p) => { try { return realpathSync.native(p); } catch { return p; } };
const moduleName = (text) => /^module\s+"?([^\s"]+)"?/m.exec(text)?.[1];

// What no build or test is taken to read: Markdown, and the requirements the dev skill writes. A test's data folder and
// any other text file (a golden file, vendor/modules.txt, requirements.txt) are not documents.
const isDocument = (f) => (/\.(?:md|markdown)$/i.test(f) || /(?:^|\/)qa\/requirements\//.test(f)) && !/(?:^|\/)(?:testdata|fixtures|__fixtures__)\//i.test(f);

// The merge base to compare with; throws when it cannot be read (no such ref, no git, a shallow clone).
export function changedBase(root, base) {
  const picked = pickBase(root, base);
  if (!picked) throw new Error(`base ${base} cannot be read (no such commit, no common history with HEAD, or no git here): fetch it or name another`);
  return picked;
}

// go uses the nearest go.work in the folder it runs in or above, or the one GOWORK names, and only the root's is read
// here. -> another one that could be in use (between the root and a module, or above the root up to the repo's top), or null.
function otherGoWork(root, dirs, top) {
  const set = process.env.GOWORK;
  if (set && set !== 'off' && set !== 'auto' && resolve(root, set) !== join(root, 'go.work')) return `GOWORK (${set})`;
  for (const d of dirs) {
    for (let at = d; at !== '.'; at = posix.dirname(at)) if (existsSync(join(root, at, 'go.work'))) return `${at}/go.work`;
  }
  for (let at = realpathSync(root); at !== top && dirname(at) !== at;) {
    at = dirname(at);
    if (existsSync(join(at, 'go.work'))) return 'a go.work above the root';
  }
  return null;
}

// dirs: the repo's Go module folders from root ('.' for a go.mod at the root). files: every file of the repo, from root.
// -> { ref, all: <why> } to check everything, or { ref, covered: Set of dirs, leftOut: the documents not counted }.
export function touchedModules(root, base, dirs, files) {
  const picked = changedBase(root, base);
  try {
    return narrow(root, picked, dirs, files);
  } catch (e) {
    if (!e.code) throw e; // a failed git read is an error
    return { ref: picked.ref, all: `a file cannot be read: ${e.message}` };
  }
}

function narrow(root, { ref, mergeBase }, dirs, files) {
  const git = (...args) => {
    const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${(r.error?.message ?? r.stderr).trim()}`);
    return r.stdout;
  };
  const prefix = git('rev-parse', '--show-prefix').trim();
  // Paths from the repo's top, so a change outside a root below it is seen; both names of a rename.
  const changed = [...git('diff', '--name-only', '--no-renames', '--no-relative', '--ignore-submodules=none', '-z', mergeBase).split('\0'),
    ...git('ls-files', '--others', '--exclude-standard', '--full-name', '-z', '--', ':/').split('\0')].filter(Boolean);
  const all = (why) => ({ ref, all: why });
  if (!changed.length) return all(`nothing differs from ${ref}`);
  const work = otherGoWork(root, dirs, realpathSync(git('rev-parse', '--show-toplevel').trim()));
  if (work) return all(`${work} may be the go.work in use, and only the root's is read`);

  const nested = dirs.filter((d) => d !== '.').sort((a, b) => b.length - a.length);
  const inside = (f) => nested.find((d) => f.startsWith(`${d}/`));
  const owner = (f) => inside(f) ?? (dirs.includes('.') && f.endsWith('.go') ? '.' : null);
  const names = new Map(); // a name a module is imported by -> every folder it may stand for
  const alias = (name, d) => names.set(name, (names.get(name) ?? new Set()).add(d));
  for (const d of dirs) {
    const name = moduleName(read(join(root, d, 'go.mod')));
    if (!name) return all(`${posix.join(d, 'go.mod')} names no module`);
    alias(name, d);
  }

  const touched = new Set();
  const leftOut = new Set();
  for (const path of changed) {
    if (!path.startsWith(prefix)) {
      if (!isDocument(path)) return all(`${path} is outside the root`);
      leftOut.add(path);
      continue;
    }
    const f = path.slice(prefix.length);
    // A module added, removed or renamed changes who imports what.
    if (posix.basename(f) === 'go.mod') {
      const was = spawnSync('git', ['show', `${mergeBase}:${path}`], { cwd: root, encoding: 'utf8' });
      if (was.status !== 0 || moduleName(was.stdout) !== moduleName(read(join(root, f)))) return all(`${f} was added, removed or renamed`);
    }
    // With a root module every document outside the others is its own: it may be embedded or read by its tests.
    const d = owner(f) ?? (isDocument(f) && dirs.includes('.') ? '.' : null);
    if (d === null && isDocument(f)) { leftOut.add(f); continue; }
    if (d === null) return all(`${f} is outside every module`);
    touched.add(d);
  }

  // `old => ./dir` in a go.mod or go.work gives the module in dir another name. Every replace counts: two modules may
  // send one name to different folders, and which one a build takes is not worked out here.
  const mods = dirs.map((d) => [d, read(join(root, d, 'go.mod'))]);
  for (const [d, text] of [...mods, ['.', read(join(root, 'go.work'))]]) {
    for (const [, old, target] of text.matchAll(/^\s*(?:replace\s+)?"?([^\s("]+)"?(?:\s+v\S+)?\s*=>\s*"?((?:\.\.?(?=[/\s"]|$)|\/)[^\s"]*)/gm)) {
      // Resolved on disk first: a target can climb out of the root and come back by the root's own folder name.
      const rel = relative(real(root), real(resolve(real(root), d, target))).split(sep).join('/');
      const to = rel || '.';
      if (dirs.includes(to)) alias(old, to);
      // Outside the root is caught as a changed path; inside it, a folder that is no known module cannot be followed.
      else if (!(to === '..' || to.startsWith('../') || isAbsolute(to))) return all(`${posix.join(d, d === '.' ? 'go.work or go.mod' : 'go.mod')} replaces ${old} with ${target}, which is no module listed here`);
    }
  }
  const uses = new Map(dirs.map((d) => [d, new Set()]));
  const add = (d, name) => { for (const on of names.get(name)) uses.get(d).add(on); };
  // go.mod's require lines, and each quoted import path (a go.work workspace needs no require), by the longest name.
  for (const [d, text] of mods) for (const word of text.split(/\s+/)) if (names.has(word)) add(d, word);
  const byLength = [...names.keys()].sort((a, b) => b.length - a.length);
  for (const f of files.filter((x) => x.endsWith('.go'))) {
    const d = inside(f) ?? (dirs.includes('.') ? '.' : null);
    if (d === null) continue;
    for (const [, path] of read(join(root, f)).matchAll(/["`]([^"`\s]+)["`]/g)) {
      const name = byLength.find((n) => path === n || path.startsWith(`${n}/`));
      if (name) add(d, name);
    }
  }
  for (let grew = true; grew;) {
    grew = false;
    for (const [d, on] of uses) if (!touched.has(d) && [...on].some((x) => touched.has(x))) { touched.add(d); grew = true; }
  }
  return { ref, covered: touched, leftOut: [...leftOut].sort() };
}
