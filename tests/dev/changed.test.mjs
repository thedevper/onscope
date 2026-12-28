// check.mjs and backend.mjs --changed <base> (#1416): only the Go modules a branch touches, and their dependents, are
// checked. `go` is a fake on PATH that logs the folder of each test run and fails in the folders named by BROKEN.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { run, tempDir } from '../helpers.mjs';
import { checksBlock } from '../../scripts/lib/tested-trees.mjs';

const write = (dir, files) => {
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), body);
  }
  return dir;
};

// A repo on a branch cut from main, after `files` were committed there.
const repo = (files) => {
  const dir = write(tempDir('onscope-dev-changed-'), files);
  const git = (...a) => assert.equal(spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', ...a], { cwd: dir }).status, 0, a.join(' '));
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'init');
  git('switch', '-qc', 'feat');
  return { dir, git };
};

const mod = (name, rest = '') => `module example.test/${name}\n\ngo 1.24\n${rest}`;
// a is used by user (an import, no require line: go.work), user by top (a require and a replace under another name);
// b stands alone and its tests are broken.
const MONO = {
  'go.work': 'go 1.24\n',
  'README.md': 'mono\n',
  'services/a/go.mod': mod('a'), 'services/a/a.go': 'package a\n',
  'services/b/go.mod': mod('b'), 'services/b/b.go': 'package b\n\nimport "example.test/abacus"\n',
  'libs/user/go.mod': mod('user'), 'libs/user/u.go': 'package user\n\nimport (\n\t"example.test/a/pkg"\n)\n',
  'libs/top/go.mod': mod('top', 'require example.test/fork v0.0.0\n\nreplace example.test/fork => ../user\n'), 'libs/top/t.go': 'package top\n',
};

const bin = tempDir('onscope-dev-changed-bin-');
writeFileSync(join(bin, 'go'), '#!/bin/sh\nif [ "$1" = test ]; then pwd >> "$LOG"; for d in $BROKEN; do case "$PWD" in *"/$d") echo broke; exit 1;; esac; done; if [ -n "$NOTESTS" ]; then echo "?   x [no test files]"; else echo "ok  x"; fi; fi\n');
chmodSync(join(bin, 'go'), 0o755);
for (const tool of ['dart', 'flutter']) {
  writeFileSync(join(bin, tool), '#!/bin/sh\necho "All tests passed!"\n');
  chmodSync(join(bin, tool), 0o755);
}

const check = (cwd, args, { script = 'backend.mjs', broken = 'services/b', env = {}, path } = {}) => {
  const home = tempDir('onscope-dev-changed-home-');
  const log = join(home, 'log');
  const r = run(`plugins/dev/scripts/${script}`, { args: script === 'backend.mjs' ? ['check', ...args] : args, cwd, env: { HOME: home, PATH: `${path ? `${path}:` : ''}${bin}:${process.env.PATH}`, LOG: log, BROKEN: broken, ...env } });
  const tested = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((d) => d.split('/').slice(-2).join('/')).sort() : [];
  return { code: r.code, json: r.stdout && script === 'backend.mjs' ? JSON.parse(r.stdout) : script === 'check.mjs' && r.stdout.startsWith('{') && !r.stdout.includes('\n}\n{') ? JSON.parse(r.stdout) : null, stdout: r.stdout, stderr: r.stderr, tested };
};
const skipped = (...dirs) => dirs.map((d) => `go (${d}): skipped: not touched`);

test('--changed checks the touched module and its dependents, lists the rest, and passes when those pass', () => {
  const { dir, git } = repo(MONO);
  write(dir, { 'services/a/a.go': 'package a\n\nconst A = 1\n' });
  git('commit', '-qam', 'a');
  assert.equal(check(dir, []).code, 1, 'with no base it checks everything, as before');
  const r = check(dir, ['--changed', 'main']);
  assert.equal(r.code, 0, JSON.stringify(r.json));
  assert.deepEqual(r.tested, ['libs/top', 'libs/user', 'services/a']);
  assert.deepEqual(r.json.skipped, skipped('services/b'));
  assert.match(r.json.scope, /changed since main and those depending on them/);
});

test('--changed: uncommitted and untracked files count; a module nothing uses runs alone', () => {
  const { dir } = repo(MONO);
  write(dir, { 'services/b/new_test.go': 'package b\n' });
  const r = check(dir, ['--changed', 'main']);
  assert.equal(r.code, 1);
  assert.deepEqual(r.tested, ['services/b']);
  assert.deepEqual(r.json.skipped, skipped('libs/top', 'libs/user', 'services/a'));
});

