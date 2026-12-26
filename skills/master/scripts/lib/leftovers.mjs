// After --end: which processes left on a worker's worktree are provably the worker's and used by no one else, and stopping
// those, by exact pid. Everything else is only named: when in doubt, it is named.
// Who started it, one of two proofs, each from the system and none from a guess on the command:
// - it holds the worker's session id in its environment (CLAUDE_CODE_SESSION_ID, which Claude Code gives every command it
//   runs). macOS shows it only for programs that are not Apple's own: not for /bin/sh or /bin/sleep.
// - it was a child, or a child's child, of the worker's own claude, read just before that claude was stopped.
// Who uses it now, since a server outlives the one who started it: it is on the worktree today (named in its command, or its
// current folder; the PWD in its environment is only where it started), it and all that runs under it are the worker's by
// one of those proofs, and none of them is on a terminal.
// Never what a hook started (#1390: a SessionEnd hook's push got the signal half way). It would pass both proofs, so
// (measured on real SessionStart and SessionEnd hooks with Claude Code 2.1.358):
// - Claude Code gives a hook CLAUDE_PROJECT_DIR, the worktree, and a Bash command none of its own: with it a process, what
//   runs under it and what it runs under are only named, a SessionStart hook's job too. Another folder there came
//   down from whoever started the claude, and is no sign. It is seen only where the environment can be read.
// - where it cannot, the second proof leaves the hook out: the claude runs a Bash command in a shell that first reads its
//   /shell-snapshots/ file, and a hook in one that does not (familyOf).
// - what was not there when the claude was told to stop (`before`), and no older process of the worker's started, is only
//   named.
// Never stopped, whatever the proof: anything on a terminal (someone may be typing in it; Claude Code's Bash tool gives its
// commands none), a shell with neither a script nor -c, an editor or app with a window of its own, a server made to be
// shared (tmux, a build daemon, a database), any claude.
// Each reading that fails is said (`unread`, or `how`), and a process it leaves in doubt gets no signal.
import { spawnSync } from 'node:child_process';
import { readFileSync, readlinkSync } from 'node:fs';
import { splitCommand } from '../../../../scripts/lib/caller.mjs';
import { real, under } from '../../../../scripts/lib/paths.mjs';
import { startWords } from '../../../../scripts/lib/proc.mjs';
import { quiet, readStarts as startsNow } from '../../../../scripts/lib/sessions.mjs';

// ONSCOPE_PS: tests only, a stand-in for /bin/ps. A UTF-8 locale: under C, macOS ps escapes a non-ASCII path.
const ps = (...args) => spawnSync(process.env.ONSCOPE_PS || '/bin/ps', args, { encoding: 'utf8', timeout: 15000, maxBuffer: 64 << 20, env: { ...process.env, LC_ALL: 'en_US.UTF-8' } });
export const processes = () => {
  const r = ps('-axww', '-o', 'pid=,ppid=,command=');
  const rows = r.status === 0 ? r.stdout.split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), cmd: m[3] })) : [];
  return { rows, error: r.status === 0 ? '' : (r.stderr || r.error?.message || `exit ${r.status}`).trim().split('\n')[0] };
};

// The start times of `pids`; undefined when ps failed: this process is in every good reading.
function readStarts(pids) {
  const starts = startsNow([...pids, process.pid]);
  if (!starts.has(process.pid)) return undefined;
  if (!pids.includes(process.pid)) starts.delete(process.pid); // it was asked only to prove the reading
  return starts;
}

