// Reading and typing into a session's own cmux surface, shared by worker.mjs and restart.mjs.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { boxText } from '../../../mods/lib/box.mjs';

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
// Set (non-empty) in a process run inside tmux. There its cmux ids are not its own: the tmux server hands
// every pane its global environment, which may carry the cmux ids of whatever session started the server.
export const inTmux = (env) => /(?:^|\s)TMUX=\S/.test(env);
// The last value of variable `name` in an environment string, or undefined.
const lastOf = (env, name) => [...env.matchAll(new RegExp(`(?:^|\\s)${name}=(\\S*)`, 'g'))].at(-1)?.[1];
// In cmux's own terminal: cmux's bundle id, and TERM_PROGRAM ghostty (as Ghostty.app's, which has its own bundle
// id). Another terminal opened from cmux, or a tmux pane, may carry inherited cmux ids that are another session's.
export const inCmux = (env) => lastOf(env, '__CFBundleIdentifier') === 'com.cmuxterm.app' && lastOf(env, 'TERM_PROGRAM') === 'ghostty';
// The cmux surface a process runs in: the last CMUX_SURFACE_ID in its environment (a nested shell sets it
// again); none inside tmux (inTmux) or outside cmux's own terminal (inCmux).
export function surfaceOf(pid, env = envOf(pid)) {
  if (inTmux(env) || !inCmux(env)) return undefined;
  const id = lastOf(env, 'CMUX_SURFACE_ID');
  return /^[0-9A-Fa-f-]{36}$/.test(id ?? '') ? id : undefined;
}

// The prompt box as the pane reads it (mods/lib/box.mjs): '' empty, a one-line draft, else undefined (a paste too).
export function draftOf(screen) {
  const text = boxText(screen);
  return text?.includes('\n') || /^\[Pasted text #\d+/.test(text ?? '') ? undefined : text;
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
