#!/usr/bin/env node
// Typing into a session that runs in a macOS Terminal.app tab, found by its tty (the master pane's way to a
// worker outside cmux; owner 2026-11-04):
//   node terminal.mjs send <tty> <text>   type a one-line text and press Enter, only into an empty prompt box
//   node terminal.mjs enter <tty> [text]  press Enter again (with text: only while the box holds that text)
//   node terminal.mjs focus <tty>         bring that tab to the front
// Exit codes: 0 done, 2 no Terminal tab has that tty, 3 the prompt box holds a draft (or is not Claude Code's),
// 4 typed (or maybe typed) but not sent, 5 the text holds a line break or another control character (Terminal
// would send it as a keystroke: Enter, Esc, Ctrl-C, Tab), 1 anything else.
// `do script <text> in <tab>` types the text into what runs there; a second, empty `do script` is the Enter
// that sends it in Claude Code (one alone left the text in the box; both checked by hand on a real worker tab,
// 2026-11-04). The box is read, then typed into, in two calls: a draft started in between is typed after.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { draftOf } from './cmux.mjs';
import { boxHolds } from '../../../mods/lib/box.mjs';

// osascript, shared with worker.mjs's Terminal window; none off macOS. ONSCOPE_OSASCRIPT and ONSCOPE_PS are
// test-only seams (the tests' fakes); nothing else sets them.
export const OSA = process.env.ONSCOPE_OSASCRIPT || (process.platform === 'darwin' ? '/usr/bin/osascript' : '');
const PS = process.env.ONSCOPE_PS || '/bin/ps';
export const osascript = (lines, args, timeout = 10000) => spawnSync(OSA, [...lines.flatMap((l) => ['-e', l]), ...args], { encoding: 'utf8', timeout });

// One AppleScript per action; argv: tty, then the text. Prints "none" when no tab has the tty. Tabs are
// named by index: `contents of t` on a loop variable is AppleScript's own dereference, not the tab's text.
const TAB = 'tab j of window i';
const SCRIPT = {
  // The tab's rows on the first line, then its screen (`contents` is the visible screen, not the scrollback).
  read: `return ((number of rows of ${TAB}) as text) & linefeed & contents of ${TAB}`,
  type: `do script (item 2 of argv) in ${TAB}\nreturn "ok"`,
  enter: `do script "" in ${TAB}\nreturn "ok"`,
  focus: `set selected of ${TAB} to true\nset index of window i to 1\nactivate\nreturn "ok"`,
};
// { code: 0, out } done, 2 no tab has the tty, 1 osascript failed.
function osa(action, tty, text = '') {
  const lines = ['on run argv', 'tell application "Terminal"', 'repeat with i from 1 to count windows', 'repeat with j from 1 to count tabs of window i',
    `if tty of ${TAB} is (item 1 of argv) then`, ...SCRIPT[action].split('\n'),
    'end if', 'end repeat', 'end repeat', 'end tell', 'return "none"', 'end run'];
  const r = OSA ? osascript(lines, [tty, text]) : { status: 1 };
  if (r.status !== 0) return { code: 1 };
  const out = r.stdout.replace(/\n$/, '');
  return out === 'none' ? { code: 2 } : { code: 0, out };
}

// Claude Code holds the tty's foreground: the process whose pid is the terminal's foreground process group
// (pid = tpgid) runs claude, by name or as the first script of node (an npm install). A dev server, a REPL or
// a shell in front of it does not count.
function claudeInFront(tty) {
  const r = spawnSync(PS, ['-o', 'pid=,tpgid=,args=', '-t', tty.replace(/^\/dev\//, '')], { encoding: 'utf8', timeout: 5000 });
  return (r.stdout ?? '').split('\n').some((l) => {
    const [, pid, tpgid, args = ''] = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l) ?? [];
    return pid && pid === tpgid && /^(\S*\/)?claude(\s|$)|^(\S*\/)?node\s+\S*(\/claude|@anthropic-ai\/claude-code\/\S*)(\s|$)/.test(args);
  });
}
// Anything Terminal would send as a keystroke rather than text.
const CONTROL = /[\x00-\x1f\x7f\u0085\u2028\u2029]/;
const RULE = /^\s*[─━]{3,}/;
function boxed(screen, below = true) {
  const lines = screen.split('\n');
  const i = lines.findLastIndex((l) => /^\s*[❯›]/.test(l));
  return i > 0 && RULE.test(lines[i - 1]) && (!below || RULE.test(lines[i + 1] ?? ''));
}

export function openWindow(cwd, line, focus = true) {
  if (!OSA || !cwd?.startsWith('/') || !line?.trim()) return false;
  const script = ['on run argv', 'tell application "Terminal" to do script ("cd " & quoted form of (item 1 of argv) & " && " & (item 2 of argv))', ...(focus ? ['tell application "Terminal" to activate'] : []), 'end run'];
  return osascript(script, [cwd, line], 15000).status === 0;
}

export function run(cmd, tty, text) {
  if (cmd === 'open') return openWindow(tty, text) ? 0 : 1;
  if (!/^\/dev\/ttys?\d+$/.test(tty ?? '')) return 1;
  if (cmd === 'focus') return osa(cmd, tty).code;
  if (cmd === 'send' && (!text?.trim() || CONTROL.test(text))) return text?.trim() ? 5 : 1;
  if (cmd !== 'send' && cmd !== 'enter') return 1;
  const read = osa('read', tty);
  if (read.code) return read.code;
  // Typed (or Enter pressed) only in Claude Code's own prompt box: claude holds the tab's foreground, and the
  // prompt line, on the last screen, sits between two rules. A shell prompt drawn as ❯ (claude gone, the tty
  // reused) would run it as a command.
  const [rows, ...rest] = read.out.split('\n');
  if (rest.at(-1) === '') rest.pop(); // \`contents\` ends with a newline of its own
  const screen = rest.slice(-(Number(rows) || rest.length)).join('\n');
  if (!claudeInFront(tty)) return 3;
  // An answer left in the box may wrap below the prompt line, so Enter needs only the rule above it.
  if (!boxed(screen, cmd === 'send')) return 3;
  if (cmd === 'enter' && text !== undefined && !boxHolds(screen, text)) return 3;
  if (cmd === 'enter') return osa('enter', tty).code;
  // A message already queued while the worker is busy leaves this hint in the box, not a draft.
  if (!['', 'Press up to edit queued messages'].includes(draftOf(screen))) return 3;
  // A failed or timed-out type may still have typed the text: said as 4 (typed, not sent), never as not found.
  if (osa('type', tty, text).code) return 4;
  return osa('enter', tty).code ? 4 : 0;
}

// Through the real path: run by a symlinked path (a plugin dir under /tmp), the plain compare never matched
// and the script exited 0 without typing, which the pane took for a sent answer.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [cmd, tty, text] = process.argv.slice(2);
  process.exit(run(cmd, tty, text));
}
