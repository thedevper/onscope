#!/usr/bin/env node
// The master restarts itself, so it picks up new settings and plugins:
//   node restart.mjs --self --thread <name> [--dry-run]   (inside tmux, a cmux surface or an Orca tab) a fresh session: same name and settings,
//                                                          a new id, no --resume; its handoff note is in thread <name>
//   node restart.mjs --self --resume-same [--dry-run]     the old way: --resume <its id>, the whole context carried over
// Fresh is the default (owner 2026-11-13): a master resumed all day carried about 268k tokens of context into every
// request, where a fresh one starts near 40k; what it must know goes on in its thread's handoff, memory and the map.
// Neither ends a master whose input box holds a draft (#1239, lib/input-box.mjs); one that cannot be read, or whose text
// may be only a hint (cmux), stops it too, unless the owner asked for this restart in their last message: --owner-asked. A dry run does not look.
// Any other session restarts itself too, for a plan with no /restart (Team, Enterprise: #511):
//   node restart.mjs --session [--dry-run]   (inside tmux or cmux) the same pane or surface, folder and conversation
//                                            (--resume <its id>), with its name, permission mode, model and --settings
// A session in the master folder becomes the master in place (#590; worker.mjs --master-settings --open runs it):
//   node restart.mjs --into-master [--dry-run]   the same tab, folder and conversation, by the master start line:
//                                                tmux and cmux as --session, Terminal.app and iTerm by typing it there
// A background worker is in neither: it starts afresh, with the new settings and plugins, at its next answer from the pane.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { basename, isAbsolute, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { readJson, writeJsonAtomic } from '../../../scripts/lib/io.mjs';
import { splitCommand } from '../../../scripts/lib/caller.mjs';
import { claudeLine, envNames, envPrefix, MASTER_NAME, masterStartLine, modeFlags, noBackslash, quote } from '../../../scripts/lib/master.mjs';
import { startWords } from '../../../scripts/lib/proc.mjs';
import { liveSessions } from '../../../scripts/lib/sessions.mjs';
import { configDir, dataDir, pluginRoot, real } from '../../../scripts/lib/paths.mjs';
import { which } from '../../../scripts/lib/tools.mjs';
import { checkName, domainDir, frontmatter, listDomains, sessionSlug } from '../../map/scripts/store.mjs';
import { installedRoot, TARGETS } from './shim.mjs';
import { boxState, draftRefusal } from './lib/input-box.mjs';
import { inOrca, inOrcaSession } from './lib/orca.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The master restarting itself (--self) inside tmux: `tmux respawn-pane -k` on its own pane (TMUX_PANE)
// ends it and runs, in that same pane and its recorded folder, its start line (same name and settings; with
// `resume`, --resume <its id> too, else a fresh session under a new id), then the shell, so the pane keeps one. tmux does it all: nothing is typed into any session
// and no cmux id is read (a master's own restart once typed its resume line into another session, because
// the tmux server's environment carried that session's cmux ids). `env` is the master's own (this script
// runs under it); `argv` its command line, for its permission mode and model; `tmuxNames` the variable names
// in the tmux server's global and session environment (show-environment).
// The respawned pane gets tmux's environment, not the master's: its PATH may be older, and it may carry
// another session's cmux ids and session id. So claude is the one on the master's own PATH (env.PATH, not
// cmux's shim), found now and written as an absolute path, and `env -u` clears
// CLAUDE_CODE_SESSION_ID, CLAUDE_SESSION_ID and every CMUX_* but CMUX_SOCKET_PATH, from the master's
// environment or tmux's (respawn-pane -e can only set a variable, never unset one; `env -u` is in BSD and
// GNU env). The trade-off: that claude is not cmux's shim, so cmux's own status and notification
// hooks are not added in that pane. Returns { args } for tmux and the start line,
// or { error } (with the line to start it by hand when there is one). The caller still checks that the pane
// holds this process (paneHolds): TMUX_PANE can leak in from elsewhere too.
// `old` is the master's own claude ({ pid, start }, masterProcess): the pane ends it before the new one starts.
// respawn-pane -k only hangs the pane up, and a claude that lives through SIGHUP stayed on, idle beside the new
// master and still holding its thread, while its tool call (this script) was the one killed (2026-11-15).
// In a cmux surface (no tmux pane: CMUX_SURFACE_ID and CMUX_WORKSPACE_ID, #551) it returns { cmux } instead, as
// sessionRestart does for any other session there: cmux has no respawn, so a helper outside this master ends `old`,
// then types `cd <folder> && <start line>` into the surface's shell with cmux send. A bare claude, as the master's
// own start in a cmux workspace typed it (worker.mjs --open): the surface's shell runs it with its own environment,
// through cmux's shim. `cmux` is the absolute cmux; `shellParent` whether a shell runs the master's claude (the
// surface keeps that shell; without one it would close). The caller checks the surface holds it (surfaceHolds).
// `surface` ({ surface, workspace }, surfaceOf) stands in for those ids when the master's env lacks them (#566).
export function selfRespawn(env, argv, tmuxNames = [], { resume = false, old, cmux, shellParent = false, surface } = {}) {
  const sid = env.CLAUDE_CODE_SESSION_ID || env.CLAUDE_SESSION_ID || '';
  if (!env.ONSCOPE_MASTER) return { error: 'this is not a master session' };
  if (!/^[0-9A-Fa-f-]{36}$/.test(sid)) return { error: "this session's id is unknown" };
  const file = join(env.ONSCOPE_MASTER, 'master-settings.json');
  if (!existsSync(file)) return { error: `${file} is missing` };
  const [cwd, shell] = [env.ONSCOPE_CWD, isAbsolute(env.SHELL ?? '') ? env.SHELL : '/bin/sh'];
  if (!isAbsolute(cwd ?? '')) return { error: `${file} records no absolute folder; open the master again (master skill)` };
  let claude;
  try {
    claude = which('claude', { path: env.PATH ?? '' });
  } catch (err) {
    return { error: err.message };
  }
  // `manual`, the line the owner types when tmux cannot respawn the pane, always resumes: no handoff record goes
  // with a line typed by hand, so a fresh session there would start with nothing of the old one.
  let line, manual;
  try {
    noBackslash([cwd, shell, env.PATH ?? '']);
    // The master's own PATH, not the tmux server's (fixed when the server started, maybe without node): the
    // respawned master runs `node worker.mjs` and `node map.mjs` by bare name.
    const start = (r) => `${envPrefix([...Object.keys(env), ...tmuxNames], env.PATH ?? '')} ${masterStartLine(file, [...modeFlags(argv), ...modelOf(argv)], { claude, resume: r })}`;
    [line, manual] = [start(resume ? sid : undefined), start(sid)];
  } catch (err) {
    return { error: err.message };
  }
  if (!env.TMUX || !/^%\d+$/.test(env.TMUX_PANE ?? '')) {
    // Typed in the tab's own shell, so no env -u and no PATH: the short line the owner can type too (#566). Not in a
    // tmux tab: its shell has the tmux server's env, which may hold another session's ids, so the long line stays.
    let text;
    try {
      const flags = [...modeFlags(argv), ...modelOf(argv)];
      noBackslash(flags); // cmux send reads a backslash as an escape; \n alone is Enter
      const typed = (r) => `cd ${quote(cwd)} && ${masterStartLine(file, flags, { resume: r })}`;
      if (!env.TMUX) manual = typed(sid);
      text = `${resume ? manual : typed()}\\n`;
    } catch (err) {
      return { error: err.message };
    }
    const ids = cmuxIds(env, surface);
    if (!ids) return { error: `the master is in neither tmux nor cmux; to restart it, quit it and type in its tab: ${manual}`, line: manual };
    const end = endOld(old);
    if (!cmux) return { error: `cmux was not found on PATH; to restart it, quit it and type in its tab: ${manual}`, line: manual };
    if (!shellParent) return { error: `no shell runs this master's claude, so its cmux surface would close when it ends; to restart it, quit it and type in its tab: ${manual}`, line: manual };
    if (!end) return { error: `this master's claude process was not found, so it could not be ended before a new one starts; to restart it, quit it and type in its tab: ${manual}`, line: manual };
    return { manual, sid, cmux: { ...ids, script: CMUX_SCRIPT(end, old.pid), text } };
  }
  const end = endOld(old);
  if (!end) return { error: `this master's claude process was not found, so it could not be ended before a new one starts; to restart it, quit it and type in its tab: ${manual}`, line: manual };
  return { line, manual, sid, args: ['respawn-pane', '-k', '-t', env.TMUX_PANE, '-c', tmuxLiteral(cwd), `${end}; ${line}; exec ${quote(shell)} -l`] };
}

