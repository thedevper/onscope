// The review's depth choice: a release diff (version bumps plus release notes and other Markdown docs) is depth 0,
// and every other diff goes to the depth table (1 or 2). Release workers spent 80-84% of their tokens reviewing
// such diffs at depth 1.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

const SCRIPT = join(ROOT, 'skills/review/scripts/depth.mjs');
const env = {
  ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid',
};
const git = (cwd, ...args) => assert.equal(spawnSync('git', args, { cwd, env }).status, 0, `git ${args.join(' ')}`);
const depth = (cwd, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, env, encoding: 'utf8' });
const put = (dir, files) => {
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
};
const json = (v) => `${JSON.stringify(v, null, 2)}\n`;
const lock = (own, dep) => json({ name: 'app', version: own, lockfileVersion: 3, packages: { '': { name: 'app', version: own }, 'node_modules/left': { version: dep } } });

// A repo shaped like onscope at a release's base, on main.
const repo = () => {
  const dir = tempDir();
  git(dir, 'init', '-q', '-b', 'main');
  put(dir, {
    '.claude-plugin/plugin.json': json({ name: 'app', version: '1.4.14', description: 'x' }),
    '.claude-plugin/marketplace.json': json({ name: 'm', plugins: [{ name: 'app', version: '1.4.14', source: './' }] }),
    'package.json': json({ name: 'app', version: '1.4.14', dependencies: { left: '^2.0.0' } }),
    'package-lock.json': lock('1.4.14', '2.0.0'),
    'rules/rules.md': '# Working rules (app, 1.4.14)\n\n1. Rule one.\n',
    'skills/review/SKILL.md': '# review\n\nPick a depth.\nNeeds app 1.4.14.\n',
    'agents/lens.md': 'Read the diff.\n',
    'evals/case-1/graders/g.md': 'Pass when it names the bug.\n',
    'evals/README.md': 'How to run the evals.\n',
    'docs/formats.md': 'A field.\n',
    'src/app.js': "export const LIMIT = '1.0.0';\n",
    'tool.json': json({ tool: { version: '20.1.0' } }),
    'npm-shrinkwrap.json': lock('1.4.14', '2.0.0'),
    'README.md': 'Hello.\n',
  });
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  return dir;
};
// The real 0.4.15 release: four version bumps and its release notes.
const release = (dir) => put(dir, {
  '.claude-plugin/plugin.json': json({ name: 'app', version: '1.4.15', description: 'x' }),
  '.claude-plugin/marketplace.json': json({ name: 'm', plugins: [{ name: 'app', version: '1.4.15', source: './' }] }),
  'package.json': json({ name: 'app', version: '1.4.15', dependencies: { left: '^2.0.0' } }),
  'package-lock.json': lock('1.4.15', '2.0.0'),
  'rules/rules.md': '# Working rules (app, 1.4.15)\n\n1. Rule one.\n',
  'docs/release-notes-1.4.15.md': '# 1.4.15\n\nOne PR merged.\n',
  'evals/RESULTS-golden-1.4.15.md': 'All pass.\n',
});

test('a version bump plus release notes is depth 0, committed or still in the working tree', () => {
  const dir = repo();
  release(dir);
  const tree = depth(dir, 'main');
  assert.equal(tree.status, 0, tree.stderr);
  assert.equal(tree.stdout.trim(), 'depth 0: only version bumps (5 files) and Markdown docs (2 files)');
  git(dir, 'switch', '-q', '-c', 'chore/release-1.4.15');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'release');
  git(dir, 'switch', '-q', 'main');
  const branch = depth(dir, 'main', 'chore/release-1.4.15'); // read from the branch's tree, main checked out
  assert.equal(branch.stdout.trim(), tree.stdout.trim(), branch.stderr);
  put(dir, { 'docs/formats.md': 'A field, renamed.\n', 'README.md': 'Hello there.\n' }); // docs alone, any doc
  assert.match(depth(dir, 'main').stdout, /^depth 0: only version bumps \(0 files\) and Markdown docs \(2 files\)/);
});

