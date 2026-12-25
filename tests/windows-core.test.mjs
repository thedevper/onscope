// tests/lib/windows-core.mjs, the runner of the Windows CI job: what it accepts, and that the workflow runs all of it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, matchesGlob, posix } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { GROUPS, listed, verdict } from './lib/windows-core.mjs';

const read = (f) => readFileSync(join(ROOT, f), 'utf8');

test('a failing test passes the run only when it is listed; a listed one that passes or did not run fails it', () => {
  const known = listed('| `tests/a.test.mjs` | one \\| two | a cause |\r\n| `tests/a.test.mjs` | three | `sh` |\n| File | Test | Cause |\n');
  assert.deepEqual([...known], [['tests/a.test.mjs › one | two', 'a cause'], ['tests/a.test.mjs › three', '`sh`']]);
  const both = [['tests/a.test.mjs › one | two', 'failed'], ['tests/a.test.mjs › three', 'skipped']];
  assert.deepEqual(verdict(new Map([...both, ['tests/a.test.mjs › four', 'passed']]), known), []);
  assert.match(verdict(new Map([...both, ['tests/a.test.mjs › four', 'failed']]), known).join(), /^FAILED, not listed.*four$/);
  assert.match(verdict(new Map([both[0], ['tests/a.test.mjs › three', 'passed']]), known).join(), /but passed.*three$/);
  assert.match(verdict(new Map([both[0]]), known).join(), /did not run.*three$/);
});

// The run itself, as CI starts it. Without NODE_TEST_CONTEXT, which would make the inner run start no file.
test('a skipped or todo test, one with a skipped part, one of two with one name, or a file with no test is no pass', () => {
  const file = join(realpathSync(tempDir()), 'x.test.mjs'); // node names a test file by its real path
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const go = (body, last = "test('last', () => {});") => {
    writeFileSync(file, `import { test } from 'node:test';\n${body}\n${last}\n`);
    const r = spawnSync(process.execPath, [join(ROOT, 'tests/lib/windows-core.mjs'), file], { encoding: 'utf8', env });
    return { status: r.status, bad: r.stdout.split('\n').filter((l) => /^(FAILED|SKIPPED|ran no test)\b/.test(l)).map((l) => l.replace(/:.* › /, ': ').replace(/^(ran no test): .*/, '$1')) };
  };
  const no = (how) => ({ status: 1, bad: [`${how}, not listed in docs/windows.md: one`] });
  assert.deepEqual(go("test('one', () => {});"), { status: 0, bad: [] });
  assert.deepEqual(go("test('one', () => { throw new Error('x'); });"), no('FAILED'));
  for (const body of ["test('one', { skip: true }, () => { throw new Error('x'); });", "test('one', { skip: 'why' }, () => {});", "test('one', (t) => t.skip());", "test('one', { todo: true }, () => { throw new Error('x'); });", "test('one', { todo: 'later' }, () => {});",
    "test('one', async (t) => { await t.test('part', { skip: true }, () => {}); await t.test('rest', () => {}); });"]) assert.deepEqual(go(body), no('SKIPPED'), body);
  // Two tests of one name: the worse result counts, whichever comes first.
  const [ok, skip, bad] = ["test('one', () => {});", "test('one', { skip: true }, () => {});", "test('one', () => { throw new Error('x'); });"];
  for (const [a, b, how] of [[bad, ok, 'FAILED'], [ok, bad, 'FAILED'], [bad, skip, 'FAILED'], [skip, bad, 'FAILED'], [skip, ok, 'SKIPPED'], [ok, skip, 'SKIPPED']]) assert.deepEqual(go(a + b), no(how), a + b);
  assert.deepEqual(go('', ''), { status: 1, bad: ['ran no test'] });
});

test('the workflow runs every group, each file is there, and each row of docs/windows.md names a file of a group', () => {
  const matrix = JSON.parse(/'(\["start"[^']*\])'/.exec(read('.github/workflows/windows.yml'))[1]);
  assert.deepEqual(matrix, Object.keys(GROUPS));
  const files = Object.values(GROUPS).flat().map((n) => `tests/${n}.test.mjs`);
  assert.equal(new Set(files).size, files.length);
  for (const f of files) assert.ok(existsSync(join(ROOT, f)), f);
  // A pull request that changes a core test runs the job too.
  const paths = [...read('.github/workflows/windows.yml').matchAll(/^ {6}- (\S+)$/gm)].map((m) => m[1]);
  // So does one that changes a file they load: each relative import, followed, and each fixture a test names.
  const seen = new Set();
  const queue = [...files];
  for (let f; (f = queue.pop()); ) {
    if (seen.has(f) || !existsSync(join(ROOT, f))) continue;
    seen.add(f);
    const text = read(f);
    for (const [, to] of text.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) queue.push(posix.join(posix.dirname(f), to));
    for (const [to] of text.matchAll(/tests\/fixtures\/[\w./-]+/g)) if (/\.\w+$/.test(to)) queue.push(to);
  }
  assert.ok(seen.has('skills/git/branch.mjs') && seen.has('tests/fixtures/real/session-bg.ts'), 'imports are followed');
  for (const f of seen) assert.ok(paths.some((p) => matchesGlob(f, p)), `${f} is in no path of windows.yml`);
  const rows = read('docs/windows.md').split('\n').filter((l) => l.startsWith('| `'));
  const known = listed(read('docs/windows.md'));
  assert.equal(known.size, rows.length, 'every row is read');
  for (const key of known.keys()) assert.ok(files.includes(key.split(' › ')[0]), key);
});