// The helper run in cmux: it ends the old claude (`end`, endOld), gives the surface's shell a moment to draw its
// prompt, then types the line: /bin/sh -c <this> sh <cmux> <workspace> <surface> <text>. cmux has no respawn to
// replace what runs there, so while old claude `pid` still lives (endOld skipped a pid whose start time changed, or
// it lived through the kill) nothing is typed: the line would land in that claude's prompt.
const CMUX_SCRIPT = (end, pid) => `${end}; sleep 1; kill -0 ${pid} 2>/dev/null && exit 1; exec "$1" send --workspace "$2" --surface "$3" -- "$4"`;

// The step that ends the old master in the respawned pane, or '' when `old` is not a pid with a start time. Only
// that process: the pid must still have the start time read before the respawn (ps lstart, words joined by one
// space, read with LC_ALL=C TZ=UTC0 both times: the pane gets tmux's environment, whose TZ may differ from the
// master's), so a pid reused meanwhile is left alone. SIGTERM, then SIGKILL if it still runs after 5 seconds. Run by
// /bin/sh: the line itself may be read by fish (tmux's default-shell), which has no while or $((…)); the script
// holds no single quote and no backslash, so one pair of single quotes carries it through either shell.
export function endOld(old) {
  const start = startWords(old?.start);
  if (!Number.isInteger(old?.pid) || old.pid <= 1 || !/^[A-Za-z0-9: ]+$/.test(start)) return '';
  const p = old.pid;
  return `/bin/sh -c ${quote(`set -- $(LC_ALL=C TZ=UTC0 ps -o lstart= -p ${p}); [ "$*" = "${start}" ] || exit 0; kill -TERM ${p} 2>/dev/null; n=0; while [ $n -lt 50 ] && kill -0 ${p} 2>/dev/null; do sleep 0.1; n=$((n+1)); done; kill -0 ${p} 2>/dev/null && kill -KILL ${p}; exit 0`)}`;
}

// The master's own claude: the nearest ancestor of this script whose command line is claude (as claudeArgv reads
// it), with that command line (`argv`) and its start time (read as endOld reads it back), so the line that
// restarts it and the process it ends are one. `ps` runs ps with the given arguments and returns its stdout (a test
// seam). Undefined when none is found within 12 hops.
// What a failed `restart.mjs --into-master` run says to worker.mjs: whether the restart was already handed over (tmux took
// the respawn, which may still end this session: no other master is opened then), and why it failed, from its own
// skipped or failed line, never the plan line before it.
export function intoMasterFailure(out) {
  const lines = String(out ?? '').trim().split('\n');
  const why = lines.findLast((l) => /^restart: (?:skipped|failed): /.test(l)) ?? lines.at(-1) ?? '';
  return { sent: lines.some((l) => l.startsWith('restart: restarting; ')), why: why.replace(/^restart: (?:skipped|failed): /, '').replace(/; type \/exit, then .*$/, '').slice(0, 300) };
}