const RELEASE = 'e56f5cce02b2a20c5b1ac337b4e9f1a2af9af72b'; // chore(release): onscope 0.4.15
const hasRelease = spawnSync('git', ['cat-file', '-e', `${RELEASE}~2^{commit}`], { cwd: ROOT, env }).status === 0;
test('this repo\'s own release commit is depth 0 and the fix before it is not', { skip: !hasRelease && 'a shallow clone without the 0.4.15 commits' }, () => {
  const real = (base, tip) => spawnSync(process.execPath, [SCRIPT, base, tip], { cwd: ROOT, env, encoding: 'utf8' });
  assert.match(real(`${RELEASE}~1`, RELEASE).stdout, /^depth 0: only version bumps \(4 files\) and Markdown docs \(1 files\)/);
  assert.match(real(`${RELEASE}~2`, `${RELEASE}~1`).stdout, /^table: /);
});

test('any other change goes to the depth table, named by its first file', () => {
  const cases = [
    [{ 'src/app.js': "export const LIMIT = '1.0.1';\n" }, 'src/app.js changes more than a version'], // a version in code is code
    [{ 'src/new.js': 'export {};\n' }, 'src/new.js is added or moved'],
    [{ 'package.json': json({ name: 'app', version: '1.4.15', dependencies: { left: '^2.1.0' } }) }, 'package.json changes more than a version'],
    [{ 'package-lock.json': lock('1.4.15', '2.1.0') }, 'package-lock.json changes more than a version'], // a dependency's version
    [{ '.claude-plugin/plugin.json': json({ name: 'app', version: '1.4.15', description: 'y' }) }, '.claude-plugin/plugin.json changes more than a version'],
    [{ '.claude-plugin/plugin.json': '{ "name": "app", "version": "1.4.15",\n' }, '.claude-plugin/plugin.json changes more than a version'], // no longer parses
    [{ 'rules/rules.md': '# Working rules (app, 1.4.15)\n\n1. Rule one, changed.\n' }, 'rules/rules.md is Markdown Claude reads as behaviour and changes more than a version'],
    [{ 'skills/review/SKILL.md': '# review\n\nPick a depth.\nNeeds app 1.4.15.\n' }, 'skills/review/SKILL.md is Markdown Claude reads as behaviour and changes more than a version'], // a body line's version is behaviour
    [{ 'skills/review/SKILL.md': '# review\n\nPick depth 0.\n' }, 'skills/review/SKILL.md is Markdown Claude reads as behaviour and changes more than a version'],
    [{ 'agents/lens.md': 'Read the diff twice.\n' }, 'agents/lens.md is Markdown'],
    [{ 'hooks/notes.md': 'Hook notes.\n' }, 'hooks/notes.md is Markdown'],
    [{ 'rules/rules.md': '# Working rules (app, 1.4.15)\n\n1. Rule one.\n2. Rule two.\n' }, 'rules/rules.md is Markdown'], // a header bump plus an added rule
    [{ 'evals/case-1/graders/g.md': 'Pass.\n' }, 'evals/case-1/graders/g.md is Markdown'],
    [{ 'skills/new/SKILL.md': '# new\n' }, 'skills/new/SKILL.md is Markdown Claude reads as behaviour and is added or moved'],
    [{ 'plugins/qa/onscope-role.md': 'Never edit app code.\n' }, 'plugins/qa/onscope-role.md is Markdown'], // a worker's role prompt
    [{ 'plugins/qa/formats.md': 'A bug file.\n' }, 'plugins/qa/formats.md is Markdown'], // a role's file format spec
    [{ 'CLAUDE.md': 'Rules.\n' }, 'CLAUDE.md is Markdown'],
    [{ 'web/AGENTS.md': 'Rules.\n' }, 'web/AGENTS.md is Markdown'],
    [{ 'evals/case-1/docs/prompt.md': 'Fix it.\n' }, 'evals/case-1/docs/prompt.md is Markdown'], // an eval case's input
    [{ 'npm-shrinkwrap.json': lock('1.4.15', '3.0.0') }, 'npm-shrinkwrap.json changes more than a version'], // a dependency's version in a lock under another name
    [{ 'tool.json': json({ tool: { version: '22.0.0' } }) }, 'tool.json changes more than a version'], // a pinned tool, not the file's own
  ];
  for (const [files, want] of cases) {
    const dir = repo();
    release(dir); // a release diff that also carries this one change
    put(dir, files);
    const r = depth(dir, 'main');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^table: .*; pick the depth from the table\n$/, JSON.stringify(files));
    assert.ok(r.stdout.startsWith(`table: ${want}`), `${r.stdout} for ${Object.keys(files)}`);
  }
});

