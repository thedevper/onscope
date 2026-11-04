// cmux and tmux ids read off a process, with no I/O: shared by cmux.mjs and the master pane
// (mods/master-pane.tsx), which each run ps and cmux their own way.
export const CMUX_ID = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;
// `ps -E` output without its leading command line (kept whole when it does not start with it).
export const envPart = (command, withEnv) => (command && withEnv.startsWith(command) ? withEnv.slice(command.length).trim() : withEnv);
// The last NAME=value word of an environment text (in `ps -E` output the environment follows the arguments).
export const lastOf = (env, name) => [...String(env).matchAll(new RegExp(`(?:^|\\s)${name}=(\\S*)`, 'g'))].at(-1)?.[1];
const id = (s) => (CMUX_ID.test(s ?? '') ? s : undefined);
// A macOS Terminal.app tab: whatever cmux ids it carries came from where it was opened, not from its own tab.
export const inTerminalApp = (env) => lastOf(env, 'TERM_PROGRAM') === 'Apple_Terminal';
// The surface the environment names: its last CMUX_SURFACE_ID (a nested shell sets it again).
export const surfaceIn = (env) => id(lastOf(env, 'CMUX_SURFACE_ID'));
// One that `cmux new-workspace --command` started has none, but CMUX_CLAUDE_WRAPPER_SHIM_ROOT ends in it.
export const shimIn = (env) => id(lastOf(env, 'CMUX_CLAUDE_WRAPPER_SHIM_ROOT')?.split('/').at(-1));
// From `cmux --json --id-format uuids list-panels --workspace <its workspace>`: `shim` only when the workspace
// lists it as a terminal (one it does not list was inherited, so its workspace id may be too); with no shim, the
// workspace's one terminal, none when it has several. The global dock's surfaces (dock_scope) are not the workspace's.
export function terminalIn(json, shim) {
  try {
    const ids = JSON.parse(json).surfaces.filter((s) => s?.type === 'terminal' && !s.dock_scope).map((s) => s.id);
    return shim ? (ids.includes(shim) ? shim : undefined) : ids.length === 1 ? id(ids[0]) : undefined;
  } catch { return undefined; }
}
// `ps -A -o pid=,ppid=` output as pid -> parent pid.
export const parentsIn = (out) => new Map(String(out).split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter((x) => x.length === 2 && x.every(Number.isInteger)));
// Whether tmux runs process `pid`, `tmux` being its TMUX value: TMUX alone is no proof, since a session that
// `cmux new-workspace --command` started from inside tmux inherits it. It counts when the tmux server (TMUX's
// second field) is an ancestor (`up`: pid -> parent pid), and when that cannot be told.
export function tmuxHolds(tmux, pid, up) {
  const server = Number(tmux.split(',')[1]);
  if (!(server > 1)) return true;
  let p = Number(pid);
  for (let i = 0; i < 64 && up.has(p); i++) {
    p = up.get(p);
    if (p === server) return true;
    if (p <= 1) return false;
  }
  return true;
}
