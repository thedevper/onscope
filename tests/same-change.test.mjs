// #1279: a review stands over a rebase only when the change is byte for byte the same and the base gained nothing
// it touches, tests or imports; a read that failed is never "stands".
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

const SCRIPT = join(ROOT, 'skills/review/scripts/same-change.mjs');
const env = {
  ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid',
};
const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, env, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const same = (cwd, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, env, encoding: 'utf8' });
const id = (dir, ref) => git(dir, 'rev-parse', ref);
const put = (dir, files) => {
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
};
const commit = (dir, files, message = 'c') => {
  put(dir, files);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '--allow-empty', '-m', message);
  return git(dir, 'rev-parse', 'HEAD');
};

// main: a file that imports a helper, its test, an unrelated file and a binary; branch `work` changes the file.
const repo = (change = { 'src/app.mjs': "import { n } from './util.mjs';\nexport const a = n + 1;\n" }) => {
  const dir = tempDir();
  git(dir, 'init', '-q', '-b', 'main');
  commit(dir, {
    'src/app.mjs': "import { n } from './util.mjs';\nexport const a = n;\n",
    'src/util.mjs': 'export const n = 1;\n',
    'tests/app.test.mjs': '// the test\n',
    'other.txt': 'other\n',
    'pic.bin': '\0one',
  }, 'base');
  git(dir, 'switch', '-q', '-c', 'work');
  const reviewed = commit(dir, change, 'work');
  return { dir, reviewed };
};
// The base gains `files`, then the branch is rebased onto it; `edit` then changes the rebased commit.
const rebased = ({ dir }, files, edit) => {
  git(dir, 'switch', '-q', 'main');
  commit(dir, files, 'gain');
  git(dir, 'switch', '-q', 'work');
  git(dir, 'rebase', '-q', 'main');
  if (edit) {
    edit(dir);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '--amend', '--no-edit');
  }
  return git(dir, 'rev-parse', 'HEAD');
};
const answer = (r, head, status, pattern) => {
  const out = same(r.dir, r.reviewed, head, '--base', 'main');
  assert.equal(out.status, status, out.stdout + out.stderr);
  assert.match(out.stdout, pattern);
};

test('the same change on a moved base stands', () => {
  const r = repo();
  answer(r, rebased(r, { 'other.txt': 'moved\n' }), 0, /^review stands: the same change to 1 file /);
});

test('anything different in the rebased change is reviewed again', () => {
  const edits = {
    'one line': (d) => put(d, { 'src/app.mjs': "import { n } from './util.mjs';\nexport const a = n + 2;\n" }),
    'a mode': (d) => chmodSync(join(d, 'src/app.mjs'), 0o755),
    'a file added': (d) => put(d, { 'more.txt': 'more\n' }),
  };
  for (const [name, edit] of Object.entries(edits)) {
    const r = repo();
    answer(r, rebased(r, { 'other.txt': 'moved\n' }, edit), 3, /^review again: the change differs in /);
    assert.ok(name);
  }
  const bin = repo({ 'pic.bin': '\0two' });
  answer(bin, rebased(bin, { 'other.txt': 'moved\n' }, (d) => put(d, { 'pic.bin': '\0six' })), 3, /differs in pic\.bin/);
});

test('a base commit on a changed file, its test or a direct import is reviewed again', () => {
  const app = repo({ 'src/app.mjs': "import { n } from './util.mjs';\nexport const a = n;\n// end\n" });
  answer(app, rebased(app, { 'src/app.mjs': "// top\nimport { n } from './util.mjs';\nexport const a = n;\n" }), 3, /^review again: the change differs in src\/app\.mjs/);

  const cases = [
    [{ 'tests/app.test.mjs': '// changed\n' }, /tests\/app\.test\.mjs, a test of src\/app\.mjs/],
    [{ 'tests/review-app.test.mjs': '// new\n' }, /a test of src\/app\.mjs/],
    [{ 'tests/e2e.mjs': "run('src/app.mjs');\n" }, /tests\/e2e\.mjs, a test of/],
    [{ 'src/util.mjs': 'export const n = 2;\n' }, /src\/util\.mjs, which src\/app\.mjs names/],
  ];
  for (const [files, why] of cases) {
    const r = repo();
    answer(r, rebased(r, files), 3, why);
  }
});

