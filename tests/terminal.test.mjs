import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';

// terminal.mjs open: a new Terminal.app window, through a fake osascript that records its arguments.
const fake = () => {
  const dir = tempDir();
  writeFileSync(join(dir, 'osascript'), `#!/bin/sh\nprintf '%s\\n' "$@" > "$(dirname "$0")/argv"\n`);
  chmodSync(join(dir, 'osascript'), 0o755);
  return dir;
};

test('open runs the line in a new Terminal window in its folder, in front; a relative folder or an empty line opens nothing', () => {
  const dir = fake();
  const open = (...args) => run('skills/master/scripts/terminal.mjs', { args: ['open', ...args], env: { HOME: dir, ONSCOPE_OSASCRIPT: join(dir, 'osascript') } }).code;
  assert.equal(open('/work/my repo', "'claude' --resume 'abc'"), 0);
  const argv = readFileSync(join(dir, 'argv'), 'utf8').split('\n');
  assert.ok(argv.some((a) => a.includes('quoted form of (item 1 of argv)')));
  assert.ok(argv.includes('tell application "Terminal" to activate'));
  assert.deepEqual(argv.slice(-3, -1), ['/work/my repo', "'claude' --resume 'abc'"]);
  assert.equal(open('work', 'claude'), 1);
  assert.equal(open('/work', ' '), 1);
});

test('run through a symlinked path, the script still runs (it exited 0 unopened, read as opened)', () => {
  const dir = fake();
  const link = join(tempDir(), 'terminal.mjs');
  symlinkSync(join(ROOT, 'skills', 'master', 'scripts', 'terminal.mjs'), link);
  const go = (...args) => spawnSync(process.execPath, [link, ...args], { env: { PATH: process.env.PATH, HOME: dir, ONSCOPE_OSASCRIPT: join(dir, 'osascript') } }).status;
  assert.equal(go('open', '/work', 'claude'), 0);
  assert.ok(readFileSync(join(dir, 'argv'), 'utf8').includes('/work'));
  assert.equal(go('send', '/dev/ttys023', 'hi'), 1, 'anything but open is refused');
});
