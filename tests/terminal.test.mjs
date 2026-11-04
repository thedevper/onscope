import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';

// A fake osascript standing in for Terminal.app with one tab on /dev/ttys023: it answers the read with the
// screen in `screen`, and logs what is typed (`do script`) as ["type", text] or ["enter"].
const FAKE = `#!/usr/bin/env node
const fs = require('node:fs');
const argv = process.argv.slice(2);
const script = argv.filter((_, i) => argv[i - 1] === '-e').join('\\n');
const [tty, text] = argv.filter((a, i) => a !== '-e' && argv[i - 1] !== '-e');
if (tty !== '/dev/ttys023') { console.log('none'); process.exit(0); }
const log = (x) => fs.appendFileSync(__dirname + '/typed.jsonl', JSON.stringify(x) + '\\n');
if (script.includes('number of rows')) process.stdout.write('24\\n' + fs.readFileSync(__dirname + '/screen', 'utf8') + '\\n');
else if (script.includes('do script (item 2')) { log(['type', text]); console.log('ok'); }
else if (script.includes('do script ""')) { log(['enter']); console.log('ok'); }
else if (script.includes('set selected')) { log(['focus']); console.log('ok'); }
`;
const box = (inside) => ['some output', '─'.repeat(40), `❯ ${inside}`, '─'.repeat(40), '  ⏵⏵ bypass permissions on'].join('\n');

