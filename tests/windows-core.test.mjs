// tests/lib/windows-core.mjs, the runner of the Windows CI job: what it accepts, and that the workflow runs all of it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, matchesGlob, posix } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { ROOT, tempDir } from './helpers.mjs';
import { AS_WINDOWS, GROUPS, listed, verdict } from './lib/windows-core.mjs';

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

// #1366: the kill guard's read of Windows' process list, on stand-ins for ps and powershell.exe that count their runs.
// Not in a group: Windows starts no #!/bin/sh file, and tests/kill-guard-windows.test.mjs reads the real list there.
test('the kill guard reads the process list once per command, and refuses when it cannot', () => {
  const root = tempDir();
  const bin = join(root, 'System32', 'WindowsPowerShell', 'v1.0');
  mkdirSync(bin, { recursive: true });
  const tool = (file, body) => (writeFileSync(file, `#!/bin/sh\necho x >> "${root}/${file.split('/').at(-1)}.runs"\n${body}\n`), chmodSync(file, 0o755));
  const procs = [[12, 'node.exe', 'me'], [13, 'node.exe', 'me'], [20, 'claude.exe', 'me'], [30, 'x.exe', 'other']].map(([pid, name, sid]) => ({ pid, ppid: 1, name, sid }));
  const rows = (...r) => `echo '  PID PPID PGID WINPID TTY UID STIME COMMAND'; ${r.map((x) => `echo '  ${x} ? 1 10:00 /usr/bin/x'`).join('; ')}`;
  const ps = (body) => tool(join(root, 'ps'), body);
  ps(rows('700 1 700 20', '30 1 30 12'));
  const powershell = (body) => tool(join(bin, 'powershell.exe'), body);
  const url = pathToFileURL(join(ROOT, 'scripts/kill-guard.mjs')).href;
  const why = (command) => {
    for (const f of ['ps', 'powershell.exe']) writeFileSync(join(root, `${f}.runs`), '');
    const code = `const M = await import(${JSON.stringify(url)}); const c = process.argv[1]; console.log(M.checkWhy(c).why || M.killPid(c, { D: '/nowhere' })?.deny || '')`;
    const r = spawnSync(process.execPath, [...AS_WINDOWS, '--input-type=module', '-e', code, command], { encoding: 'utf8', env: { ...process.env, SystemRoot: root, PATH: `${root}:${process.env.PATH}` } });
    assert.equal(r.status, 0, r.stderr);
    return { why: r.stdout.trim(), runs: ['ps', 'powershell.exe'].map((f) => readFileSync(join(root, `${f}.runs`), 'utf8').length / 2) };
  };
  powershell(`echo '${JSON.stringify({ me: 'me', procs })}'`);
  assert.deepEqual(why('taskkill //PID 12; taskkill //PID 13 //T; kill 12'), { why: '', runs: [1, 1] });
  assert.match(why('taskkill //PID 12; kill 700').why, /20 is a claude process/);
  assert.match(why('kill -- -700').why, /20 is a claude process/);
  assert.match(why('taskkill //PID 30').why, /another user/);
  // Git Bash's own process 30 is Windows' 12, the user's; Windows' 30 is another user's and is not what kill 30 ends.
  assert.equal(why('kill 30').why, '');
  assert.match(why('kill -W 30').why, /another user/);
  // Git's ps failing, by its exit alone or with no table: a plain kill is refused, taskkill needs no ps.
  for (const body of [`${rows('30 1 30 12')}; exit 1`, 'echo PID']) {
    ps(body);
    assert.match(why('kill 12').why, /could not read the process .*ps failed/, body);
    assert.equal(why('taskkill //PID 12').why, '', body);
  }
  ps(rows('700 1 700 20'));
  for (const body of ['exit 1', 'echo no json', "echo '{}'", `echo '${JSON.stringify({ me: 'me', procs: [] })}'`, `echo '${JSON.stringify({ procs })}'`, `echo '${JSON.stringify({ me: 'me', procs })}'; exit 1`]) {
    powershell(body);
    const r = why('taskkill //PID 12; kill 13');
    assert.match(r.why, /could not read the process/, body);
    assert.deepEqual(r.runs, [1, 1], body);
  }
});
