import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { watch } from '../skills/master/scripts/terminal.mjs';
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
  assert.equal(open('/work', 'claude', '--keep'), 1, 'an unknown flag opens nothing');
});

// --close (เปิด session): the fake prints the new tab's tty, and a detached `terminal.mjs watch` closes that window once
// ps finds nothing on the tty. /dev/ttys999 does not exist, so the real ps finds nothing there at once.
test('open --close leaves a watch that closes the window once its tty is empty; without it, no watch', async () => {
  const dir = tempDir();
  // The fake writes its call file under a temp name, pausing midway as a loaded machine might, and renames it when
  // complete: the poll below reads call2 as soon as it is listed, so a file written in place was read half done (#392).
  // A call is numbered and counted from its temp file on, so a call still in its pause is neither missed nor reused.
  writeFileSync(join(dir, 'osascript'), `#!/bin/sh\nd=$(dirname "$0")\nn=$(ls "$d" | grep -cE '^(call|tmp)')\n{ printf '%s\\n' "$@" | sed '$d'; sleep 0.5; printf '%s\\n' "$@" | tail -n 1; } > "$d/tmp$n" && mv "$d/tmp$n" "$d/call$n"\necho /dev/ttys999\n`);
  chmodSync(join(dir, 'osascript'), 0o755);
  const open = (...args) => run('skills/master/scripts/terminal.mjs', { args: ['open', '/work', "'claude' attach 'a2'", ...args], env: { HOME: dir, ONSCOPE_OSASCRIPT: join(dir, 'osascript') } }).code;
  assert.equal(open(), 0);
  await sleep(2500);
  assert.deepEqual(readdirSync(dir).filter((f) => /^(call|tmp)/.test(f)), ['call0'], 'no --close: only the open ran');
  assert.equal(readFileSync(join(dir, 'call0'), 'utf8').split('\n').at(-2), "'claude' attach 'a2'", 'the line as given');
  assert.equal(open('--close'), 0);
  assert.equal(readFileSync(join(dir, 'call1'), 'utf8').split('\n').at(-2), "'claude' attach 'a2'; exit", 'the shell exits with the line');
  let close;
  for (let i = 0; i < 60 && !close; i++, await sleep(100)) close = readdirSync(dir).includes('call2') && readFileSync(join(dir, 'call2'), 'utf8');
  assert.ok(close, 'the watch ran osascript to close the window');
  assert.equal(close.split('\n').at(-2), '/dev/ttys999');
  assert.match(close, /if application "Terminal" is running then/);
  assert.match(close, /\(count tabs of w\) is 1 and tty of tab 1 of w is \(item 1 of argv\) and \(processes of tab 1 of w\) is \{\} then close w/);
});

test('watch waits while the tty is busy, closes once it is empty, and leaves the window when ps fails or the tty is no tty', async () => {
  const seen = [];
  const answers = [true, true, false];
  const closed = await watch('/dev/ttys004', { busy: (t) => (seen.push(t), answers.shift()), close: (t) => (seen.push(`close ${t}`), true), everyMs: 1 });
  assert.equal(closed, true);
  assert.deepEqual(seen, ['/dev/ttys004', '/dev/ttys004', '/dev/ttys004', 'close /dev/ttys004']);
  const never = () => assert.fail('nothing is closed');
  assert.equal(await watch('/dev/ttys004', { busy: () => undefined, close: never, everyMs: 1 }), false);
  assert.equal(await watch('/dev/ttys004; rm', { busy: never, close: never }), false);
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
