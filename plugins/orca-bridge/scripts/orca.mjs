#!/usr/bin/env node
// orca-bridge: the onscope master in a tab of Orca's project for the master folder (onscope #616; README.md).
//   node orca.mjs open [--dry-run]      open the master there; --dry-run prints the tab's command and calls Orca for nothing
//   node orca.mjs restart [--dry-run]   run by the master itself: it comes back in a new tab there on the same conversation
// Run open from a session that is not the master, after onscope's master is set up (`worker.mjs --master-settings` in the
// master folder). Exit 0 opened (or printed), 1 not.
//
// Standalone: Node's own modules only, nothing imported from onscope, so onscope runs as before without this plugin.
// What it needs from onscope is its documented data (<config>/onscope/master-settings.json, master-session.json,
// <config>/sessions/) and the start line its stable copy <config>/onscope/bin/worker.mjs --master-settings prints.
//
// With the ORCA_* names every Orca terminal has, Orca's PermissionRequest hook in settings.json decides a request itself,
// beside onscope's broker (README, "Who decides a permission request"). So the master's tab drops what Orca adds to its
// own login environment before claude starts, and keeps the rest: the owner's exports stay as in any terminal.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

// The Orca CLI, run with a clean environment of its own: a session inside an Orca tab would otherwise act as that tab's
// agent. ONSCOPE_ORCA is a test-only seam (the tests' fake orca); nothing else sets it.
const ORCA = process.env.ONSCOPE_ORCA || '/Applications/Orca.app/Contents/Resources/bin/orca';
const TITLE = 'onscope master';

const readJson = (f) => {
  try {
    return JSON.parse(readFileSync(f, 'utf8'));
  } catch {
    return undefined;
  }
};
const real = (p) => {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
};
const alive = (pid) => {
  try {
    return Number.isInteger(pid) && pid > 0 && (process.kill(pid, 0), true);
  } catch (e) {
    return e.code === 'EPERM';
  }
};
const words = (t) => String(t ?? '').trim().split(/\s+/).join(' ');
const psStart = (pid) => words(spawnSync('/usr/bin/env', ['TZ=UTC0', 'LC_ALL=C', '/bin/ps', '-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8' }).stdout);
// A Claude Code sessions/<pid>.json still names a running session: an interactive or bg one whose pid runs, and, when
// it records procStart, as the same process (the start ps prints, in UTC and the C locale, as Claude Code writes it; a
// pid given out again has another). The rule onscope's liveSessions keeps; a start ps cannot read counts by the pid.
function running(s) {
  if ((s?.kind !== 'interactive' && s?.kind !== 'bg') || !alive(s.pid)) return false;
  if (typeof s.procStart !== 'string') return true;
  const now = psStart(s.pid);
  return !now || now === words(s.procStart);
}

// Claude Code's config folder, as onscope reads it: CLAUDE_CONFIG_DIR when set (absolute only), else ~/.claude.
export function configDir(env = process.env) {
  const raw = env.CLAUDE_CONFIG_DIR;
  if (raw && !(isAbsolute(raw) && raw !== '/')) throw new Error(`CLAUDE_CONFIG_DIR must be an absolute path, not the filesystem root; got "${raw}"`);
  return raw || join(env.HOME || homedir(), '.claude');
}