test('--changed checks everything for a change outside every module, a module added or removed, or no change', () => {
  const EVERY = ['libs/top', 'libs/user', 'services/a', 'services/b'];
  for (const [why, change] of [
    [/go\.work is outside every module/, (d) => write(d, { 'go.work': 'go 1.25\n' })],
    [/\.github\/workflows\/ci\.yml is outside every module/, (d) => write(d, { '.github/workflows/ci.yml': 'on: push\n' })],
    [/services\/a\/go\.mod was added, removed or renamed/, (d) => write(d, { 'services/a/go.mod': mod('renamed') })],
    [/nothing differs from main/, () => {}],
  ]) {
    const { dir } = repo(MONO);
    change(dir);
    const r = check(dir, ['--changed', 'main']);
    assert.deepEqual(r.tested, EVERY, String(why));
    assert.deepEqual(r.json.skipped, []);
    assert.match(r.json.scope, why);
  }
  const { dir } = repo(MONO);
  rmSync(join(dir, 'services/a'), { recursive: true });
  assert.match(check(dir, ['--changed', 'main']).json.scope, /outside every module|added, removed or renamed/);
});

test('--changed with a root go.mod: its .go files are its own, its other files are the whole repo\'s', () => {
  const { dir } = repo({ 'go.mod': mod('root'), 'main.go': 'package main\n', 'tools/go.mod': mod('tools'), 'tools/t.go': 'package tools\n' });
  write(dir, { 'main.go': 'package main\n\nfunc main() {}\n' });
  let r = check(dir, ['--changed', 'main'], { broken: '' });
  assert.equal(r.tested.length, 1, r.stderr);
  assert.deepEqual(r.json.skipped, skipped('tools'));
  write(dir, { 'config.yaml': 'x: 1\n' });
  r = check(dir, ['--changed', 'main'], { broken: '' });
  assert.equal(r.tested.length, 2);
  assert.match(r.json.scope, /config\.yaml is outside every module/);
});

test('--changed from a root below the repo top sees a change outside it', () => {
  const { dir } = repo({ 'shared/x.txt': '1\n', 'server/services/a/go.mod': mod('a'), 'server/services/b/go.mod': mod('b') });
  write(dir, { 'shared/x.txt': '2\n' });
  const r = check(join(dir, 'server'), ['--changed', 'main'], { broken: '' });
  assert.deepEqual(r.tested, ['services/a', 'services/b'], r.stderr);
  assert.match(r.json.scope, /shared\/x\.txt is outside the root/);
});

test('--changed with a base that cannot be read is an error and runs nothing; an empty one is a wrong option', () => {
  const { dir } = repo(MONO);
  for (const script of ['backend.mjs', 'check.mjs']) {
    const r = check(dir, ['--changed', 'no-such-branch'], { script });
    assert.equal(r.code, 1, script);
    assert.match(r.json?.message ?? r.stderr, /base no-such-branch cannot be read/);
    assert.deepEqual(r.tested, []);
    assert.equal(check(dir, ['--changed='], { script }).code, 64, script);
  }
});

test('check.mjs hands --changed to the backend; the web surface checks the whole of it and says so', () => {
  const { dir } = repo(MONO);
  write(dir, { 'services/a/a.go': 'package a\n\nconst A = 1\n' });
  const r = check(dir, ['--changed', 'main'], { script: 'check.mjs' });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.json.skipped, skipped('services/b'));
  const web = repo({ 'package.json': JSON.stringify({ scripts: { test: 'node -e 0' } }) });
  const w = check(web.dir, ['--changed=main'], { script: 'check.mjs' });
  assert.equal(w.code, 0, w.stderr);
  assert.match(w.stderr, /web surface: --changed does not narrow it/);
});

