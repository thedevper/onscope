// docs/judge.md, the delete row: the backup the broker makes itself before a delete the approvals judge allowed runs.
// planBackup() says what the delete could lose (shown to both models); makeBackup() copies it to a new folder outside
// the worktree and checks the copy. Either throws when a part cannot be read, copied or checked: no backup, no allow.
// A backup folder holds manifest.json, files/ (paths from the worktree's root), staged/ (staged versions of files) and
// commits.bundle (commits no remote has). Restoring: docs/judge.md.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { gitDirs, realPath } from '../gate.mjs';
import { GIT_TRUE, gitOut } from './judge-deploys.mjs';
import { under } from './paths.mjs';
import { cleanEnv } from './tested-trees.mjs';

export const MAX_BYTES = 200 * 1024 * 1024;
export const MAX_FILES = 5000;
export const KEEP_DAYS = 14;
const sha = (data) => createHash('sha256').update(data).digest('hex');
// A name that is not UTF-8 is decoded with U+FFFD and then names no file, or another one: refused, never read as gone.
const utf8 = (s) => {
  if (s.includes('\uFFFD')) throw new Error('a file name that is not UTF-8');
  return s;
};
const nul = (s) => utf8(s).split('\0').filter(Boolean);

// Everything at a path, as entries { rel, from, type, mode, size | to }: links as links, never followed.
function walk(from, rel, out, limits) {
  if (Date.now() > limits.deadline) throw new Error('no time left');
  utf8(rel);
  let st;
  try {
    st = lstatSync(from);
  } catch (err) {
    throw new Error(err.code === 'ENOENT' ? `${rel} is not there` : `${rel} cannot be read (${err.code})`);
  }
  if (out.has(rel)) return;
  const mode = st.mode & 0o777;
  if (st.isSymbolicLink()) out.set(rel, { rel, from, type: 'link', to: utf8(readlinkSync(from)) });
  else if (st.isDirectory()) {
    out.set(rel, { rel, from, type: 'dir', mode });
    for (const name of readdirSync(from).sort()) walk(join(from, name), join(rel, name), out, limits);
  } else if (st.isFile()) {
    out.set(rel, { rel, from, type: 'file', mode, size: st.size, mtimeMs: st.mtimeMs });
    limits.bytes += st.size;
  } else throw new Error(`${rel} is no file, folder or link`);
  if (out.size > (limits.files ?? MAX_FILES)) throw new Error(`more than ${MAX_FILES} files`);
  if (limits.bytes > MAX_BYTES) throw new Error(`more than ${MAX_BYTES / 1024 / 1024} MB`);
}