test('a base change that was undone again still counts', () => {
  const r = repo();
  git(r.dir, 'switch', '-q', 'main');
  commit(r.dir, { 'src/util.mjs': 'export const n = 2;\n' });
  answer(r, rebased(r, { 'src/util.mjs': 'export const n = 1;\n' }), 3, /src\/util\.mjs/);
});

test('a head behind the base, a rewritten base and an empty change are reviewed again', () => {
  const r = repo();
  git(r.dir, 'switch', '-q', 'main');
  commit(r.dir, { 'other.txt': 'moved\n' });
  answer(r, r.reviewed, 3, /does not contain main/);

  git(r.dir, 'commit', '-q', '--amend', '-m', 'x');
  answer(r, git(r.dir, 'rev-parse', 'main'), 3, /an empty change/);

  const w = repo();
  git(w.dir, 'switch', '-q', 'main');
  const old = commit(w.dir, { 'other.txt': 'one\n' });
  git(w.dir, 'switch', '-q', 'work');
  git(w.dir, 'rebase', '-q', 'main');
  w.reviewed = git(w.dir, 'rev-parse', 'HEAD');
  git(w.dir, 'switch', '-q', 'main');
  git(w.dir, 'reset', '-q', '--hard', `${old}^`);
  commit(w.dir, { 'new.txt': 'two\n' });
  git(w.dir, 'rebase', '-q', '--onto', 'main', old, 'work');
  answer(w, git(w.dir, 'rev-parse', 'work'), 3, /main once held commits of this change/);
});

test('a commit the base held at review time and then dropped is not covered by that review', () => {
  const dir = tempDir();
  git(dir, 'init', '-q', '-b', 'main');
  const root = commit(dir, { 'a.txt': 'a\n' });
  commit(dir, { 'dropped.txt': 'never in the review\n' });
  git(dir, 'switch', '-q', '-c', 'work');
  const reviewed = commit(dir, { 'b.txt': 'b\n' });
  git(dir, 'switch', '-q', 'main');
  git(dir, 'reset', '-q', '--hard', root);
  commit(dir, { 'c.txt': 'c\n' });
  git(dir, 'rebase', '-q', '--onto', 'main', root, 'work');
  answer({ dir, reviewed }, git(dir, 'rev-parse', 'work'), 3, /main once held commits of this change/);
});

test('two file names that are not UTF-8 are never read as one', () => {
  const r = repo();
  // Plumbing, since macOS refuses such a name on disk.
  const blob = git(r.dir, 'rev-parse', 'HEAD:other.txt');
  const info = Buffer.concat([0xfe, 0xff].map((b) => Buffer.from([...Buffer.from(`100644 ${blob}\tx`), b, 0])));
  assert.equal(spawnSync('git', ['update-index', '-z', '--index-info'], { cwd: r.dir, env, input: info }).status, 0);
  git(r.dir, 'commit', '-q', '-m', 'odd names');
  r.reviewed = git(r.dir, 'rev-parse', 'HEAD');
  answer(r, r.reviewed, 3, /not UTF-8/);
});

test('the commits under an equal net change are read too', () => {
  const extra = repo();
  answer(extra, rebased(extra, { 'other.txt': 'moved\n' }, undefined), 0, /review stands/);
  commit(extra.dir, { 'leak.env': 'x\n' });
  git(extra.dir, 'rm', '-q', 'leak.env');
  git(extra.dir, 'commit', '-q', '-m', 'undo');
  answer(extra, id(extra.dir, 'HEAD'), 3, /neither one commit on the base nor the reviewed commits/);

  // A merge of the base that writes other content, undone by the next commit.
  const merged = repo();
  git(merged.dir, 'switch', '-q', 'main');
  commit(merged.dir, { 'new.txt': 'n\n' });
  git(merged.dir, 'switch', '-q', 'work');
  git(merged.dir, 'merge', '-q', '--no-commit', '--no-ff', 'main');
  commit(merged.dir, { 'other.txt': 'sneaked\n' }, 'merge');
  commit(merged.dir, { 'other.txt': 'other\n' }, 'undo');
  answer(merged, id(merged.dir, 'HEAD'), 3, /neither one commit on the base nor/);
});