const WINDOWED = [
  /^\S*\/Applications\/|\.app\/Contents\/MacOS\/(?!Python(?:\s|$))/, // an app (a framework Python runs from a Python.app)
  /^(?:\S*\/)?(?:[gm]?vim|n?vim?|vimr|neovide|view|emacs(?:client)?|nano|hx|helix|code(?:-\w+)?|(?:vs)?codium|cursor|windsurf|zed(?:it|-editor)?|subl(?:ime_text)?|gedit|kate|mate)(?=\s|$)/i, // an editor
  /jetbrains|com\.intellij|^(?:\S*\/)?(?:idea|webstorm|pycharm|goland|clion|rubymine|phpstorm|rider|rustrover|datagrip|fleet)(?:64)?(?:\.sh)?(?=\s|$)/i,
];
const CLAUDE_JS = /\/claude-code\/cli\.js(?=\s|$)/; // an npm install: node …/@anthropic-ai/claude-code/cli.js
// A shell that reads what is typed: no script and no -c. An option that takes a value takes the next word with it; fish's
// -C runs its command and then reads on.
function openShell(cmd) {
  const [program, ...words] = cmd.trim().split(/\s+/);
  if (!/^-|^(?:\S*\/)?(?:ba|z|fi|da|k|tc|c)?sh$/.test(program)) return false;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === '--') return i === words.length - 1;
    if (!/^[-+]./.test(w)) return false; // a script
    if (/^-[a-zA-Z]*c/.test(w) || w === '--command') return false;
    if (/^-[a-zA-Z]*[Cs]/.test(w)) return true;
    if (/^[-+][a-zA-Z]*[oO]$/.test(w) || w === '--rcfile' || w === '--init-file') i += 1;
  }
  return true;
}
// Made to outlive whoever started it and to serve others: a terminal multiplexer, an agent or connection others share, a
// build daemon, a database, a container service.
const SHARED = /^(?:\S*\/)?(?:tmux|screen|zellij|dtach|abduco|adb|gpg-agent|dirmngr|ssh|ssh-agent|redis-server|valkey-server|memcached|postgres|mysqld\w*|mariadbd|mongod|dockerd?|containerd|podman|colima|limactl|qemu-\S+|watchman|bazel\w*|buck2?|sccache|nix-daemon|ollama|pm2)(?=:|\s|$)|GradleDaemon|KotlinCompileDaemon|God Daemon/i;
const neverStop = (cmd) => SHARED.test(cmd) || WINDOWED.some((re) => re.test(cmd)) || openShell(cmd) || CLAUDE_JS.test(cmd) || splitCommand(cmd) !== null;

// The pids under `pid`, the worker's claude started at `start`, with their start times, as a Map. Empty when that process no
// longer runs (or its record names no start, so the pid may be another's by now), undefined when ps failed. Left out: a
// child that may be a hook's, and all under it. That is one with a hook's variable, or with its environment not read and no
// Bash tool's snapshot in its command.
export function familyOf(pid, start) {
  if (!Number.isInteger(pid) || pid <= 1 || !start) return new Map();
  const now = readStarts([pid]);
  if (!now) return undefined;
  if (now.get(pid) !== startWords(start)) return new Map();
  const { rows } = processes();
  if (!rows.length) return undefined;
  const kids = rows.filter((r) => r.ppid === pid);
  const env = environments(kids);
  const hook = ({ pid: kid, cmd }) => {
    const text = env?.get(kid)?.trim();
    return text ? ` ${text}`.includes(' CLAUDE_PROJECT_DIR=') : !/\/shell-snapshots\/snapshot-/.test(cmd);
  };
  return readStarts(kids.filter((r) => !hook(r)).flatMap((r) => [r, ...below(rows, r.pid)]).map((r) => r.pid));
}
// The rows under `pid`: its children, theirs and so on.
function below(rows, pid) {
  const found = new Set();
  for (let next = new Set([pid]); next.size; ) {
    const kids = rows.filter((r) => next.has(r.ppid) && r.pid !== pid && !found.has(r));
    for (const r of kids) found.add(r);
    next = new Set(kids.map((r) => r.pid));
  }
  return [...found];
}

// Every process now with its start time, read right before the worker's claude is told to stop; undefined when ps failed.
export function startedBefore() {
  const { rows } = processes();
  return rows.length ? readStarts(rows.map((r) => r.pid)) : undefined;
}