// What a delete could lose. `del`: judgeGate's reading of it ({ prog, args, words, paths, cwd }).
export function planBackup(del, worktree, deadline) {
  const root = realPath(worktree);
  const files = new Map();
  const limits = { bytes: 0, deadline };
  const add = (from) => {
    const rel = relative(root, from);
    if (!rel || !under(from, root)) throw new Error('a target is not inside the worktree');
    // Through a link the source, or the copy's own path, would be another folder's.
    if (realPath(dirname(from)) !== dirname(from)) throw new Error(`${rel} is behind a link`);
    walk(from, rel, files, limits);
  };
  if (del.prog !== 'git') {
    // The path as rm walks it: the folder above by its real path, the last part as it is (a link is the link), but
    // with a slash or a dot at its end what it leads to.
    for (const p of del.paths) add(/(^|\/)\.{0,2}$/.test(p) ? realPath(p) : join(realPath(dirname(p)), basename(p)));
    return { root, files: [...files.values()], staged: [], tips: [], published: [], bytes: limits.bytes };
  }
  // A git delete: its words are not read for what it loses; everything a git delete can take is kept (the rest is in
  // the commits), and for git clean the untracked files under its paths.
  const git = (args, input) => gitOut(root, args, { deadline, input });
  if (del.args[0] === 'branch' && del.args.includes('-r')) throw new Error('a remote-tracking branch is not backed up');
  if (existsSync(join(gitDirs(root).common, 'info', 'grafts'))) throw new Error('the repo has a grafts file, which hides commits');
  const index = new Map();
  for (const l of nul(git(['ls-files', '-s', '-z']))) {
    const tab = l.indexOf('\t'); // the first one: a name can hold more
    const path = l.slice(tab + 1);
    const [mode, id, stage] = l.slice(0, tab).split(' ');
    if (mode === '160000') throw new Error('the repo has a submodule, whose changes are not copied');
    if (stage !== '0') throw new Error('a merge is not finished');
    index.set(path, { id, mode });
  }
  if (nul(git(['ls-files', '-v', '-z'])).some((l) => /^([a-z]|S) /.test(l))) throw new Error('git is told to skip a changed file (assume-unchanged or skip-worktree)');
  const addIfThere = (rel) => {
    try {
      lstatSync(join(root, rel));
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return; // a deleted file: nothing to lose
      throw err;
    }
    add(join(root, rel));
  };
  const diff = ['--name-only', '--no-renames', '--no-ext-diff', '-z', 'HEAD', '--'];
  nul(git(['diff', ...diff])).forEach(addIfThere);
  const staged = nul(git(['diff', '--cached', ...diff])).filter((p) => index.has(p)).map((rel) => ({ rel, ...index.get(rel) }));
  // The staged versions count toward the same limits as the files.
  if (staged.length + files.size > MAX_FILES) throw new Error(`more than ${MAX_FILES} files`);
  if (staged.length) limits.bytes += git(['cat-file', '--batch-check=%(objectsize)'], staged.map((s) => `${s.id}\n`).join('')).split('\n').reduce((n, size) => n + Number(size), 0);
  if (Number.isNaN(limits.bytes)) throw new Error('the size of a staged file cannot be read');
  if (limits.bytes > MAX_BYTES) throw new Error(`more than ${MAX_BYTES / 1024 / 1024} MB`);
  limits.files = MAX_FILES - staged.length;
  if (del.args[0] === 'clean') {
    const all = del.args.some((t) => /^-[a-zA-Z]*x/.test(t));
    for (const p of del.words.length ? del.words : ['.']) {
      const found = nul(gitOut(del.cwd, ['ls-files', '--others', '--full-name', '-z', ...(all ? [] : ['--exclude-standard']), '--', p], { deadline }));
      // git may read the word another way than the disk does (letter case on macOS): an empty list proves nothing.
      if (!found.length && lstatSync(resolve(del.cwd, p), { throwIfNoEntry: false })) throw new Error(`${p} is there, but git lists nothing to delete under it`);
      found.forEach(addIfThere);
    }
  } else {
    // A reset, checkout, restore or stash pop overwrites an untracked (or ignored) file that stands where the index, a
    // named revision or a stash entry (its third parent holds the untracked files) has one.
    const trees = ['HEAD'];
    const stash = del.args[0] === 'stash';
    const entries = stash && git(['for-each-ref', 'refs/stash']) ? git(['log', '-g', '--format=%H', 'refs/stash', '--']).split('\n').filter(Boolean) : [];
    for (const w of [...del.words, ...entries].flatMap((x) => (stash ? [x, `${x}^3`] : [x]))) {
      if (!stash && /\.\.\.|:/.test(w)) throw new Error(`${w} is not read as a revision`);
      try {
        trees.push(git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${w}^{tree}`]).trim());
      } catch (err) {
        if (!/exited (1|128)$/.test(err.message)) throw err; // a path, no revision
      }
      if (!stash) trees.push(...git(['for-each-ref', '--format=%(objectname)', `refs/remotes/*/${w}`]).split('\n').filter(Boolean));
    }
    // Compared without case, as macOS finds files.
    const there = new Set();
    const above = new Set();
    for (const paths of [[...index.keys()], ...[...new Set(trees)].map((t) => nul(git(['ls-tree', '-r', '--name-only', '--full-tree', '-z', t])))]) {
      for (const p of paths) {
        const low = p.toLowerCase();
        there.add(low);
        for (let d = dirname(low); d !== '.' && !above.has(d); d = dirname(d)) above.add(d);
      }
    }
    for (const p of nul(git(['ls-files', '--others', '-z']))) {
      const low = p.replace(/\/$/, '').toLowerCase();
      let hit = there.has(low) || above.has(low);
      for (let d = dirname(low); !hit && d !== '.'; d = dirname(d)) hit = there.has(d);
      if (hit) addIfThere(p.replace(/\/$/, ''));
    }
  }
  // HEAD, every local branch and every stash entry; those with a commit no remote has go into the bundle.
  const refs = git(['for-each-ref', '--format=%(objectname) %(refname)', 'refs/heads', 'refs/stash']).split('\n').filter(Boolean).map((l) => l.split(' '));
  const tips = [{ name: 'HEAD', id: git(['rev-parse', '--verify', 'HEAD']).trim() }, ...refs.filter(([, r]) => r !== 'refs/stash').map(([id, r]) => ({ name: r.slice('refs/'.length), id }))];
  if (refs.some(([, r]) => r === 'refs/stash')) git(['log', '-g', '--format=%H', 'refs/stash', '--']).split('\n').filter(Boolean).forEach((id, n) => tips.push({ name: `stash/${n}`, id }));
  const published = [...new Set(git(['for-each-ref', '--format=%(objectname)', 'refs/remotes']).split('\n').filter(Boolean))];
  const only = new Set(git(['rev-list', '--stdin'], [...tips.map((t) => t.id), ...published.map((id) => `^${id}`), ''].join('\n')).split('\n'));
  return { root, files: [...files.values()], staged, tips: tips.map((t) => ({ ...t, bundled: only.has(t.id) })), published, bytes: limits.bytes };
}

// The plan as both models are shown it.
export function planText(plan) {
  const names = plan.files.map((e) => e.rel);
  return [
    `backup: right before the command runs, onscope itself copies what it could delete to a folder outside the worktree and checks the copy; if that fails, the command does not run`,
    `files and folders copied: ${names.length} (${plan.bytes} bytes, staged versions included): ${JSON.stringify(names.slice(0, 20))}${names.length > 20 ? ' and more' : ''}`,
    ...(plan.tips.length ? [`git state kept: ${plan.staged.length} staged files, HEAD, ${plan.tips.filter((t) => t.name.startsWith('heads/')).length} local branches and ${plan.tips.filter((t) => t.name.startsWith('stash/')).length} stash entries`] : []),
  ].join('\n');
}

// Moves a folder to the Trash, never a hard delete; whether it went.
export function toTrash(path, deadline = Infinity) {
  for (const [bin, ...args] of [['trash'], ['gio', 'trash']]) {
    spawnSync(bin, [...args, path], { stdio: 'ignore', timeout: Math.max(1, Math.min(5000, deadline - Date.now())) });
    if (!existsSync(path)) return true;
  }
  try {
    if (process.platform === 'darwin') renameSync(path, join(homedir(), '.Trash', basename(path)));
  } catch {}
  return !existsSync(path);
}
// Backups older than KEEP_DAYS go to the Trash (their folder names start with the time they were made); the ones that could not. None is started after
// `deadline`: the next backup's sweep takes them.
export function sweepBackups(dir, deadline = Infinity, now = Date.now()) {
  const old = readdirSync(dir).filter((n) => /^\d{13}-/.test(n) && now - Number(n.slice(0, 13)) > KEEP_DAYS * 86_400_000);
  return old.filter((n) => Date.now() < deadline && !toTrash(join(dir, n), deadline));
}

// The commits no remote has, as a bundle: made from an empty repo in the backup folder that borrows the worker's
// objects, so nothing is written to the worker's repo; then unpacked there again, which checks the whole pack.
function bundle(plan, at, deadline) {
  const tips = plan.tips.filter((t) => t.bundled);
  if (!tips.length) return;
  const tmp = join(at, 'tmp.git');
  const file = join(at, 'commits.bundle');
  const git = (args, input) => gitOut(at, args, { deadline, input });
  git(['init', '-q', '--bare', '--template=', tmp]);
  mkdirSync(join(tmp, 'objects', 'info'), { recursive: true });
  writeFileSync(join(tmp, 'objects', 'info', 'alternates'), `${join(realPath(gitDirs(plan.root).common), 'objects')}\n`);
  const own = (args, input) => git([`--git-dir=${tmp}`, ...args], input);
  own(['update-ref', '--stdin'], tips.map((t) => `create refs/backup/${t.name} ${t.id}\n`).join(''));
  own(['bundle', 'create', '-q', file, '--all', '--stdin'], plan.published.map((id) => `^${id}\n`).join(''));
  if (statSync(file).size > MAX_BYTES) throw new Error(`the commits take more than ${MAX_BYTES / 1024 / 1024} MB`);
  const got = new Set(own(['bundle', 'unbundle', file]).split('\n'));
  const lost = tips.find((t) => !got.has(`${t.id} refs/backup/${t.name}`));
  if (lost) throw new Error(`${lost.name} is not in the bundle`);
  rmSync(tmp, { recursive: true, force: true }); // this call's own empty repo
}

// Makes the backup of a delete under `dir` and checks it; its folder. A failure takes the part made so far to the Trash and throws.
export function makeBackup(del, { dir, worktree, worker, command, deadline }) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // A backup can hold secrets (.env): never in a folder a git repo would commit or a sync by git would carry.
  let repo = true;
  try {
    gitOut(dir, ['rev-parse', '--git-dir'], { deadline });
  } catch (err) {
    if (!/exited 128$/.test(err.message)) throw err;
    repo = false;
  }
  const at = join(dir, `${Date.now()}-${process.pid}-${String(worker).replace(/[^\w-]/g, '_').slice(0, 60)}`);
  mkdirSync(at, { mode: 0o700 });
  try {
    const plan = planBackup(del, worktree, deadline);
    const inTime = () => {
      if (Date.now() > deadline) throw new Error('no time left');
    };
    const files = join(at, 'files');
    const folder = (p) => mkdirSync(p, { recursive: true, mode: 0o700 }); // a folder's own mode is in the manifest
    folder(files);
    for (const e of plan.files) {
      inTime();
      const to = join(files, e.rel);
      folder(dirname(to));
      if (e.type === 'dir') folder(to);
      else if (e.type === 'link') symlinkSync(e.to, to);
      else {
        copyFileSync(e.from, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
        utimesSync(to, new Date(), new Date(e.mtimeMs));
        e.sha256 = sha(readFileSync(to));
      }
    }
    for (const s of plan.staged) {
      inTime();
      const to = join(at, 'staged', s.rel);
      folder(dirname(to));
      const blob = spawnSync('git', [...GIT_TRUE, '-C', plan.root, 'cat-file', 'blob', s.id], { env: cleanEnv(), timeout: Math.max(1, deadline - Date.now()), maxBuffer: MAX_BYTES });
      if (blob.status !== 0) throw new Error(`the staged ${s.rel} cannot be read`);
      writeFileSync(to, blob.stdout, { mode: 0o600, flag: 'wx' }); // two names that differ only by case are one file on macOS: a throw
      if (gitOut(plan.root, ['hash-object', '--no-filters', '--', to], { deadline }).trim() !== s.id) throw new Error(`the staged ${s.rel} was not copied whole`);
    }
    bundle(plan, at, deadline);
    // The check: what is there now is what was planned, and each file's copy has the same bytes.
    const key = (p) => JSON.stringify([p.files.map(({ rel, type, mode, size, to }) => [rel, type, mode, size, to]), p.staged, p.tips]);
    if (key(planBackup(del, worktree, deadline)) !== key(plan)) throw new Error('the files changed while they were copied');
    for (const e of plan.files) {
      inTime();
      const to = join(files, e.rel);
      const same = e.type === 'dir' ? lstatSync(to).isDirectory() : e.type === 'link' ? readlinkSync(to) === e.to : sha(readFileSync(e.from)) === e.sha256;
      if (!same) throw new Error(`the copy of ${e.rel} is not the same`);
    }
    writeFileSync(join(at, 'manifest.json'), `${JSON.stringify({ at: new Date().toISOString(), worker, worktree: plan.root, command, files: plan.files.map(({ from, mtimeMs, ...e }) => e), staged: plan.staged, tips: plan.tips }, null, 1)}\n`, { flag: 'wx', mode: 0o600 });
    // Every file, since an ignore list may let some names through.
    if (repo && gitOut(at, ['status', '--porcelain', '--untracked-files=all', '--', '.'], { deadline })) throw new Error('the backup folder is in a git repo that does not ignore it');
    return at;
  } catch (err) {
    if (!toTrash(at)) process.stderr.write(`onscope broker: an unfinished backup stays at ${at}\n`);
    throw err;
  }
}