test('the Checks block names scripts/done-check.mjs only in a repo that has it, else the role\'s own check', () => {
  const { dir } = repo({ 'README.md': 'x\n' });
  assert.match(checksBlock(dir, 'dev'), /No check recorded on this tree: this repo has no scripts\/done-check\.mjs: run the dev role's done-check/);
  assert.match(checksBlock(dir), /run the repo's own checks/);
  assert.doesNotMatch(checksBlock(dir), /node scripts\/done-check/);
  write(dir, { 'scripts/done-check.mjs': '' });
  assert.match(checksBlock(join(dir, 'scripts'), 'dev'), /run `node scripts\/done-check\.mjs`/);
});

test('--changed: one name replaced by two folders counts both; a go.work replace and the longest module name count', () => {
  const two = repo({
    'go.work': 'go 1.24\n', 'v1/go.mod': mod('v1'), 'v2/go.mod': mod('v2'),
    's1/go.mod': mod('s1', 'require old.test/lib v0.0.0\nreplace old.test/lib => ../v1\n'),
    's2/go.mod': mod('s2', 'require old.test/lib v0.0.0\nreplace old.test/lib => ../v2\n'),
  });
  write(two.dir, { 'v1/x.go': 'package x\n' });
  assert.ok(check(two.dir, ['--changed', 'main'], { broken: '' }).tested.some((d) => d.endsWith('/s1')));
  const work = repo({
    'go.work': 'go 1.24\nreplace old.test/lib => ./lib\n', 'lib/go.mod': mod('lib'),
    'a/go.mod': mod('a'), 'a/a.go': 'package a\nimport "old.test/lib"\n', 'b/go.mod': mod('b'),
    'go.mod': mod('repo'), 'c/go.mod': mod('c'), 'c/c.go': 'package c\nimport "example.test/repo/lib2/x"\n',
    'lib2/go.mod': 'module example.test/repo/lib2\n',
  });
  write(work.dir, { 'lib/x.go': 'package x\n', 'lib2/x.go': 'package x\n' });
  const r = check(work.dir, ['--changed', 'main'], { broken: '' });
  assert.ok(!r.json.skipped.includes('go (a): skipped: not touched'), r.json.scope);
  assert.ok(!r.json.skipped.includes('go (c): skipped: not touched'), r.json.scope);
  assert.ok(r.json.skipped.includes('go (b): skipped: not touched'));
});

test('--changed checks everything for a go.work that is not the root\'s, a replace it cannot follow, a module added, or a file it cannot read', () => {
  const nothingSkipped = (dir, root, why, env) => {
    const r = check(root ?? dir, ['--changed', 'main'], { broken: '', env });
    assert.deepEqual(r.json.skipped, [], String(why));
    assert.match(r.json.scope, why);
  };
  const base = { 'go/a/go.mod': mod('a'), 'go/lib/go.mod': mod('lib') };
  const between = repo({ ...base, 'go/go.work': 'go 1.24\n' });
  write(between.dir, { 'go/lib/x.go': 'package x\n' });
  nothingSkipped(between.dir, null, /go\/go\.work may be the go\.work in use/);
  const above = repo({ 'go.work': 'go 1.24\n', 'srv/a/go.mod': mod('a'), 'srv/b/go.mod': mod('b') });
  write(above.dir, { 'srv/a/x.go': 'package x\n' });
  nothingSkipped(above.dir, join(above.dir, 'srv'), /go\.work above the root/);
  const plain = repo(MONO);
  write(plain.dir, { 'services/a/a.go': 'package a // 2\n' });
  nothingSkipped(plain.dir, null, /GOWORK/, { GOWORK: '/tmp/example/go.work' });
  write(plain.dir, { 'services/c/go.mod': mod('c') });
  nothingSkipped(plain.dir, null, /services\/c\/go\.mod was added/);
  const stub = repo({ ...MONO, 'services/b/go.mod': mod('b', 'replace old.test/z => ./_stub\n'), 'services/b/_stub/go.mod': mod('z') });
  write(stub.dir, { 'services/a/a.go': 'package a // 2\n' });
  nothingSkipped(stub.dir, null, /no module listed here/);
  const unread = repo(MONO);
  write(unread.dir, { 'services/a/a.go': 'package a // 2\n' });
  mkdirSync(join(unread.dir, 'services/b/dir.go'), { recursive: true });
  symlinkSync('.', join(unread.dir, 'services/b/link.go'));
  nothingSkipped(unread.dir, null, /a file cannot be read/);
});

test('--changed: a rename counts its old folder, and a git read that fails is an error', () => {
  const moved = repo(MONO);
  moved.git('mv', 'services/a/a.go', 'services/b/moved.go');
  assert.deepEqual(check(moved.dir, ['--changed', 'main'], { broken: '' }).json.skipped, []);
  const { dir } = repo(MONO);
  write(dir, { 'services/b/n.go': 'package b\n' });
  const shim = tempDir('onscope-dev-changed-git-');
  const real = spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(join(shim, 'git'), `#!/bin/sh\n[ "$1" = diff ] && exit 128\nexec "${real}" "$@"\n`);
  chmodSync(join(shim, 'git'), 0o755);
  const r = check(dir, ['--changed', 'main'], { broken: '', path: shim });
  assert.equal(r.code, 1);
  assert.match(r.json.message, /git diff failed/);
  assert.deepEqual(r.tested, []);
});

test('--changed: covered modules with no test exit 3 and say so; it is refused twice and by migrations', () => {
  const { dir } = repo({ 'a/go.mod': mod('a'), 'b/go.mod': mod('b') });
  write(dir, { 'a/x.go': 'package a\n' });
  const r = check(dir, ['--changed', 'main'], { env: { NOTESTS: '1' } });
  assert.equal(r.code, 3, r.stderr);
  assert.match(r.json.message, /modules --changed covers \(go \(a\)\) have no test that ran/);
  for (const script of ['backend.mjs', 'check.mjs']) assert.equal(check(dir, ['--changed', 'main', '--changed', 'main'], { script }).code, 64, script);
  assert.equal(run('plugins/dev/scripts/backend.mjs', { args: ['migrations', '--changed', 'main'], cwd: dir, env: { HOME: tempDir('onscope-dev-changed-home-') } }).code, 64);
});

test('--changed: migrations are charged from it, an unreadable base fails the web surface, and the app\'s format takes it', () => {
  const m = repo({ 'a/go.mod': mod('a') });
  write(m.dir, { 'migrations/0001_a.up.sql': 'CREATE TABLE a (id int);\n' });
  m.git('add', '.');
  m.git('commit', '-qm', 'old migration');
  m.git('branch', 'since');
  write(m.dir, { 'a/x.go': 'package a\n' });
  const r = check(m.dir, ['--changed', 'since'], { broken: '' });
  assert.equal(r.code, 0, JSON.stringify(r.json));
  const web = repo({ 'package.json': JSON.stringify({ scripts: { test: 'node -e 0' } }) });
  assert.equal(check(web.dir, ['--changed', 'no-such'], { script: 'check.mjs' }).code, 1);
  const app = repo({ 'pubspec.yaml': 'name: demo\n', 'lib/a.dart': 'void a() {}\n', 'test/a_test.dart': '// t\n' });
  app.git('branch', 'since');
  const a = check(app.dir, ['--changed', 'since'], { script: 'check.mjs' });
  assert.match(a.stdout, /"against": "since"/, a.stderr);
  assert.match(a.stderr, /its format step reads only the lines changed since the base/);
});

test('worker.mjs --checks names the role of the worker whose worktree it runs in', () => {
  const { dir } = repo({ 'README.md': 'x\n' });
  const config = write(tempDir('onscope-dev-changed-config-'), { 'onscope/workers.json': JSON.stringify({ version: 1, workers: [{ name: 'w', role: 'dev', worktree: dir }] }) });
  const r = run('skills/master/scripts/worker.mjs', { args: ['--checks'], cwd: dir, env: { HOME: config, CLAUDE_CONFIG_DIR: config } });
  assert.match(r.stdout, /run the dev role's done-check/, r.stderr);
});

test('--changed: a replace that leaves the root and comes back by its folder name is still followed', () => {
  const { dir } = repo({ 'lib/go.mod': mod('lib'), 'app/go.mod': mod('app') });
  write(dir, { 'app/go.mod': mod('app', `replace old.test/lib => ../../${basename(dir)}/lib\n`), 'app/a.go': 'package a\nimport "old.test/lib"\n' });
  spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', 'commit', '-qam', 'replace'], { cwd: dir });
  spawnSync('git', ['add', 'app'], { cwd: dir });
  spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', 'commit', '-qm', 'use'], { cwd: dir });
  spawnSync('git', ['branch', '-f', 'main', 'HEAD'], { cwd: dir });
  write(dir, { 'lib/x.go': 'package x\n' });
  const r = check(dir, ['--changed', 'main'], { broken: '' });
  assert.deepEqual(r.json.skipped, [], r.json.scope);
  assert.equal(r.tested.length, 2);
});

test('check.mjs keeps a --base the user gave for the app surface', () => {
  const app = repo({ 'pubspec.yaml': 'name: demo\n', 'lib/a.dart': 'void a() {}\n', 'test/a_test.dart': '// t\n' });
  app.git('branch', 'since');
  app.git('branch', 'own');
  const r = check(app.dir, ['--changed', 'since', '--base', 'own'], { script: 'check.mjs' });
  assert.match(r.stdout, /"against": "own"/, r.stderr);
});