export function masterProcess(ps = psOut, pid = process.ppid) {
  for (let hop = 0; hop < 12 && pid > 1; hop++) {
    const m = /^\s*(\d+)\s+(.*)$/.exec(ps(['-ww', '-o', 'ppid=', '-o', 'command=', '-p', String(pid)]).trim());
    if (!m) return undefined;
    const argv = splitCommand(m[2]);
    if (argv) {
      const start = ps(['-o', 'lstart=', '-p', String(pid)]).trim();
      return start ? { pid, start, argv } : undefined;
    }
    pid = Number(m[1]);
  }
  return undefined;
}
const psOut = (args) => spawnSync('ps', args, { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC0' } }).stdout ?? '';
// The handoff of a fresh restart: thread `name` of any domain (thread ids are one namespace across them), owned in
// the map by this session (`sid`), with a `handoff:` note this session wrote in the last 30 minutes (map.mjs writes
// notes as `- <date> <time> <session>: <text>`, local time), so the note the master skill asks for is there before
// the context goes. Any other write to the thread does not count. Returns { domain, thread } or { error }.
const HANDOFF_MINUTES = 30;
const HANDOFF_NOTE = /^- (\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}) ([A-Za-z0-9_-]+): handoff(?::| (?:[^:\n]|(?<=\d):(?=\d{2}))*:(?= |$))/;
export function findHandoff(name, sid, now = Date.now()) {
  const how = 'write the handoff to it first (master skill: running, waiting, decided, next), or restart with --resume-same';
  name = String(name).replace(/^thread:/, ''); // the id form, as the notes print it
  try {
    checkName(name, 'thread');
  } catch (err) {
    return { error: err.message };
  }
  const me = sessionSlug(sid);
  // The copy this session owns, when two domains hold a thread of that name; else the first, to say whose it is.
  const found = listDomains().map((d) => [d, join(domainDir(d), 'threads', `${name}.md`)]).filter(([, f]) => existsSync(f)).map(([d, f]) => [d, readFileSync(f, 'utf8')]);
  const [domain, text] = found.find(([, t]) => frontmatter(t).owner === me) ?? found[0] ?? [];
  if (!domain) return { error: `no thread ${name} in the map; ${how}` };
  const owner = frontmatter(text).owner;
  if (owner !== me) return { error: `thread ${name} is owned by ${typeof owner === 'string' && owner ? `session ${owner}` : 'no session'}, not this master; ${how}` };
  const fresh = text.split('\n').some((l) => {
    const m = HANDOFF_NOTE.exec(l);
    return m?.[6] === me && now - new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]).getTime() <= HANDOFF_MINUTES * 60 * 1000;
  });
  if (!fresh) return { error: `thread ${name} has no handoff: note from this master in the last ${HANDOFF_MINUTES} minutes; ${how}` };
  return { domain, thread: `thread:${name}` };
}

// The --model on a command line, quoted.
function modelOf(argv) {
  const i = argv.findIndex((a, j) => j > 0 && (a === '--model' || a.startsWith('--model=')));
  if (i < 0) return [];
  return argv[i] === '--model' ? (argv[i + 1] ? ['--model', quote(argv[i + 1])] : []) : [quote(argv[i])];
}

// The installed onscope's worker.mjs, by Claude Code's record of installed plugins (shim.mjs installedRoot: an
// onscope@… entry of CFG/plugins/installed_plugins.json, a user install first, inside CFG/plugins), or undefined.
// Not this script's own copy: after an update the master that runs this is still the old version, and its
// worker.mjs would write the old shims again.
export function installedWorker(cfg = configDir()) {
  const root = installedRoot(cfg);
  return root && join(root, ...TARGETS['worker.mjs']);
}

// Writes the master settings for the installed onscope before the master respawns, so one restart loads them
// (2026-11-06: an update took two, as the first restart's session start rewrote the file only after the
// master had read the old one). Returns a note for the owner, '' when written. `env` is the master's own.
const LATER = 'if they are from another version, its session start rewrites them and a second restart loads them';
export function refreshSettings(env, dry, worker = installedWorker()) {
  // Only an installed onscope rewrites them, as at session start: a dev copy (--plugin-dir) leaves them alone.
  const plugins = join(configDir(), 'plugins');
  const dirs = [plugins, real(plugins)].map((d) => d + sep);
  if (![resolve(pluginRoot()), real(pluginRoot())].some((p) => dirs.some((d) => p.startsWith(d)))) return `this runs onscope from ${pluginRoot()}, not the installed plugin, so the master settings were left as they are`;
  if (!worker) return `no installed onscope was found, so the master settings were left as they are; ${LATER}`;
  if (dry) return `would write the master settings first: node ${worker} --master-settings`;
  const clean = { ...env };
  delete clean.ONSCOPE_MASTER; // --master-settings runs only outside a master
  const r = spawnSync(process.execPath, [worker, '--master-settings'], { cwd: env.ONSCOPE_CWD, env: clean, encoding: 'utf8', timeout: 10000 });
  if (r.status === 0) return '';
  return `the master settings could not be written (${(r.stderr || r.error?.message || '').trim().split('\n')[0]}); ${LATER}`;
}

// The flags of a session's command line that its restart passes on: its permission mode, model, settings and plugin
// folders, each with its value (`--flag value` or `--flag=value`), then `--name <name>`. Not a prompt, --resume,
// --continue or --print: the restart resumes the session by its id. `argv` is ps's line split on blanks, so a value
// with a space comes in pieces: a --settings or --plugin-dir value is joined again until it is a file `exists` finds
// (or, for --settings, JSON), and one that never is throws. The name is `name`, Claude Code's own record of it
// (sessions/<pid>.json, also after /rename); without one, the single word after --name, never a cut-short one.
const CARRY = new Set(['--settings', '--setting-sources', '--name', '-n', '--model', '--permission-mode', '--plugin-dir']);
const json = (v) => {
  try {
    return v.startsWith('{') && Boolean(JSON.parse(v));
  } catch {
    return false;
  }
};
export function carriedFlags(argv, { name, exists = () => false } = {}) {
  const keep = [];
  let named = name;
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dangerously-skip-permissions') keep.push(a);
    const at = a.indexOf('=');
    const flag = at > 0 ? a.slice(0, at) : a;
    if (!CARRY.has(flag)) continue;
    const inline = at > 0;
    if (!inline && argv[i + 1] === undefined) continue;
    let v = inline ? a.slice(at + 1) : argv[++i];
    if (flag === '--settings' || flag === '--plugin-dir') {
      let j = i;
      const ok = (x) => exists(x) || (flag === '--settings' && json(x));
      while (!ok(v) && j + 1 < argv.length && !argv[j + 1].startsWith('--')) v += ` ${argv[++j]}`;
      if (!ok(v)) throw new Error(`the ${flag} value of its command line could not be read back from ps (a missing file, or a value with spaces)`);
      i = j;
    }
    if (flag === '--name' || flag === '-n') {
      if (named == null && (argv[i + 1] === undefined || argv[i + 1].startsWith('-'))) named = v;
      continue;
    }
    keep.push(...(inline ? [`${flag}=${v}`] : [flag, v]));
  }
  return named ? [...keep, '--name', named] : keep;
}

