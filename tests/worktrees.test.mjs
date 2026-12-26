import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { claudeTypes, POINTER, TYPES } from './lib/claude-types.mjs';
import { readStarts } from '../scripts/lib/sessions.mjs';
import { cloneDeps, ignoredLost, lockHeld, pruneBuilt, readLive, removeTree, sessionLock, sweep, uncommitted, worktreeList } from '../skills/master/scripts/lib/worktrees.mjs';

const LIB = join(ROOT, 'skills/master/scripts/lib/worktrees.mjs');
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', '-c', 'core.hooksPath=/dev/null'];
function git(cwd, ...args) {
  const r = spawnSync('git', [...ID, '-C', cwd, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
const commit = (cwd, file, text) => (writeFileSync(join(cwd, file), text), git(cwd, 'add', file), git(cwd, 'commit', '-qm', file));

// A repo with an origin; main pushed and origin/HEAD set.
function repo() {
  const d = realpathSync.native(tempDir());
  const origin = join(d, 'origin.git');
  const r = join(d, 'repo');
  spawnSync('git', [...ID, 'init', '-q', '-b', 'main', '--bare', origin]);
  spawnSync('git', [...ID, 'init', '-q', '-b', 'main', r]);
  commit(r, 'README', 'x\n');
  git(r, 'remote', 'add', 'origin', origin);
  git(r, 'push', '-q', 'origin', 'main');
  git(r, 'remote', 'set-head', 'origin', 'main');
  return r;
}
const add = (r, name) => {
  const p = join(r, '.claude', 'worktrees', name);
  git(r, 'worktree', 'add', '-q', '-b', `fix/${name}`, p);
  return p;
};
// A config folder with a sessions folder and a claude on PATH whose agents --json lists `agents` (null: it fails),
// which is what readLive reads; `env` for a CLI run.
function liveEnv(agents = []) {
  const d = realpathSync.native(tempDir());
  mkdirSync(join(d, 'cfg', 'sessions'), { recursive: true });
  mkdirSync(join(d, 'bin'));
  writeFileSync(join(d, 'bin', 'claude'), `#!/bin/sh\n${agents === null ? 'echo agents broke >&2; exit 3' : `echo '${JSON.stringify(agents)}'`}\n`, { mode: 0o755 });
  return { cfg: join(d, 'cfg'), bin: join(d, 'bin'), env: { ...process.env, PATH: `${join(d, 'bin')}:${process.env.PATH}`, CLAUDE_CONFIG_DIR: join(d, 'cfg') } };
}
const none = () => [];
// A pid that no longer runs.
const gonePid = () => spawnSync('/bin/sh', ['-c', 'echo $$'], { encoding: 'utf8' }).stdout.trim();

test('sweep removes only clean, merged, idle worktrees, clears a stale session lock and keeps every branch', () => {
  const r = repo();
  const merged = add(r, 'merged');
  commit(merged, 'a.txt', 'a\n');
  commit(merged, 'a.txt', 'a2\n');
  // Squash-merged on main: other commit ids, same content.
  commit(r, 'a.txt', 'a2\n');
  git(r, 'push', '-q', 'origin', 'main');
  const fresh = add(r, 'fresh'); // no commit of its own
  const dirty = add(r, 'dirty');
  writeFileSync(join(dirty, 'notes.md'), 'mine\n');
  const ahead = add(r, 'ahead');
  commit(ahead, 'b.txt', 'b\n');
  const stale = add(r, 'stale');
  git(r, 'worktree', 'lock', '--reason', `claude session stale (pid ${gonePid()} start Sat Nov 21 09:42:25 2026)`, stale);
  const held = add(r, 'held');
  const start = readStarts([process.pid]).get(process.pid);
  assert.ok(start, 'ps reads this process start');
  git(r, 'worktree', 'lock', '--reason', `claude session held (pid ${process.pid} start ${start})`, held);
  const manual = add(r, 'manual');
  git(r, 'worktree', 'lock', '--reason', 'kept by hand', manual);
  const busy = add(r, 'busy');
  const worker = add(r, 'worker');
  // A worktree of the repo that Claude Code did not make: not listed.
  const own = join(r, '..', 'own');
  git(r, 'worktree', 'add', '-q', '-b', 'own', own);

  const rows = sweep([r], { read: () => [{ sessionId: 's1', name: 'busy-session', pid: 1, cwd: join(busy, 'sub') }], workers: [{ name: 'w1', worktree: worker }] });
  const by = Object.fromEntries(rows.map((x) => [x.path.split('/').pop(), x]));
  assert.deepEqual(Object.keys(by).sort(), ['ahead', 'busy', 'dirty', 'fresh', 'held', 'manual', 'merged', 'stale', 'worker']);
  for (const n of ['merged', 'fresh', 'stale']) {
    assert.equal(by[n].removed, true, `${n}: ${by[n].keep}`);
    assert.equal(typeof by[n].kib, 'number');
  }
  assert.match(by.dirty.keep, /1 uncommitted or untracked change \(\?\? notes\.md\)/);
  assert.match(by.ahead.keep, /1 commit hold changes origin\/main lacks/);
  assert.match(by.held.keep, new RegExp(`lock's process ${process.pid} \\(session held\\) still runs`));
  assert.match(by.manual.keep, /locked \(kept by hand\)/);
  assert.match(by.busy.keep, /session busy-session \(pid 1\) works in it/);
  assert.match(by.worker.keep, /worker w1 is registered/);
  for (const p of [merged, fresh, stale]) assert.equal(existsSync(p), false, p);
  for (const p of [dirty, ahead, held, manual, busy, worker, own]) assert.equal(existsSync(p), true, p);
  // Branches stay.
  for (const n of ['merged', 'fresh', 'stale']) git(r, 'rev-parse', '--verify', '-q', `refs/heads/fix/${n}`);
  assert.equal(readFileSync(join(dirty, 'notes.md'), 'utf8'), 'mine\n');
});

// #497: main edited a squash- or rebase-merged file again since, so the path differs, yet the branch adds nothing.
test('sweep removes a branch squash- or rebase-merged before main edited its file again, and keeps one with work main lacks', () => {
  const r = repo();
  commit(r, 'f.txt', 'a\nb\nc\nd\ne\nf\ng\nh\n');
  commit(r, 's.txt', 'one\n');
  commit(r, 'r.txt', 'x\n');
  git(r, 'push', '-q', 'origin', 'main');
  const landed = add(r, 'landed'); // squashed after main edited a line in its context, then main edits more: merging it back leaves main as it is
  commit(landed, 'f.txt', 'a\nB1\nc\nd\ne\nf\ng\nh\n');
  commit(landed, 'f.txt', 'a\nB1\nC2\nd\ne\nf\ng\nh\n');
  const appended = add(r, 'appended'); // squashed, then main edits the line before and appends right after it: merging it back conflicts
  commit(appended, 's.txt', 'one\ntwo\n');
  commit(appended, 's.txt', 'one\ntwo\nmore\n');
  const rebased = add(r, 'rebased'); // its two commits rebased onto main, then main appends right after them
  commit(rebased, 'r.txt', 'x\ny\n');
  commit(rebased, 'r.txt', 'x\ny\nz\n');
  const extra = add(r, 'extra'); // landed's two lines, then a third main never got
  commit(extra, 'f.txt', 'a\nB1\nc\nd\ne\nf\ng\nh\n');
  commit(extra, 'f.txt', 'a\nB1\nC2\nD3\ne\nf\ng\nh\n');
  const conflict = add(r, 'conflict'); // a line main later changed its own way
  commit(conflict, 'f.txt', 'a\nb\nc\nd\ne\nf\nG1\nh\n');
  commit(r, 'f.txt', 'a\nb\nc\nd\nE\nf\ng\nh\n'); // before the squash: its patch is no longer landed's
  commit(r, 'f.txt', 'a\nB1\nC2\nd\nE\nf\ng\nh\n');
  commit(r, 's.txt', 'one\ntwo\nmore\n');
  commit(r, 'r.txt', 'x\ny\n');
  commit(r, 'r.txt', 'x\ny\nz\n');
  commit(r, 'f.txt', 'a\nB1\nC2\nd\nE\nf\nG-main\nH-later\n');
  commit(r, 's.txt', 'ONE\ntwo\nmore\nthree\n'); // its context line too: only an undo without context still applies
  commit(r, 'r.txt', 'x\ny\nz\nw\n');
  const reverted = add(r, 'reverted'); // undoes landed work main still has
  commit(reverted, 'f.txt', 'a\nb\nC2\nd\nE\nf\nG-main\nH-later\n');
  commit(r, 't.txt', 'p\n');
  commit(r, 'k.txt', 'k1\nk2\nk3\nk4\nk5\nk6\n');
  const deleted = add(r, 'deleted'); // deletes a line main still has: undoing that always applies, no patch of main matches
  commit(deleted, 'k.txt', 'k1\nk3\nk4\nk5\nk6\n');
  commit(r, 'k.txt', 'k1\nk2\nk3\nk4\nk5\nK6\n');
  const dropped = add(r, 'dropped'); // squashed, then main reverts it: its patch is in main, its line no longer
  commit(dropped, 't.txt', 'p\nq\n');
  commit(r, 'n.txt', 'n\n'); // else main's squash is the very same commit as dropped's
  commit(r, 't.txt', 'p\nq\n');
  commit(r, 't.txt', 'p\n');
  const merged = add(r, 'merged'); // its commit is in main, but its merge of main added a file main has its own way
  commit(merged, 'u.txt', 'u1\n');
  commit(r, 'm.txt', 'm\n');
  git(merged, 'merge', '-q', '--no-ff', '--no-commit', 'main');
  commit(merged, 'extra.txt', 'secret\n');
  commit(r, 'u.txt', 'u1\n');
  commit(r, 'extra.txt', 'other\n');
  git(r, 'push', '-q', 'origin', 'main');

  const by = Object.fromEntries(sweep([r], { read: none }).map((x) => [x.path.split('/').pop(), x]));
  for (const n of ['landed', 'appended', 'rebased']) {
    assert.equal(by[n].removed, true, `${n}: ${by[n].keep}`);
    git(r, 'rev-parse', '--verify', '-q', `refs/heads/fix/${n}`);
  }
  assert.match(by.extra.keep, /2 commits hold changes origin\/main lacks/);
  for (const n of ['conflict', 'reverted', 'deleted', 'dropped', 'merged']) assert.match(by[n].keep ?? 'removed', /1 commit hold changes origin\/main lacks/, `${n}: ${by[n].keep ?? 'removed'}`);
  for (const p of [extra, conflict, reverted, deleted, dropped, merged]) assert.equal(existsSync(p), true, p);
});

// A branch that reverted its own landed commit changes nothing since its fork, so merging it back leaves main as it
// is; its revert is still work main lacks (a whole file, and one line of two landed files). Not a revert: an edit the
// branch undid before main edited that file for its own reasons, and a branch that merged main back after its squash.
test('sweep keeps a branch that reverted its own squash-landed work, whole or in part, and removes look-alikes', () => {
  const r = repo();
  commit(r, 'x.txt', 'a\nb\nc\nd\ne\n');
  commit(r, 'y.txt', 'a\nb\nc\nd\ne\n');
  commit(r, 'e.txt', 'a\nb\nc\nd\ne\n');
  commit(r, 'f.txt', 'a\nb\nc\nd\ne\n');
  commit(r, 'g.txt', 'a\nb\nc\nd\ne\n');
  commit(r, 'h.txt', 'a\nb\nc\nd\ne\n');
  commit(r, 'i.txt', 'a\nb\nc\nd\ne\n');
  git(r, 'push', '-q', 'origin', 'main');
  // Main edited the file before it landed the branch's edit; and a revert of one of a commit's two lines.
  const before = add(r, 'before');
  commit(before, 'f.txt', 'a\nB\nc\nd\ne\n');
  git(before, 'revert', '--no-edit', 'HEAD');
  const half = add(r, 'half');
  commit(half, 'g.txt', 'a\nB\nc\nD\ne\n');
  commit(half, 'g.txt', 'a\nB\nc\nd\ne\n');
  // A revert with a commit main has after it; and a revert through a merge of a side branch.
  const later = add(r, 'later');
  commit(later, 'h.txt', 'a\nB\nc\nd\ne\n');
  git(later, 'revert', '--no-edit', 'HEAD');
  commit(later, 'q.txt', 'q\n');
  const side = add(r, 'side');
  commit(side, 'i.txt', 'a\nB\nc\nd\ne\n');
  git(side, 'switch', '-q', '-c', 'side-revert');
  git(side, 'revert', '--no-edit', 'HEAD');
  git(side, 'switch', '-q', '-');
  git(side, 'merge', '-q', '--no-ff', '--no-edit', 'side-revert');
  // Reverted after landing, and main edited the file again since: still a revert main lacks.
  const added = add(r, 'added');
  commit(added, 'z.txt', 'z\nz2\n');
  git(added, 'revert', '--no-edit', 'HEAD');
  const edited = add(r, 'edited');
  commit(edited, 'e.txt', 'a\nB\nc\nd\ne\n');
  git(edited, 'revert', '--no-edit', 'HEAD');
  const undone = add(r, 'undone');
  commit(undone, 'a.txt', 'a\n');
  commit(undone, 'x.txt', 'a\nB\nc\nd\ne\n');
  git(undone, 'revert', '--no-edit', 'HEAD');
  const remerged = add(r, 'remerged');
  commit(remerged, 'y.txt', 'a\nB\nc\nd\ne\n');
  const whole = add(r, 'whole');
  commit(whole, 'w.txt', 'w\n');
  git(whole, 'revert', '--no-edit', 'HEAD');
  const part = add(r, 'part');
  commit(part, 'p1.txt', 'p1\n');
  commit(part, 'p2.txt', 'p2\n');
  git(part, 'revert', '--no-edit', 'HEAD');
  commit(r, 'n.txt', 'n\n'); // else main's squash is the very same commit as the branch's
  commit(r, 'w.txt', 'w\n');
  commit(r, 'p1.txt', 'p1\n');
  commit(r, 'p2.txt', 'p2\n');
  commit(r, 'a.txt', 'a\n');
  commit(r, 'y.txt', 'a\nB\nc\nd\ne\n');
  commit(r, 'z.txt', 'z\nz2\n');
  commit(r, 'e.txt', 'a\nB\nc\nd\ne\n');
  commit(r, 'z.txt', 'Z\nz2\n');
  commit(r, 'e.txt', 'a\nB\nc\nd\nE\n');
  commit(r, 'f.txt', 'A\nb\nc\nd\ne\n');
  commit(r, 'f.txt', 'A\nB\nc\nd\ne\n');
  commit(r, 'g.txt', 'a\nB\nc\nD\ne\n');
  commit(r, 'g.txt', 'a\nB\nc\nD\nE\n');
  commit(r, 'h.txt', 'a\nB\nc\nd\ne\n');
  commit(r, 'q.txt', 'q\n');
  commit(r, 'i.txt', 'a\nB\nc\nd\ne\n');
  git(remerged, 'merge', '-q', '--no-edit', 'main');
  commit(r, 'x.txt', 'a\nb\nc\nd\nE\n');
  commit(r, 'y.txt', 'a\nB\nc\nd\nE\n');
  git(r, 'push', '-q', 'origin', 'main');
  const by = Object.fromEntries(sweep([r], { read: none }).map((x) => [x.path.split('/').pop(), x]));
  for (const n of ['whole', 'part', 'added', 'edited', 'before', 'half', 'later', 'side']) assert.match(by[n].keep ?? 'removed', /commits? hold changes origin\/main lacks/, `${n}: ${by[n].keep ?? 'removed'}`);
  for (const p of [whole, part, added, edited, before, half, later, side]) assert.equal(existsSync(p), true, p);
  for (const n of ['undone', 'remerged']) assert.equal(by[n].removed, true, `${n}: ${by[n].keep}`);
});

test('sweep --dry-run removes nothing and says what would go', () => {
  const r = repo();
  const p = add(r, 'done');
  const { env } = liveEnv();
  const out = spawnSync(process.execPath, [LIB, 'sweep', '--dry-run', '--repo', r], { encoding: 'utf8', env });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /would go .*worktrees\/done \(clean, merged, idle\)/);
  assert.match(out.stdout, /1 would go .*nothing removed \(--dry-run\)/);
  assert.equal(existsSync(p), true);
  const real = spawnSync(process.execPath, [LIB, 'sweep', '--repo', r], { encoding: 'utf8', env });
  assert.match(real.stdout, /removed .*worktrees\/done \(branch fix\/done kept\)/);
  assert.equal(existsSync(p), false);
});

test('sweep judges against the default branch origin names when origin/HEAD is unset, not a main beside it', () => {
  const r = repo();
  git(r, 'remote', 'set-head', 'origin', '--delete');
  // A fetch by git 2.48 and later sets origin/HEAD itself; older git (as macOS ships) and this setting leave it unset.
  git(r, 'config', 'remote.origin.followRemoteHEAD', 'never');
  const p = add(r, 'landed');
  commit(p, 'c.txt', 'c\n');
  // origin's default branch is trunk, which has the work; its main does not.
  git(p, 'push', '-q', 'origin', 'HEAD:trunk');
  git(join(r, '..', 'origin.git'), 'symbolic-ref', 'HEAD', 'refs/heads/trunk');
  const [row] = sweep([r], { read: none, workers: [] });
  assert.equal(row.removed, true, row.keep);
  assert.equal(existsSync(p), false);
});

test('a work fetch failure is named, and an unmerged worktree is kept', () => {
  const r = repo();
  git(r, 'remote', 'set-url', 'origin', join(r, '..', 'no-such.git'));
  const p = add(r, 'ahead');
  commit(p, 'b.txt', 'b\n');
  const [row] = sweep([r], { read: none, workers: [] });
  assert.match(row.keep, /origin could not be fetched/);
  assert.equal(existsSync(p), true);
});

test('a worktree with many untracked files is kept and named with the count and the first five', () => {
  const r = repo();
  const p = add(r, 'scratch');
  for (const n of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) writeFileSync(join(p, `${n}.md`), n);
  const out = spawnSync(process.execPath, [LIB, 'sweep', '--repo', r], { encoding: 'utf8', env: liveEnv().env });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /kept .*worktrees\/scratch: it holds 7 uncommitted or untracked changes \(\?\? a\.md, \?\? b\.md, \?\? c\.md, \?\? d\.md, \?\? e\.md, …\)/);
  assert.match(out.stdout, /0 removed .*1 kept/);
  assert.equal(readFileSync(join(p, 'g.md'), 'utf8'), 'g');
});

test('an ignored file only this worktree holds keeps it; dependency and build folders and main-clone copies do not', () => {
  const r = repo();
  commit(r, '.gitignore', '.env\nlocal.db\nnode_modules/\n.next/\nbuild/\nout/\ndist/\n.cache/\nsettings.local.json\n');
  commit(r, 'package.json', '{}\n');
  mkdirSync(join(r, 'web'));
  commit(r, 'web/package.json', '{}\n');
  git(r, 'push', '-q', 'origin', 'main');
  writeFileSync(join(r, 'settings.local.json'), '{"a":1}\n');
  const env = add(r, 'env');
  writeFileSync(join(env, '.env'), 'TOKEN=mine\n');
  const db = add(r, 'db');
  writeFileSync(join(db, 'local.db'), 'rows');
  const built = add(r, 'built');
  mkdirSync(join(built, 'node_modules', 'pkg'), { recursive: true });
  writeFileSync(join(built, 'node_modules', 'pkg', 'index.js'), '1');
  mkdirSync(join(built, 'web', '.next'), { recursive: true });
  writeFileSync(join(built, 'web', '.next', 'build-id'), 'x');
  const copied = add(r, 'copied');
  writeFileSync(join(copied, 'settings.local.json'), '{"a":1}\n'); // a .worktreeinclude copy
  const edited = add(r, 'edited');
  writeFileSync(join(edited, 'settings.local.json'), '{"a":2}\n');
  const empty = add(r, 'empty');
  mkdirSync(join(empty, 'local.db', 'a', 'b'), { recursive: true }); // an ignored folder with no file in it
  const full = add(r, 'full');
  mkdirSync(join(full, 'local.db', 'a'), { recursive: true });
  writeFileSync(join(full, 'local.db', 'a', 'rows'), 'rows'); // the same folder with a file deep in it

  // A build folder name with no package.json beside it (src/build, docs/out) is no build's: kept; .cache holds tokens.
  const srcBuild = add(r, 'src-build');
  mkdirSync(join(srcBuild, 'src', 'build'), { recursive: true });
  writeFileSync(join(srcBuild, 'src', 'build', 'secret.env'), 'K=1\n');
  const docsOut = add(r, 'docs-out');
  mkdirSync(join(docsOut, 'docs', 'out'), { recursive: true });
  writeFileSync(join(docsOut, 'docs', 'out', 'notes.local'), 'n');
  const cache = add(r, 'cache');
  mkdirSync(join(cache, '.cache'));
  writeFileSync(join(cache, '.cache', 'tok'), 't');
  const pkgDist = add(r, 'pkg-dist'); // web/package.json is beside web/dist: a workspace build
  mkdirSync(join(pkgDist, 'web', 'dist'), { recursive: true });
  writeFileSync(join(pkgDist, 'web', 'dist', 'x.js'), '1');

  const by = Object.fromEntries(sweep([r], { read: none }).map((x) => [x.path.split('/').pop(), x]));
  assert.match(by['src-build'].keep ?? '', /1 ignored file \(src\/build\/\)/);
  assert.match(by['docs-out'].keep ?? '', /1 ignored file \(docs\/out\/\)/);
  assert.match(by.cache.keep ?? '', /1 ignored file \(\.cache\/\)/);
  assert.equal(readFileSync(join(srcBuild, 'src', 'build', 'secret.env'), 'utf8'), 'K=1\n');
  assert.match(by.env.keep ?? '', /1 ignored file \(\.env\) that no install, build or main-clone copy gives back/);
  assert.match(by.db.keep ?? '', /1 ignored file \(local\.db\)/);
  assert.match(by.edited.keep ?? '', /1 ignored file \(settings\.local\.json\)/);
  assert.match(by.full.keep ?? '', /1 ignored file \(local\.db\/\)/);
  for (const n of ['built', 'copied', 'empty', 'pkg-dist']) assert.equal(by[n].removed, true, `${n}: ${by[n].keep}`);
  assert.equal(readFileSync(join(env, '.env'), 'utf8'), 'TOKEN=mine\n');
  assert.equal(existsSync(join(db, 'local.db')), true);
  assert.equal(readFileSync(join(edited, 'settings.local.json'), 'utf8'), '{"a":2}\n');
});

test('a worktree another worktree sits inside is kept, whatever hides the inner one', () => {
  const r = repo();
  commit(r, '.gitignore', '.claude/\nbuild/\n');
  commit(r, 'package.json', '{}\n'); // so build/ is a build's, and only the worktree list tells
  git(r, 'push', '-q', 'origin', 'main');
  const outer = add(r, 'outer');
  const inner = join(outer, '.claude', 'worktrees', 'inner');
  git(r, 'worktree', 'add', '-q', '-b', 'fix/inner', inner);
  writeFileSync(join(inner, 'work.md'), 'mine\n');
  const box = add(r, 'box');
  const built = join(box, 'build', 'wt'); // under a folder a build makes again, so only the worktree list tells
  git(r, 'worktree', 'add', '-q', '-b', 'fix/wt', built);
  writeFileSync(join(built, 'work.md'), 'mine\n');

  const by = Object.fromEntries(sweep([r], { read: none }).map((x) => [x.path.split('/').pop(), x]));
  assert.match(by.outer.keep ?? '', /worktree .*\/outer\/\.claude\/worktrees\/inner sits inside it/);
  assert.match(by.box.keep ?? '', /worktree .*\/box\/build\/wt sits inside it/);
  assert.equal(readFileSync(join(inner, 'work.md'), 'utf8'), 'mine\n');
  assert.equal(readFileSync(join(built, 'work.md'), 'utf8'), 'mine\n');
  // removeTree checks again: a worktree made inside after the judge keeps it too.
  const late = add(r, 'late');
  const e = worktreeList(r).find((x) => x.path === late);
  git(r, 'worktree', 'add', '-q', '-b', 'fix/late-in', join(late, 'build', 'in'));
  assert.match(removeTree(r, e, []).keep ?? '', /late\/build\/in sits inside it/);
  assert.ok(existsSync(join(late, 'build', 'in')));
});

test('another repo cloned where nested worktrees go keeps the worktree and is named', () => {
  const r = repo();
  const host = add(r, 'host');
  spawnSync('git', [...ID, 'init', '-q', '-b', 'main', join(host, '.claude', 'worktrees', 'clone')]);
  writeFileSync(join(host, '.claude', 'worktrees', 'clone', 'x.md'), 'x');
  const [row] = sweep([r], { dryRun: true, read: none });
  assert.match(row.keep ?? '', /1 uncommitted or untracked change \(\?\? \.claude\/worktrees\/clone\/\)/);
});

test('sweep keeps a detached HEAD, as --end does', () => {
  const r = repo();
  const p = join(r, '.claude', 'worktrees', 'loose');
  git(r, 'worktree', 'add', '-q', '--detach', p);
  const [row] = sweep([r], { read: none });
  assert.equal(row.removed, false);
  assert.match(row.keep ?? '', /HEAD is detached, so no branch would keep its commits/);
  assert.ok(existsSync(p));
});

test('a sessions read that fails keeps every worktree, in the judge and again before a removal', () => {
  const r = repo();
  const a = add(r, 'a');
  const b = add(r, 'b');
  const rows = sweep([r], { read: () => ({ error: 'claude agents --json could not be read (exit 3)' }) });
  assert.equal(rows.length, 2);
  for (const x of sweep([r], { dryRun: true, read: () => ({ error: 'claude agents --json could not be read (exit 3)' }) })) {
    assert.equal(x.may, false, 'the judge itself keeps it, not only the removal');
    assert.match(x.keep ?? '', /could not be read \(exit 3\), so no session/);
  }
  for (const x of rows) assert.match(x.keep ?? '', /claude agents --json could not be read \(exit 3\), so no session can be shown not to work in it/);
  // Readable to judge, unreadable when it comes to remove.
  let n = 0;
  const later = sweep([r], { read: () => (n++ ? { error: 'the session files could not be read (EACCES)' } : []) });
  for (const x of later) assert.match(x.keep ?? '', /session files could not be read/);
  for (const p of [a, b]) assert.ok(existsSync(p), p);
});

test('readLive is the session files plus the sessions claude agents lists; either read failing is an error, never none', () => {
  const was = process.env.PATH;
  try {
    const ok = liveEnv([{ kind: 'background', name: 'bg-job', sessionId: 'j1', cwd: '/x/y', state: 'working', pid: 7 }, { kind: 'background', name: 'over', sessionId: 'j2', cwd: '/x/z', state: 'done' }]);
    process.env.PATH = `${ok.bin}:${was}`;
    assert.deepEqual(readLive(ok.cfg).map((s) => s.name), ['bg-job'], 'a listed job counts; one that has ended does not');
    assert.match(readLive(join(ok.cfg, 'no-such')).error ?? '', /session files could not be read/);
    const bad = liveEnv(null);
    process.env.PATH = `${bad.bin}:${was}`;
    assert.match(readLive(bad.cfg).error ?? '', /claude agents --json could not be read \(agents broke\)/);
    // A list on stdout but a failing exit: not a list to trust.
    writeFileSync(join(bad.bin, 'claude'), "#!/bin/sh\necho '[]'\nexit 3\n", { mode: 0o755 });
    assert.match(readLive(bad.cfg).error ?? '', /claude agents --json could not be read \(exit 3\)/);
  } finally {
    process.env.PATH = was;
  }
});

test('sessionLock and lockHeld read Claude Code lock reasons', () => {
  assert.deepEqual(sessionLock('claude session w-1 (pid 42 start Sat Nov 21  9:42:25 2026)'), { name: 'w-1', pid: 42, start: 'Sat Nov 21 9:42:25 2026' });
  assert.equal(sessionLock('kept by hand'), null);
  assert.equal(sessionLock(''), null);
  const start = readStarts([process.pid]).get(process.pid);
  assert.equal(lockHeld({ pid: process.pid, start }), true);
  assert.equal(lockHeld({ pid: process.pid, start: 'Mon Jan  1 00:00:00 2001'.replace(/\s+/g, ' ') }), false, 'pid given out again');
  assert.equal(lockHeld({ pid: Number(gonePid()), start }), false, 'process gone');
  assert.equal(lockHeld({ pid: process.pid, start: 'yesterday' }), true, 'an unreadable start keeps a live pid held');
  // ps failed or timed out (no row at all): a live pid is still held, a gone one is not.
  assert.equal(lockHeld({ pid: process.pid, start }, new Map()), true, 'a failed ps read is no proof the process is gone');
  assert.equal(lockHeld({ pid: Number(gonePid()), start }, new Map()), false);
});

test('removeTree re-checks before it removes: a moved HEAD, a session started in it, a lock taken again', () => {
  const r = repo();
  const p = add(r, 'w');
  const e = worktreeList(r).find((x) => x.path === p);
  assert.match(removeTree(r, { ...e, head: '0'.repeat(40) }, []).keep, /HEAD moved/);
  assert.match(removeTree(r, e, [{ sessionId: 's1', name: 'look', pid: process.pid, cwd: join(p, 'sub') }]).keep, /session look \(pid \d+\) started in it meanwhile/);
  const gone = `claude session old (pid ${gonePid()} start Sat Nov 21 9:42:25 2026)`;
  git(r, 'worktree', 'lock', '--reason', gone, p);
  const held = `claude session new (pid ${process.pid} start ${readStarts([process.pid]).get(process.pid)})`;
  git(r, 'worktree', 'unlock', p);
  git(r, 'worktree', 'lock', '--reason', held, p);
  assert.match(removeTree(r, { ...e, locked: gone }, []).keep, /locked again/);
  assert.ok(existsSync(p));
  git(r, 'worktree', 'unlock', p);
  git(r, 'worktree', 'lock', '--reason', gone, p);
  assert.deepEqual(removeTree(r, { ...e, locked: gone }, []), {});
  assert.equal(existsSync(p), false);
});

test('deps clones node_modules only when every lockfile matches', () => {
  const r = repo();
  writeFileSync(join(r, '.gitignore'), 'node_modules/\n');
  commit(r, 'package-lock.json', '{"lockfileVersion":3}\n');
  git(r, 'add', '.gitignore');
  git(r, 'commit', '-qm', 'ignore');
  mkdirSync(join(r, 'node_modules', 'pkg', 'bin'), { recursive: true });
  writeFileSync(join(r, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1;\n');
  spawnSync('ln', ['-s', '../pkg/index.js', join(r, 'node_modules', 'pkg', 'bin', 'link')]);

  const same = add(r, 'same');
  const res = cloneDeps(same);
  if (process.platform === 'darwin') {
    assert.equal(res.cloned, join(r, 'node_modules'), res.skip);
    assert.equal(readFileSync(join(same, 'node_modules', 'pkg', 'index.js'), 'utf8'), 'module.exports = 1;\n');
    assert.ok(lstatSync(join(same, 'node_modules', 'pkg', 'bin', 'link')).isSymbolicLink(), 'links stay links');
    assert.equal(git(same, 'status', '--porcelain'), '', 'nothing left in the worktree but node_modules');
  } else assert.match(res.skip, /macOS \(APFS\) only/);
  assert.match(cloneDeps(same).skip ?? '', /already there|APFS/);
  assert.match(cloneDeps(same, { platform: 'linux' }).skip, /already there|macOS/);

  const other = add(r, 'other');
  writeFileSync(join(other, 'package-lock.json'), '{"lockfileVersion":3,"x":1}\n');
  assert.match(cloneDeps(other).skip, /package-lock\.json differs from the main clone's/);
  const extra = add(r, 'extra');
  writeFileSync(join(extra, 'yarn.lock'), '#\n');
  assert.match(cloneDeps(extra).skip, /yarn\.lock differs/);
  assert.match(cloneDeps(r).skip, /main clone itself/);
  assert.match(cloneDeps(add(r, 'linux'), { platform: 'linux' }).skip, /macOS \(APFS\) only/);
  // Another volume (an APFS one too: the mount type alone would pass it): cp -c would copy in full.
  if (process.platform === 'darwin') assert.match(cloneDeps(add(r, 'vol'), { devOf: (p) => (p === r ? 1 : 2) }).skip, /not on one APFS volume/);
  // From a folder inside the worktree: node_modules goes to its top, and the copy leaves nothing behind in its git folder.
  if (process.platform === 'darwin') {
    const sub = add(r, 'sub');
    mkdirSync(join(sub, 'src'));
    assert.equal(cloneDeps(join(sub, 'src')).cloned, join(r, 'node_modules'));
    assert.ok(existsSync(join(sub, 'node_modules', 'pkg', 'index.js')));
    assert.equal(existsSync(join(sub, 'src', 'node_modules')), false);
    assert.deepEqual(readdirSync(join(r, '.git', 'worktrees', 'sub')).filter((f) => f.startsWith('onscope-')), []);
  }
});

test('deps never clones a main clone node_modules that is a symbolic link', () => {
  const r = repo();
  writeFileSync(join(r, '.git', 'info', 'exclude'), 'node_modules\n');
  commit(r, 'package-lock.json', '{}\n');
  mkdirSync(join(r, 'shared'));
  symlinkSync(join(r, 'shared'), join(r, 'node_modules'));
  assert.match(cloneDeps(add(r, 'a')).skip, /node_modules is a symbolic link/);
});

test('deps with no node_modules in the main clone or no lockfile leaves the install to the repo', () => {
  const r = repo();
  const p = add(r, 'a');
  assert.match(cloneDeps(p).skip, /main clone has no node_modules/);
  mkdirSync(join(r, 'node_modules'));
  writeFileSync(join(r, '.git', 'info', 'exclude'), 'node_modules/\n');
  assert.match(cloneDeps(p).skip, /no lockfile/);
  const out = spawnSync(process.execPath, [LIB, 'deps', p], { encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^no clone: no lockfile.*run the repo's install as usual/);
});

// #652: Python's caches come back when the code or its tests run, with no package.json anywhere.
test('ignored Python caches are no work lost, a look-alike file still is', () => {
  const r = repo();
  const p = add(r, 'py');
  writeFileSync(join(p, '.gitignore'), '__pycache__/\n*.py[co]\n.pytest_cache/\n.mypy_cache\n.ruff_cache/\n.env\nnotes.pyc.txt\n*~\nnotpyc\nmy__pycache__/\n__pycache__.bak/\n');
  for (const d of ['__pycache__', 'agents/__pycache__', '.pytest_cache/v/cache', 'sub/.mypy_cache/3.12', '.ruff_cache/0.6']) {
    mkdirSync(join(p, d), { recursive: true });
    writeFileSync(join(p, d, 'x.pyc'), 'c');
  }
  // Look-alikes of the cache folders are kept as lost work.
  for (const d of ['my__pycache__', '__pycache__.bak']) {
    mkdirSync(join(p, d));
    writeFileSync(join(p, d, 'notes.txt'), 'mine\n');
  }
  writeFileSync(join(p, '.mypy_cache'), 'a file, not the cache folder\n');
  commit(p, 'old.py', 'x = 1\n');
  writeFileSync(join(p, 'old.pyc'), 'c');
  writeFileSync(join(p, 'old.pyo'), 'c');
  writeFileSync(join(p, 'old.pyc~'), 'mine\n'); // ends past .pyc, and its name less one letter (old.pyc) exists
  commit(p, 'notpy', 'x\n');
  writeFileSync(join(p, 'notpyc'), 'mine\n'); // pyc with no dot before it, beside a notpy
  writeFileSync(join(p, 'blob.pyc'), 'c'); // no blob.py: it may be the only copy
  mkdirSync(join(p, 'dirsrc.py'));
  commit(p, 'dirsrc.py/a', 'x\n');
  writeFileSync(join(p, 'dirsrc.pyc'), 'c'); // its "source" is a folder, so it may be the only copy
  writeFileSync(join(p, '.env'), 'TOKEN=1\n');
  writeFileSync(join(p, 'notes.pyc.txt'), 'mine\n');
  assert.deepEqual(ignoredLost(p, '').sort(), ['.env', '.mypy_cache', '__pycache__.bak/', 'blob.pyc', 'dirsrc.pyc', 'my__pycache__/', 'notes.pyc.txt', 'notpyc', 'old.pyc~']);
});

// #623: a release bump changes only the root package's own version in package-lock.json.
test('deps counts package-lock.json files that differ only in the root version as equal', () => {
  const lock = (v, dep = '1.0.0') => `${JSON.stringify({ name: 'app', version: v, lockfileVersion: 3, requires: true, packages: { '': { name: 'app', version: v }, 'node_modules/dep': { version: dep } } }, null, 2)}\n`;
  const r = repo();
  writeFileSync(join(r, '.gitignore'), 'node_modules/\n');
  git(r, 'add', '.gitignore');
  commit(r, 'package-lock.json', lock('1.0.0'));
  mkdirSync(join(r, 'node_modules', 'dep'), { recursive: true });
  writeFileSync(join(r, 'node_modules', 'dep', 'index.js'), '1\n');
  const bump = add(r, 'bump');
  writeFileSync(join(bump, 'package-lock.json'), lock('1.0.3'));
  assert.match(cloneDeps(bump, { platform: 'linux' }).skip, /macOS \(APFS\) only/, 'the lockfile check passed');
  const dep = add(r, 'dep');
  writeFileSync(join(dep, 'package-lock.json'), lock('1.0.3', '2.0.0'));
  assert.match(cloneDeps(dep, { platform: 'linux' }).skip, /package-lock\.json differs/);
  const bad = add(r, 'bad');
  writeFileSync(join(bad, 'package-lock.json'), '{"version":');
  assert.match(cloneDeps(bad, { platform: 'linux' }).skip, /package-lock\.json differs/);

  // Each lockfile alone in a main clone with node_modules; the worktree's copy is rewritten when `text` is given.
  const verdict = (f, text) => {
    const m = repo();
    writeFileSync(join(m, '.gitignore'), 'node_modules/\n');
    git(m, 'add', '.gitignore');
    commit(m, f, lock('1.0.0'));
    mkdirSync(join(m, 'node_modules'));
    const w = add(m, 'w');
    if (text !== undefined) writeFileSync(join(w, f), text);
    return cloneDeps(w, { platform: 'linux' }).skip;
  };
  assert.match(verdict('npm-shrinkwrap.json', lock('1.0.3')), /macOS \(APFS\) only/, 'npm-shrinkwrap.json is npm\'s too');
  for (const f of ['yarn.lock', 'pnpm-lock.yaml', 'bun.lock']) {
    assert.match(verdict(f), /macOS \(APFS\) only/, `the same ${f} bytes clone`);
    assert.match(verdict(f, lock('1.0.3')), new RegExp(`${f.replace('.', '\\.')} differs`), `only npm's lockfiles drop the root version (${f})`);
  }
});

// #864: a build-named folder is build output only beside its marker file (package.json, pubspec.yaml, Cargo.toml, a
// Gradle script); the same name anywhere else may be the only copy of something and stays.
test('pruneBuilt removes a build-named folder only beside its build marker', () => {
  const r = repo();
  commit(r, '.gitignore', 'node_modules/\nbuild/\n.dart_tool/\ntarget/\n.gradle/\n');
  git(r, 'push', '-q', 'origin', 'main');
  const p = add(r, 'built');
  const marked = ['web/package.json', 'app/pubspec.yaml', 'rs/Cargo.toml', 'jvm/settings.gradle.kts'];
  for (const f of marked) {
    mkdirSync(join(p, f, '..'), { recursive: true });
    writeFileSync(join(p, f), '\n');
  }
  const gone = ['web/node_modules', 'app/.dart_tool', 'app/build', 'rs/target', 'jvm/build', 'jvm/.gradle'];
  const kept = ['loose/node_modules', 'loose/build', 'loose/.dart_tool', 'loose/target', 'loose/.gradle', 'rs/build'];
  for (const d of [...gone, ...kept]) {
    mkdirSync(join(p, d), { recursive: true });
    writeFileSync(join(p, d, 'f'), 'x');
  }
  const dry = pruneBuilt(p, { dryRun: true });
  assert.deepEqual(dry.folders.sort(), gone.map((d) => `${d}/`).sort());
  assert.ok(gone.every((d) => existsSync(join(p, d))), 'a dry run removes nothing');
  assert.deepEqual(pruneBuilt(p).folders.sort(), gone.map((d) => `${d}/`).sort());
  for (const d of gone) assert.equal(existsSync(join(p, d)), false, d);
  for (const d of kept) assert.equal(readFileSync(join(p, d, 'f'), 'utf8'), 'x', d);
});

// #864: a session that starts in an idle worktree after sweep judged it keeps its build output: the live sessions are
// read again before the prune.
test('sweep keeps the build output of a worktree a session started in after it was judged', () => {
  const r = repo();
  commit(r, '.gitignore', 'node_modules/\n');
  commit(r, 'package.json', '{}\n');
  git(r, 'push', '-q', 'origin', 'main');
  const p = add(r, 'late');
  writeFileSync(join(p, 'wip.md'), 'mine\n'); // uncommitted work: kept, idle
  mkdirSync(join(p, 'node_modules', 'x'), { recursive: true });
  writeFileSync(join(p, 'node_modules', 'x', 'index.js'), '1');
  let reads = 0;
  const later = () => (++reads === 1 ? [] : [{ cwd: p, pid: process.pid, kind: 'bg', name: 'late', sessionId: 'beef0010-0000-4000-8000-late' }]);
  const [row] = sweep([r], { read: later });
  assert.ok(reads >= 2, 'read again before the prune');
  assert.equal(row.built, undefined);
  assert.ok(existsSync(join(p, 'node_modules', 'x', 'index.js')));
  // A read that fails then keeps it too; one that shows no session prunes.
  const failed = sweep([r], { read: (() => { let n = 0; return () => (++n === 1 ? [] : { error: 'unreadable' }); })() });
  assert.equal(failed[0].built, undefined);
  assert.deepEqual(sweep([r], { read: none })[0].built?.folders, ['node_modules/']);
});

test('#1386: the files Claude Code writes are no work, only by their content', () => {
  const r = repo();
  const w = add(r, 'plugin');
  claudeTypes(w);
  claudeTypes(join(w, 'plugins', 'sub'));
  assert.deepEqual(uncommitted(w), []);
  assert.deepEqual(ignoredLost(w), []);
  // Changed, added beside them or staged, each counts.
  for (const [file, text] of [['tsconfig.json', `${POINTER}\n`], ['.claude-plugin/types/tsconfig.json', '{}\n'], ['.claude-plugin/types/.gitignore', '*\n!x\n'],
    ['.claude-plugin/types/claude-code/index.d.ts', 'mine\n'], ['.claude-plugin/types/notes.md', 'mine\n']]) {
    claudeTypes(w);
    writeFileSync(join(w, file), text);
    assert.equal(uncommitted(w).length + ignoredLost(w).length, 1, file);
    if (file.endsWith('notes.md')) rmSync(join(w, file));
  }
  claudeTypes(w);
  git(w, 'add', 'tsconfig.json');
  assert.deepEqual(uncommitted(w), ['A  tsconfig.json']);
});

test('#1386: an include that leaves the folder, a link and a pointer with no .claude-plugin are work', () => {
  const r = repo();
  const w = add(r, 'plugin');
  const config = '.claude-plugin/types/tsconfig.json';
  const including = (include) => `${JSON.stringify({ ...JSON.parse(TYPES['tsconfig.json']), include }, null, 2)}\n`;
  claudeTypes(w);
  writeFileSync(join(w, config), including(['../../hooks', '../../mods/index.tsx']));
  assert.deepEqual(ignoredLost(w), [], 'the shapes Claude Code writes');
  for (const p of ['../../..', '../../../x', '../../a/../../x', '../../', '../../**/*', '/etc', 'hooks']) {
    writeFileSync(join(w, config), including([p]));
    assert.equal(ignoredLost(w).length, 1, p);
  }
  claudeTypes(w);
  writeFileSync(join(r, 'pointer.json'), POINTER);
  rmSync(join(w, 'tsconfig.json'));
  symlinkSync(join(r, 'pointer.json'), join(w, 'tsconfig.json'));
  assert.equal(uncommitted(w).length, 1, 'a link');
  rmSync(join(w, 'tsconfig.json'));
  mkdirSync(join(w, 'bare'));
  writeFileSync(join(w, 'bare', 'tsconfig.json'), POINTER);
  assert.deepEqual(uncommitted(w), ['?? bare/tsconfig.json']);
});

test('#1386: sweep removes a merged worktree that holds only those files', () => {
  const r = repo();
  const w = add(r, 'plugin');
  claudeTypes(w);
  const e = worktreeList(r).find((x) => x.path === w);
  assert.deepEqual(removeTree(r, e, []), {});
  assert.equal(existsSync(w), false);
});
