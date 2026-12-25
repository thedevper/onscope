// Are several PR heads still right together (#1299)? Merges them, in the order given, onto the origin default branch in
// a throwaway clone, and runs the repo's check once.
//   node combine.mjs -C <clone> --check '<command>' [--find] [--allow-fork] <PR number|branch on origin> <…> [<…>]
// The command runs through `sh -c`, inside one heavy-check slot (scripts/lib/heavy-slot.mjs).
// Exit 0 green, 1 red, 3 a merge conflict (no check run), 2 a failed read or a list that cannot be checked, 75 too little
// free memory to start the check (heavy-slot.mjs): never green.
// The clone's refs, index and worktrees are only read. The throwaway clone has no remote once the heads are fetched, has
// hooks off and is removed on every way out (a run killed with SIGKILL leaves it). The clone's ignored node_modules
// folders are copied into it, copy-on-write where the volume can, so what a check writes there stays in the copy; a link
// in them that points into the clone (a workspace package) points at the combined code. A linked worktree's main clone
// counts as the clone too. A link that points outside the clone is kept. A node_modules that is partly tracked, or whose
// parent the batch made a link, is not copied and is named.
// A venv (.venv, venv) names the clone by absolute path, so it is never copied, only named: a check that needs one makes
// its own there (uv run, or python3 -m venv and an install). What names the clone in PATH, PYTHONPATH, NODE_PATH,
// VIRTUAL_ENV and UV_PROJECT_ENVIRONMENT is taken out of the check's environment; any other variable that holds a path
// in it (NODE_OPTIONS, UV_PROJECT) is kept and named on the verdict. An editable install of the clone in an
// environment outside it is not seen: it would run the clone's code.
// Submodules are not filled.
// A shallow or partial clone, or one with a filter that needs the remote, can end in exit 2: that is the clone, not a PR.
// The git and gh calls that use the network end after 3 minutes; the check itself has no time limit.
// --find, after a red run: the base alone first, then a binary search for the PR from which the check is red; the
// prefix it ends on is run again before a PR is named.
// A PR from a fork is refused without --allow-fork, since the check would run its code here.
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, closeSync, constants as fsConstants, cpSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync } from 'node:fs';
import { constants, tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { takeSlot } from '../../../scripts/lib/heavy-slot.mjs';
import { cleanEnv } from '../../../scripts/lib/tested-trees.mjs';
import { GIT_SAFE } from '../../../scripts/safety-lines.mjs';

const USAGE = "usage: combine.mjs -C <clone> --check '<command>' [--find] [--allow-fork] <PR number|branch> <PR number|branch> [...]";
const DEPS = new Set(['node_modules', '.venv', 'venv']);
const MANIFEST = /(^|\/)(package(-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/; // no Python file: a venv is never copied
const MERGE_CONFIG = ['-c', 'user.name=combine', '-c', 'user.email=combine@localhost', '-c', 'commit.gpgsign=false'];
const TAIL = 40; // lines of a red check's output shown
const NET_MS = 3 * 60_000; // a dead fetch must not hold a signal for ever: spawnSync blocks its handler

class Stop extends Error {}
const stop = (why) => { throw new Stop(why); };
let shallow = false;
let doubt = false; // a merge or a history read failed: what a shallow clone can cause by itself
const gitStop = (why) => { doubt = true; stop(why); };

const run = (cmd, args, cwd, timeout) => spawnSync(cmd, args, { cwd, timeout, encoding: 'utf8', env: { ...cleanEnv(), GIT_TERMINAL_PROMPT: '0' }, maxBuffer: 256 << 20 });
const gitIn = (dir, ...args) => run('git', [...GIT_SAFE, '-C', dir, ...args], undefined, ['fetch', 'ls-remote'].includes(args[0]) ? NET_MS : undefined);
const why = (r) => r.stderr?.trim() || r.error?.message || `exit ${r.status}`;
const git = (dir, ...args) => {
  const r = gitIn(dir, ...args);
  if (r.status !== 0) (['merge-base', 'diff'].includes(args[0]) ? gitStop : stop)(`git ${args.join(' ')}: ${why(r)}`);
  return r.stdout.trimEnd();
};
const contains = (dir, a, b) => {
  const r = gitIn(dir, 'merge-base', '--is-ancestor', a, b);
  if (r.status !== 0 && r.status !== 1) gitStop(`git merge-base --is-ancestor ${a} ${b}: ${why(r)}`);
  return r.status === 0;
};
const changed = (dir, from, to) => git(dir, 'diff', '--name-only', '--no-renames', '-z', from, to).split('\0').filter(Boolean);

function parse(argv) {
  const opts = { dir: '.', heads: [], find: false, fork: false, check: '' };
  const value = (i) => (argv[i] === undefined || argv[i].startsWith('-') ? stop(USAGE) : argv[i]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-C') opts.dir = value(++i);
    else if (a === '--check') opts.check = value(++i);
    else if (a === '--find') opts.find = true;
    else if (a === '--allow-fork') opts.fork = true;
    else if (a.startsWith('-') || !a) stop(USAGE);
    else opts.heads.push(a);
  }
  if (!opts.check.trim() || !opts.heads.length) stop(USAGE);
  if (opts.heads.length === 1) stop('one head only: there is nothing to combine');
  const heads = opts.heads.map((a) => (/^#?\d+$/.test(a)
    ? { name: `#${a.replace('#', '')}`, pr: a.replace('#', ''), ref: `refs/pull/${a.replace('#', '')}/head` }
    : { name: a, ref: `refs/heads/${a}` }));
  const twice = heads.find((h, i) => heads.findIndex((o) => o.ref === h.ref) !== i);
  if (twice) stop(`${twice.name} is given twice`);
  return { ...opts, heads };
}

// What gh says about a PR, read before anything is fetched or run.
function readPr(src, head, allowFork) {
  const r = run('gh', ['pr', 'view', head.pr, '--json', 'headRefOid,isCrossRepository,state'], src, NET_MS);
  if (r.status !== 0) {
    if (/Could not resolve to a PullRequest/.test(r.stderr ?? '')) stop(`no PR ${head.name} in this repo`);
    stop(`could not read PR ${head.name}: gh: ${why(r)}`);
  }
  let pr;
  try { pr = JSON.parse(r.stdout); } catch { /* below */ }
  if (!/^[0-9a-f]{40,64}$/.test(pr?.headRefOid ?? '') || typeof pr.isCrossRepository !== 'boolean') stop(`could not read PR ${head.name}: gh printed no head`);
  if (pr.state !== 'OPEN') stop(`PR ${head.name} is ${pr.state}, not open: leave it out`);
  if (pr.isCrossRepository && !allowFork) {
    stop(`PR ${head.name} comes from a fork: the check would run its code on this machine. Read its diff, then pass --allow-fork`);
  }
  head.oid = pr.headRefOid;
}

// The throwaway clone with every head fetched from origin and the remote then removed. Returns the base's name and sha.
function makeClone(src, repo, heads) {
  let url = git(src, 'remote', 'get-url', 'origin');
  if (!url.includes(':') && !isAbsolute(url)) url = resolve(src, url);
  const common = git(src, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  const cloned = run('git', [...GIT_SAFE, 'clone', '-q', '--shared', '--no-checkout', '--no-tags', '-c', 'core.hooksPath=/dev/null', '--', common, repo]);
  if (cloned.status !== 0) stop(`git clone: ${why(cloned)}`);
  git(repo, 'remote', 'set-url', 'origin', url);
  // ls-remote matches a ref by its tail, so the names are compared whole.
  const listed = git(repo, 'ls-remote', '--symref', 'origin', 'HEAD', ...heads.map((h) => h.ref)).split('\n');
  const main = listed.map((l) => /^ref: refs\/heads\/(.+)\tHEAD$/.exec(l)?.[1]).find(Boolean);
  if (!main) stop('origin names no default branch');
  const there = new Set(listed.map((l) => l.split('\t')[1]));
  for (const h of heads) if (!there.has(h.ref)) stop(h.pr ? `origin has no ${h.ref} for PR ${h.name}` : `no branch ${h.name} on origin`);
  git(repo, 'fetch', '-q', '--no-tags', 'origin', `+refs/heads/${main}:refs/combine/base`, ...heads.map((h, i) => `+${h.ref}:refs/combine/${i}`));
  git(repo, 'remote', 'remove', 'origin');
  for (const [i, h] of heads.entries()) {
    const got = git(repo, 'rev-parse', `refs/combine/${i}^{commit}`);
    if (h.oid && h.oid !== got) stop(`PR ${h.name} moved while it was read (gh ${h.oid}, origin ${got}): run it again`);
    h.oid = got;
  }
  return { name: `origin/${main}`, oid: git(repo, 'rev-parse', 'refs/combine/base^{commit}') };
}

const real = (p) => { try { return realpathSync.native(p); } catch { return p; } };
const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino;

// Where `p` is inside the clone (or a linked worktree's main clone), by file identity, so another spelling of the path
// (a link, another letter case) counts: its path from that root, else null. The path is read as written first (a tracked
// link the batch may change), then as it resolves (a link into the middle of the clone).
function inClone(roots, p) {
  const under = (at) => {
    const rest = [];
    for (;;) {
      try {
        const there = statSync(at);
        if (roots.some((r) => sameFile(there, r.stat))) return join(...rest, '.');
      } catch { /* not there: kept as written */ }
      if (dirname(at) === at) return null;
      rest.unshift(basename(at));
      at = dirname(at);
    }
  };
  return under(resolve(p)) ?? under(real(resolve(p)));
}

// Runs `change` with `path`'s owner able to write it, then puts its mode back.
function unlocked(path, change) {
  const mode = lstatSync(path).mode & 0o7777;
  if (!(mode & 0o200)) chmodSync(path, mode | 0o200);
  try { change(); } finally { if (!(mode & 0o200)) chmodSync(path, mode); }
}

// Each link in the copy of `from` (a real folder) means what it meant there: into the throwaway clone when that is in
// the clone, else the same outside place.
function repoint(roots, repo, from, copy) {
  for (const e of readdirSync(copy, { withFileTypes: true })) {
    const [there, path] = [join(from, e.name), join(copy, e.name)];
    if (e.isDirectory()) repoint(roots, repo, there, path);
    if (!e.isSymbolicLink()) continue;
    const to = readlinkSync(there);
    // Read as written, so a tracked link on the way is the batch's; as the OS resolves it only where that is another
    // place (a `..` after a linked folder).
    const written = resolve(from, to);
    const raw = isAbsolute(to) ? to : `${from}${sep}${to}`;
    const found = real(raw);
    const target = found === raw || found === real(written) ? written : found;
    const rel = inClone(roots, target);
    const meant = rel === null ? target : join(repo, rel);
    if (!isAbsolute(to) && resolve(copy, to) === meant) continue;
    unlocked(copy, () => {
      unlinkSync(path);
      symlinkSync(meant, path);
    });
  }
}

// The caller's environment for the check, without what names the clone (an activated venv, a path to its packages): that
// would run the clone's code. A relative entry is kept: the check reads it from the throwaway clone.
function checkEnv(roots, notes) {
  const env = cleanEnv();
  const ours = (p) => isAbsolute(p) && inClone(roots, p) !== null;
  for (const k of ['PATH', 'PYTHONPATH', 'NODE_PATH']) {
    if (!env[k]) continue;
    const kept = env[k].split(delimiter).filter((p) => !ours(p));
    if (kept.length) env[k] = kept.join(delimiter);
    else delete env[k];
  }
  for (const k of ['VIRTUAL_ENV', 'UV_PROJECT_ENVIRONMENT']) if (ours(env[k] ?? '')) delete env[k];
  // PWD and OLDPWD are the shell's own. <clone>-private or <clone>.old is another folder. A path may follow a flag or a scheme: --require=<path>, -I<path>, file://<path>.
  const names = (v) => roots.some((r) => v.split(r.path).slice(1).some((rest) => !/^(?:[\w-]|\.\w)/.test(rest))) || v.split(/[\s=:;,'"]+/).some((p) => p.includes('/') && ours(p.slice(p.indexOf('/'))));
  const kept = Object.keys(env).filter((k) => !['PATH', 'PYTHONPATH', 'NODE_PATH', 'PWD', 'OLDPWD'].includes(k) && names(env[k])).sort();
  if (kept.length) notes.add(`note: these variables of the caller name the clone and reach the check, which may then read the clone's code: ${kept.join(', ')}`);
  return env;
}

// The nearest folder that exists on the way to `dir` is really inside `repo`: nothing is written through a link.
function staysIn(repo, dir) {
  let at = dir;
  for (;;) {
    try { lstatSync(at); break; } catch { at = dirname(at); }
  }
  const to = real(at);
  try { return statSync(to).isDirectory() && (to === repo || to.startsWith(repo + sep)); } catch { return false; }
}

// The clone's ignored node_modules folders, copied into the throwaway one. `notes` gets a line for each dependency folder
// left out.
function copyDeps(roots, repo, notes) {
  const src = roots[0].path;
  const present = (p) => { try { lstatSync(p); return true; } catch { return false; } };
  const left = (rel, because) => notes.add(`note: ${rel} is not copied: ${because}`);
  for (const d of git(src, 'ls-files', '-z', '-o', '-i', '--exclude-standard', '--directory').split('\0')) {
    const rel = d.replace(/\/$/, '');
    const parts = rel.split('/');
    // A venv is the ignored entry itself or holds a pyvenv.cfg; else it is a source folder of that name.
    const at = parts.findIndex((p, i) => DEPS.has(p) && (p === 'node_modules' || i === parts.length - 1 || present(join(src, ...parts.slice(0, i + 1), 'pyvenv.cfg'))));
    if (at < 0) continue;
    const dep = parts.slice(0, at + 1).join('/');
    if (parts[at] !== 'node_modules') { left(dep, 'a venv names the clone by absolute path; a check that needs one makes its own (uv run, or python3 -m venv and an install)'); continue; }
    if (dep !== rel) { left(dep, 'it is partly tracked, so its untracked packages are missing'); continue; }
    if (!staysIn(repo, join(repo, dirname(rel)))) { left(rel, 'the batch made its parent folder a link'); continue; }
    if (present(join(repo, rel))) { left(rel, 'the batch commits files there'); continue; }
    // A folder that is itself a link (a shared install) is copied from what it points at.
    const from = real(join(src, rel));
    if (!lstatSync(from).isDirectory()) { left(rel, 'it is no folder (a file, or a link to nothing)'); continue; }
    mkdirSync(join(repo, dirname(rel)), { recursive: true });
    cpSync(from, join(repo, rel), { recursive: true, verbatimSymlinks: true, mode: fsConstants.COPYFILE_FICLONE });
    repoint(roots, repo, from, join(repo, rel));
  }
}

// A check can leave folders nothing may delete from; make each writable. Links are never followed.
function writable(dir) {
  try {
    const { mode } = lstatSync(dir);
    if ((mode & 0o700) !== 0o700) chmodSync(dir, mode | 0o700);
    for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) writable(join(dir, e.name));
  } catch { /* gone, or not ours: the removal says what is left */ }
}

let work = ''; // the folder this run made
let child = null;
const killCheck = () => {
  if (!child?.pid) return;
  try { process.kill(-child.pid, 'SIGKILL'); } catch { /* the group is gone */ }
};
// Never changes the verdict: what cannot be removed is named.
const remove = () => {
  if (!work) return;
  try {
    writable(work);
    rmSync(work, { recursive: true, force: true, maxRetries: 3 });
  } catch (e) {
    console.error(`combine: left behind, remove it by hand: ${work} (${e.message})`);
  }
  work = '';
};

// checkout -f and clean -ffdx must reach the throwaway clone only: a check that moved or linked it away would let git
// climb into another repo.
function reset(repo, at) {
  const folder = (p) => { try { return lstatSync(p).isDirectory(); } catch { return false; } };
  if (!folder(repo) || !folder(join(repo, '.git'))) stop('the check moved or replaced the throwaway clone: nothing further is run');
  writable(repo);
  const own = [`--git-dir=${join(repo, '.git')}`, `--work-tree=${repo}`];
  git(repo, ...own, 'checkout', '-q', '-f', '--detach', at);
  git(repo, ...own, 'clean', '-q', '-f', '-f', '-d', '-x');
}

// One run of the check on the commit `at`, on a clean checkout, in a heavy-check slot. Returns its exit code and the
// end of its output.
async function runCheck(roots, repo, at, check, notes) {
  const src = roots[0].path;
  reset(repo, at);
  copyDeps(roots, repo, notes);
  const release = await takeSlot({ label: 'combine check', cwd: src });
  const log = join(work, 'check.log');
  const fd = openSync(log, 'w');
  try {
    // Its own process group, so a background process it leaves, or a killed run, takes the whole group with it.
    child = spawn('sh', ['-c', check], { cwd: repo, env: checkEnv(roots, notes), stdio: ['ignore', fd, fd], detached: true });
    const code = await new Promise((res) => {
      child.on('error', () => res(127));
      child.on('exit', (c, sig) => res(c ?? 128 + (constants.signals[sig] ?? 0)));
    });
    killCheck();
    child = null;
    return { code, tail: readFileSync(log, 'utf8').trimEnd().split('\n').slice(-TAIL).join('\n') };
  } finally {
    closeSync(fd);
    release();
  }
}

async function main() {
  const { dir, heads, check, find, fork } = parse(process.argv.slice(2));
  const src = realpathSync(git(resolve(dir), 'rev-parse', '--show-toplevel'));
  if (git(src, 'rev-parse', '--is-shallow-repository') === 'true') shallow = true;
  for (const h of heads) if (h.pr) readPr(src, h, fork);
  // The clone first; then, from a linked worktree, the main clone its dependencies may link into.
  const common = git(src, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  const roots = [src, ...(basename(common) === '.git' ? [dirname(common)] : [])].map((p) => ({ path: real(p), stat: statSync(p) }));
  const temp = real(tmpdir());
  if (inClone(roots, temp) !== null) stop(`the temp folder ${temp} is inside the clone: set TMPDIR outside it`);
  work = mkdtempSync(join(temp, 'onscope-combine.'));
  const repo = join(work, 'repo');
  const base = makeClone(src, repo, heads);
  for (const h of heads) if (contains(repo, h.oid, base.oid)) stop(`${h.name} is already in ${base.name}: leave it out`);
  for (const a of heads) {
    for (const b of heads) if (a !== b && contains(repo, a.oid, b.oid)) console.log(`stacked: ${b.name} contains ${a.name}`);
  }

  // Merge all before any run: a conflict anywhere means no check.
  git(repo, 'checkout', '-q', '-f', '--detach', base.oid);
  const at = [base.oid]; // at[n]: the base with the first n heads
  for (const [i, h] of heads.entries()) {
    const r = gitIn(repo, ...MERGE_CONFIG, 'merge', '-q', '--no-ff', '--no-edit', '--no-verify-signatures', h.oid);
    if (r.status !== 0) {
      const files = git(repo, 'diff', '--name-only', '--diff-filter=U', '-z').split('\0').filter(Boolean);
      if (!files.length) gitStop(`${h.name} could not be merged: ${why(r)}`);
      const since = (oid) => git(repo, 'merge-base', base.oid, oid);
      const sides = [
        { name: `the base (${base.name})`, files: new Set(changed(repo, since(h.oid), base.oid)) },
        ...heads.slice(0, i).map((e) => ({ name: e.name, files: new Set(changed(repo, since(e.oid), e.oid)) })),
      ];
      console.log(`conflict: ${h.name} does not merge (${h.oid}); no check run`);
      for (const f of files) {
        const by = sides.filter((s) => s.files.has(f)).map((s) => s.name);
        console.log(`  ${f}: ${by.length ? `changed by ${by.join(', ')}` : 'no earlier side changes it by this name (a rename?)'}`);
      }
      return 3;
    }
    at.push(git(repo, 'rev-parse', 'HEAD'));
  }

  const listed = [`base: ${base.name} ${base.oid}`, ...heads.map((h) => `${h.name} ${h.oid}`), `check: ${check}`];
  const deps = changed(repo, base.oid, at.at(-1)).filter((f) => MANIFEST.test(f));
  if (deps.length) listed.push(`note: the batch changes ${deps.join(', ')}; the copied installed dependencies are the clone's, not the batch's`);
  const notes = new Set();
  const runAt = (commit) => runCheck(roots, repo, commit, check, notes);
  const started = Date.now();
  const all = await runAt(at.at(-1));
  const took = `${Math.round((Date.now() - started) / 1000)} s`;
  if (all.code === 0) {
    console.log(['combined check: green', ...listed, ...notes, `exit 0 (${took}); covers these commits only: run it again when a head or the base moves`].join('\n'));
    return 0;
  }
  console.error(all.tail);
  console.log([`combined check: red (exit ${all.code})`, ...listed, ...notes].join('\n'));
  const searches = Math.ceil(Math.log2(heads.length));
  if (!find) {
    console.log(`which side is red is not known: --find costs up to ${searches + 2} more runs (the base, the search, one to confirm), about ${took} each`);
    return 1;
  }
  const alone = await runAt(base.oid);
  if (alone.code !== 0) {
    console.log(`the base is red: ${base.name} fails the check on its own (exit ${alone.code}); no PR is blamed`);
    return 1;
  }
  let green = 0;
  let red = heads.length;
  while (red - green > 1) {
    const mid = (green + red) >> 1;
    if ((await runAt(at[mid])).code === 0) green = mid;
    else red = mid;
  }
  // Any one red may be chance (the first run's, or one in the search): the prefix is red twice before a PR is named.
  if ((await runAt(at[red])).code === 0) {
    console.log(`not reproduced: the batch up to ${heads[red - 1].name} passed when run again, so no PR is named; the check is unsteady`);
    return 1;
  }
  const before = heads.slice(0, red - 1).map((h) => h.name);
  console.log(`red from ${heads[red - 1].name} on: green with ${before.length ? before.join(', ') : 'the base alone'}, red once ${heads[red - 1].name} is added`);
  return 1;
}

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => {
    killCheck();
    remove();
    process.exit(128 + constants.signals[sig]);
  });
}
process.on('exit', remove); // takeSlot ends the process itself when memory is under its hard minimum (#1343)
let code = 2;
try {
  code = await main();
} catch (e) {
  console.error(`combine: not checked: ${e instanceof Stop ? e.message : e.stack ?? e}`);
  if (shallow && doubt) console.error('combine: this clone is shallow, which alone can cause this (the clone, not a PR): git fetch --unshallow, then run again');
} finally {
  remove();
}
process.exitCode = code; // not process.exit: a piped verdict is written whole
