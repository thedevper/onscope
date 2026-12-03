// skills/review/scripts/lens-copy.mjs (#868): the lens's throwaway copy holds only what a review needs, under one
// prefix, with dependency folders linked. Runs the script on throwaway repos; mockup data only.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { after, test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

const SCRIPT = join(ROOT, 'skills/review/scripts/lens-copy.mjs');
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))),
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
  GIT_COMMITTER_NAME: 'fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
};
const git = (cwd, ...args) => assert.equal(spawnSync('git', args, { cwd, env }).status, 0, `git ${args.join(' ')}`);
const put = (dir, file, text) => {
  mkdirSync(join(dir, file, '..'), { recursive: true });
  writeFileSync(join(dir, file), text);
};
const repo = (dir, files) => {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q');
  for (const [f, text] of Object.entries(files)) put(dir, f, text);
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'base');
};

test('the lens copy holds tracked and untracked files, links dependency folders and leaves ignored output out', () => {
  const dir = realpathSync(tempDir('example-app-'));
  repo(join(dir, 'lib/embedded'), { 'e.js': 'embedded\n', '.gitignore': 'out/\n' });
  put(dir, 'lib/embedded/out/big.bin', 'embedded ignored output\n');
  repo(dir, { '.gitignore': 'build/\nnode_modules/\n.dart_tool/\n.venv/\n', 'src/app.js': 'tracked\n', 'src/gone.js': 'deleted\n' });
  put(dir, 'was-a-folder/x.js', 'tracked in a folder\n');
  git(dir, 'add', 'was-a-folder');
  git(dir, 'commit', '-qm', 'a folder');
  rmSync(join(dir, 'was-a-folder'), { recursive: true });
  put(dir, 'was-a-folder', 'now a file\n');
  put(dir, 'outside/x.js', 'not this repo\n');
  put(dir, 'now-a-link/x.js', 'tracked in a folder\n');
  git(dir, 'add', 'now-a-link');
  git(dir, 'commit', '-qm', 'another folder');
  rmSync(join(dir, 'now-a-link'), { recursive: true });
  symlinkSync(join(dir, 'outside'), join(dir, 'now-a-link'));
  put(dir, 'Cased/x.js', 'tracked in a folder\n');
  put(dir, 'ignored-link/x.js', 'tracked in a folder\n');
  git(dir, 'add', 'Cased', 'ignored-link');
  git(dir, 'commit', '-qm', 'two more folders');
  rmSync(join(dir, 'Cased'), { recursive: true });
  rmSync(join(dir, 'ignored-link'), { recursive: true });
  symlinkSync(join(dir, 'outside'), join(dir, 'Cased'));
  symlinkSync(join(dir, 'outside'), join(dir, 'ignored-link'));
  put(dir, '.git/info/exclude', 'ignored-link\n');
  symlinkSync('.', join(dir, 'self'));
  git(dir, 'add', 'self');
  git(dir, 'commit', '-qm', 'a link to itself');
  mkdirSync(join(dir, 'never-initialised'));
  spawnSync('git', ['update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},never-initialised`], { cwd: dir, env });
  unlinkSync(join(dir, 'src/gone.js'));
  put(dir, 'src/new file.js', 'untracked\n');
  repo(join(dir, 'other-worktree'), { 'w.js': 'someone else\n' });
  put(dir, 'build/out.bin', 'ignored output\n');
  put(dir, '.dart_tool/cache', 'ignored output\n');
  put(dir, 'node_modules/dep/index.js', 'dependency\n');
  put(dir, 'packages/a/node_modules/dep2/index.js', 'nested dependency\n');
  put(dir, '.venv/bin/python', 'venv\n');
  put(dir, 'venv/node_modules/dep3/index.js', 'listed twice: venv/ and venv/node_modules/\n');

  const r = spawnSync(process.execPath, [SCRIPT], { cwd: dir, env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const d = r.stdout.trim();
  after(() => rmSync(d, { recursive: true, force: true })); // links and copies only, never the fixture's files
  assert.ok(basename(d).startsWith('onscope-lens.'), d);
  assert.equal(readFileSync(join(d, 'src/app.js'), 'utf8'), 'tracked\n');
  assert.equal(readFileSync(join(d, 'src/new file.js'), 'utf8'), 'untracked\n');
  assert.equal(readFileSync(join(d, 'lib/embedded/e.js'), 'utf8'), 'embedded\n');
  assert.ok(existsSync(join(d, '.gitignore')));
  for (const gone of ['.git', 'build', '.dart_tool', 'src/gone.js', 'other-worktree', 'lib/embedded/.git', 'lib/embedded/out']) {
    assert.ok(!existsSync(join(d, gone)), `${gone} not copied`);
  }
  assert.equal(readlinkSync(join(d, 'self')), '.');
  assert.equal(readFileSync(join(d, 'was-a-folder'), 'utf8'), 'now a file\n');
  assert.equal(readlinkSync(join(d, 'now-a-link')), join(dir, 'outside'));
  assert.equal(readlinkSync(join(d, 'Cased')), join(dir, 'outside'));
  assert.ok(!existsSync(join(d, 'ignored-link')), 'an ignored link and the tracked paths under it are left out');
  assert.deepEqual(readdirSync(join(d, 'never-initialised')), []);
  for (const dep of ['node_modules', 'packages/a/node_modules', '.venv', 'venv']) {
    assert.ok(lstatSync(join(d, dep)).isSymbolicLink(), `${dep} is a link`);
    assert.equal(readlinkSync(join(d, dep)), join(dir, dep));
  }
});

test('outside a git repo the script fails, says why and leaves no copy behind', () => {
  const temp = tempDir('lens-temp-');
  const r = spawnSync(process.execPath, [SCRIPT, tempDir('not-a-repo-')], { env: { ...env, TMPDIR: temp }, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^lens-copy: fatal: not a git repository/);
  assert.deepEqual(readdirSync(temp), []);
});

test('a temp folder inside the checkout is refused before anything is made', () => {
  const dir = realpathSync(tempDir('example-app-'));
  repo(dir, { 'a.js': 'tracked\n' });
  mkdirSync(join(dir, 'tmp'));
  const r = spawnSync(process.execPath, [SCRIPT], { cwd: dir, env: { ...env, TMPDIR: join(dir, 'tmp') }, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^lens-copy: the temp folder .* is inside /);
  assert.deepEqual(readdirSync(join(dir, 'tmp')), []);
  const same = spawnSync(process.execPath, [SCRIPT], { cwd: dir, env: { ...env, TMPDIR: dir }, encoding: 'utf8' });
  assert.equal(same.status, 1, 'the temp folder is the checkout itself');
  assert.match(same.stderr, /^lens-copy: the temp folder .* is inside /);
});

test('a path in a merge conflict, listed once per stage, is copied once', () => {
  const dir = realpathSync(tempDir('example-app-'));
  repo(dir, { 'a.js': 'base\n' });
  git(dir, 'switch', '-qc', 'side');
  symlinkSync('one', join(dir, 'l'));
  git(dir, 'add', 'l');
  git(dir, 'commit', '-qm', 'side');
  git(dir, 'switch', '-q', '-');
  symlinkSync('two', join(dir, 'l'));
  git(dir, 'add', 'l');
  git(dir, 'commit', '-qm', 'main');
  assert.notEqual(spawnSync('git', ['merge', '-q', 'side'], { cwd: dir, env }).status, 0, 'the merge conflicts');
  const r = spawnSync(process.execPath, [SCRIPT], { cwd: dir, env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const d = r.stdout.trim();
  after(() => rmSync(d, { recursive: true, force: true }));
  assert.equal(readlinkSync(join(d, 'l')), 'two');
});

test('a broken dependency link inside a linked folder is left to that link', () => {
  const dir = realpathSync(tempDir('example-app-'));
  repo(dir, { '.gitignore': 'node_modules\n', 'a.js': 'tracked\n' });
  mkdirSync(join(dir, 'venv'));
  symlinkSync(join(dir, 'gone'), join(dir, 'venv/node_modules')); // listed as venv/ and venv/node_modules
  const r = spawnSync(process.execPath, [SCRIPT], { cwd: dir, env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const d = r.stdout.trim();
  after(() => rmSync(d, { recursive: true, force: true }));
  assert.equal(readlinkSync(join(d, 'venv')), join(dir, 'venv'));
});
