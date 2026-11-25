#!/usr/bin/env node
// orca-bridge: the onscope master in a tab of Orca's project for the master folder (onscope #616; README.md).
//   node orca.mjs open [--dry-run]   open the master there; --dry-run prints the tab's command and calls Orca for nothing
// Run it from a session that is not the master, after onscope's master is set up (`worker.mjs --master-settings` in the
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
// A Claude Code sessions/<pid>.json still names a running session: an interactive or bg one whose pid runs, and, when
// it records procStart, as the same process (the start ps prints, in UTC and the C locale, as Claude Code writes it; a
// pid given out again has another). The rule onscope's liveSessions keeps; a start ps cannot read counts by the pid.
function running(s) {
  if ((s?.kind !== 'interactive' && s?.kind !== 'bg') || !alive(s.pid)) return false;
  if (typeof s.procStart !== 'string') return true;
  const now = words(spawnSync('/usr/bin/env', ['TZ=UTC0', 'LC_ALL=C', '/bin/ps', '-o', 'lstart=', '-p', String(s.pid)], { encoding: 'utf8' }).stdout);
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
export const cleanLine = (start, cfg) =>
  `/bin/sh -c ${loginQuote(`${CLEAN}; ${cfg ? 'CLAUDE_CONFIG_DIR=$1; export CLAUDE_CONFIG_DIR; ' : ''}exec ${start}`)}${cfg ? ` sh ${loginQuote(cfg)}` : ''}`;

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

export function open({ dryRun = false } = {}) {
  if (process.env.ONSCOPE_MASTER) throw new Error('this is the master; open it in Orca from a normal session');
  const cfg = configDir();
  const D = join(cfg, 'onscope');
  const file = join(D, 'master-settings.json');
  const env = readJson(file)?.env;
  const folder = env?.ONSCOPE_CWD;
  const redo = `run onscope's worker.mjs --master-settings in the master folder first`;
  if (typeof env?.ONSCOPE_MASTER !== 'string' || real(env.ONSCOPE_MASTER) !== real(D) || typeof folder !== 'string' || !existsSync(folder)) throw new Error(`no master settings for an existing folder in ${file}: ${redo}`);
  const master = readJson(join(D, 'master-session.json'))?.sessionId;
  let names = [];
  try {
    names = readdirSync(join(cfg, 'sessions')).filter((f) => f.endsWith('.json'));
  } catch {}
  if (typeof master === 'string' && master && names.some((f) => {
    const s = readJson(join(cfg, 'sessions', f));
    return s?.sessionId === master && running(s);
  })) throw new Error(`the master already runs (session ${master}); use it, or quit it first`);
  // onscope's own start line for this folder, from its stable copy of worker.mjs (it writes the settings again too).
  const shim = join(D, 'bin', 'worker.mjs');
  if (!existsSync(shim)) throw new Error(`onscope's ${shim} is missing: ${redo}`);
  const ms = spawnSync(process.execPath, [shim, '--master-settings'], { cwd: folder, encoding: 'utf8', timeout: 60000 });
  const start = ms.status === 0 ? startLineIn(ms.stdout) : undefined;
  if (!start) throw new Error(`onscope's worker.mjs --master-settings gave no start line (exit ${ms.status}): ${(ms.stderr || ms.stdout || '').trim().split('\n')[0] || 'no output'}`);
  const line = cleanLine(start, process.env.CLAUDE_CONFIG_DIR);
  if (dryRun) return `would open the master in Orca, in ${folder}, with: ${line}`;
  const rt = orca(['status']).runtime;
  if (rt?.state !== 'ready' || rt?.reachable !== true) throw new Error(`Orca is not ready (runtime ${rt?.state ?? 'unknown'}): open the Orca app, then ask again`);
  const at = real(folder);
  const found = findRepo(orca(['repo', 'list']).repos, at);
  const repo = found ?? orca(['repo', 'add', '--path', at, '--kind', 'folder']).repo;
  const t = orca(['terminal', 'create', '--worktree', `path:${at}`, '--title', TITLE, '--command', line, '--focus']).terminal;
  return `opened the master in Orca: tab "${TITLE}" in project ${repo?.displayName ?? folder}${found ? '' : ' (added it to Orca as a folder project)'}${repo?.hiddenAt ? ' (the project is hidden in Orca\'s sidebar: show it there)' : ''}, terminal ${t?.handle ?? 'unknown'}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args[0] !== 'open' || args.slice(1).some((a) => a !== '--dry-run')) {
    process.stderr.write('usage: node orca.mjs open [--dry-run]\n');
    process.exit(1);
  }
  try {
    process.stdout.write(`${open({ dryRun: args.includes('--dry-run') })}\n`);
  } catch (e) {
    process.stderr.write(`orca.mjs: ${e.message}\n`);
    process.exit(1);
  }
}