// Any session but the master restarting itself (--session). `env` is the session's own; `proc` its claude
// ({ pid, start, argv }, masterProcess); `cwd` that claude's folder; `tmuxNames` as for selfRespawn; `shellParent`
// whether a shell runs that claude (in cmux the surface keeps that shell, which gets the line typed); `cmux` the
// absolute cmux. Returns { manual } with { tmux: args } (as selfRespawn: the pane respawns with the old claude ended
// first, then an absolute claude under env -u, then the shell) or { cmux: { surface, workspace, script, text } } (cmux
// has no respawn: a helper outside this session ends the old claude, then types the line into the surface's shell
// with cmux send), or { error } with the manual line when there is one. tmux comes first: cmux's local-tmux runs tmux
// inside a cmux surface. `name` and `exists` go to carriedFlags (exists defaults to a file in `cwd`). The caller still
// checks that the pane or surface holds this claude. `surface` (surfaceOf) stands in for missing cmux ids, as in selfRespawn.
// `master`, the master settings file (--into-master, #590): the session comes back as the master, on the same
// conversation, by the master start line (its permission mode and model, --resume <its id>) instead of its own flags. In
// Terminal.app and iTerm (TERM_PROGRAM), which tmux and cmux are not, it then returns { terminal: { app, tty, lines,
// text } }: a helper ends the old claude and has the app type the line into the tab whose terminal is `tty` (the
// claude's, /dev/ttysN), whose shell then runs it (TERMINAL_SCRIPT). Only for the master: a plain --session there
// still gets the line to type.
export function sessionRestart(env, proc, { cwd, tmuxNames = [], shellParent = false, cmux, name, surface, exists = (p) => existsSync(resolve(cwd, p)), master, tty } = {}) {
  if (env.ONSCOPE_MASTER) return { error: 'this is the master; it restarts with --self (master skill)' };
  const sid = env.CLAUDE_CODE_SESSION_ID || env.CLAUDE_SESSION_ID || '';
  if (!/^[0-9A-Fa-f-]{36}$/.test(sid)) return { error: "this session's id is unknown, so it cannot be resumed; type /exit, then claude --continue in its folder" };
  const later = `type /exit, then claude --resume ${sid} in its folder`;
  if (!proc?.argv) return { error: `this session's claude process was not found; ${later}` };
  if (!isAbsolute(cwd ?? '')) return { error: `this session's folder was not found; ${later}` };
  let args;
  let start;
  // The master start line with this claude's mode and model, bare (`claude`) or absolute (tmux).
  const flags = [...modeFlags(proc.argv), ...modelOf(proc.argv)];
  const lineFor = (claude) => (master ? masterStartLine(master, flags, { claude, resume: sid }) : claudeLine(claude, args, { suggestionsOff: false }));
  try {
    args = master ? [] : [...carriedFlags(proc.argv, { name, exists }), '--resume', sid];
    noBackslash([cwd, ...(master ? flags : args)]);
    start = lineFor('claude');
  } catch (err) {
    return { error: `${err.message}; ${later}` };
  }
  const manual = `type /exit, then in ${quote(cwd)}: ${start}`;
  const end = endOld(proc);
  if (!end) return { error: `this session's claude could not be ended safely; ${manual}` };
  if (env.TMUX && /^%\d+$/.test(env.TMUX_PANE ?? '')) {
    const shell = isAbsolute(env.SHELL ?? '') ? env.SHELL : '/bin/sh';
    try {
      const claude = which('claude', { path: env.PATH ?? '' });
      // The pane starts in the tmux server's environment, not the shell's this claude came from: a CLAUDE_CONFIG_DIR
      // exported there is carried, or --resume looks for the conversation in another config folder. Secrets are not.
      const config = isAbsolute(env.CLAUDE_CONFIG_DIR ?? '') ? ` CLAUDE_CONFIG_DIR=${quote(env.CLAUDE_CONFIG_DIR)}` : '';
      noBackslash([shell, env.PATH ?? '', claude, config]);
      const line = `${envPrefix([...Object.keys(env), ...tmuxNames], env.PATH ?? '')}${config} ${lineFor(claude)}`;
      return { manual, tmux: ['respawn-pane', '-k', '-t', env.TMUX_PANE, '-c', tmuxLiteral(cwd), `${end}; ${line}; exec ${quote(shell)} -l`] };
    } catch (err) {
      return { error: `${err.message}; ${manual}` };
    }
  }
  const ids = cmuxIds(env, surface);
  if (ids) {
    if (!cmux) return { error: `cmux was not found on PATH; ${manual}` };
    if (!shellParent) return { error: `no shell runs this claude, so its cmux surface would close when it ends; ${manual}` };
    // A bare claude: the surface's own shell runs it as the owner's typing did, through cmux's shim and its hooks.
    // cmux send reads \n as Enter; the line holds no other backslash (noBackslash above).
    const text = `cd ${quote(cwd)} && ${start}\\n`;
    return { manual, cmux: { ...ids, script: CMUX_SCRIPT(end, proc.pid), text } };
  }
  const app = master && TERMINALS[env.TERM_PROGRAM];
  if (app) {
    if (!shellParent) return { error: `no shell runs this claude, so its ${app.name} tab would close when it ends; ${manual}` };
    if (!/^\/dev\/ttys\d+$/.test(tty ?? '')) return { error: `this claude's terminal (tty) was not found; ${manual}` };
    return { manual, terminal: { app: app.name, tty, lines: app.lines, script: TERMINAL_SCRIPT(end, proc.pid), text: `cd ${quote(cwd)} && ${start}` } };
  }
  return { error: `this session is in neither tmux nor cmux${master ? ' nor Terminal.app or iTerm' : ''}; ${manual}` };
}

// The AppleScript (osascript -e lines) that finds the tab whose terminal is argv's first item and, given a second, types
// it there as a command (Terminal: do script ... in the tab; iTerm: write text to the session), which its shell runs.
// Given only the tty it changes nothing: the check that the tab is there, run before the old claude is ended. Each
// app by its bundle id, so a renamed app is still the one asked.
const tabScript = (id, loops, type) => [
  'on run argv',
  'set t to item 1 of argv',
  `tell application id "${id}"`,
  ...loops,
  'if tty of s is t then',
  `if (count of argv) > 1 then ${type}`,
  'return "found"',
  'end if',
  ...loops.map(() => 'end repeat'),
  'end tell',
  'error "no tab has the terminal " & t',
  'end run',
];
export const TERMINALS = {
  Apple_Terminal: { name: 'Terminal', lines: tabScript('com.apple.Terminal', ['repeat with w in windows', 'repeat with s in tabs of w'], 'do script (item 2 of argv) in s') },
  'iTerm.app': { name: 'iTerm', lines: tabScript('com.googlecode.iterm2', ['repeat with w in windows', 'repeat with b in tabs of w', 'repeat with s in sessions of b'], 'tell s to write text (item 2 of argv)') },
};
// The helper run for Terminal and iTerm, as CMUX_SCRIPT for cmux: it ends the old claude, gives the tab's shell a moment
// to draw its prompt, and, unless that claude still lives, runs osascript: /bin/sh -c <this> sh <osascript> -e <line>…
// <tty> <text> (terminalArgs).
const TERMINAL_SCRIPT = (end, pid) => `${end}; sleep 1; kill -0 ${pid} 2>/dev/null && exit 1; o="$1"; shift; exec "$o" "$@"`;
export const terminalArgs = (t, osascript, text) => [osascript, ...t.lines.flatMap((l) => ['-e', l]), t.tty, ...(text === undefined ? [] : [text])];

