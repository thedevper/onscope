import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { alive } from '../scripts/lib/sessions.mjs';
import { ROOT, tempDir } from './helpers.mjs';

// One test file run the way npm run test:node runs one: node --import preload --test <file>, from a caller that looks
// like a master (its own HOME, config dir and ONSCOPE_*). The file reports the env it saw and may write a data folder.
function runOne(body, extra = {}) {
  const dir = tempDir();
  const out = join(dir, 'seen.json');
  const file = join(dir, 'one.test.mjs');
  writeFileSync(file, `import { test } from 'node:test';\nimport { writeFileSync, mkdirSync } from 'node:fs';\ntest('one', () => {\n  writeFileSync(${JSON.stringify(out)}, JSON.stringify(process.env));\n  ${body}\n});\n`);
  const home = join(dir, 'home');
  const env = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'cfg'), ONSCOPE_MASTER: join(home, 'cfg', 'onscope'), ONSCOPE_CWD: home, ONSCOPE_OTHER: 'x', ...extra };
  const res = spawnSync(process.execPath, ['--import', join(ROOT, 'tests/lib/preload.mjs'), '--test', file], { cwd: dir, env, encoding: 'utf8' });
  return { code: res.status, out: res.stdout + res.stderr, seen: existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : null, home };
}

test('the preload moves a test run into a throwaway HOME and config dir and drops the caller ONSCOPE_*', () => {
  const r = runOne('');
  assert.equal(r.code, 0, r.out);
  assert.ok(r.seen, r.out);
  assert.ok(!r.seen.HOME.startsWith(r.home) && /onscope-suite-/.test(r.seen.HOME), r.seen.HOME);
  assert.ok(r.seen.CLAUDE_CONFIG_DIR.startsWith(r.seen.HOME));
  assert.ok(r.seen.ONSCOPE_MASTER.startsWith(r.seen.HOME), 'ONSCOPE_MASTER points at the throwaway data folder');
  assert.equal(r.seen.ONSCOPE_OTHER, undefined);
  assert.ok(!existsSync(r.seen.HOME), 'throwaway HOME removed at exit');
  assert.ok(!existsSync(join(r.home, 'cfg')), 'the caller config dir is never made');
});

test('a run already inside an isolation (its MARK names the HOME in use) keeps that env; a stray MARK does not', () => {
  const inside = runOne('', { ONSCOPE_TEST_ISOLATED: '/somewhere/else' });
  assert.ok(/onscope-suite-/.test(inside.seen.HOME), 'a MARK naming another HOME is ignored');
  const dir = tempDir();
  const nested = spawnSync(process.execPath, ['--import', join(ROOT, 'tests/lib/preload.mjs'), '-e', 'process.stdout.write(process.env.HOME)'], { env: { PATH: process.env.PATH, HOME: dir, ONSCOPE_TEST_ISOLATED: dir }, encoding: 'utf8' });
  assert.equal(nested.stdout, dir);
});

test('the preload fails the run when a test wrote the data folder it was given', () => {
  const r = runOne(`mkdirSync(process.env.CLAUDE_CONFIG_DIR + '/onscope/domains', { recursive: true });`);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /onscope test isolation: the suite wrote the onscope data folder .*new domains/);
});

// #468: a process a test starts and leaves running fails the run, named, and is ended. Both shapes: the issue's repro
// (a detached, unref'd child that inherits the test's env) and #466's (a clean env holding only PATH and a temp HOME).
for (const [shape, env] of [['an inherited env', ''], ['a clean env with a temp HOME', `env: { PATH: process.env.PATH, HOME: require('node:os').tmpdir() }, `]]) {
  test(`the preload fails the run, naming it, when a test leaves a detached child running (${shape}), and ends it`, () => {
    const pidFile = join(tempDir(), 'child.pid');
    const r = runOne(`const require = process.getBuiltinModule('node:module').createRequire(import.meta.url);
  const c = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'leftover-468'], { ${env}detached: true, stdio: 'ignore' });
  c.unref();
  writeFileSync(${JSON.stringify(pidFile)}, String(c.pid));`);
    const pid = Number(readFileSync(pidFile, 'utf8'));
    // A killed leftover is a zombie until launchd or init reaps it, so give that a moment.
    const end = Date.now() + 2000;
    while (alive(pid) && Date.now() < end) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    const left = alive(pid);
    if (left) process.kill(pid, 'SIGKILL');
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`still running after it ended \\(now ended\\):\\n(# )?  pid ${pid}: \\S+ -e setInterval\\(\\(\\) => \\{\\}, 1000\\) leftover-468`));
    assert.equal(left, false, 'the leftover was ended');
  });
}

test('a run that ends its children passes the leftover check', () => {
  const r = runOne(`process.getBuiltinModule('node:child_process').spawnSync(process.execPath, ['-e', '0']);`);
  assert.equal(r.code, 0, r.out);
});