test('a deleted or moved-out file is not a doc edit', () => {
  const dir = repo();
  chmodSync(join(dir, 'rules/rules.md'), 0o755); // a mode change alone has no version line
  assert.match(depth(dir, 'main').stdout, /^table: rules\/rules\.md /);
  git(dir, 'reset', '-q', '--hard');
  git(dir, 'rm', '-q', 'src/app.js');
  assert.match(depth(dir, 'main').stdout, /^table: src\/app\.js is deleted/);
  git(dir, 'reset', '-q', '--hard');
  git(dir, 'mv', 'docs/formats.md', 'skills/review/formats.md');
  assert.match(depth(dir, 'main').stdout, /^table: skills\/review\/formats\.md is Markdown/);
  git(dir, 'reset', '-q', '--hard');
  git(dir, 'mv', 'docs/formats.md', 'docs/fields.md');
  assert.match(depth(dir, 'main').stdout, /^depth 0: /);
});

test('a moved submodule pointer is a change even where the config hides submodules', () => {
  const dir = repo();
  const [one, two] = ['a', 'b'].map((x) => spawnSync('git', ['hash-object', '-w', '--stdin'], { cwd: dir, env, input: x, encoding: 'utf8' }).stdout.trim());
  git(dir, 'update-index', '--add', '--cacheinfo', `160000,${one},sub`);
  git(dir, 'commit', '-q', '-m', 'sub');
  git(dir, 'config', 'diff.ignoreSubmodules', 'all');
  git(dir, 'update-index', '--cacheinfo', `160000,${two},sub`);
  git(dir, 'commit', '-q', '-m', 'move sub');
  const r = depth(dir, 'HEAD~1', 'HEAD');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^table: sub changes more than a version/);
});

test('an empty diff or a bad ref is an error, never depth 0', () => {
  const dir = repo();
  for (const args of [['main'], ['nope'], ['main', 'nope'], [], ['--x']]) {
    const r = depth(dir, ...args);
    assert.equal(r.status, 2, args.join(' '));
    assert.equal(r.stdout, '');
  }
  assert.match(depth(dir, 'main').stderr, /empty diff/);
  assert.equal(readFileSync(join(dir, 'README.md'), 'utf8'), 'Hello.\n'); // read-only
});

// #759: the shared version-bump rule reads the working tree too; a file it cannot read is no bump and no crash.
test('a changed file the working tree cannot read is no version bump, and depth still answers', () => {
  const dir = repo();
  git(dir, 'rm', '-q', 'agents/lens.md');
  mkdirSync(join(dir, 'agents'), { recursive: true }); // git rm took the folder with its one file
  symlinkSync('missing-target', join(dir, 'agents', 'lens.md'));
  git(dir, 'add', 'agents/lens.md');
  git(dir, 'commit', '-qm', 'a link');
  rmSync(join(dir, 'agents', 'lens.md'));
  symlinkSync('other-missing-target', join(dir, 'agents', 'lens.md')); // a changed link the tree cannot read through
  const r = depth(dir, 'HEAD');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^table: agents\/lens\.md /);
});