// Whether cmux surface `surface` runs process `pid` (this session's claude): surfaceOf over the same `top` finds that
// surface. A CMUX_SURFACE_ID that leaked in from another surface leads elsewhere. Not cmux tree's tty: it is null for
// most terminals (cmux 0.65, 2026-11-22).
export function surfaceHolds(top, surface, pid, workspace) {
  const at = surfaceOf(top, pid);
  const same = (a, b) => String(a).toUpperCase() === String(b).toUpperCase();
  return Boolean(at) && same(at.surface, surface) && (workspace === undefined || same(at.workspace, workspace));
}

// The surface and workspace of a session in cmux: its CMUX_* ids, else `surface` (surfaceOf), else undefined.
const cmuxIds = (env, surface) => (env.CMUX_SURFACE_ID && env.CMUX_WORKSPACE_ID ? { surface: env.CMUX_SURFACE_ID, workspace: env.CMUX_WORKSPACE_ID } : surface);

// The cmux surface that runs process `pid`, with its workspace ({ surface, workspace }), from `top`, the output of
// `cmux --id-format uuids top --all --processes --format tsv` (rows: cpu, memory, count, kind, id, parent, title), for
// a session whose env has no CMUX_SURFACE_ID or CMUX_WORKSPACE_ID (#566: a master opened in cmux had neither). A
// process row's parent is a pid, a surface or an agent tag, and one process may be listed under a tag and its surface,
// so every parent is kept and a surface parent wins. Undefined when no surface, or no workspace above it, is found.
export function surfaceOf(top, pid) {
  const rows = String(top ?? '').split('\n').map((l) => l.split('\t')).filter((c) => c.length >= 6);
  const up = new Map();
  for (const c of rows) {
    const key = `${c[3]}:${c[4].toUpperCase()}`;
    up.set(key, [...(up.get(key) ?? []), c[5]]);
  }
  const surfaceIds = new Set(rows.filter((c) => c[3] === 'surface').map((c) => c[4].toUpperCase()));
  let at = String(pid);
  for (let hop = 0; hop < 16; hop++) {
    const parents = up.get(`process:${at}`) ?? [];
    const surface = parents.find((p) => surfaceIds.has(p.toUpperCase()));
    if (surface) {
      const pane = up.get(`surface:${surface.toUpperCase()}`)?.[0];
      const workspace = pane && up.get(`pane:${pane.toUpperCase()}`)?.[0];
      // The surface row's own spelling of its id, as cmux send is given it.
      const id = rows.find((c) => c[3] === 'surface' && c[4].toUpperCase() === surface.toUpperCase())[4];
      return workspace && up.has(`workspace:${workspace.toUpperCase()}`) ? { surface: id, workspace } : undefined;
    }
    const next = parents.find((p) => up.has(`process:${p}`));
    if (!next) return undefined;
    at = next;
  }
  return undefined;
}

// A folder as respawn-pane's -c takes it: tmux expands formats there, so `#(cmd)` in a folder name (a cloned repo's
// subfolder) would run cmd; `##` is a literal `#` (tmux 3.8, 2026-11-22). The command string is not expanded.
export const tmuxLiteral = (s) => String(s).replaceAll('#', '##');

// Whether tmux pane `pane` runs this process: its first process (#{pane_pid}) is this one or an ancestor.
// `tmux` runs tmux with the given arguments; `parentOf` gives a pid's parent pid. The pane is looked up on the
// server TMUX names; a pane of the same id on another server has another first process, so it is refused too.
// null when tmux could not be read (no tmux, no such pane on that server): not held, and not known either.
export function paneHolds(tmux, pane, parentOf, pid = process.pid) {
  const r = tmux(['display-message', '-p', '-t', pane, '#{pane_pid}']);
  if (r.status !== 0) return null;
  const panePid = Number(String(r.stdout).trim());
  if (!Number.isInteger(panePid) || panePid <= 1) return false;
  for (let hop = 0; hop < 16 && pid > 1; hop++, pid = parentOf(pid)) if (pid === panePid) return true;
  return false;
}

// orca-bridge's orca.mjs, by Claude Code's record of installed plugins in config folder `cfg` (any orca-bridge@…
// key, user installs first); undefined when no installed copy has it. An Orca master restarts through it (#669).
export function orcaScript(cfg) {
  let plugins;
  try {
    plugins = readJson(join(cfg, 'plugins', 'installed_plugins.json'))?.plugins;
  } catch {}
  const entries = Object.entries(plugins ?? {}).flatMap(([key, list]) => (key.startsWith('orca-bridge@') && Array.isArray(list) ? list : []));
  for (const p of entries.sort((a, b) => (b?.scope === 'user') - (a?.scope === 'user'))) {
    const file = typeof p?.installPath === 'string' && isAbsolute(p.installPath) ? join(p.installPath, 'scripts', 'orca.mjs') : '';
    if (file && existsSync(file)) return file;
  }
  return undefined;
}

