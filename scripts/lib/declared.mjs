// The owner's broker.json "judge" part, kept from when a model could decide a request. No yes comes from it: it only holds.
// A call that names a declared deploy or spend waits for the owner, a merge through the declared gh wrapper waits for the
// go, and a part that is not valid throws, so what it declares is not known and every request waits.
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, posix } from 'node:path';
import { centsOf } from './usd.mjs';

const text = (re, max = 200) => (v) => typeof v === 'string' && v.length <= max && re.test(v);
const each = (max, ok) => (v) => Array.isArray(v) && v.length <= max && v.every(ok);
const line = (max) => text(/^(?=[^]*\S)\P{C}+$/u, max);
const path = (v) => typeof v === 'string' && v.split('/').every((s) => s && s !== '.' && s !== '..');
const PLAIN = /^[\w.][\w./:@+,-]*(?: [\w./:@+,=-]+)*$/;
// A path of the repo as git names it, or '' for the repo itself or a path out of it.
const repoPath = (p) => {
  const n = posix.normalize(p).replace(/\/$/, '');
  return isAbsolute(p) || n === '.' || n === '..' || n.startsWith('../') ? '' : n;
};
// Plain words, one space apart, in a form whose script can be found.
function command(v) {
  if (!text(PLAIN)(v)) return false;
  const w = v.split(' ');
  if (/^(npm|pnpm)$/.test(w[0])) return w.length === 3 && w[1] === 'run' && /^\w[\w:.-]*$/.test(w[2]);
  if (/^(bash|sh|node)$/.test(w[0])) return Boolean(w[1]) && !w[1].startsWith('-');
  if (w[0].startsWith('./')) return true;
  // kubectl: a path of the whole repo, one outside it, or one stuck to a short option (-fx) is refused.
  return w[0] === 'kubectl' && !w.some((x) => /^-[A-Za-z]./.test(x) || x.split(/[=,]/).some((p) => p && !repoPath(p)));
}
const health = (v) => command(v) || text(/^https?:\/\/[a-z0-9.-]+(:\d{1,5})?(\/[\w./~+-]*)?$/, Infinity)(v);
const repo = (v) => typeof v === 'string' && isAbsolute(v);
const sha256 = text(/^[0-9a-f]{64}$/);
const seconds = (min) => (v) => Number.isInteger(v) && v >= min && v <= 3600;
const glob = (v) => text(/^[^\s,/][^\s,]*$/, Infinity)(v);
const sql = (min) => (v) => each(20, (g) => glob(g) && g.endsWith('.sql'))(v) && v.length >= min;
const recorded = (v) => {
  const m = text(/^(?:cd ([\w.@+][\w./@+-]*) && )?[\w./][\w./:@+,-]*(?: [\w./:@+,=-]+)*$/)(v) && /^cd (\S+) && /.exec(v);
  return m !== false && (!m || path(m[1]));
};
// An object with every field of `need`, none but those and `may`, each of its kind.
const shape = (need, may = {}) => (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v) && Object.keys(need).every((k) => Object.hasOwn(v, k)) && Object.entries(v).every(([k, x]) => Object.hasOwn({ ...need, ...may }, k) && { ...need, ...may }[k](x));
const files = each(100, path);
const PARTS = {
  deploys: shape({ repo, command, rollback: command, health, sha256 }, { tests: text(/^[\x20-\x7e]+$/), files }),
  spends: shape({ repo, command, maxUsd: (v) => Boolean(centsOf(v)), sha256 }, { files }),
  merges: shape({ repo, deploys: line(300), rollback: (v) => v === 'revert' || command(v), health, sha256 }, { checks: each(50, line(200)), tests: recorded, waitSeconds: seconds(0), watchSeconds: seconds(30), owner: each(100, glob), files, additive: shape({ how: line(300), up: sql(1) }, { down: sql(0) }) }),
};
const isFolder = (p) => Boolean(statSync(p, { throwIfNoEntry: false })?.isDirectory());
const pinned = { path: (v) => text(/^\/[\w./@+-]+$/, Infinity)(v) && posix.normalize(v) === v, sha256 };
const TOP = {
  model: text(/^[A-Za-z0-9][\w.:-]{0,79}$/),
  second: text(/^[A-Za-z0-9][\w.:-]{0,79}$/),
  timeoutSeconds: (v) => Number.isFinite(v) && v >= 5 && v <= 120,
  hosts: each(50, text(/^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?(:\d{1,5})?$/, Infinity)),
  ghWrapper: shape(pinned, { files: each(20, shape(pinned)) }),
};

// { deploys, spends, hosts, ghWrapper } of a broker.json, or a throw that names the part that is not valid.
export function declaredOf(cfg) {
  const j = cfg?.judge ?? {};
  const bad = (what) => {
    throw new Error(`broker.json judge${what} is not valid, so what it declares is not known`);
  };
  if (typeof j !== 'object' || Array.isArray(j)) bad('');
  for (const [k, ok] of Object.entries(TOP)) if (Object.hasOwn(j, k) && !ok(j[k])) bad(`.${k}`);
  for (const [k, ok] of Object.entries(PARTS)) {
    const list = Object.hasOwn(j, k) ? j[k] : [];
    if (!each(50, ok)(list)) bad(`.${k}`);
    const keys = list.map((d) => `${d.repo}\n${k === 'merges' ? '' : d.command}`);
    if (new Set(keys).size < keys.length || list.some((d) => d.health === (d.command ?? d.rollback) || d.rollback === d.command)) bad(`.${k}`);
    if (k === 'spends' && list.some((d) => d.files?.some((f) => isFolder(join(d.repo, f))))) bad(`.${k}`);
  }
  return { deploys: j.deploys ?? [], spends: j.spends ?? [], hosts: j.hosts ?? [], ghWrapper: j.ghWrapper };
}

// Whether a shell call names a declared command, its npm script or a declared file, whatever reads or runs it (cat and git
// add too), in any letter case. Beside node, which adds an extension, a file counts without its own as well, and a declared
// folder by its name or as a folder of the call's cwd. A shell that builds a name is not seen.
export function namesDeclared(input, { deploys, spends }) {
  if (!['Bash', 'Monitor'].includes(input?.tool_name)) return false;
  const said = String(input.tool_input?.command ?? '').replace(/['"\\]/g, '').toLowerCase();
  const names = (w) => new RegExp(`(?<![\\p{L}\\p{N}_])${w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'u').test(said);
  const inside = String(input.cwd ?? '').toLowerCase().split('/');
  const node = said.includes('node');
  const named = (d) => (f) => {
    const name = posix.basename(f);
    if (isFolder(join(d.repo, f))) return node && (names(name) || inside.includes(name.toLowerCase()));
    return names(name) || (node && names(posix.basename(f, posix.extname(f))));
  };
  return [...deploys, ...spends].some((d) => names(d.command) || (/^p?npm run /.test(d.command) && /npm|yarn/.test(said) && names(d.command.split(' ')[2])) || (d.files ?? []).some(named(d)));
}

// One step's words (its assignments off) with the owner's gh wrapper read as gh, for the merge hold: the wrapper run by its
// path, or named after any shell. Else the words as they are. Its hash is not asked: a changed wrapper merges as well.
export function ghWords(words, wrapper) {
  if (!wrapper) return words;
  const at = words.findIndex((w) => posix.normalize(w.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/)/, () => homedir())) === wrapper.path);
  return at === 0 || (at > 0 && /^(?:.*\/)?(?:ba|z|da)?sh$/.test(words[0])) ? ['gh', ...words.slice(at + 1)] : words;
}