// Each process's environment as one text, by pid: what `ps -E` prints after the command, or /proc on Linux.
// undefined when it could not be read: this process is in every good reading.
function environments(others) {
  const rows = [...others, { pid: process.pid }];
  if (process.platform === 'linux') {
    const all = new Map(rows.map(({ pid }) => [pid, ` ${quiet(() => readFileSync(`/proc/${pid}/environ`, 'utf8'), '').split('\0').join(' ')} `]));
    return all.get(process.pid).trim() ? all : undefined;
  }
  let read = false;
  const cmds = new Map(rows.map((r) => [r.pid, r.cmd]));
  const out = new Map();
  for (const l of (ps('-E', '-axww', '-o', 'pid=,command=').stdout ?? '').split('\n')) {
    const m = /^\s*(\d+)\s+(.*)$/.exec(l);
    read ||= Number(m?.[1]) === process.pid;
    const cmd = m && cmds.get(Number(m[1]));
    // Only what follows the command itself: an argument that looks like a variable is no proof.
    if (cmd && m[2].startsWith(`${cmd} `)) out.set(Number(m[1]), `${m[2].slice(cmd.length)} `);
  }
  return read ? out : undefined;
}
// The terminal of each of `pids`, '' for none; undefined when ps could not say.
function terminals(pids) {
  const rows = new Map((ps('-o', 'pid=,tty=', '-p', [...pids, process.pid].join(',')).stdout ?? '').split('\n').map((l) => l.trim().split(/\s+/)).filter((x) => x.length === 2).map(([pid, tty]) => [Number(pid), /^[?-]+$/.test(tty) ? '' : tty]));
  return rows.has(process.pid) ? rows : undefined;
}

// The current folder of each of `pids`; undefined when it could not be read.
function folders(pids) {
  const all = [...pids, process.pid];
  if (process.platform === 'linux') return new Map(all.map((pid) => [pid, quiet(() => readlinkSync(`/proc/${pid}/cwd`).replace(/ \(deleted\)$/, ''), '')]));
  // ONSCOPE_LSOF: tests only. Its exit code is no sign: 1 as soon as one pid has ended.
  const r = spawnSync(process.env.ONSCOPE_LSOF || '/usr/sbin/lsof', ['-w', '-n', '-P', '-a', '-d', 'cwd', '-p', all.join(','), '-Fpn'], { encoding: 'utf8', timeout: 15000, env: { ...process.env, LC_ALL: 'en_US.UTF-8' } });
  const found = new Map([...(r.stdout ?? '').matchAll(/^p(\d+)\nfcwd\nn(.*)$/gm)].map((m) => [Number(m[1]), m[2]]));
  return found.has(process.pid) ? found : undefined;
}

