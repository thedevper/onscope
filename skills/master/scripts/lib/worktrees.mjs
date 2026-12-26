// Worker worktrees (#476): what a finished one holds, its removal, a sweep of every one under the registered repos,
// and node_modules for a new one by APFS clone. A worktree goes only by plain `git worktree remove` (never --force,
// never the Trash: the Trash gives no space back until emptied), and only when it is clean, every commit of its HEAD
// is in the default branch by content (a squash or rebase merge counts, also when the default branch edited
// those files again since and still holds what the branch added) and no session works in it. Its branch stays.
// Native checked first (Claude Code 2.1.330): `claude rm` gates on pushed, not merged, and knows only the sessions
// still listed; worktree.symlinkDirectories shares one node_modules, so a worker's npm install would write into the
// main clone's; .worktreeinclude copies file by file.
//
//   node worktrees.mjs sweep [--dry-run] [--repo <path>]…   every worktree with its size and state; removes the
//                                                           clean merged idle ones, the build output of the idle ones
//                                                           it keeps (#792), names the rest (default repos:
//                                                           the registered ones, <onscope data>/broker.json)
//   node worktrees.mjs deps [<worktree>]                    clone the main clone's node_modules into it
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { readJson } from '../../../../scripts/lib/io.mjs';
import { configDir, dataDir, home, real, under } from '../../../../scripts/lib/paths.mjs';
import { alive, liveSessions, quiet, readStarts } from '../../../../scripts/lib/sessions.mjs';
import { sameStart } from '../../../../scripts/lib/proc.mjs';
import { which } from '../../../../scripts/lib/tools.mjs';
import { ended } from '../../../../scripts/lib/wake.mjs';
import { readRegistry } from '../registry.mjs';
import { claudePointer, claudeTypesOnly } from '../../../../scripts/lib/claude-types.mjs';

let GIT;
let GIT_ENV;
// git's own folder and node's, then the system folders; no system config, no hooks, no fsmonitor (as worker.mjs runs it),
// and no signature check, whose gpg.program a worker's repo config names (#572: the broker's watch reads worker trees).
const gitEnv = () => (GIT_ENV ??= { PATH: [...new Set([dirname(GIT ??= which('git')), dirname(real(process.execPath)), '/usr/bin', '/bin'])].join(':'), HOME: quiet(() => real(home()), process.env.HOME ?? ''), GIT_CONFIG_NOSYSTEM: '1', ...(process.env.LANG ? { LANG: process.env.LANG } : {}) });
// The limit of a git call that names none: none by default (worker.mjs --sweep and --end wait as long as git takes); the
// morning report sets one (#1013: under launchd, git on a repo on an external volume the job has no privacy grant for
// waits in open() with no error, so only a timeout ends it). SIGKILL, so a git that ignores SIGTERM still ends.
let TIMEOUT;
export const gitTimeout = (ms) => (TIMEOUT = ms);
// A time (ms since epoch) after which no git call starts, and no running one outlasts: the morning report's total
// budget, so many slow repos cannot add their per-call limits up to minutes (#1014). undefined: none.
let DEADLINE;
export const gitDeadline = (at) => (DEADLINE = at);
export function git(args, raw = false, timeout = TIMEOUT, env = gitEnv(), input = undefined) {
  if (DEADLINE !== undefined) {
    const left = DEADLINE - Date.now();
    if (left <= 0) throw Object.assign(new Error('git skipped: time budget spent'), { reason: 'the report\'s time budget was spent before this read' });
    timeout = timeout === undefined ? left : Math.min(timeout, left);
  }
  const res = spawnSync((GIT ??= which('git')), ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'log.showSignature=false', ...args], { encoding: 'utf8', env, timeout, killSignal: 'SIGKILL', input, maxBuffer: 256 * 1024 * 1024 });
  if (res.status !== 0) {
    let i = 0;
    while (i < args.length && args[i].startsWith('-')) i += args[i] === '-C' || args[i] === '-c' ? 2 : 1;
    const reason = res.error?.code === 'ETIMEDOUT' ? `git timed out after ${Math.ceil(timeout / 1000)} s` : (res.stderr || res.error?.message || '').trim();
    throw Object.assign(new Error(`git ${args[i] ?? ''} failed: ${reason}`), { reason, status: res.status, stdout: res.stdout });
  }
  return raw ? res.stdout : res.stdout.trim();
}
// The 3-way merge of `ours` and `theirs` over `base`: the tree it gives and the files it could not merge. Exit 1 is a
// conflict; any other failure is thrown, such as a git older than 2.40, which takes no --merge-base.
export function mergeTree(repo, base, ours, theirs) {
  let out;
  try {
    out = git(['-C', repo, 'merge-tree', '--write-tree', '--name-only', '-z', `--merge-base=${base}`, ours, theirs], true);
  } catch (err) {
    if (err.status !== 1 || !err.stdout) throw err;
    out = err.stdout;
  }
  const [tree, ...rest] = out.split('\0');
  return { tree, conflicts: rest.slice(0, rest.indexOf('')) };
}
const first = (err) => (err.reason || err.message).split('\n')[0].slice(0, 160);

// The main working tree of the repo that `dir` belongs to.
export function mainTree(dir) {
  const common = realpathSync.native(git(['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir']));
  return basename(common) === '.git' ? dirname(common) : realpathSync.native(git(['-C', dir, 'rev-parse', '--show-toplevel']));
}

// Every linked worktree of `repo` as git worktree list lists it (the main one left out): { path, head, branch,
// locked (its reason, '' for none; undefined when not locked) }.
export function worktreeList(repo) {
  const out = [];
  let cur;
  for (const f of git(['-C', repo, 'worktree', 'list', '--porcelain', '-z'], true).split('\0')) {
    if (f.startsWith('worktree ')) out.push((cur = { path: f.slice(9) }));
    else if (!cur) continue;
    else if (f.startsWith('HEAD ')) cur.head = f.slice(5);
    else if (f.startsWith('branch ')) cur.branch = f.slice(7);
    else if (/^locked(?: |$)/.test(f)) cur.locked = f.slice(7);
  }
  return out.slice(1);
}

