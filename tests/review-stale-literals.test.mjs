// stale-literals names the docs and comments still holding a value the change replaced, and only those.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

const SCRIPT = join(ROOT, 'skills/review/scripts/stale-literals.mjs');
const env = {
  ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid',
};
const git = (cwd, ...args) => assert.equal(spawnSync('git', args, { cwd, env }).status, 0, `git ${args.join(' ')}`);
const run = (cwd, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, env, encoding: 'utf8' });

test('a replaced limit and label are found where the tree still names them; a kept or moved one is not', () => {
  const dir = tempDir();
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'limits.js'), "export const PER_HOUR = 300; // per address\nexport const BURST = 500;\nexport const LABEL = 'Started today';\nexport const KEEP = 'unchanged text';\n");
  writeFileSync(join(dir, 'README.md'), 'Each address may exchange 300 an hour. The card says Started today.\nBursts of 500 pass.\n');
  writeFileSync(join(dir, 'other.js'), "const unrelated = 'Moved string';\n");
  writeFileSync(join(dir, 'q.sql'), "-- 'Old column' is gone\nselect 1;\n");
  writeFileSync(join(dir, 'notes.txt'), 'see Old column\n');
  writeFileSync(join(dir, 'gone.js'), "const g = 'Moved to a new file';\n");
  writeFileSync(join(dir, 'c:5:d.md'), 'x\nBursts of 500.\n'); // a path that looks like file:line
  writeFileSync(join(dir, 'naïve.md'), 'Bursts of 500.\n'); // a path git quotes without -z
  mkdirSync(join(dir, 'sub'));
  writeFileSync(join(dir, 'sub', 'x.js'), '\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  writeFileSync(join(dir, 'limits.js'), "export const PER_HOUR = 1500; // per address\nexport const BURST = 1500;\nexport const LABEL = 'Begun today';\nexport const KEEP = 'unchanged text';\n");
  writeFileSync(join(dir, 'other.js'), "const moved = 'Moved string';\n");
  writeFileSync(join(dir, 'q.sql'), 'select 1;\n'); // the removed line itself starts with --
  writeFileSync(join(dir, 'gone.js'), '\n');
  writeFileSync(join(dir, 'new.js'), "const g = 'Moved to a new file';\n"); // untracked: a move into a new file is shown, to be read and dismissed
  writeFileSync(join(dir, 'fresh.md'), 'The card says Started today.\n'); // a new doc, not yet added, still naming the old label

  const r = run(dir, 'main');
  assert.equal(r.status, 0, r.stderr);
  const hits = r.stdout.trim().split('\n').map((l) => l.split('\t').slice(0, 2).join(' '));
  const want = ['300 README.md:1', '500 README.md:2', '500 c:5:d.md:2', '500 naïve.md:1', 'Moved to a new file new.js:1', 'Old column notes.txt:1', 'Started today README.md:1', 'Started today fresh.md:1'];
  assert.deepEqual(hits.sort(), want.sort());
  const fromSub = run(join(dir, 'sub'), 'main'); // the whole repo is searched from a subfolder
  assert.equal(fromSub.stdout.trim().split('\n').length, want.length, fromSub.stdout);
});

test('nothing removed is still named: says so; a bad base is an error, not a clean pass', () => {
  const dir = tempDir();
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'a.js'), "const a = 'first value';\n");
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  writeFileSync(join(dir, 'a.js'), "const a = 'second value';\n");
  const ok = run(dir, 'main');
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /^no removed literal is still named \(1 checked\)/);
  for (const args of [['no-such-ref'], [], ['--output=x']]) assert.equal(run(dir, ...args).status, 2, args.join(' '));
});

test('a base that moved on: its own new commits are not read as removed by this change', () => {
  const dir = tempDir();
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'a.js'), "const a = 'first value';\n");
  writeFileSync(join(dir, 'doc.md'), 'see first value\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'switch', '-q', '-c', 'feat');
  git(dir, 'switch', '-q', 'main');
  writeFileSync(join(dir, 'a.js'), "const a = 'second value';\n");
  git(dir, 'commit', '-q', '-am', 'main moves on');
  git(dir, 'switch', '-q', 'feat');
  const r = run(dir, 'main');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^no removed literal is still named \(0 checked\)/);
});

test('a head that is not checked out: its tree is read, not the working tree', () => {
  const dir = tempDir();
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'a.js'), 'export const LIMIT = 300;\n');
  writeFileSync(join(dir, 'README.md'), 'Up to 300 a day.\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'switch', '-q', '-c', 'feat');
  writeFileSync(join(dir, 'a.js'), 'export const LIMIT = 1500;\n');
  writeFileSync(join(dir, 'guide.md'), 'The limit is 300.\n'); // a new committed doc still naming the old value
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'raise the limit');
  git(dir, 'switch', '-q', 'main'); // the reviewer's checkout is elsewhere
  writeFileSync(join(dir, 'README.md'), 'Up to 300 a day, said the working tree.\n');
  const r = run(dir, 'main', 'feat');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n').map((l) => l.split('\t').slice(0, 3).join(' ')), ['300 README.md:1 Up to 300 a day.', '300 guide.md:1 The limit is 300.']);
  assert.match(run(dir, 'main').stdout, /\(0 checked\)/, 'without a head, the checkout itself is the change');
  assert.equal(run(dir, 'main', 'no-such-ref').status, 2);
});

// #1423: a quoted text that starts with a digit was taken for a number and built into a RegExp: it crashed the scan or
// matched as a pattern. Only a literal that is a number as a whole is matched as one.
test('a removed quoted text that starts with a digit is searched as plain text, never as a pattern', () => {
  const dir = tempDir();
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'a.js'), "const a = '1. **Undated.** Text.';\nconst b = '3 items (a|b)';\nconst v = '2.1.358';\n");
  writeFileSync(join(dir, 'README.md'), 'It says 1. **Undated.** Text. here.\nThe list has 3 items (a|b) now.\nSince 2.1.358 it does.\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  // The added lines hold what the old pattern '3 items (a|b)' matched, and a longer version that only contains '2.1.358'.
  writeFileSync(join(dir, 'a.js'), "const b = '3 items a';\nconst v = '12.1.3580';\n");
  const r = run(dir, 'main');
  assert.equal(r.status, 0, r.stderr);
  const hits = r.stdout.trim().split('\n').map((l) => l.split('\t').slice(0, 2).join(' '));
  assert.deepEqual(hits.sort(), ['1. **Undated.** Text. README.md:1', '2.1.358 README.md:3', '3 items (a|b) README.md:2']);
});

test('a number is kept only as the whole of it: a longer version or a decimal is another value, a full stop ends it', () => {
  const dir = tempDir();
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'a.js'), "const v = '2.1.358';\nconst n = 500;\nconst end = 700;\n");
  writeFileSync(join(dir, 'README.md'), 'Since 2.1.358 it does.\nUp to 500 rows.\nAt most 700 rows.\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  writeFileSync(join(dir, 'a.js'), "const v = '2.1.358.1';\nconst n = 500.5;\n// The end is 700.\n");
  const r = run(dir, 'main');
  assert.equal(r.status, 0, r.stderr);
  // git grep -w also lists the new line in a.js, which the reader dismisses: only the doc's hits are pinned.
  const hits = r.stdout.trim().split('\n').map((l) => l.split('\t').slice(0, 2).join(' ')).filter((h) => h.includes('README.md'));
  assert.deepEqual(hits.sort(), ['2.1.358 README.md:1', '500 README.md:2']);
});
