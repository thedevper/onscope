#!/usr/bin/env node
// A new macOS Terminal.app window. Callers try cmux first and come here when it refuses or is not there: the master
// itself and a trust session (worker.mjs), and the master pane's เปิด session (claude attach) and เปิดกลับมา, which run
//   node terminal.mjs open <folder> <line>   run <line> in <folder> in a new window; exit 0 opened, 1 not
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// osascript; none off macOS. ONSCOPE_OSASCRIPT is a test-only seam (the tests' fake); nothing else sets it.
const OSA = process.env.ONSCOPE_OSASCRIPT || (process.platform === 'darwin' ? '/usr/bin/osascript' : '');

// The folder and the line go to AppleScript as arguments, never inside the script: a `$` or quote in them stays text.
export function openWindow(cwd, line) {
  if (!OSA || !cwd?.startsWith('/') || !line?.trim()) return false;
  const script = ['on run argv', 'tell application "Terminal" to do script ("cd " & quoted form of (item 1 of argv) & " && " & (item 2 of argv))', 'tell application "Terminal" to activate', 'end run'];
  return spawnSync(OSA, [...script.flatMap((l) => ['-e', l]), cwd, line], { encoding: 'utf8', timeout: 15000 }).status === 0;
}

// Through the real path: run by a symlinked path (a plugin dir under /tmp), the plain compare never matched
// and the script exited 0 without opening anything.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [cmd, cwd, line] = process.argv.slice(2);
  process.exit(cmd === 'open' && openWindow(cwd, line) ? 0 : 1);
}
