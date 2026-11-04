import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { run, tempDir } from './helpers.mjs';

// A fake osascript standing in for Terminal.app with one tab on /dev/ttys023: it answers the read with the
// screen in `screen`, and logs what is typed (`do script`) as ["type", text] or ["enter"].
const FAKE = `#!/usr/bin/env node
const fs = require('node:fs');
const argv = process.argv.slice(2);
const script = argv.filter((_, i) => argv[i - 1] === '-e').join('\\n');
const [tty, text] = argv.filter((a, i) => a !== '-e' && argv[i - 1] !== '-e');
if (tty !== '/dev/ttys023') { console.log('none'); process.exit(0); }
const log = (x) => fs.appendFileSync(__dirname + '/typed.jsonl', JSON.stringify(x) + '\\n');
if (script.includes('processes of')) process.stdout.write(fs.readFileSync(__dirname + '/procs', 'utf8') + '\\n' + fs.readFileSync(__dirname + '/screen', 'utf8') + '\\n');
else if (script.includes('do script (item 2')) { log(['type', text]); console.log('ok'); }
else if (script.includes('do script ""')) { log(['enter']); console.log('ok'); }
else if (script.includes('set selected')) { log(['focus']); console.log('ok'); }
`;
const box = (inside) => ['some output', '─'.repeat(40), `❯ ${inside}`, '─'.repeat(40), '  ⏵⏵ bypass permissions on'].join('\n');

function setup(screen, procs = 'login, -fish, claude, node') {
  const dir = tempDir();
  writeFileSync(join(dir, 'osascript'), FAKE);
  chmodSync(join(dir, 'osascript'), 0o755);
  writeFileSync(join(dir, 'screen'), screen);
  writeFileSync(join(dir, 'procs'), procs);
  const send = (...args) => run('skills/master/scripts/terminal.mjs', { args, env: { HOME: dir, ONSCOPE_OSASCRIPT: join(dir, 'osascript') } }).code;
  const typed = () => (existsSync(join(dir, 'typed.jsonl')) ? readFileSync(join(dir, 'typed.jsonl'), 'utf8').trim().split('\n').map(JSON.parse) : []);
  return { run: send, typed };
}

test('an empty prompt box gets the text, then a second do script as the Enter', () => {
  const t = setup(box(''));
  assert.equal(t.run('send', '/dev/ttys023', 'ถ่ายใหม่ (แนะนำ)'), 0);
  assert.deepEqual(t.typed(), [['type', 'ถ่ายใหม่ (แนะนำ)'], ['enter']]);
});

test('the hint a queued message leaves is not a draft', () => {
  const t = setup(box('Press up to edit queued messages'));
  assert.equal(t.run('send', '/dev/ttys023', 'push'), 0);
  assert.deepEqual(t.typed(), [['type', 'push'], ['enter']]);
});

test('a draft in the box, a screen with no prompt or a text on several lines is never typed', () => {
  assert.equal(setup(box('half a sentence the owner typed')).run('send', '/dev/ttys023', 'push'), 3);
  assert.equal(setup('a shell, no Claude Code prompt').run('send', '/dev/ttys023', 'push'), 3);
  const t = setup(box(''));
  assert.equal(t.run('send', '/dev/ttys023', 'merge\nthen delete the branch'), 5);
  assert.deepEqual(t.typed(), []);
});

test('a shell prompt is never typed into: claude gone from the tab, or a ❯ line not inside the box', () => {
  assert.equal(setup(box(''), 'login, -fish, 2.1.318').run('send', '/dev/ttys023', 'push'), 0, 'a native install runs under its version');
  const gone = setup(box(''), 'login, -fish');
  assert.equal(gone.run('send', '/dev/ttys023', 'rm -rf build'), 3);
  const shell = setup('~/code/demo-api main\n❯ ');
  assert.equal(shell.run('send', '/dev/ttys023', 'push'), 3);
  assert.deepEqual([...gone.typed(), ...shell.typed()], []);
});

test('no tab on that tty, or a tty that is not one, reaches nothing', () => {
  const t = setup(box(''));
  assert.equal(t.run('send', '/dev/ttys999', 'push'), 2);
  assert.equal(t.run('enter', '/dev/ttys999'), 2);
  assert.equal(t.run('send', '/etc/passwd', 'push'), 1);
  assert.deepEqual(t.typed(), []);
});

test('enter presses only inside a Claude Code box, whatever it holds; focus acts on the tab alone', () => {
  const t = setup(box('the answer typed before'));
  assert.equal(t.run('enter', '/dev/ttys023'), 0);
  assert.equal(t.run('focus', '/dev/ttys023'), 0);
  assert.deepEqual(t.typed(), [['enter'], ['focus']]);
  const shell = setup('~/code/demo-api main\n❯ git push --force', 'login, -fish');
  assert.equal(shell.run('enter', '/dev/ttys023'), 3);
  assert.deepEqual(shell.typed(), []);
  const wrapped = setup(['─'.repeat(40), '❯ ถ่ายใหม่', '', '─'.repeat(40)].join('\n'));
  assert.equal(wrapped.run('enter', '/dev/ttys023'), 0, 'an answer left on two lines still gets its Enter');
});
