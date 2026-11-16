#!/usr/bin/env node
// A new macOS Terminal.app window. Callers try cmux first and come here when it refuses or is not there: the master
// itself and a trust session (worker.mjs), and the master pane's เปิด session (claude attach) and เปิดกลับมา, which run
//   node terminal.mjs open <folder> <line> [--close]   run <line> in <folder> in a new window; exit 0 opened, 1 not
// --close (เปิด session): the shell exits when <line> ends (`; exit` is added), and the window goes with it. Terminal's
// default profile leaves a dead window ("Process completed", measured 2026-11-16), so a detached `terminal.mjs watch
// <tty>` checks the window's tty every 2 s and closes it when nothing runs there any more.
import { spawn, spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

// osascript; none off macOS. ONSCOPE_OSASCRIPT is a test-only seam (the tests' fake); nothing else sets it.
const OSA = process.env.ONSCOPE_OSASCRIPT || (process.platform === 'darwin' ? '/usr/bin/osascript' : '');
const TTY = /^\/dev\/ttys\d+$/;
const osa = (lines, args) => spawnSync(OSA, [...lines.flatMap((l) => ['-e', l]), ...args], { encoding: 'utf8', timeout: 15000 });

// The folder and the line go to AppleScript as arguments, never inside the script: a `$` or quote in them stays text.
// The script prints the new tab's tty; a tty it cannot read still counts as opened (no watch), so no caller opens twice.
export function openWindow(cwd, line, { close = false } = {}) {
  if (!OSA || !cwd?.startsWith('/') || !line?.trim()) return false;
  const script = ['on run argv', 'tell application "Terminal" to set t to do script ("cd " & quoted form of (item 1 of argv) & " && " & (item 2 of argv))', 'tell application "Terminal" to activate', 'try', 'tell application "Terminal" to return tty of t', 'end try', 'end run'];
  const r = osa(script, [cwd, close ? `${line}; exit` : line]);
  if (r.status !== 0) return false;
  const tty = r.stdout.trim();
  if (close && TTY.test(tty)) spawn(process.execPath, [fileURLToPath(import.meta.url), 'watch', tty], { detached: true, stdio: 'ignore' }).unref();
  return true;
}

// Anything still running on the tty (its shell, claude attach): ps lists it. undefined when ps itself failed.
const ttyBusy = (tty) => {
  const r = spawnSync('/bin/ps', ['-t', tty.slice('/dev/'.length), '-o', 'pid='], { encoding: 'utf8', timeout: 10000 });
  return r.error ? undefined : Boolean(r.stdout.trim());
};
// Only a window of one tab on that tty with nothing left running in it, and never by launching Terminal.
const CLOSE = ['on run argv', 'if application "Terminal" is running then', 'tell application "Terminal"', 'repeat with w in (get windows)',
  'if (count tabs of w) is 1 and tty of tab 1 of w is (item 1 of argv) and (processes of tab 1 of w) is {} then close w',
  'end repeat', 'end tell', 'end if', 'end run'];
const closeTty = (tty) => osa(CLOSE, [tty]).status === 0;

// Waits until nothing runs on the tty, then closes its window. A failing ps stops the watch with the window left open.
// The first look is one interval after the open, so a shell still starting on the tty is never read as ended.
export async function watch(tty, { busy = ttyBusy, close = closeTty, everyMs = 2000 } = {}) {
  if (!TTY.test(tty)) return false;
  for (;;) {
    await sleep(everyMs);
    const b = busy(tty);
    if (b === undefined) return false;
    if (!b) return close(tty);
  }
}

// Through the real path: run by a symlinked path (a plugin dir under /tmp), the plain compare never matched
// and the script exited 0 without opening anything.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [cmd, a, b, flag] = process.argv.slice(2);
  if (cmd === 'watch') process.exit((await watch(a)) ? 0 : 1);
  process.exit(cmd === 'open' && (flag === undefined || flag === '--close') && openWindow(a, b, { close: flag === '--close' }) ? 0 : 1);
}