// A fake ps -o pid=,tpgid=,args= -t <tty>: the tab's processes, the foreground leader first.
const FAKE_PS = `#!/bin/sh
cat "$(dirname "$0")/procs"
`;
const CLAUDE = '73740 73740 /Users/x/.local/bin/claude --permission-mode bypassPermissions --name refund\n73838 73740 node mcp-server.js\n73714 73740 -fish';
function setup(screen, procs = CLAUDE) {
  const dir = tempDir();
  for (const [n, body] of [['osascript', FAKE], ['ps', FAKE_PS]]) {
    writeFileSync(join(dir, n), body);
    chmodSync(join(dir, n), 0o755);
  }
  writeFileSync(join(dir, 'screen'), screen);
  writeFileSync(join(dir, 'procs'), procs);
  const send = (...args) => run('skills/master/scripts/terminal.mjs', { args, env: { HOME: dir, ONSCOPE_OSASCRIPT: join(dir, 'osascript'), ONSCOPE_PS: join(dir, 'ps') } }).code;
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

test('a shell prompt is never typed into: claude not in front of the tab, or a ❯ line not inside the box', () => {
  assert.equal(setup(box(''), '80001 80001 node /usr/local/bin/claude --name refund').run('send', '/dev/ttys023', 'push'), 0, 'an npm install runs claude under node');
  for (const front of ['73714 73714 -fish', '80002 80002 node server.js\n73740 80002 /Users/x/.local/bin/claude', '80003 80003 node']) {
    const t = setup(box(''), front);
    assert.equal(t.run('send', '/dev/ttys023', 'rm -rf build'), 3, front);
    assert.deepEqual(t.typed(), []);
  }
  const shell = setup('~/code/demo-api main\n❯ ');
  assert.equal(shell.run('send', '/dev/ttys023', 'push'), 3);
  assert.deepEqual(shell.typed(), []);
  const wrapped = setup(['─'.repeat(40), '❯ ถ่ายใหม่', '', '─'.repeat(40)].join('\n'));
  assert.equal(wrapped.run('enter', '/dev/ttys023'), 0, 'an answer left on two lines still gets its Enter');
});

test('only the last screen counts: an old Claude Code box above a shell is not a box', () => {
  const old = [...box('').split('\n'), ...Array.from({ length: 24 }, (_, i) => `shell line ${i}`), '❯ '].join('\n');
  assert.equal(setup(old).run('send', '/dev/ttys023', 'push'), 3);
});

test('Esc, Ctrl-C, Tab and other control or line-separator characters are never typed', () => {
  const t = setup(box(''));
  for (const bad of ['ok\x1b[2J', 'ok\x03', 'a\tb', 'a\u2028b', 'a\x7f']) assert.equal(t.run('send', '/dev/ttys023', bad), 5, JSON.stringify(bad));
  assert.deepEqual(t.typed(), []);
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
  const shell = setup('~/code/demo-api main\n❯ git push --force', '73714 73714 -fish');
  assert.equal(shell.run('enter', '/dev/ttys023'), 3);
  assert.deepEqual(shell.typed(), []);
  const wrapped = setup(['─'.repeat(40), '❯ ถ่ายใหม่', '', '─'.repeat(40)].join('\n'));
  assert.equal(wrapped.run('enter', '/dev/ttys023'), 0, 'an answer left on two lines still gets its Enter');
});

// The real AppleScript against a throwaway Terminal.app tab, opt in with ONSCOPE_REAL_TERMINAL=1 (macOS only,
// never on CI: it opens a window). The tab runs a stand-in prompt box under a binary named claude (a link to
// node), which writes what it receives to a file; the test then ends what runs in its tabs (Terminal may keep
// them open as "[Process completed]", for the owner to close).
const REAL = process.platform === 'darwin' && process.env.ONSCOPE_REAL_TERMINAL === '1' && !process.env.CI;
test('real Terminal.app: found by tty, typed into the box, Esc refused, a shell tab refused', { skip: !REAL && 'set ONSCOPE_REAL_TERMINAL=1 on macOS' }, async () => {
  const { symlinkSync } = await import('node:fs');
  const { spawnSync: sh } = await import('node:child_process');
  const dir = tempDir();
  symlinkSync(process.execPath, join(dir, 'claude'));
  const got = join(dir, 'received.txt');
  writeFileSync(join(dir, 'tui.js'), `const fs = require('node:fs');
const draw = () => process.stdout.write('\\x1b[2J\\x1b[H' + '─'.repeat(40) + '\\n❯ \\n' + '─'.repeat(40) + '\\n');
draw();
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => { fs.appendFileSync(${JSON.stringify(got)}, l + '\\n'); draw(); });
`);
  const osa = (...lines) => sh('/usr/bin/osascript', lines.flatMap((l) => ['-e', l]), { encoding: 'utf8' }).stdout.trim();
  const open = (cmd) => osa(`tell application "Terminal" to return tty of (do script ${JSON.stringify(cmd)})`);
  const close = (tty) => {
    sh('/usr/bin/pkill', ['-t', tty.replace('/dev/', '')]);
    osa('tell application "Terminal"', 'repeat with w in windows', `if tty of tab 1 of w is "${tty}" then close w`, 'end repeat', 'end tell');
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const tui = open(`exec '${dir}/claude' '${dir}/tui.js'`);
  const shell = open('echo onscope test shell');
  const t = (...a) => run('skills/master/scripts/terminal.mjs', { args: a, env: { HOME: dir } }).code;
  try {
    await wait(2000);
    assert.equal(t('send', tui, 'ok\x1b[2J'), 5);
    assert.equal(t('send', tui, 'ถ่ายใหม่ (แนะนำ)'), 0);
    await wait(1500);
    assert.equal(readFileSync(got, 'utf8').split('\n')[0], 'ถ่ายใหม่ (แนะนำ)');
    assert.equal(t('send', shell, 'echo typed-into-a-shell'), 3);
    assert.equal(t('send', '/dev/ttys999', 'push'), 2);
  } finally {
    close(tui);
    close(shell);
  }
});

test('enter with a text presses only while the box holds exactly that text: sent or queued, it presses nothing', () => {
  const held = setup(box('ถ่ายใหม่ (แนะนำ)'));
  assert.equal(held.run('enter', '/dev/ttys023', 'ถ่ายใหม่ (แนะนำ)'), 0);
  assert.deepEqual(held.typed(), [['enter']]);
  for (const inside of ['', 'Press up to edit queued messages', 'ถ่ายใหม่ (แนะนำ) and more the owner typed']) {
    const t = setup(box(inside));
    assert.equal(t.run('enter', '/dev/ttys023', 'ถ่ายใหม่ (แนะนำ)'), 3, inside);
    assert.deepEqual(t.typed(), []);
  }
});

// Screens as a real Claude Code box drew them in cmux (2026-11-04), cut to 60 columns.
const RULE60 = '─'.repeat(60);
const LONG = 'คำตอบทุกข้อ (2): 1. การ์ด คำถามเดิม → ให้ผมแก้ map.mjs ;; 2. การ์ด @worker หลายบรรทัดถึง worker ใน Terminal → รวมบรรทัด';
test('boxHolds: a wrapped answer (split inside a Thai word), a multi-line paste and a paste placeholder count; anything else does not', async () => {
  const { boxHolds } = await import('../mods/lib/box.mjs');
  const screen = (...inside) => ['output', RULE60, ...inside, RULE60, '  ⏸ plan mode on'].join('\n');
  const cut = 70;
  assert.equal(boxHolds(screen(`❯ ${LONG.slice(0, cut)}`, `  ${LONG.slice(cut)}`), LONG), true, 'wrapped inside a word');
  assert.equal(boxHolds(screen('❯ merge ก่อน                    ', '  แล้วลบ branch', '  เสร็จแล้วบอก'), 'merge ก่อน\nแล้วลบ branch\nเสร็จแล้วบอก'), true);
  assert.equal(boxHolds(screen('❯ [Pasted text #1]'), LONG), true);
  assert.equal(boxHolds(screen('❯ [Pasted text #2 +3 lines]'), 'a\nb\nc\nd'), true);
  for (const inside of ['', 'Try "fix lint errors"', 'Press up to edit queued messages', `${LONG} และอีกนิด`, '[Pasted text #1] and more']) {
    assert.equal(boxHolds(screen(`❯ ${inside}`), LONG), false, inside);
  }
  assert.equal(boxHolds(`${RULE60}\n❯ ${LONG}`, LONG), false, 'no rule closes the box');
  assert.equal(boxHolds(screen(`❯ ${LONG}`), '  '), false);
});

test('enter with a text presses into a wrapped box that holds that answer', () => {
  const t = setup(['out', '─'.repeat(40), `❯ ${LONG.slice(0, 50)}`, `  ${LONG.slice(50)}`, '─'.repeat(40), '  ⏵⏵ bypass permissions on'].join('\n'));
  assert.equal(t.run('enter', '/dev/ttys023', LONG), 0);
  assert.deepEqual(t.typed(), [['enter']]);
});

test('open runs the line in a new Terminal window in its folder, in front; a relative folder or an empty line opens nothing', () => {
  const dir = tempDir();
  writeFileSync(join(dir, 'osascript'), `#!/bin/sh\nprintf '%s\\n' "$@" > "$(dirname "$0")/argv"\n`);
  chmodSync(join(dir, 'osascript'), 0o755);
  const open = (...args) => run('skills/master/scripts/terminal.mjs', { args: ['open', ...args], env: { HOME: dir, ONSCOPE_OSASCRIPT: join(dir, 'osascript') } }).code;
  assert.equal(open('/work/my repo', "'claude' --resume 'abc'"), 0);
  const argv = readFileSync(join(dir, 'argv'), 'utf8').split('\n');
  assert.ok(argv.some((a) => a.includes('quoted form of (item 1 of argv)')));
  assert.ok(argv.includes('tell application "Terminal" to activate'));
  assert.deepEqual(argv.slice(-3, -1), ['/work/my repo', "'claude' --resume 'abc'"]);
  assert.equal(open('work', 'claude'), 1);
  assert.equal(open('/work', ' '), 1);
});

test('run through a symlinked path, the script still runs (it exited 0 untyped, read as sent)', () => {
  const link = join(tempDir(), 'terminal.mjs');
  symlinkSync(join(ROOT, 'skills', 'master', 'scripts', 'terminal.mjs'), link);
  const r = spawnSync(process.execPath, [link, 'send', 'not-a-tty', 'hi'], { encoding: 'utf8' });
  assert.equal(r.status, 1, 'a bad tty is refused, not passed as done');
});