// The shell text that, run in an Orca tab, takes Orca's additions out of the tab's environment: every ORCA_* name,
// CLAUDE_CODE_PLUGIN_DIRS (Orca's own Claude Code plugin), and from PATH Orca's CLI folders (in Orca.app or
// ORCA_CLI_BIN_DIR); and what a cmux window that started Orca passed on, its CMUX_* names (onscope would take the tab
// for that cmux surface: a restart there types into it) and its shim folder. Names are read from `env`, so a name Orca
// adds later goes too; a line of a multi-line value that looks like a name unsets nothing set.
// ORCA_CLI_BIN_DIR and each PATH folder are compared with their trailing slashes taken off (a lone / stays).
const CLEAN = [
  'set -f; p=; IFS=:; o=${ORCA_CLI_BIN_DIR:-}',
  'while [ "${o%/}" != "$o" ] && [ -n "${o%/}" ]; do o=${o%/}; done',
  'for d in $PATH; do case "$d" in ""|*/Orca.app/*|cmux-cli-shims|cmux-cli-shims/*|*/cmux-cli-shims|*/cmux-cli-shims/*) ;; *) e=$d; while [ "${e%/}" != "$e" ] && [ -n "${e%/}" ]; do e=${e%/}; done; [ "$e" = "$o" ] || p="${p:+$p:}$d" ;; esac; done',
  'unset IFS; set +f; PATH=$p; export PATH',
  "unset CLAUDE_CODE_PLUGIN_DIRS $(/usr/bin/env | /usr/bin/sed -En 's/^((ORCA|CMUX)_[A-Za-z0-9_]*)=.*/\\1/p')",
].join('; ');
// The command for the tab: a POSIX shell, whatever the owner's shell is, that cleans and then becomes `start`. `cfg`,
// the asking session's CLAUDE_CONFIG_DIR when it has one, is set in the tab too, so the master runs on the config
// folder its settings are in, whatever the tab's login environment says. cfg goes to sh as $1, quoted once for the
// login shell, never nested in the script; each top-level word is loginQuote's, since fish reads a backslash in single
// quotes as an escape (`\'`, `\\`) and a nested `'\''` (start's quoted words) broke its quotes (onscope #636).
const loginQuote = (s) => `'${String(s).replace(/['\\]/g, (c) => `'\\${c}'`)}'`;
// `before`, shell text run first (a restart's waitOld), is part of the same script.
export const cleanLine = (start, cfg, before) =>
  `/bin/sh -c ${loginQuote(`${before ? `${before}; ` : ''}${CLEAN}; ${cfg ? 'CLAUDE_CONFIG_DIR=$1; export CLAUDE_CONFIG_DIR; ' : ''}exec ${start}`)}${cfg ? ` sh ${loginQuote(cfg)}` : ''}`;

// The start line in worker.mjs --master-settings's output (`start the master in <folder> with: <line>`), or undefined.
export const startLineIn = (out) => /^start the master in .+? with: (\S.*\S --name onscope-master)$/m.exec(String(out ?? ''))?.[1];

// Orca's project for `folder` (its real path), git or folder kind; undefined when there is none.
export function findRepo(repos, folder) {
  const want = real(folder);
  return (Array.isArray(repos) ? repos : []).find((r) => typeof r?.path === 'string' && real(r.path) === want);
}

// One Orca CLI call; its JSON `result`, or an Error with Orca's own message.
function orca(args) {
  const what = `orca ${args.slice(0, 2).join(' ')}`;
  const r = spawnSync(ORCA, [...args, '--json'], { env: { HOME: process.env.HOME ?? '', USER: process.env.USER ?? '', PATH: '/usr/bin:/bin' }, encoding: 'utf8', timeout: 30000 });
  if (r.error) throw new Error(r.error.code === 'ENOENT' ? `Orca's CLI is not at ${ORCA}: install Orca (orca-bridge README)` : `${what} did not run: ${r.error.message}`);
  let d;
  try {
    d = JSON.parse(r.stdout);
  } catch {
    throw new Error(`${what} failed (exit ${r.status}): ${(r.stderr || r.stdout).trim().split('\n')[0] || 'no output'}`);
  }
  if (d?.ok !== true) throw new Error(`${what} failed: ${d?.error?.message ?? JSON.stringify(d?.error ?? d).slice(0, 300)}`);
  return d.result;
}

// The master folder from onscope's master settings, and the running sessions' records (Claude Code's sessions/*.json).
const REDO = `run onscope's worker.mjs --master-settings in the master folder first`;
function masterSetup() {
  const cfg = configDir();
  const D = join(cfg, 'onscope');
  const file = join(D, 'master-settings.json');
  const env = readJson(file)?.env;
  const folder = env?.ONSCOPE_CWD;
  if (typeof env?.ONSCOPE_MASTER !== 'string' || real(env.ONSCOPE_MASTER) !== real(D) || typeof folder !== 'string' || !existsSync(folder)) throw new Error(`no master settings for an existing folder in ${file}: ${REDO}`);
  let names = [];
  try {
    names = readdirSync(join(cfg, 'sessions')).filter((f) => f.endsWith('.json'));
  } catch {}
  const live = names.map((f) => readJson(join(cfg, 'sessions', f))).filter(running);
  const master = readJson(join(D, 'master-session.json'))?.sessionId;
  return { D, folder, live, master: typeof master === 'string' && master ? master : undefined };
}