test('a squash and the same commits one for one stand; another message does not', () => {
  const two = () => {
    const r = repo();
    r.reviewed = commit(r.dir, { 'src/second.mjs': 'export const b = 2;\n' }, 'second');
    return r;
  };
  const kept = two();
  answer(kept, rebased(kept, { 'other.txt': 'moved\n' }), 0, /review stands/);
  git(kept.dir, 'commit', '-q', '--amend', '-m', 'another');
  answer(kept, id(kept.dir, 'HEAD'), 3, /one for one/);
  git(kept.dir, 'reset', '-q', '--soft', 'main');
  git(kept.dir, 'commit', '-q', '-m', 'squashed');
  answer(kept, id(kept.dir, 'HEAD'), 0, /review stands/);
});

test('a base whose earlier values cannot be read is reviewed again', () => {
  const r = repo();
  const head = rebased(r, { 'other.txt': 'moved\n' });
  for (const base of [id(r.dir, 'main'), 'main^0']) {
    const out = same(r.dir, r.reviewed, head, '--base', base);
    assert.equal(out.status, 3, out.stdout + out.stderr);
    assert.match(out.stdout, /is not a branch or ref name/);
  }
  git(r.dir, 'reflog', 'expire', '--expire=all', 'refs/heads/main');
  answer(r, head, 3, /reflog of main does not reach back/);

  // A reflog that starts after the reviewed head was committed does not reach back either.
  const young = repo();
  const old = spawnSync('git', ['commit', '-q', '--amend', '--no-edit'], { cwd: young.dir, env: { ...env, GIT_COMMITTER_DATE: '2001-01-01T00:00:00Z' } });
  assert.equal(old.status, 0);
  young.reviewed = id(young.dir, 'HEAD');
  answer(young, rebased(young, { 'other.txt': 'moved\n' }), 3, /does not reach back/);
});

test('a name git reads in two ways is reviewed again', () => {
  const r = repo();
  const head = rebased(r, { 'other.txt': 'moved\n' });
  git(r.dir, 'tag', 'main', head);
  answer(r, head, 3, /a name git reads in two ways/);
  git(r.dir, 'tag', '-d', 'main');
  git(r.dir, 'branch', r.reviewed, head);
  answer(r, head, 3, /a name git reads in two ways/);
});

test('a base change to a file named without its extension, or by a changed test, is reviewed again', () => {
  const src = { 'src/app.ts': "import type { T } from './types';\nawait import(/* x */ './u.js');\njest.mock('./m');\n" };
  for (const gained of ['tests/flow.test.ts', 'src/types.d.ts', 'src/u.ts', 'src/m/index.ts']) {
    const r = repo(src);
    const text = gained === 'tests/flow.test.ts' ? "import '../src/app';\n" : '// new\n';
    answer(r, rebased(r, { [gained]: text }), 3, new RegExp(gained.replaceAll('.', '\\.')));
  }
  const only = repo({ 'tests/run.test.mjs': "run(join(ROOT, 'scripts', 'x.mjs'));\n" });
  answer(only, rebased(only, { 'scripts/x.mjs': '// changed\n' }), 3, /scripts\/x\.mjs, which tests\/run\.test\.mjs names/);
});

test('a base edit of a changed file that was undone again still counts', () => {
  const r = repo();
  git(r.dir, 'switch', '-q', 'main');
  commit(r.dir, { 'src/app.mjs': '// for a while\n' });
  answer(r, rebased(r, { 'src/app.mjs': "import { n } from './util.mjs';\nexport const a = n;\n" }), 3, /gained a commit that touches src\/app\.mjs/);
});

test('a shallow clone never stands', () => {
  const r = repo();
  const head = rebased(r, { 'other.txt': 'moved\n' });
  writeFileSync(join(r.dir, '.git/shallow'), `${git(r.dir, 'rev-list', '--max-parents=0', 'main')}\n`);
  answer(r, head, 3, /shallow clone/);
});

test('a failed read or a wrong call exits 2 and says nothing stands', () => {
  const r = repo();
  const calls = [
    [r.reviewed, '0'.repeat(40), '--base', 'main'],
    [r.reviewed, r.reviewed, '--base', 'no-such-ref'],
    [r.reviewed, 'work', '--base', 'main'],
    [r.reviewed.slice(0, 8), r.reviewed, '--base', 'main'],
    [r.reviewed, r.reviewed],
    [r.reviewed, '--base', 'main'],
  ];
  for (const args of calls) {
    const out = same(r.dir, ...args);
    assert.equal(out.status, 2, out.stdout);
    assert.equal(out.stdout, '');
  }
  rmSync(join(r.dir, '.git'), { recursive: true });
  assert.equal(same(r.dir, r.reviewed, r.reviewed, '--base', 'main').status, 2);
});
