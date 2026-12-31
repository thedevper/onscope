// backend.mjs check --changed (#1465): a document outside every Go module does not widen the scope, and a failed
// whole-monorepo run says how to narrow it (#1444). `go` is a fake on PATH that logs the folder of each test run and
// fails in the folders named by BROKEN.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { run, tempDir } from './helpers.mjs';

const write = (dir, files) => {
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), body);
  }
  return dir;
};

// A repo on a branch cut from main, after `files` were committed there.
const repo = (files) => {
  const dir = write(tempDir('onscope-dev-scope-'), files);
  const git = (...a) => assert.equal(spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', ...a], { cwd: dir }).status, 0, a.join(' '));
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'init');
  git('switch', '-qc', 'feat');
  return { dir, git };
};

const mod = (name) => `module example.test/${name}\n\ngo 1.24\n`;
const MONO = { 'services/a/go.mod': mod('a'), 'services/a/a.go': 'package a\n', 'services/b/go.mod': mod('b'), 'services/b/b.go': 'package b\n' };

const bin = tempDir('onscope-dev-scope-bin-');
writeFileSync(join(bin, 'go'), '#!/bin/sh\nif [ "$1" = test ]; then pwd >> "$LOG"; for d in $BROKEN; do case "$PWD" in *"/$d") echo broke; exit 1;; esac; done; echo "ok  x"; fi\n');
chmodSync(join(bin, 'go'), 0o755);

const check = (cwd, args = ['--changed', 'main'], broken = 'services/b') => {
  const home = tempDir('onscope-dev-scope-home-');
  const log = join(home, 'log');
  const r = run('plugins/dev/scripts/backend.mjs', { args: ['check', ...args], cwd, env: { HOME: home, PATH: `${bin}:${process.env.PATH}`, LOG: log, BROKEN: broken } });
  const tested = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((d) => d.split('/').slice(-2).join('/')).sort() : [];
  return { code: r.code, json: JSON.parse(r.stdout), tested };
};

test('a document outside every module does not widen the scope, and is named (#1465)', () => {
  const { dir } = repo(MONO);
  write(dir, { 'services/a/a.go': 'package a // x\n', 'qa/requirements/example.md': '# r\n', 'qa/requirements/notes.txt': 'n\n' });
  const r = check(dir);
  assert.deepEqual(r.tested, ['services/a'], r.json.scope);
  assert.equal(r.code, 0);
  assert.deepEqual(r.json.leftOut, ['qa/requirements/example.md', 'qa/requirements/notes.txt']);
  assert.match(r.json.scope, /left out.*qa\/requirements\/example\.md/);
  assert.deepEqual(r.json.skipped, ['go (services/b): skipped: not touched']);
});

test('a failure in a touched module still fails, with or without a document', () => {
  const { dir } = repo(MONO);
  write(dir, { 'services/b/b.go': 'package b // x\n', 'qa/requirements/example.md': '# r\n' });
  const r = check(dir);
  assert.equal(r.code, 1);
  assert.deepEqual(r.tested, ['services/b']);
});

test('only documents changed: no module to test, which passes and says so', () => {
  const { dir } = repo(MONO);
  write(dir, { 'qa/requirements/example.md': '# r\n' });
  const r = check(dir);
  assert.equal(r.code, 0, JSON.stringify(r.json));
  assert.deepEqual(r.tested, []);
  assert.equal(r.json.skipped.length, 2);
  assert.match(r.json.message, /only documents changed/);
});

test('a build file, a fixture, a config or a CI file outside every module still checks everything', () => {
  for (const file of ['Makefile', 'notes.txt', 'golden/greet.txt', 'vendor/modules.txt', 'requirements/base.txt', 'dev-requirements.txt', 'requirements.txt', 'deploy/requirements-dev.txt', 'CMakeLists.txt', 'testdata/golden.txt', 'qa/fixtures/a.md', 'config.yaml', '.github/workflows/ci.yml', 'go.work']) {
    const { dir } = repo(MONO);
    write(dir, { [file]: 'x\n', 'qa/requirements/example.md': '# r\n' });
    const r = check(dir, ['--changed', 'main'], '');
    assert.deepEqual(r.tested, ['services/a', 'services/b'], file);
    assert.match(r.json.scope, /everything checked/, file);
  }
});

test('in a repo with a root module a document belongs to it: it is tested, the others are not', () => {
  const { dir } = repo({ 'go.mod': mod('root'), 'main.go': 'package main\n', 'README.md': 'r\n', 'tools/go.mod': mod('tools'), 'tools/t.go': 'package tools\n' });
  write(dir, { 'README.md': 'changed\n' });
  const r = check(dir, ['--changed', 'main'], '');
  assert.equal(r.tested.length, 1, JSON.stringify(r.json));
  assert.deepEqual(r.json.skipped, ['go (tools): skipped: not touched']);
  assert.equal(r.json.leftOut, undefined);
});

test('a root module whose test reads a changed text file still runs it', () => {
  const { dir } = repo({ 'go.mod': mod('root'), 'main.go': 'package main\n', 'golden/greet.txt': 'hi\n' });
  write(dir, { 'golden/greet.txt': 'bye\n' });
  const r = check(dir, ['--changed', 'main'], dir.split('/').slice(-2).join('/'));
  assert.equal(r.code, 1, JSON.stringify(r.json));
});

test('only documents changed beside a stack check does not automate: still run by hand', () => {
  const { dir } = repo({ ...MONO, 'pom.xml': '<project/>\n' });
  write(dir, { 'qa/requirements/example.md': '# r\n' });
  const r = check(dir);
  assert.equal(r.code, 2, JSON.stringify(r.json));
});

test('from a root below the repo top, Markdown beyond it is left out', () => {
  const { dir } = repo(Object.fromEntries(Object.entries(MONO).map(([f, body]) => [`server/${f}`, body])));
  write(dir, { 'qa/requirements/example.md': '# r\n', 'server/services/a/a.go': 'package a // x\n' });
  const r = check(join(dir, 'server'));
  assert.deepEqual(r.tested, ['services/a'], r.json.scope);
  assert.deepEqual(r.json.leftOut, ['qa/requirements/example.md']);
  write(dir, { 'testdata/golden.md': 'x\n' });
  assert.match(check(join(dir, 'server')).json.scope, /testdata\/golden\.md is outside the root/);
});

test('a failed test run of a whole monorepo says how to narrow it and how to run packages one at a time (#1444)', () => {
  const { dir } = repo(MONO);
  const r = check(dir, []);
  assert.equal(r.code, 1);
  assert.match(r.json.hint, /--changed <base>/);
  assert.match(r.json.hint, /GOFLAGS=-p=1/);
  const single = repo({ 'go.mod': mod('one'), 'a.go': 'package one\n' });
  assert.equal(check(single.dir, [], single.dir.split('/').slice(-2).join('/')).json.hint, undefined);
});