// onscope's own start line for the master folder, from its stable copy of worker.mjs (it writes the settings again too).
// ONSCOPE_MASTER is taken out: --master-settings is run outside a master, as onscope's restart.mjs runs it.
function startLine(D, folder) {
  const shim = join(D, 'bin', 'worker.mjs');
  if (!existsSync(shim)) throw new Error(`onscope's ${shim} is missing: ${REDO}`);
  const env = { ...process.env };
  delete env.ONSCOPE_MASTER;
  const ms = spawnSync(process.execPath, [shim, '--master-settings'], { cwd: folder, env, encoding: 'utf8', timeout: 60000 });
  const start = ms.status === 0 ? startLineIn(ms.stdout) : undefined;
  if (!start) throw new Error(`onscope's worker.mjs --master-settings gave no start line (exit ${ms.status}): ${(ms.stderr || ms.stdout || '').trim().split('\n')[0] || 'no output'}`);
  return start;
}

// A focused tab titled TITLE in Orca's project for `folder` (added as a folder project when Orca has none), running `line`.
function openTab(folder, line) {
  const rt = orca(['status']).runtime;
  if (rt?.state !== 'ready' || rt?.reachable !== true) throw new Error(`Orca is not ready (runtime ${rt?.state ?? 'unknown'}): open the Orca app, then ask again`);
  const at = real(folder);
  const found = findRepo(orca(['repo', 'list']).repos, at);
  const repo = found ?? orca(['repo', 'add', '--path', at, '--kind', 'folder']).repo;
  const t = orca(['terminal', 'create', '--worktree', `path:${at}`, '--title', TITLE, '--command', line, '--focus']).terminal;
  return `tab "${TITLE}" in project ${repo?.displayName ?? folder}${found ? '' : ' (added it to Orca as a folder project)'}${repo?.hiddenAt ? ' (the project is hidden in Orca\'s sidebar: show it there)' : ''}, terminal ${t?.handle ?? 'unknown'}`;
}

export function open({ dryRun = false } = {}) {
  if (process.env.ONSCOPE_MASTER) throw new Error('this is the master; to bring it back in Orca on this conversation, run orca.mjs restart');
  const { D, folder, live, master } = masterSetup();
  if (master && live.some((s) => s.sessionId === master)) throw new Error(`the master already runs (session ${master}); use it, or quit it first`);
  const line = cleanLine(startLine(D, folder), process.env.CLAUDE_CONFIG_DIR);
  if (dryRun) return `would open the master in Orca, in ${folder}, with: ${line}`;
  return `opened the master in Orca: ${openTab(folder, line)}`;
}

// The tab's first step for a restart (onscope #644): give the old master 2 s to finish its tool call, end it (TERM, then
// KILL after 10 s), and wait while it lives, so the new master never starts beside it: a master that does not end leaves
// the tab waiting, never two. The pid counts as the old master while ps prints the start time read before (`start`, ps
// lstart words in UTC and the C locale), or prints nothing while the pid still runs (ps unreadable: wait, never start
// beside it); a pid given out again, with another start, is never signalled. onscope's restart.mjs endOld ends a master
// likewise (TERM, then KILL, checked by start time). `start` holds only letters, digits, colons and spaces; set -- inside
// the function leaves the script's own $1 (the config folder) as it is.
export const waitOld = (pid, start) =>
  `o() { set -- $(LC_ALL=C TZ=UTC0 /bin/ps -o lstart= -p ${pid} 2>/dev/null); [ "$*" = "${start}" ] || { [ -z "$*" ] && kill -0 ${pid} 2>/dev/null; }; }; sleep 2; if o; then kill -TERM ${pid} 2>/dev/null; n=0; while o && [ $n -lt 100 ]; do sleep 0.1; n=$((n+1)); done; o && kill -KILL ${pid} 2>/dev/null; fi; while o; do sleep 0.5; done`;

