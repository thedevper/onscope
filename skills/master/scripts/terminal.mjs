#!/usr/bin/env node
// Typing into a session that runs in a macOS Terminal.app tab, found by its tty (the master pane's way to a
// worker outside cmux; owner 2026-11-04):
//   node terminal.mjs send <tty> <text>   type a one-line text and press Enter, only into an empty prompt box
//   node terminal.mjs enter <tty>         press Enter again
//   node terminal.mjs focus <tty>         bring that tab to the front
// Exit codes: 0 done, 2 no Terminal tab has that tty, 3 the prompt box holds a draft (or is not Claude Code's),
// 4 typed (or maybe typed) but not sent, 5 the text spans lines (Terminal would send each line), 1 anything else.
// `do script <text> in <tab>` types the text into what runs there; a second, empty `do script` is the Enter
// that sends it in Claude Code (one alone left the text in the box; both checked by hand on a real worker tab,
// 2026-11-04). The box is read, then typed into, in two calls: a draft started in between is typed after.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { draftOf } from './cmux.mjs';

// osascript, shared with worker.mjs's Terminal window; none off macOS.
export const OSA = process.env.ONSCOPE_OSASCRIPT || (process.platform === 'darwin' ? '/usr/bin/osascript' : '');
export const osascript = (lines, args, timeout = 10000) => spawnSync(OSA, [...lines.flatMap((l) => ['-e', l]), ...args], { encoding: 'utf8', timeout });

// One AppleScript per action; argv: tty, then the text. Prints "none" when no tab has the tty. Tabs are
// named by index: `contents of t` on a loop variable is AppleScript's own dereference, not the tab's text.
const TAB = 'tab j of window i';
const SCRIPT = {
  // The tab's processes on the first line, then its screen.
  read: `set AppleScript's text item delimiters to ","\nreturn ((processes of ${TAB}) as text) & linefeed & contents of ${TAB}`,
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

const RULE = /^\s*[─━]{3,}/;
function boxed(screen, below = true) {
  const lines = screen.split('\n');
  const i = lines.findLastIndex((l) => /^\s*[❯›]/.test(l));
  return i > 0 && RULE.test(lines[i - 1]) && (!below || RULE.test(lines[i + 1] ?? ''));
}

export function run(cmd, tty, text) {
  if (!/^\/dev\/ttys?\d+$/.test(tty ?? '')) return 1;
  if (cmd === 'focus') return osa(cmd, tty).code;
  if (cmd === 'send' && (!text?.trim() || /[\r\n]/.test(text))) return text?.trim() ? 5 : 1;
  if (cmd !== 'send' && cmd !== 'enter') return 1;
  const read = osa('read', tty);
  if (read.code) return read.code;
  const [procs, ...rest] = read.out.split('\n');
  // Typed (or Enter pressed) only in Claude Code's own prompt box: claude runs in the tab, and the prompt line
  // sits between two rules. A shell prompt drawn as ❯ (claude gone, the tty reused) would run it as a command.
  const screen = rest.join('\n');
  // Claude Code's process name is `claude`, or its version (a native install's binary is named after it), or
  // `node` (an npm install).
  if (!procs.split(',').some((p) => /^(claude\b|node\b|\d+\.\d+\.\d+)/.test(p.trim()))) return 3;
  // An answer left in the box may wrap below the prompt line, so Enter needs only the rule above it.
  if (!boxed(screen, cmd === 'send')) return 3;
  if (cmd === 'enter') return osa('enter', tty).code;
  // A message already queued while the worker is busy leaves this hint in the box, not a draft.
  if (!['', 'Press up to edit queued messages'].includes(draftOf(screen))) return 3;
  // A failed or timed-out type may still have typed the text: said as 4 (typed, not sent), never as not found.
  if (osa('type', tty, text).code) return 4;
  return osa('enter', tty).code ? 4 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, tty, text] = process.argv.slice(2);
  process.exit(run(cmd, tty, text));
}