// The lock Claude Code puts on a session's worktree while it runs, as read on 2026-11-18:
// "claude session <name> (pid <pid> start <its start in UTC, as ps lstart prints it>)".
export function sessionLock(reason) {
  const m = /^claude session (\S+) \(pid (\d+) start (.+)\)$/.exec(reason ?? '');
  return m ? { name: m[1], pid: Number(m[2]), start: m[3].replace(/\s+/g, ' ') } : null;
}
// Its process still runs: that pid, started at that time. A start in any other form than ps prints cannot tell a
// reused pid apart, so a live pid then counts as held. A lock whose process is gone is stale (#476: 14 such locks
// outlived their sessions by up to two weeks). A pid ps did not list counts as gone only when signal 0 agrees: a ps
// that failed or timed out (an empty Map) is no proof the process is gone.
export function lockHeld({ pid, start }, starts = readStarts([pid])) {
  if (!starts.has(pid)) return alive(pid);
  return (sameStart(pid, start, starts) || !/^[A-Z][a-z]{2} [A-Z][a-z]{2} \d{1,2} \d\d:\d\d:\d\d \d{4}$/.test(start));
}

// The uncommitted changes in checkout `top` (NUL-separated status, untracked files and submodules counted, ignored
// files not), leaving out nested worktrees under .claude/worktrees/ unless `all` (a removal counts them: git would
// delete them with it; --adopt's check of the owner's checkout does not).
export function uncommitted(top, { all = false } = {}) {
  const parts = git(['-c', 'diff.ignoreSubmodules=none', '-C', top, 'status', '--porcelain', '-z', '--untracked-files=all', '--ignore-submodules=none'], true).split('\0');
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i];
    if (!e) continue;
    const paths = [e.slice(3), ...(/^(?:[RC].|.[RC])/.test(e) ? [parts[++i] ?? ''] : [])];
    if (e.startsWith('?? ') && claudePointer(top, paths[0])) continue; // #1386: Claude Code wrote it
    if (all || !paths.every((p) => p.startsWith('.claude/worktrees/'))) out.push(e.slice(0, 3) + paths.join(' <- '));
  }
  return out;
}
// #1387: what `a..b` changes, per file, as the merge script compares a squash with its PR: the added and removed lines
// of git diff -U0 without line numbers and blob ids, which a moved base changes. Modes and the kind of change count too;
// a file that is not text (binary, a submodule) has no lines, so its blobs before and after count instead. A rename is a
// delete and an add.
export function changedLines(repo, a, b) {
  const raw = git(['-C', repo, 'diff-tree', '-r', '-z', '--no-renames', '--no-abbrev', '--ignore-submodules=none', a, b], true).split('\0');
  const files = new Map();
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [oldMode, newMode, oldBlob, newBlob, status] = raw[i].slice(1).split(' ');
    const path = raw[i + 1];
    const diff = git(['-C', repo, '--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', '--inter-hunk-context=0', '--ignore-submodules=none', '-U0', a, b, '--', path], true);
    const binary = oldMode === '160000' || newMode === '160000' || /^Binary files .* differ$/m.test(diff);
    const all = diff.split('\n');
    const hunk = all.findIndex((l) => l.startsWith('@@'));
    files.set(path, {
      kind: `${status} ${oldMode} ${newMode}`,
      blobs: binary ? `${oldBlob} ${newBlob}` : '',
      lines: binary || hunk < 0 ? [] : all.slice(hunk).filter((l) => !/^(@@|index )/.test(l)),
    });
  }
  return files;
}
// The first thing by which change `got` (changedLines) is not the reviewed change `own`, '' when they are equal.
export function firstDifference(own, got) {
  const short = (l) => (l === undefined ? 'nothing' : JSON.stringify(l.slice(0, 80)));
  for (const path of [...new Set([...own.keys(), ...got.keys()])].sort()) {
    const name = JSON.stringify(path);
    const [x, y] = [own.get(path), got.get(path)];
    if (!x) return `it also changes ${name}`;
    if (!y) return `it does not change ${name}`;
    if (x.kind !== y.kind) return `${name} differs in mode or kind of change (reviewed ${x.kind}, merged ${y.kind})`;
    if (x.blobs !== y.blobs) return `${name} is not text and its content before or after differs`;
    for (let i = 0; i < Math.max(x.lines.length, y.lines.length); i++) {
      if (x.lines[i] !== y.lines[i]) return `${name}: the reviewed head has ${short(x.lines[i])} where it has ${short(y.lines[i])}`;
    }
  }
  return '';
}
// Folders an install or build makes again, when a package.json sits beside them (no .cache: tokens live there).
const REMADE = new Set(['node_modules', '.next', '.nuxt', '.svelte-kit', '.turbo', 'dist', 'build', 'out', 'coverage', '.parcel-cache']);
// Python's caches, which running the code or its tools makes again wherever they sit (no package.json beside them; #652).
const PY_CACHE = new Set(['__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache']);
// Same bytes (or the same link) at `a` and `b`: a .worktreeinclude copy of the main clone's file.
function sameFile(a, b) {
  const [x, y] = [a, b].map((f) => quiet(() => lstatSync(f), null));
  if (!x || !y) return false;
  if (x.isSymbolicLink() && y.isSymbolicLink()) return readlinkSync(a) === readlinkSync(b);
  return x.isFile() && y.isFile() && x.size === y.size && readFileSync(a).equals(readFileSync(b));
}
// The ignored paths of checkout `top` that git worktree remove would delete for good (a .env, a local database,
// settings.local.json; master review of #485): all but those under a REMADE folder whose parent folder holds a package.json
// (the top or a workspace package, so an install or build makes it again; master review 2 of #485), Python's caches
// (PY_CACHE folders anywhere, and a .pyc/.pyo beside its .py; #652) and files
// byte-equal to the main clone's at the same path. A wholly ignored folder is one entry ending in /, and counts when
// it holds a file.
// Whether folder `d` holds anything but folders, at any depth; an unreadable one counts as holding.
function holdsFile(d) {
  try {
    return readdirSync(d, { withFileTypes: true }).some((x) => !x.isDirectory() || holdsFile(join(d, x.name)));
  } catch {
    return true;
  }
}
export function ignoredLost(top, main = quiet(() => mainTree(top), '')) {
  const parts = git(['-C', top, 'status', '--porcelain', '-z', '--ignored=matching', '--untracked-files=all'], true).split('\0');
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i];
    if (/^(?:[RC].|.[RC])/.test(e)) i++; // its source path follows
    if (!e.startsWith('!! ')) continue;
    const p = e.slice(3);
    const dirs = p.split('/').filter(Boolean);
    if (!p.endsWith('/')) dirs.pop();
    if (dirs.some((d, i) => REMADE.has(d) && existsSync(join(top, ...dirs.slice(0, i), 'package.json')))) continue;
    // A loose .pyc beside its .py comes back too; a sourceless one may be the only copy.
    if (dirs.some((d) => PY_CACHE.has(d)) || (/\.py[co]$/.test(p) && quiet(() => lstatSync(join(top, p.slice(0, -1))).isFile(), false))) continue;
    if (main && main !== top && !p.endsWith('/') && sameFile(join(top, p), join(main, p))) continue;
    if (p.endsWith('/') && !holdsFile(join(top, p))) continue; // an empty folder loses nothing
    if (claudeTypesOnly(top, p)) continue;
    out.push(p);
  }
  return out;
}
// #792: build output a kept worktree can lose, as `git status --ignored` lists a wholly ignored folder: a REMADE folder
// beside a package.json, Flutter's .dart_tool/ and build/ beside a pubspec.yaml, Rust's target/ beside a Cargo.toml,
// Gradle's build/ and .gradle/ beside a build or settings script. Never a tracked file: a folder git lists whole holds
// none. Removed for good, as git worktree remove would (the Trash gives no space back); { kib, folders } of what went,
// or with dryRun of what would.
const BUILD_MARKERS = [
  [(d) => REMADE.has(d), ['package.json']],
  [(d) => d === '.dart_tool' || d === 'build', ['pubspec.yaml']],
  [(d) => d === 'target', ['Cargo.toml']],
  [(d) => d === 'build' || d === '.gradle', ['build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts']],
];
export function pruneBuilt(top, { dryRun = false } = {}) {
  if (foreignRepo(top) !== undefined) return { kib: 0, folders: [] }; // its git status would go into that repo
  const parts = git(['-C', top, 'status', '--porcelain', '-z', '--ignored=matching', '--untracked-files=normal'], true).split('\0');
  const folders = [];
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i];
    if (/^(?:[RC].|.[RC])/.test(e)) i++;
    if (!e.startsWith('!! ') || !e.endsWith('/')) continue;
    const p = e.slice(3, -1);
    const name = basename(p);
    const beside = join(top, dirname(p));
    if (BUILD_MARKERS.some(([is, marks]) => is(name) && marks.some((m) => existsSync(join(beside, m))))) folders.push(`${p}/`);
  }
  let kib = 0;
  const gone = [];
  for (const f of folders) {
    const k = sizeKiB(join(top, f));
    if (!dryRun && quiet(() => (rmSync(join(top, f), { recursive: true, force: true }), false), true)) continue;
    kib += k ?? 0;
    gone.push(f);
  }
  return { kib, folders: gone };
}
export const builtText = (b, dryRun) => (b?.folders.length ? `; ${dryRun ? 'would remove' : 'removed'} its build output (${human(b.kib)}: ${b.folders.slice(0, 5).join(', ')}${b.folders.length > 5 ? ', …' : ''})` : '');
const some = (n, what, list) => `it holds ${n} ${what}${n > 1 ? 's' : ''} (${list.slice(0, 5).join(', ')}${n > 5 ? ', …' : ''})`;
// Why worktree `at` is not clean enough to remove, '' when it is: uncommitted or untracked changes (nested worktrees
// too), or ignored files that would be lost (ignoredLost). With `scratch` (worker.mjs --end, which moves it to the Trash
// first: #510), untracked or ignored files under a top-level tmp/ that git tracks nothing in are no work.
// tmp/ is the worker's own scratch: git tracks nothing in it and it holds no repo of its own (a clone made there keeps
// its own uncommitted work). A find that fails counts as a repo.
export const scratchFree = (at) => {
  if (git(['-C', at, 'ls-files', '--', 'tmp'], true).trim() !== '') return false;
  const r = spawnSync('find', [join(at, 'tmp'), '-name', '.git', '-print', '-quit'], { encoding: 'utf8', timeout: 30e3 });
  return r.status === 0 && r.stdout.trim() === '';
};
// A gitlink whose folder holds a repo git status would go into, to run the programs its config names (a clean filter): a
// worker that made one would run code here (#1240). Known, so not foreign, is only a submodule that origin's default branch
// or the main clone's HEAD has at that path, with its git dir inside the clone's own: a sandboxed worker can write a git
// dir there, but neither of those refs. (An untracked repo is no such case: git status only names it, measured.)
export function foreignRepo(at) {
  const common = real(git(['-C', at, 'rev-parse', '--path-format=absolute', '--git-common-dir']).trim());
  const known = (p) => ['refs/remotes/origin/HEAD', 'HEAD'].some((ref) => quiet(() => git(['-C', common, 'ls-tree', '-z', '--full-tree', ref, '--', p], true), '').startsWith('160000 '));
  return git(['-C', at, 'ls-files', '-s', '-z'], true).split('\0').filter((l) => l.startsWith('160000 ')).map((l) => l.slice(l.indexOf('\t') + 1)).find((p) => {
    const dot = join(at, p, '.git');
    const st = quiet(() => lstatSync(dot), null);
    if (!st) return false; // not checked out: git status does not go in
    if (!known(p)) return true;
    const to = st.isFile() && /^gitdir: (.+)$/m.exec(readFileSync(dot, 'utf8'))?.[1];
    return !to || !under(quiet(() => real(resolve(at, p, to)), '/'), common);
  });
}
export function dirtyLine(at, { scratch = false } = {}) {
  let dirty;
  let lost;
  try {
    const repo = foreignRepo(at);
    if (repo !== undefined) return `it holds a git repo of its own at ${JSON.stringify(repo)}, which git status would run programs from: look at it by hand, and run no git status there`;
    dirty = uncommitted(at, { all: true });
    lost = ignoredLost(at);
    if (scratch && (dirty.some((e) => e.startsWith('?? tmp/')) || lost.some((p) => p.startsWith('tmp/'))) && scratchFree(at)) {
      dirty = dirty.filter((e) => !/^\?\? tmp\//.test(e));
      lost = lost.filter((p) => !p.startsWith('tmp/'));
    }
  } catch (err) {
    return `its status could not be read (${first(err)})`;
  }
  return [dirty.length ? some(dirty.length, 'uncommitted or untracked change', dirty) : '', lost.length ? `${some(lost.length, 'ignored file', lost)} that no install, build or main-clone copy gives back` : ''].filter(Boolean).join('; ');
}

// Another worktree of `repo` inside worktree `at` (a real path): git worktree remove would delete it with its parent.
export function nestedIn(repo, at) {
  return worktreeList(repo).find((x) => {
    const p = quiet(() => real(x.path), x.path);
    return p !== at && under(p, at);
  });
}
// No branch keeps a detached HEAD's commits once the worktree (and its HEAD's reflog) goes: --end and the sweep keep it.
export const DETACHED = 'its HEAD is detached, so no branch would keep its commits';

// The sessions that may work in a worktree: the live session files and every session claude agents --json lists that
// has not ended (a background job between turns has no session file). { error } when either cannot be read: a failed
// read is never "none live" (master review of #485).
export function readLive(cfg = configDir()) {
  try {
    readdirSync(join(cfg, 'sessions'));
  } catch (err) {
    return { error: `the session files could not be read (${first(err)})` };
  }
  let r;
  let list;
  try {
    r = spawnSync(which('claude'), ['agents', '--json'], { encoding: 'utf8', timeout: 15000 });
    list = JSON.parse(r.stdout);
  } catch (err) {
    r ??= { error: err };
  }
  if (r.status !== 0 || !Array.isArray(list)) return { error: `claude agents --json could not be read (${(r.stderr || r.error?.message || `exit ${r.status}`).trim().split('\n')[0].slice(0, 160)})` };
  return [...liveSessions(cfg), ...list.filter((a) => a && typeof a.cwd === 'string' && !ended(a))];
}
export const who = (s) => `session ${s.name || s.sessionId}${s.pid ? ` (pid ${s.pid})` : ''}`;

// The default branch of the repo `dir` is in: origin's (fetched first), else the local one. { ref, failed: <the fetch's
// error, '' when it worked>, note: <a line to tell the owner, '' for none> }. Throws when there is none. One resolver for
// a worker's base, --end's merged check and the sweep, so the three never judge against different branches.
export function defaultBase(dir) {
  let note = '';
  let env;
  try {
    git(['-C', dir, 'remote', 'get-url', 'origin']);
    try {
      // The owner's own environment, as their own git fetch runs: the cut-down one leaves out the system config and the
      // PATH that a keychain or gh credential helper needs (master review 5). A network that hangs ends at 60 s, and a
      // credential prompt fails at once. A repo location set in the environment would point -C elsewhere: left out.
      // Never into a submodule, whose own config names programs (#1240).
      env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
      for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY']) delete env[k];
      // A host-key, passphrase or hardware-key prompt fails at once instead of waiting out the 60 s (master review 6);
      // an ssh command the owner set (in the environment or core.sshCommand) is theirs, left as it is.
      if (!env.GIT_SSH_COMMAND && !env.GIT_SSH && !quiet(() => git(['-C', dir, 'config', 'core.sshCommand'], false, undefined, env), '')) env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes';
      git(['-C', dir, 'fetch', '-q', '--no-recurse-submodules', 'origin'], false, 60_000, env);
    } catch (err) {
      note = first(err);
    }
  } catch {} // no origin: the local default branch
  let head = '';
  let guessed = '';
  let named = '';
  try {
    head = git(['-C', dir, 'symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD']);
  } catch {
    // origin/HEAD unset (a clone made without it, or removed): origin itself names its default branch, which may be
    // neither main nor master (master review 7). Asked with the fetch's environment and limit.
    // Not after a failed fetch: origin did not answer, and asking again could wait out another 60 s (master review 8).
    if (env && note) guessed = 'the fetch above failed';
    else if (env) {
      try {
        const m = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(git(['-C', dir, 'ls-remote', '--symref', 'origin', 'HEAD'], false, 60_000, env));
        if (m) head = named = `origin/${m[1]}`;
        else guessed = 'origin named no default branch';
      } catch (err) {
        guessed = first(err);
      }
    }
  }
  for (const ref of [head, 'origin/main', 'origin/master', 'main', 'master'].filter(Boolean)) {
    try {
      git(['-C', dir, 'rev-parse', '--verify', '-q', `${ref}^{commit}`]);
    } catch {
      continue;
    }
    // origin named a branch this clone has no ref for (a single-branch clone fetches only its own): said, never taken
    // silently (master review 8).
    const guess = guessed
      ? `Note: origin/HEAD is not set and origin could not be asked for its default branch (${guessed}), so the worktree starts from ${ref}, which may not be the default branch. Tell the owner in one line.\n`
      : named && ref !== named
        ? `Note: origin names ${named.slice('origin/'.length)} as its default branch, but this clone has no ${named} (a single-branch clone fetches only its own branch), so the worktree starts from ${ref}, which is not the default branch. Tell the owner in one line.\n`
        : '';
    if (!note) return { ref, note: guess, failed: '' };
    const date = quiet(() => git(['-C', dir, 'log', '-1', '--format=%cd', '--date=format:%Y-%m-%d %H:%M', ref]), 'an unknown date');
    return { ref, failed: note, note: `Note: git fetch origin failed (${note}), so the worktree may be out of date: it starts from ${ref} as last fetched, whose newest commit is from ${date}. Tell the owner in one line.\n${guess}` };
  }
  throw new Error(`no default branch found in ${dir} (origin/HEAD, main or master)`);
}

// How many commits of checkout `top`'s HEAD hold work that `ref` lacks, by content: every path any commit in
// ref..HEAD touched (merges by their combined diff, no rename detection) must be the same in HEAD and in `ref`. A
// squash or rebase merge counts as in, also when `ref` edited those files again since (landed below); a local revert
// of landed work does not. Throws when it cannot tell (master reviews 6-9); a landed check that fails counts as not
// landed. The sweep's judge, worker.mjs's --end and --adopt all ask this (#504).
export function unmerged(top, ref) {
  const a = ahead(top, ref);
  return a.n && quiet(() => landed(top, ref, a), false) ? 0 : a.n;
}

// The count `n` of commits in ref..HEAD that touched a path in `differ` (the touched paths that differ between HEAD
// and `ref`); `commits` maps each commit to the paths it touched.
function ahead(top, ref) {
  git(['-C', top, 'rev-parse', '--verify', '-q', `${ref}^{commit}`]);
  const shallow = quiet(() => git(['-C', top, 'rev-parse', '--is-shallow-repository']), '') === 'true';
  const base = shallow && spawnSync((GIT ??= which('git')), ['-C', top, 'merge-base', ref, 'HEAD'], { env: gitEnv(), timeout: TIMEOUT, killSignal: 'SIGKILL' });
  if (base?.error) throw base.error;
  if (base && base.status !== 0) {
    throw new Error(`the clone is shallow and its history no longer reaches ${ref}; git fetch --unshallow there restores it`);
  }
  const all = ['-c', 'diff.ignoreSubmodules=none', '-C', top];
  const commits = new Map();
  for (const chunk of git([...all, 'log', '--topo-order', '--no-renames', '--ignore-submodules=none', '--diff-merges=combined', '--name-only', '-z', '--format=%x01%H', `${ref}..HEAD`], true).split('\x01').slice(1)) {
    const [head, ...names] = chunk.split('\0');
    if (names[0]?.startsWith('\n')) names[0] = names[0].slice(1);
    const id = head.trim();
    const paths = commits.get(id) ?? new Set();
    for (const p of names) if (p) paths.add(p);
    commits.set(id, paths);
  }
  const touched = new Set([...commits.values()].flatMap((p) => [...p]));
  if (!touched.size) return { n: 0, commits, differ: new Set() };
  const differ = new Set(git([...all, 'diff', '--no-renames', '--ignore-submodules=none', '--name-only', '-z', ref, 'HEAD'], true).split('\0').filter((p) => touched.has(p)));
  return { n: [...commits.values()].filter((p) => [...p].some((x) => differ.has(x))).length, commits, differ };
}

// Whether checkout `top`'s HEAD adds nothing to `ref` though ahead counts commits: `ref` edited a landed path
// again after a squash or rebase merge (#497). Taken when merging HEAD into `ref` leaves `ref`'s tree as it is, or
// when a patch of `ref` matches it (every commit patch-equal to one in `ref`, a rebase merge; HEAD's whole change
// since the fork equal to one commit of `ref`, a squash merge) and that change still undoes cleanly on `ref`'s tree,
// so `ref` holds what HEAD added: a later revert in `ref`, or a merge commit's own content, stays. A local revert of
// landed work matches none. `a` is ahead's. Throws when git fails.
function landed(top, ref, { commits }) {
  const at = ['-c', 'diff.ignoreSubmodules=none', '--literal-pathspecs', '-C', top];
  // Merging `rev` into `into` (from `base`, else their merge base) leaves `into` as it is. A conflict exits 1: not held.
  const holds = (into, rev, base) => quiet(() => git([...at, 'merge-tree', '--write-tree', ...(base ? [`--merge-base=${base}`] : []), into, rev]), '') === git([...at, 'rev-parse', `${into}^{tree}`]);
  if (!holds(ref, 'HEAD') && !patched(at, ref)) return false;
  // Each of HEAD's own commits whose change `ref` held, by merge or by patch, at one of its commits since the fork that
  // touched those files (it may have edited them again since): what HEAD changed after it must merge cleanly into that
  // commit or a later one. This only refuses more; the check above has taken HEAD's whole change already. A local
  // revert of landed work (whole or in part, also when `ref` edited that file before or after it landed, and with more
  // commits after it) changes HEAD back from it, which a merge from the fork cannot see, since the branch's net change
  // is then only what `ref` already has.
  const fork = git([...at, 'merge-base', ref, 'HEAD']);
  const head = git([...at, 'rev-parse', 'HEAD']);
  for (const [c, touched] of commits) {
    // `ref` itself first: most landed branches pass here, and the scan below runs only for what does not.
    if (c === head || !touched.size || holds(ref, 'HEAD', c)) continue;
    const after = git([...at, 'diff', '--no-renames', '--name-only', '-z', c, 'HEAD'], true).split('\0').filter(Boolean);
    const by = git([...at, 'log', '--topo-order', '--reverse', '--format=%H', '--no-renames', `${fork}..${ref}`, '--', ...touched, ...after], true).split('\n').filter(Boolean);
    // c's own change, not its state: a revert's state is the fork's, which every commit of `ref` would hold.
    const i = by.findIndex((m) => holds(m, c, `${c}^`) || undoes(at, m, `${c}^`, c));
    // From there on (a commit before it lacks c's change, so undoing c would look held).
    if (i >= 0 && !by.slice(i).some((m) => holds(m, 'HEAD', c))) return false;
  }
  return true;
}

// HEAD's change since its fork from `ref` is in `ref` by patch (a rebase or squash whose merge conflicts with later edits).
function patched(at, ref) {
  const fork = git([...at, 'merge-base', ref, 'HEAD']);
  const paths = git([...at, 'diff', '--no-renames', '--name-only', '-z', fork, 'HEAD'], true).split('\0').filter(Boolean);
  const ids = (patch) => git([...at, 'patch-id', '--stable'], true, undefined, gitEnv(), patch).split('\n').map((l) => l.split(' ')[0]).filter(Boolean);
  const [mine] = ids(git([...at, 'diff', ...DIFF, fork, 'HEAD'], true));
  const matched = !/^\+/m.test(git([...at, 'cherry', ref, 'HEAD'])) || (Boolean(mine) && ids(git([...at, 'log', '-p', ...DIFF, `${fork}..${ref}`, '--', ...paths], true)).includes(mine));
  return matched && undoes(at, ref, fork, 'HEAD');
}

const DIFF = ['--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--binary']; // a binary change by its bytes

// The change from..to undoes on `into`'s tree, without context lines (`into` may have edited around them).
function undoes(at, into, from, to) {
  const dir = mkdtempSync(join(tmpdir(), 'onscope-landed-'));
  try {
    const env = { ...gitEnv(), GIT_INDEX_FILE: join(dir, 'index') };
    git([...at, 'read-tree', into], false, undefined, env);
    const undo = spawnSync(GIT, [...at, 'apply', '--cached', '--check', '-R', '--unidiff-zero'], { input: git([...at, 'diff', ...DIFF, '-U0', from, to], true), encoding: 'utf8', env, timeout: TIMEOUT, killSignal: 'SIGKILL' });
    if (undo.error) throw undo.error;
    return undo.status === 0;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The first of the live sessions `live` whose folder is `at` or inside it.
export const liveIn = (live, at) => live.find((x) => typeof x.cwd === 'string' && under(quiet(() => real(x.cwd), x.cwd), at));

// Worktree `e` (a worktreeList entry) of `repo`: { keep: <why> } when it must stay, else { remove: true }. `base` is
// defaultRef's answer for the repo (or { error }), `live` the live sessions, `workers` the registry's entries.
export function judge(repo, e, { base, live = [], workers = [] }) {
  const at = quiet(() => real(e.path), e.path);
  if (!existsSync(at)) return { keep: 'its folder is gone (git worktree prune drops the entry)' };
  const w = workers.find((x) => typeof x.worktree === 'string' && quiet(() => real(x.worktree), x.worktree) === at);
  if (w) return { keep: `worker ${w.name} is registered for it (worker.mjs --end ${w.name} ends it first)` };
  if (!Array.isArray(live)) return { keep: `${live.error}, so no session can be shown not to work in it` };
  const s = liveIn(live, at);
  if (s) return { keep: `${who(s)} works in it` };
  const n = nestedIn(repo, at);
  if (n) return { keep: `worktree ${n.path} sits inside it` };
  if (e.locked !== undefined) {
    const lock = sessionLock(e.locked);
    if (!lock) return { keep: `it is locked (${e.locked || 'no reason given'})` };
    if (lockHeld(lock)) return { keep: `its lock's process ${lock.pid} (session ${lock.name}) still runs` };
  }
  // `idle`: no session, worker, lock or nested worktree keeps it, only its own work: its build output may go (#792).
  const dirty = dirtyLine(at);
  if (dirty) return { keep: dirty, idle: true };
  if (!e.branch) return { keep: DETACHED, idle: true };
  if (base.error) return { keep: `its work cannot be checked (${base.error})`, idle: true };
  let missing;
  try {
    missing = unmerged(at, base.ref);
  } catch (err) {
    return { keep: `cannot tell whether its work is in ${base.ref} (${first(err)})`, idle: true };
  }
  if (missing) return { keep: `${missing} commit${missing === 1 ? '' : 's'} hold changes ${base.ref} lacks${base.failed ? `; origin could not be fetched (${base.failed}), so ${base.ref} may be out of date` : ''}`, idle: true };
  // `stale`: origin could not be fetched, so the merge was judged against the ref as last fetched. That can only miss a
  // merge (never invent one), so it still may go, but a report says so (#1000).
  return { remove: true, ...(base.failed ? { stale: base.failed } : {}) };
}

// #1386: the untracked tsconfig.json files Claude Code wrote would make git worktree remove refuse: they go first, each
// read again as it goes. Its types are ignored files, which the removal takes with it.
export function dropPointers(at) {
  for (const e of git(['-C', at, 'status', '--porcelain', '-z', '--untracked-files=all'], true).split('\0')) {
    if (e.startsWith('?? ') && claudePointer(at, e.slice(3))) rmSync(join(at, e.slice(3)));
  }
}
// Removes worktree `e` of `repo` that judge passed: a stale session lock is cleared first, re-read so a session that
// started meanwhile keeps it, then plain git worktree remove, so git itself refuses anything left. {} when removed,
// else { keep }.
export function removeTree(repo, e, live = readLive()) {
  const now = worktreeList(repo).find((x) => x.path === e.path);
  if (!now) return { keep: 'git no longer lists it' };
  if (now.head !== e.head || now.branch !== e.branch) return { keep: 'its HEAD moved since it was checked' };
  if (!Array.isArray(live)) return { keep: `${live.error}, so no session can be shown not to work in it` };
  const at = quiet(() => real(e.path), e.path);
  const s = liveIn(live, at);
  if (s) return { keep: `${who(s)} started in it meanwhile` };
  const n = nestedIn(repo, at);
  if (n) return { keep: `worktree ${n.path} sits inside it` };
  const dirty = dirtyLine(at);
  if (dirty) return { keep: dirty };
  if (now.locked !== undefined) {
    const lock = sessionLock(now.locked);
    if (!lock || lock.pid !== sessionLock(e.locked)?.pid || lockHeld(lock)) return { keep: `it was locked again (${now.locked})` };
    try {
      git(['-C', repo, 'worktree', 'unlock', e.path]);
    } catch {}
  }
  try {
    dropPointers(at);
    git(['-C', repo, 'worktree', 'remove', e.path]);
    return {};
  } catch (err) {
    if (now.locked) quiet(() => git(['-C', repo, 'worktree', 'lock', '--reason', now.locked, e.path]));
    return { keep: first(err) };
  }
}

// Disk use of `dir` in KiB (du -sk), null when it cannot be read.
export function sizeKiB(dir) {
  const r = spawnSync('/usr/bin/du', ['-sk', dir], { encoding: 'utf8', timeout: 300_000 });
  const n = Number(/^(\d+)/.exec(r.stdout ?? '')?.[1]);
  return Number.isFinite(n) ? n : null;
}
export const human = (k) => (k == null ? '?' : k >= 1048576 ? `${(k / 1048576).toFixed(1)} GB` : k >= 1024 ? `${Math.round(k / 1024)} MB` : `${k} KB`);

// Worktrees Claude Code made: under the repo's .claude/worktrees/, or locked by a claude session anywhere else.
const claudeMade = (repo, e) => under(quiet(() => real(e.path), e.path), join(repo, '.claude', 'worktrees')) || Boolean(sessionLock(e.locked));

// Every worktree Claude Code made under `repos`, judged and, unless dryRun, removed when it may go. Rows of
// { repo, path, branch, kib, removed, keep }. `read` reads the live sessions (readLive), once to judge and again
// before each removal; a read that fails keeps every worktree.
// `sizes: false` leaves out du (up to 300 s a worktree) for a caller that prints no size (the morning report).
export function sweep(repos, { dryRun = false, read = readLive, live = read(), workers = [], sizes = true } = {}) {
  const rows = [];
  for (const r of repos) {
    let repo;
    let list;
    try {
      repo = mainTree(r);
      list = worktreeList(repo).filter((e) => claudeMade(repo, e));
    } catch (err) {
      rows.push({ repo: r, error: `cannot list its worktrees (${first(err)})` });
      continue;
    }
    if (!list.length) continue;
    let base;
    try {
      base = defaultBase(repo);
    } catch (err) {
      base = { error: first(err) };
    }
    for (const e of list) {
      const kib = sizes ? sizeKiB(e.path) : null;
      const v = judge(repo, e, { base, live, workers });
      const done = v.remove && !dryRun ? removeTree(repo, e, read()) : v;
      // #792: an idle worktree that stays loses its build output; a session that started in it meanwhile keeps it.
      const fresh = v.idle && !dryRun ? read() : live;
      const idle = v.idle && Array.isArray(fresh) && !liveIn(fresh, quiet(() => real(e.path), e.path));
      const built = idle ? quiet(() => pruneBuilt(e.path, { dryRun }), undefined) : undefined;
      rows.push({ repo, path: e.path, branch: e.branch?.replace(/^refs\/heads\//, ''), kib, removed: Boolean(v.remove && !dryRun && !done.keep), may: Boolean(v.remove), ...(v.stale ? { stale: v.stale } : {}), keep: done.keep, ...(built?.folders.length ? { built } : {}) });
    }
  }
  return rows;
}

// The lockfiles that pin node_modules; a clone needs every one present in either tree present in both and the same
// (sameLock).
const LOCKS = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'];
// Lockfiles `a` and `b` (Buffers) pin the same tree: the same bytes, or for npm's two the same JSON once the root
// package's own version (top level and packages[""]) is left out, all a single-package release bump changes (#623;
// a workspace package's own version still counts as a difference).
function sameLock(f, a, b) {
  if (!a || !b) return false;
  if (a.equals(b)) return true;
  if (f !== 'package-lock.json' && f !== 'npm-shrinkwrap.json') return false;
  const bare = (buf) => {
    const j = JSON.parse(buf);
    delete j.version;
    if (j.packages?.['']) delete j.packages[''].version;
    return JSON.stringify(j);
  };
  return quiet(() => bare(a) === bare(b), false);
}
// Mount type of the filesystem holding `p` (the longest mount point above it), from mount(8); '' when unknown.
function fsType(p) {
  let best = '';
  let type = '';
  for (const l of quiet(() => spawnSync('/sbin/mount', [], { encoding: 'utf8', timeout: 5000 }).stdout, '').split('\n')) {
    const m = /^.+? on (.+) \(([^,)]+)/.exec(l);
    if (m && under(p, m[1]) && m[1].length >= best.length) [best, type] = [m[1], m[2]];
  }
  return type;
}

// node_modules for worktree `tree` from its main clone's, by APFS copy-on-write (cp -c: blocks are shared until a
// file changes). { cloned: <from> } or { skip: <why> }; on a skip the repo's own install runs as before.
export function cloneDeps(tree, { platform = process.platform, devOf = (p) => statSync(p).dev } = {}) {
  const at = realpathSync.native(git(['-C', tree, 'rev-parse', '--show-toplevel']));
  const main = mainTree(at);
  if (main === at) return { skip: 'it is the main clone itself' };
  const dst = join(at, 'node_modules');
  const src = join(main, 'node_modules');
  if (quiet(() => lstatSync(dst), null)) return { skip: `${dst} is already there` };
  if (!existsSync(src)) return { skip: `the main clone has no node_modules (${src})` };
  // A linked one would be copied as the link, so the worker's install would write into what the main clone uses.
  if (lstatSync(src).isSymbolicLink()) return { skip: `the main clone's node_modules is a symbolic link (${src}), which a clone would share` };
  const read = (d, f) => quiet(() => readFileSync(join(d, f)), null);
  const locks = LOCKS.filter((f) => read(main, f) || read(at, f));
  if (!locks.length) return { skip: 'no lockfile, so the main clone\'s node_modules may not fit' };
  const differs = locks.filter((f) => !sameLock(f, read(main, f), read(at, f)));
  if (differs.length) return { skip: `${differs.join(', ')} differ${differs.length === 1 ? 's' : ''} from the main clone's` };
  // cp -c silently copies in full where it cannot clone (man cp), so it runs only within one APFS volume.
  if (platform !== 'darwin') return { skip: 'copy-on-write clone is set up for macOS (APFS) only' };
  if (devOf(main) !== devOf(at) || fsType(at) !== 'apfs') return { skip: 'the worktree and the main clone are not on one APFS volume' };
  // Copied into the worktree's own git folder (<main>/.git/worktrees/<id>, on the main clone's volume) and moved in
  // whole: one left by a killed copy is never an untracked file, and git worktree remove deletes it with the folder.
  const tmp = join(realpathSync.native(git(['-C', at, 'rev-parse', '--absolute-git-dir'])), `onscope-node_modules-${process.pid}`);
  try {
    const r = spawnSync('/bin/cp', ['-c', '-R', src, tmp], { encoding: 'utf8', timeout: 600_000 });
    if (r.status !== 0) return { skip: `cp -c failed (${(r.stderr || r.error?.message || `exit ${r.status}`).trim().split('\n')[0]})` };
    renameSync(tmp, dst);
    return { cloned: src };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// The repos registered for workers (broker.json "repos"), each by its real path; one that cannot be resolved stays as
// written, so a sweep names it instead of skipping it.
export const registeredRepos = () => (readJson(join(dataDir(), 'broker.json'))?.repos ?? []).filter((r) => typeof r === 'string').map((r) => quiet(() => realpathSync.native(r), r));

// What a sweep prints: one line per worktree (removed, would go, or kept with why), then the totals.
export function sweepText(rows, dryRun = false) {
  let out = '';
  let freed = 0;
  let left = 0;
  let built = 0;
  let cleaned = 0;
  for (const x of rows) {
    if (x.error) out += `${x.repo}: ${x.error}\n`;
    else if (x.removed) (freed += x.kib ?? 0), (out += `removed  ${human(x.kib).padStart(7)}  ${x.path} (branch ${x.branch} kept)\n`);
    else if (x.may && dryRun) out += `would go ${human(x.kib).padStart(7)}  ${x.path} (clean, merged, idle)\n`;
    else (left += x.kib ?? 0), (out += `kept     ${human(x.kib).padStart(7)}  ${x.path}: ${x.keep}${builtText(x.built, dryRun)}\n`);
    if (x.built?.folders.length && !dryRun) (built += x.built.kib), (left -= x.built.kib), cleaned++;
  }
  const builtTotal = cleaned ? `, build output removed from ${cleaned} kept (${human(built)})` : '';
  const would = rows.filter((x) => x.may && dryRun);
  const kept = rows.filter((x) => !x.removed && !x.error && !(x.may && dryRun)).length;
  return out + (dryRun ? `${would.length} would go (${human(would.reduce((n, x) => n + (x.kib ?? 0), 0))}), ${kept} kept (${human(left)}); nothing removed (--dry-run)\n` : `${rows.filter((x) => x.removed).length} removed (${human(freed)} freed), ${kept} kept (${human(left)})${builtTotal}\n`);
}
export const depsText = (r) => (r.cloned ? `cloned node_modules from ${r.cloned} (copy-on-write); run the repo's install as usual, it only fills in what differs\n` : `no clone: ${r.skip}; run the repo's install as usual\n`);

function main(argv) {
  const { values: o, positionals: [cmd, ...rest] } = parseArgs({ args: argv, allowPositionals: true, options: { 'dry-run': { type: 'boolean' }, repo: { type: 'string', multiple: true } } });
  if (cmd === 'deps') {
    if (rest.length > 1) throw new Error('deps takes one worktree');
    process.stdout.write(depsText(cloneDeps(rest[0] ?? process.cwd())));
    return;
  }
  if (cmd !== 'sweep' || rest.length) throw new Error('usage: worktrees.mjs sweep [--dry-run] [--repo <path>]… | worktrees.mjs deps [<worktree>]');
  const repos = o.repo ?? registeredRepos();
  if (!repos.length) throw new Error('no registered repos (broker.json) and no --repo given');
  process.stdout.write(sweepText(sweep(repos, { dryRun: o['dry-run'], workers: readRegistry().workers ?? [] }), o['dry-run']));
}

if (import.meta.url === quiet(() => pathToFileURL(realpathSync.native(process.argv[1])).href, '')) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`worktrees: ${err.message}\n`);
    process.exit(1);
  }
}
