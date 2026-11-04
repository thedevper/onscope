#!/usr/bin/env node
// Typing into a session that runs in a macOS Terminal.app tab, found by its tty (the master pane's way to a
// worker outside cmux; owner 2026-11-04):
//   node terminal.mjs send <tty> <text>   type a one-line text and press Enter, only into an empty prompt box
//   node terminal.mjs enter <tty>         press Enter again
//   node terminal.mjs focus <tty>         bring that tab to the front
// Exit codes: 0 done, 2 no Terminal tab has that tty, 3 the prompt box holds a draft (or cannot be read),
// 4 typed but Enter failed, 5 the text spans lines (Terminal would send each line), 1 anything else.
// `do script <text> in <tab>` types the text into what runs there; a second, empty `do script` is the Enter
// that sends it in Claude Code (one alone left the text in the box).
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { draftOf } from './cmux.mjs';

const OSA = process.env.ONSCOPE_OSASCRIPT || '/usr/bin/osascript';

// One AppleScript per action; argv: tty, then the text. Prints "none" when no tab has the tty. Tabs are
// named by index: `contents of t` on a loop variable is AppleScript's own dereference, not the tab's text.
const TAB = 'tab j of window i';
const SCRIPT = {
  read: `return contents of ${TAB}`,
  type: `do script (item 2 of argv) in ${TAB}`,
  enter: `do script "" in ${TAB}`,
  focus: `set selected of ${TAB} to true\nset index of window i to 1\nactivate`,
};
function osa(action, tty, text = '') {
  const lines = ['on run argv', 'tell application "Terminal"', 'repeat with i from 1 to count windows', 'repeat with j from 1 to count tabs of window i',
    `if tty of ${TAB} is (item 1 of argv) then`, ...SCRIPT[action].split('\n'), ...(action === 'read' ? [] : ['return "ok"']),
    'end if', 'end repeat', 'end repeat', 'end tell', 'return "none"', 'end run'];
  const r = spawnSync(OSA, [...lines.flatMap((l) => ['-e', l]), tty, text], { encoding: 'utf8', timeout: 10000 });
  if (r.status !== 0) return { ok: false };
  const out = r.stdout.replace(/\n$/, '');
  return out === 'none' ? { ok: false, none: true } : { ok: true, out };
}

export function run(cmd, tty, text) {
  if (!/^\/dev\/ttys?\d+$/.test(tty ?? '')) return 1;
  if (cmd === 'enter' || cmd === 'focus') {
    const r = osa(cmd, tty);
    return r.ok ? 0 : r.none ? 2 : 1;
  }
  if (cmd !== 'send' || !text?.trim()) return 1;
  if (/[\r\n]/.test(text)) return 5;
  const screen = osa('read', tty);
  if (!screen.ok) return screen.none ? 2 : 1;
  // A message already queued while the worker is busy leaves this hint in the box, not a draft.
  if (!['', 'Press up to edit queued messages'].includes(draftOf(screen.out))) return 3;
  if (!osa('type', tty, text).ok) return 1;
  return osa('enter', tty).ok ? 0 : 4;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, tty, text] = process.argv.slice(2);
  process.exit(run(cmd, tty, text));
}