// The permission and model flags of a claude command line (ps's words), kept on a restart as onscope's restart.mjs keeps
// them; a value that is not a plain word is left out. The model is quoted: a name like opus[1m] is a glob to sh.
export function keptFlags(command) {
  const w = String(command ?? '').trim().split(/\s+/);
  const keep = [];
  for (let i = 1; i < w.length; i++) {
    if (w[i] === '--dangerously-skip-permissions' || /^--permission-mode=[A-Za-z]+$/.test(w[i])) keep.push(w[i]);
    else if (w[i] === '--permission-mode' && /^[A-Za-z]+$/.test(w[i + 1] ?? '')) keep.push(w[i], w[++i]);
    else if (w[i] === '--model' && /^[A-Za-z0-9._[\]-]+$/.test(w[i + 1] ?? '')) keep.push(w[i], `'${w[++i]}'`);
    else if (/^--model=[A-Za-z0-9._[\]-]+$/.test(w[i])) keep.push(`'${w[i]}'`);
  }
  return keep;
}

const psOf = (pid, field) => spawnSync('/bin/ps', ['-ww', '-o', `${field}=`, '-p', String(pid)], { encoding: 'utf8' }).stdout ?? '';

// The master, run from inside itself (onscope #644): brings it back in a new Orca tab on the same conversation, as
// onscope's restart.mjs --self does in tmux or cmux. Its own session record is found by its claude process (the nearest
// ancestor with a running record: after a /clear the record follows the conversation, CLAUDE_CODE_SESSION_ID may not).
// onscope's start line with this claude's permission and model flags and --resume <its session id>, Orca's variables
// cleaned (cleanLine), after the tab has ended this master (waitOld). Returns what it did.
export function restart({ dryRun = false } = {}) {
  if (!process.env.ONSCOPE_MASTER) throw new Error('this is not the master; open the master in Orca with orca.mjs open');
  if (process.env.TERM_PROGRAM !== 'Orca') throw new Error("this master does not run in an Orca tab; restart it with onscope's restart.mjs --self (the restart skill)");
  const { D, folder, live, master } = masterSetup();
  if (real(process.env.ONSCOPE_MASTER) !== real(D)) throw new Error(`this master's data folder ${process.env.ONSCOPE_MASTER} is not ${D}`);
  let own;
  for (let pid = process.ppid, hop = 0; !own && pid > 1 && hop < 12; hop++) {
    own = live.find((s) => s.pid === pid && s.kind === 'interactive');
    pid = Number(psOf(pid, 'ppid').trim());
  }
  if (!own) throw new Error(`no running session record in ${join(configDir(), 'sessions')} names this master's claude process, so it cannot be ended safely; nothing was opened`);
  const sid = own.sessionId;
  if (!/^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/.test(String(sid))) throw new Error(`this master's session record (pid ${own.pid}) names no session id, so it cannot be resumed; nothing was opened`);
  if (master && master !== sid && live.some((s) => s.sessionId === master)) throw new Error(`another master runs (session ${master}); this session is not the recorded master, so nothing was opened`);
  const start = typeof own.procStart === 'string' ? words(own.procStart) : psStart(own.pid);
  if (!/^[A-Za-z0-9: ]+$/.test(start)) throw new Error(`the start time of this master's process (pid ${own.pid}) could not be read, so it cannot be ended safely; nothing was opened`);
  const begin = startLine(D, folder);
  const tail = ' --name onscope-master';
  if (!begin.endsWith(tail) || !/^claude /.test(begin)) throw new Error(`onscope's start line is not claude … --name onscope-master: ${begin}`);
  const flags = keptFlags(psOf(own.pid, 'command'));
  const resumed = `claude ${[...flags, begin.slice('claude '.length, -tail.length)].join(' ')} --resume ${sid}${tail}`;
  const line = cleanLine(resumed, process.env.CLAUDE_CONFIG_DIR, waitOld(own.pid, start));
  if (dryRun) return `would restart the master in Orca, in ${folder}, on session ${sid}, with: ${line}`;
  return `restarting the master in Orca: ${openTab(folder, line)}. In about 2 s it ends this master (pid ${own.pid}) and starts it there again with --resume ${sid}; this turn ends here. The old tab stays at its shell: close it once the new one is up.`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (!['open', 'restart'].includes(args[0]) || args.slice(1).some((a) => a !== '--dry-run')) {
    process.stderr.write('usage: node orca.mjs open|restart [--dry-run]\n');
    process.exit(1);
  }
  try {
    process.stdout.write(`${(args[0] === 'open' ? open : restart)({ dryRun: args.includes('--dry-run') })}\n`);
  } catch (e) {
    process.stderr.write(`orca.mjs: ${e.message}\n`);
    process.exit(1);
  }
}
