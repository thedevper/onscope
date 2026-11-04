// Reading and typing into a session's own cmux surface, shared by worker.mjs and restart.mjs.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { CMUX_ID, inCmux, lastOf, parentsIn, shimIn, surfaceIn, terminalIn, tmuxHolds } from './cmux-ids.mjs';

const run = (args, input) => spawnSync(process.env.ONSCOPE_CMUX || 'cmux', args, { encoding: 'utf8', timeout: 10000, input, env: { ...process.env, CMUX_QUIET: '1' } });

// A process's environment, NAME=value words joined by spaces. Linux keeps it in /proc/<pid>/environ
// (NUL-separated). macOS lists it with `ps -E`, after the command line, which is cut off (envPart) so a word
// in the command line (a prompt quoting a variable) is not read as the environment.
export function envOf(pid) {
  try { return readFileSync(`/proc/${Number(pid)}/environ`, 'utf8').replaceAll('\0', ' '); } catch {}
  const ps = (more) => (spawnSync('ps', [...more, '-ww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).stdout ?? '').trim();
  return envPart(ps([]), ps(['-E']));
}
// `ps -E` output without its leading command line (kept whole when it does not start with it).
export const envPart = (command, withEnv) => (command && withEnv.startsWith(command) ? withEnv.slice(command.length).trim() : withEnv);
// In tmux a process's cmux ids are not its own: the tmux server hands every pane its global environment. With
// `pid`, TMUX counts only when tmux runs it (tmuxHolds; `up` is pid -> parent pid, read from ps when not given).
export function inTmux(env, pid, up) {
  const tmux = lastOf(env, 'TMUX');
  if (!tmux || pid === undefined) return Boolean(tmux);
  return tmuxHolds(tmux, pid, up ?? parentsIn(spawnSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' }).stdout ?? ''));
}
// The cmux surface a process runs in (surfaceIn), else the one its workspace lists (terminalIn); none in tmux or
// outside cmux's own terminal (inCmux).
export function surfaceOf(pid, env = envOf(pid), up) {
  if (!inCmux(env) || inTmux(env, pid, up)) return undefined;
  const ws = lastOf(env, 'CMUX_WORKSPACE_ID');
  return surfaceIn(env) ?? (CMUX_ID.test(ws ?? '') ? terminalIn(run(['--json', '--id-format', 'uuids', 'list-panels', '--workspace', ws]).stdout, shimIn(env)) : undefined);
}

// What sits in the prompt box of a Claude Code screen: '' when empty, the text of a one-line draft, or
// undefined when it cannot be read or the draft spans lines (nothing is typed over such a draft).
export function draftOf(screen) {
  const lines = String(screen ?? '').split('\n').map((l) => l.split(/[│┃]/)[0]);
  const i = lines.findLastIndex((l) => /^\s*[❯›]/.test(l));
  if (i < 0) return undefined;
  const next = (lines[i + 1] ?? '').replace(/\s/g, '');
  if (next && !/^[─━-]+$/.test(next)) return undefined;
  return lines[i].replace(/^\s*[❯›]/, '').replace(/^\s+|\s+$/g, '');
}

export const readScreen = (surface) => {
  const r = run(['read-screen', '--surface', surface]);
  return r.status === 0 ? r.stdout : undefined;
};

// Types `text` into the surface and presses Enter. --paste (the default) refuses when a Claude Code prompt
// already holds text; a shell prompt takes the text plain.
export function typeLine(surface, text, { enter = true, paste = true } = {}) {
  if (run(['send', '--surface', surface, ...(paste ? ['--paste'] : []), '--', text]).status !== 0) return false;
  return !enter || run(['send-key', '--surface', surface, 'Enter']).status === 0;
}