// The first orca-bridge whose orca.mjs restart looks for an unsent draft and takes --owner-asked (#1239).
export const ORCA_RESTART_SINCE = '0.2.8';
// The first one whose restart takes --fresh (#1278).
export const ORCA_FRESH_SINCE = '0.2.10';
// The version in the plugin.json of the orca-bridge copy that holds orca.mjs `script`; '' when it has none.
export function orcaVersion(script) {
  try {
    const v = readJson(join(script, '..', '..', '.claude-plugin', 'plugin.json'))?.version;
    return typeof v === 'string' ? v : '';
  } catch {
    return '';
  }
}
// Whether orca-bridge `v` (orcaVersion; '' unknown: no) is `since` or later, and whether its restart can start a fresh
// master. pane-watch.mjs asks the same, for the notice of a master in an Orca tab.
const orcaSince = (v, since) => v !== '' && v.localeCompare(since, undefined, { numeric: true }) >= 0;
export const orcaTakesFresh = (v) => orcaSince(v, ORCA_FRESH_SINCE);

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const { values: o } = parseArgs({ options: { 'dry-run': { type: 'boolean' }, self: { type: 'boolean' }, session: { type: 'boolean' }, 'into-master': { type: 'boolean' }, 'resume-same': { type: 'boolean' }, 'owner-asked': { type: 'boolean' }, thread: { type: 'string' } }, allowPositionals: true }); // a session name (the form before 0.3.11) gets the line below
  if (!o.self && !o.session && !o['into-master']) {
    process.stdout.write('restart.mjs restarts the master (--self) or this session (--session, inside tmux or cmux), or turns this session into the master in place (--into-master). A background worker loads new settings and plugins at its next answer.\n');
    process.exit(1);
  }
  // ONSCOPE_TMUX is a test-only seam (a fake tmux); nothing else sets it.
  const tmux = (args) => spawnSync(process.env.ONSCOPE_TMUX || 'tmux', args, { encoding: 'utf8', timeout: 10000 });
  const parentOf = (pid) => Number(psOut(['-o', 'ppid=', '-p', String(pid)]).trim()) || 0;
  // For the master (--self): a TMUX with no pane that runs it (no %N TMUX_PANE, or one tmux does not find running it)
  // was inherited from another app or server (an Orca tab opened from cmux's local tmux, #669), so it does not count
  // as tmux here, nor for what this script starts.
  const held = !o.self || !process.env.TMUX ? true : /^%\d+$/.test(process.env.TMUX_PANE ?? '') ? paneHolds(tmux, process.env.TMUX_PANE, parentOf) : false;
  if (held !== true) {
    const pane = `tmux pane ${process.env.TMUX_PANE || '(none named)'}`;
    process.stdout.write(`${MASTER_NAME}: note: ${held === null ? `could not confirm ${pane} runs this master` : `${pane} does not run this master (its TMUX came from elsewhere)`}, so tmux is not used\n`);
    process.env.TMUX = process.env.TMUX_PANE = '';
  }
  // NAME=value, or -NAME for one removed; read from the server's global and the pane's session environment.
  const names = !process.env.TMUX ? [] : [['-g'], ['-t', process.env.TMUX_PANE ?? '']].flatMap((a) => envNames(tmux(['show-environment', ...a]).stdout));
  // Whether a shell runs claude process `proc` (in cmux the surface keeps that shell, which gets the line typed), and
  // lives on after it: a `zsh -c claude` (a profile's command) exits with claude, and its tab or surface closes.
  const shellRuns = (proc) => {
    const parent = proc ? parentOf(proc.pid) : 0;
    return parent > 1 && /^(?:sh|bash|zsh|fish|dash|ksh|tcsh|csh|nu)$/.test(basename(psOut(['-o', 'comm=', '-p', String(parent)]).trim()).replace(/^-/, ''))
      && !psOut(['-ww', '-o', 'args=', '-p', String(parent)]).trim().split(/\s+/).slice(1).some((w) => /^-[A-Za-z]*c[A-Za-z]*$/.test(w));
  };
  let cmux;
  try {
    // Also with only cmux's socket, or its app's bundle id (inherited from the cmux app), set: a master opened in cmux may lack its ids (#566).
    cmux = process.env.CMUX_SURFACE_ID || process.env.CMUX_SOCKET_PATH || process.env.__CFBundleIdentifier === 'com.cmuxterm.app' ? which('cmux', { path: process.env.PATH ?? '' }) : undefined;
  } catch {}
  // Every surface's processes, read once: the lookup and the check walk the same listing.
  let listing;
  const top = () => (listing ??= spawnSync(cmux, ['--id-format', 'uuids', 'top', '--all', '--processes', '--format', 'tsv'], { encoding: 'utf8', timeout: 10000 }));
  // Why the listing could not be read, when it was read and failed; else ''.
  const topFailed = () => (listing && listing.status !== 0 ? ` (cmux top failed: ${(listing.stderr || listing.error?.message || `exit ${listing.status}`).trim().split('\n')[0]})` : '');
  // A "neither tmux nor cmux" refusal names a failed lookup, which is not the same as no cmux (#566).
  const because = (error) => String(error).replace('in neither tmux nor cmux', (m) => m + topFailed());
  // No ids in the env (#566): the surface that runs claude `proc`, from cmux. Its own check below then holds by construction.
  const lookup = (proc) => (cmux && proc && !process.env.TMUX && !cmuxIds(process.env) ? surfaceOf(top().stdout, proc.pid) : undefined);
  // Whether cmux surface `c.surface` runs claude `pid`; else the reason it does not, for the skipped line.
  const surfaceRefusal = (c, pid) => {
    if (surfaceHolds(top().stdout, c.surface, pid, c.workspace)) return '';
    return topFailed() || (cmuxIds(process.env) ? ' (its CMUX_SURFACE_ID or CMUX_WORKSPACE_ID came from elsewhere)' : ' (cmux no longer lists it there)');
  };
  // The helper in its own process group, so it outlives the claude it ends.
  const helper = (c) => ['-c', c.script, 'sh', cmux, c.workspace, c.surface, c.text];
  if (o.session || o['into-master']) {
    const say = (t) => process.stdout.write(`restart: ${t}\n`);
    const proc = masterProcess();
    // Its claude's own folder (lsof's cwd line), not this script's: a Bash tool's cd moves only the tool's shell. lsof is in
    // /usr/sbin on macOS, which a trimmed PATH may lack.
    const cwd = proc && /^n(\/.*)$/m.exec(spawnSync('lsof', ['-a', '-p', String(proc.pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8', timeout: 10000, env: { ...process.env, PATH: `${process.env.PATH ?? ''}:/usr/sbin:/usr/bin` } }).stdout ?? '')?.[1];
    const shellParent = shellRuns(proc);
    // Its name from Claude Code's record of it: exact (ps splits a name with a space) and current after /rename.
    // Its id from there too when it has one: the record follows the live conversation (after /clear), the variable may not.
    const rec = proc ? liveSessions().find((s) => s.pid === proc.pid) : undefined;
    const name = rec?.name;
    const env = /^[0-9A-Fa-f-]{36}$/.test(rec?.sessionId ?? '') ? { ...process.env, CLAUDE_CODE_SESSION_ID: rec.sessionId } : process.env;
    // --into-master (#590, run by worker.mjs --master-settings --open): the master settings it just wrote, for this
    // data folder and this claude's own folder only, so the session comes back as this folder's master.
    let master;
    if (o['into-master']) {
      const D = real(dataDir());
      master = join(D, 'master-settings.json');
      let set;
      try {
        set = readJson(master)?.env;
      } catch {}
      const why = typeof set?.ONSCOPE_MASTER !== 'string' || real(set.ONSCOPE_MASTER) !== D ? `${master} is missing or names another data folder; run worker.mjs --master-settings first` : !cwd || typeof set.ONSCOPE_CWD !== 'string' || real(cwd) !== real(set.ONSCOPE_CWD) ? `this session runs in ${cwd ?? 'a folder not found'}, not the master folder ${set.ONSCOPE_CWD}` : '';
      if (why) {
        say(`skipped: ${why}`);
        process.exit(1);
      }
    }
    const tty = proc && master ? `/dev/${psOut(['-o', 'tty=', '-p', String(proc.pid)]).trim()}` : undefined;
    const r = sessionRestart(env, proc, { cwd, tmuxNames: names, shellParent, cmux, surface: lookup(proc), name: typeof name === 'string' && name ? name : undefined, master, tty });
    if (r.error) {
      say(`skipped: ${because(r.error)}`);
      process.exit(1);
    }
    const going = o['dry-run'] ? 'would run' : 'restarting; this turn ends here:';
    if (r.tmux) {
      if (!paneHolds(tmux, process.env.TMUX_PANE, parentOf)) {
        say(`skipped: tmux pane ${process.env.TMUX_PANE} does not run this session (its TMUX_PANE came from elsewhere); ${r.manual}`);
        process.exit(1);
      }
      say(`${going} tmux ${r.tmux.map(quote).join(' ')}`);
      if (o['dry-run']) process.exit(0);
      const t = tmux(r.tmux);
      // Reached only when tmux did not end this session (given a few seconds to).
      if (t.status === 0) await sleep(5000);
      say(`failed: tmux ${t.status === 0 ? 'did not end this session' : `refused: ${(t.stderr || t.error?.message || '').trim()}`}; ${r.manual}`);
      process.exit(1);
    }
    if (r.terminal) {
      // ONSCOPE_OSASCRIPT is a test-only seam (a fake osascript); nothing else sets it.
      const osa = process.env.ONSCOPE_OSASCRIPT || '/usr/bin/osascript';
      // The tab is looked up before anything ends: one not found leaves this claude running.
      const [cmd, ...look] = terminalArgs(r.terminal, osa);
      const found = spawnSync(cmd, look, { encoding: 'utf8', timeout: 15000 });
      if (found.status !== 0 || found.stdout.trim() !== 'found') {
        say(`skipped: ${r.terminal.app} has no tab on ${r.terminal.tty}${found.status === 0 ? '' : ` (${(found.stderr || found.error?.message || `exit ${found.status}`).trim().split('\n')[0]})`}; ${r.manual}`);
        process.exit(1);
      }
      const argv = ['-c', r.terminal.script, 'sh', ...terminalArgs(r.terminal, osa, r.terminal.text)];
      say(`${going} /bin/sh ${argv.map(quote).join(' ')}`);
      if (o['dry-run']) process.exit(0);
      say(`if it is not back in a few seconds, type in this tab: ${r.terminal.text}`);
      spawn('/bin/sh', argv, { detached: true, stdio: 'ignore' }).unref();
      process.exit(0);
    }
    const why = surfaceRefusal(r.cmux, proc.pid);
    if (why) {
      say(`skipped: cmux surface ${r.cmux.surface} does not run this session${why}; ${r.manual}`);
      process.exit(1);
    }
    const argv = helper(r.cmux);
    // The helper's own failure has no one to tell: the line to type is printed now, for a surface left at its shell.
    say(`${going} /bin/sh ${argv.map(quote).join(' ')}`);
    if (!o['dry-run']) say(`if it is not back in a few seconds, type: ${r.cmux.text.slice(0, -2)}`);
    if (o['dry-run']) process.exit(0);
    spawn('/bin/sh', argv, { detached: true, stdio: 'ignore' }).unref();
    process.exit(0);
  }
  const fresh = !o['resume-same'];
  // An Orca chat or agent pane with no TERM_PROGRAM (#864, the shared inOrcaSession): orca-bridge's restart refuses it
  // and it has no tab to type into.
  if (!process.env.TMUX && !process.env.TERM_PROGRAM && inOrcaSession(process.env)) {
    process.stdout.write(`${MASTER_NAME}: skipped: this master runs in an Orca chat or agent pane, not an Orca tab, and neither orca-bridge nor tmux can restart it there; quit it and ask for the master again (it opens in an Orca tab)\n`);
    process.exit(1);
  }
  const NO_THREAD = { error: 'a fresh restart needs --thread <the thread holding its handoff note>; or restart with --resume-same' };
  // Where the fresh master finds its handoff: master-start.mjs reads it once (docs/formats.md, master-handoff.json).
  const handoff = join(process.env.ONSCOPE_MASTER || '', 'master-handoff.json');
  const recordHandoff = (from, h) => writeJsonAtomic(handoff, { from, domain: h.domain, thread: h.thread, at: new Date().toISOString() });
  // An Orca tab (no tmux pane of its own): orca-bridge brings the master back in a new tab, as a fresh session or
  // (--resume-same, or an orca-bridge with no --fresh) on the same conversation.
  if (!process.env.TMUX && inOrca(process.env.TERM_PROGRAM)) {
    const script = orcaScript(configDir());
    if (!script) {
      process.stdout.write(`${MASTER_NAME}: skipped: this master runs in an Orca tab, and the orca-bridge plugin that restarts it there is not installed; install orca-bridge from the onscope marketplace, then restart again\n`);
      process.exit(1);
    }
    const v = orcaVersion(script);
    if (v && !orcaSince(v, ORCA_RESTART_SINCE)) {
      process.stdout.write(`${MASTER_NAME}: skipped: orca-bridge ${v} cannot restart the master without risking an unsent draft; update it to ${ORCA_RESTART_SINCE} or later, then restart again\n`);
      process.exit(1);
    }
    const anew = fresh && orcaTakesFresh(v);
    if (fresh && !anew) process.stdout.write(`${MASTER_NAME}: note: orca-bridge ${v || 'of an unknown version'} cannot start a fresh session (${ORCA_FRESH_SINCE} or later can), so the master comes back on the same conversation (--resume)\n`);
    if (anew) {
      // The same check as in tmux, before anything is written. orca.mjs writes the master settings itself, with the
      // installed worker.mjs, and puts them back on a late draft: no refreshSettings here.
      const sid = process.env.CLAUDE_CODE_SESSION_ID || process.env.CLAUDE_SESSION_ID || '';
      const h = !process.env.ONSCOPE_MASTER ? { error: 'this is not a master session' } : !/^[0-9A-Fa-f-]{36}$/.test(sid) ? { error: "this session's id is unknown" } : o.thread ? findHandoff(o.thread, sid) : NO_THREAD;
      if (h.error) {
        process.stdout.write(`${MASTER_NAME}: skipped: ${h.error}\n`);
        process.exit(1);
      }
      // Before the tab opens: its master may start as soon as this one ended.
      if (!o['dry-run']) recordHandoff(sid, h);
      process.stdout.write(`${MASTER_NAME}: note: a fresh session (new id); it reads its handoff in ${h.thread}\n`);
    }
    // No timeout: a kill midway could leave a new tab that ends this master with nothing said here.
    const t = spawnSync(process.execPath, [script, 'restart', ...(anew ? ['--fresh'] : []), ...(o['dry-run'] ? ['--dry-run'] : []), ...(o['owner-asked'] ? ['--owner-asked'] : [])], { stdio: 'inherit' });
    // Refused, no tab: this master runs on, so its next start is no fresh restart. Exit 2 or a kill midway: the tab may
    // still open and need the record, which counts for 10 minutes only.
    if (anew && !o['dry-run'] && t.status === 1) rmSync(handoff, { force: true });
    if (t.status === null) process.stdout.write(`${MASTER_NAME}: failed: orca.mjs restart did not finish (${t.error?.message || t.signal})\n`);
    process.exit(t.status ?? 1);
  }
  const master = masterProcess();
  const r = selfRespawn(process.env, master?.argv ?? [], names, { resume: !fresh, old: master, cmux, shellParent: Boolean(cmux) && shellRuns(master), surface: lookup(master) });
  const h = r.error || !fresh ? {} : o.thread ? findHandoff(o.thread, r.sid) : NO_THREAD;
  if (r.error || h.error) {
    process.stdout.write(`${MASTER_NAME}: skipped: ${r.error ? because(r.error) : h.error}\n`);
    process.exit(1);
  }
  if (r.cmux) {
    const why = surfaceRefusal(r.cmux, master.pid);
    if (why) {
      process.stdout.write(`${MASTER_NAME}: skipped: cmux surface ${r.cmux.surface} does not run this master${why}; to restart it, quit it and type in its tab: ${r.manual}\n`);
      process.exit(1);
    }
  }
  // Before anything is written or ended (#1239), and again after the settings are written, which may take seconds. A
  // screen read that fails has no box in it: unread. `undo` puts back what was written.
  const stopOnDraft = (undo = () => {}) => {
    if (o['dry-run']) return;
    const shot = r.cmux ? spawnSync(cmux, ['read-screen', '--workspace', r.cmux.workspace, '--surface', r.cmux.surface], { encoding: 'utf8', timeout: 10000 }) : tmux(['capture-pane', '-p', '-e', '-t', process.env.TMUX_PANE]);
    const why = draftRefusal(boxState(shot.status === 0 ? shot.stdout.split('\n') : [], r.cmux ? 'plain' : 'colours'), o['owner-asked']);
    if (!why) return;
    undo();
    process.stdout.write(`${MASTER_NAME}: skipped: ${why}\n`);
    process.exit(1);
  };
  stopOnDraft();
  // Kept, so a respawn that fails leaves the running (old) master with the file its worker.mjs checks against.
  // Missing or not JSON: nothing to put back.
  const settings = join(process.env.ONSCOPE_MASTER, 'master-settings.json');
  let before;
  try {
    before = readJson(settings);
  } catch {}
  const refreshed = refreshSettings(process.env, o['dry-run']);
  // What this run wrote, so a put-back never replaces a newer write (session start, another --master-settings).
  let wrote;
  try {
    if (!o['dry-run'] && !refreshed && before !== undefined) wrote = statSync(settings);
  } catch {}
  const putBack = () => {
    if (!wrote) return;
    try {
      writeJsonAtomic(settings, before, { unchangedSince: wrote });
    } catch (err) {
      process.stdout.write(`${MASTER_NAME}: note: the master settings were not put back (${err.message})\n`);
    }
  };
  stopOnDraft(putBack);
  if (fresh && !o['dry-run']) recordHandoff(r.sid, h);
  const notes = [refreshed, fresh ? `a fresh session (new id); it reads its handoff in ${h.thread}` : ''].filter(Boolean);
  const [cmd, argv] = r.cmux ? ['/bin/sh', helper(r.cmux)] : ['tmux', r.args];
  process.stdout.write(`${MASTER_NAME}: ${o['dry-run'] ? 'would run' : 'restarting; this turn ends here:'} ${cmd} ${argv.map(quote).join(' ')}\n${notes.map((n) => `${MASTER_NAME}: note: ${n}\n`).join('')}`);
  if (o['dry-run']) process.exit(0);
  if (r.cmux) {
    // cmux has no respawn: the helper ends this master, then types the line. Its own failure has no one to tell (the
    // settings and the handoff record stay; a line typed by hand resumes the same id, and master-start reads no
    // record from its own id), so the line to type is printed now.
    process.stdout.write(`${MASTER_NAME}: if it is not back in a few seconds, type in its tab: ${r.manual}\n`);
    spawn('/bin/sh', argv, { detached: true, stdio: 'ignore' }).unref();
    process.exit(0);
  }
  const t = tmux(r.args);
  // Reached only when tmux did not end this session (given a few seconds to).
  if (t.status === 0) await sleep(5000);
  // tmux refused: this master runs on, so its next start is no fresh restart. After a respawn tmux carried out (this
  // process outlived the pane), the fresh master may not have read the record yet; it counts for 10 minutes only.
  if (fresh && t.status !== 0) rmSync(handoff, { force: true });
  putBack();
  process.stdout.write(`${MASTER_NAME}: failed: tmux ${t.status === 0 ? 'did not end this session' : `refused: ${(t.stderr || t.error?.message || '').trim()}`}\n`);
  process.exit(1);
}