// Splits `rows` (every process) into { mine, others, unread }: `mine` the worker's alone and on its worktree, with `start`;
// `others` on it too, only named. `names(cmd)` says whether a command names the worktree; one with the worker's id may
// instead work in it, which a dev server run by a relative path shows no other way. A row `skip` picks is in neither list, but
// counts as what runs under another. `before`: startedBefore's answer (undefined, a failed
// read, stops nothing), left out or null when no claude was stopped.
export function sortLeftovers(rows, { tree, repo, names, sessions, family, skip = () => false, ...more }) {
  const before = 'before' in more ? more.before : null;
  const env = environments(rows);
  const ids = (pid) => [...(env?.get(pid) ?? '').matchAll(/ CLAUDE_CODE_SESSION_ID=(\S*)/g)].map((m) => m[1]);
  const holds = (pid) => ids(pid).some((id) => sessions.includes(id));
  const holders = rows.filter(({ pid, cmd }) => !names(cmd) && holds(pid)).map((r) => r.pid);
  const cwd = holders.length ? folders(holders) : new Map();
  const near = rows.filter((r) => !skip(r) && (names(r.cmd) || (cwd?.has(r.pid) && under(cwd.get(r.pid), real(tree)))));
  const under_ = new Map(near.map((r) => [r.pid, below(rows, r.pid)]));
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  const above = (r) => {
    const found = new Set();
    for (let p = byPid.get(r.ppid); p && p.pid > 1 && p !== r && !found.has(p); p = byPid.get(p.ppid)) found.add(p);
    return [...found];
  };
  const above_ = new Map(near.map((r) => [r.pid, above(r)]));
  const pids = [...new Set([...near, ...[...under_.values(), ...above_.values()].flat()].map((r) => r.pid))];
  const starts = pids.length ? readStarts(pids) : new Map();
  const tty = pids.length ? terminals(pids) : new Map();
  const unread = [...(env ? [] : ["the processes' environments"]), ...(family ? [] : ['what ran under its claude']), ...(cwd ? [] : ["the processes' folders"]), ...(starts ? [] : ["the processes' start times"]), ...(tty ? [] : ["the processes' terminals"]), ...(before === undefined ? ['what ran before its claude was stopped'] : [])];
  const proven = ({ pid }) => Boolean(starts?.get(pid)) && (holds(pid) || family?.get(pid) === starts.get(pid));
  // The worker's by a proof, no other session's, and on no terminal.
  const its = (r) => proven(r) && tty?.get(r.pid) === '' && ids(r.pid).every((id) => sessions.includes(id));
  const roots = [...new Set([tree, repo].filter(Boolean).flatMap((dir) => [dir, real(dir)]))];
  // With no environment read at all, no process can be shown not to be a hook's.
  const hooks = ({ pid }) => !env || roots.some((dir) => [' ', '/'].some((end) => env.get(pid)?.includes(` CLAUDE_PROJECT_DIR=${dir}${end}`)));
  const old = ({ pid }) => before === null || (Boolean(starts?.get(pid)) && before?.get(pid) === starts.get(pid));
  const mine = [];
  const others = [];
  for (const r of near) {
    // What runs under it too: a wrapper passes the signal on.
    const over = above_.get(r.pid).filter(proven);
    if ([r, ...under_.get(r.pid)].every((x) => !neverStop(x.cmd) && its(x) && !hooks(x)) && !over.some(hooks) && [r, ...over].some(old)) mine.push({ ...r, start: starts.get(r.pid) });
    else others.push(r);
  }
  return { mine, others, unread };
}

// The second check, right before each signal: 'same' while the pid runs the same command started at the same time, 'gone'
// when it does not, 'unread' when ps could not say. This process is in every good reading, so a failed ps is never 'gone'.
function look({ pid, start, cmd }) {
  const cmds = new Map((ps('-ww', '-o', 'pid=,command=', '-p', `${pid},${process.pid}`).stdout ?? '').split('\n').map((l) => /^\s*(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => [Number(m[1]), m[2].trim()]));
  const starts = readStarts([pid]);
  if (!cmds.has(process.pid) || !starts) return 'unread';
  return cmds.get(pid) === cmd.trim() && starts.get(pid) === start ? 'same' : 'gone';
}
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// SIGTERM to each, then SIGKILL to what still runs after `graceMs`. Returns each with `how`: what came of it. Every look is
// `look`, not the pid alone: an ended process its parent has not collected yet keeps its pid.
export function stopLeftovers(mine, { graceMs = 5000 } = {}) {
  const how = new Map();
  let left = mine;
  for (const [sig, wait, said] of [['SIGTERM', graceMs, 'stopped'], ['SIGKILL', 2000, 'stopped with SIGKILL']]) {
    left = left.filter((p) => {
      const now = look(p);
      if (now === 'same') {
        const sent = quiet(() => process.kill(p.pid, sig), false);
        how.set(p.pid, sent ? `sent ${sig}, still running` : 'could not be stopped');
        return sent;
      }
      if (now === 'unread') how.set(p.pid, `${how.has(p.pid) ? 'sent SIGTERM, not seen to end' : 'not stopped'} (ps could not be read)`);
      else how.set(p.pid, how.has(p.pid) ? 'stopped' : 'gone by itself');
      return false;
    });
    for (const until = Date.now() + wait; left.length; sleep(100)) {
      const last = Date.now() >= until; // read before the look, which is slow on a loaded machine: one look always follows the wait
      left = left.filter((p) => look(p) !== 'gone' || (how.set(p.pid, said), false));
      if (last) break;
    }
  }
  return mine.map((p) => ({ ...p, how: how.get(p.pid) }));
}
