#!/usr/bin/env node
// The master restarts itself, so it picks up new settings and plugins:
//   node restart.mjs --self --thread <name> [--dry-run]   (only inside tmux) a fresh session: same name and settings,
//                                                          a new id, no --resume; its handoff note is in thread <name>
//   node restart.mjs --self --resume-same [--dry-run]     the old way: --resume <its id>, the whole context carried over
// Fresh is the default (owner 2026-11-13): a master resumed all day carried about 268k tokens of context into every
// request, where a fresh one starts near 40k; what it must know goes on in its thread's handoff, memory and the map.
// Other sessions are not restarted by onscope: a background worker starts afresh, with the new settings and
// plugins, at its next answer from the pane, and the owner's own sessions take /reload-plugins (Claude Code's own).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { readJson, writeJsonAtomic } from '../../../scripts/lib/io.mjs';
import { splitCommand } from '../../../scripts/lib/caller.mjs';
import { MASTER_NAME, masterStartLine, modeFlags, noBackslash, quote } from '../../../scripts/lib/master.mjs';
import { configDir, pluginRoot, real } from '../../../scripts/lib/paths.mjs';
import { which } from '../../../scripts/lib/tools.mjs';
import { checkName, domainDir, frontmatter, listDomains, sessionSlug } from '../../map/scripts/store.mjs';
import { installedRoot, TARGETS } from './shim.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The master restarting itself (--self), only inside tmux: `tmux respawn-pane -k` on its own pane (TMUX_PANE)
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
export function selfRespawn(env, argv, tmuxNames = [], { resume = false, old } = {}) {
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
  if (!env.TMUX || !/^%\d+$/.test(env.TMUX_PANE ?? '')) return { error: `the master is not in tmux; to restart it, quit it and type in its tab: ${manual}`, line: manual };
  const end = endOld(old);
  if (!end) return { error: `this master's claude process was not found, so it could not be ended before a new one starts; to restart it, quit it and type in its tab: ${manual}`, line: manual };
  return { line, manual, sid, args: ['respawn-pane', '-k', '-t', env.TMUX_PANE, '-c', cwd, `${end}; ${line}; exec ${quote(shell)} -l`] };
}

// The variables a line started in a tmux pane clears (`env -u`): the session ids, every CMUX_* but CMUX_SOCKET_PATH,
// and what a Claude Code session sets for the processes it runs. The tmux server cmux's local-tmux runs keeps the
// environment of the process that started it: read with show-environment -g on 2026-11-21, it carried another
// session's CLAUDECODE, CLAUDE_PID, CLAUDE_CODE_SESSION_ID and CLAUDE_CODE_MESSAGING_SOCKET and _TOKEN, so a master
// started there took that session's messaging socket. A background session's CLAUDE_JOB_DIR (master-start.mjs drops
// ONSCOPE_MASTER under it, so the master would not record itself) and a worker's claim token too. Never
// CLAUDE_CONFIG_DIR or a setting the owner exports (CLAUDE_EFFORT stays: it may be the owner's).
const SESSION_VARS = /^(?:CLAUDECODE|CLAUDE_PID|CLAUDE_JOB_DIR|ONSCOPE_CLAIM|CLAUDE_CODE_(?:SESSION_ATTENDED|ENTRYPOINT|EXECPATH|MESSAGING_[A-Z0-9_]+|CHILD_[A-Z0-9_]+))$/;
export const clearNames = (names) => [...new Set(['CLAUDE_CODE_SESSION_ID', 'CLAUDE_SESSION_ID', ...names.filter((n) => (/^CMUX_[A-Z0-9_]+$/.test(n) && n !== 'CMUX_SOCKET_PATH') || SESSION_VARS.test(n)).sort()])];
// What a start line in tmux runs under: those variables cleared, and the given PATH (the starting session's, not the
// tmux server's, fixed when the server started, maybe without node). `names` are the variables in play: this
// process's and tmux's, read from show-environment's lines (NAME=value, or -NAME for one removed) by envNames.
export const envPrefix = (names, path) => `env ${clearNames(names).map((n) => `-u ${n}`).join(' ')} PATH=${quote(path)}`;
export const envNames = (text) => String(text ?? '').split('\n').map((l) => /^-?([A-Za-z_][A-Za-z0-9_]*)/.exec(l)?.[1]).filter(Boolean);

// The step that ends the old master in the respawned pane, or '' when `old` is not a pid with a start time. Only
// that process: the pid must still have the start time read before the respawn (ps lstart, words joined by one
// space, read with LC_ALL=C TZ=UTC0 both times: the pane gets tmux's environment, whose TZ may differ from the
// master's), so a pid reused meanwhile is left alone. SIGTERM, then SIGKILL if it still runs after 5 seconds. Run by
// /bin/sh: the line itself may be read by fish (tmux's default-shell), which has no while or $((…)); the script
// holds no single quote and no backslash, so one pair of single quotes carries it through either shell.
export function endOld(old) {
  const start = String(old?.start ?? '').trim().split(/\s+/).join(' ');
  if (!Number.isInteger(old?.pid) || old.pid <= 1 || !/^[A-Za-z0-9: ]+$/.test(start)) return '';
  const p = old.pid;
  return `/bin/sh -c ${quote(`set -- $(LC_ALL=C TZ=UTC0 ps -o lstart= -p ${p}); [ "$*" = "${start}" ] || exit 0; kill -TERM ${p} 2>/dev/null; n=0; while [ $n -lt 50 ] && kill -0 ${p} 2>/dev/null; do sleep 0.1; n=$((n+1)); done; kill -0 ${p} 2>/dev/null && kill -KILL ${p}; exit 0`)}`;
}

// The master's own claude: the nearest ancestor of this script whose command line is claude (as claudeArgv reads
// it), with that command line (`argv`) and its start time (read as endOld reads it back), so the line that
// restarts it and the process it ends are one. `ps` runs ps with the given arguments and returns its stdout (a test
// seam). Undefined when none is found within 12 hops.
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
const HANDOFF_NOTE = /^- (\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}) ([A-Za-z0-9_-]+): handoff:/;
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

// Whether tmux pane `pane` runs this process: its first process (#{pane_pid}) is this one or an ancestor.
// `tmux` runs tmux with the given arguments; `parentOf` gives a pid's parent pid. The pane is looked up on the
// server TMUX names; a pane of the same id on another server has another first process, so it is refused too.
export function paneHolds(tmux, pane, parentOf, pid = process.pid) {
  const r = tmux(['display-message', '-p', '-t', pane, '#{pane_pid}']);
  const panePid = r.status === 0 ? Number(String(r.stdout).trim()) : NaN;
  if (!Number.isInteger(panePid) || panePid <= 1) return false;
  for (let hop = 0; hop < 16 && pid > 1; hop++, pid = parentOf(pid)) if (pid === panePid) return true;
  return false;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const { values: o } = parseArgs({ options: { 'dry-run': { type: 'boolean' }, self: { type: 'boolean' }, 'resume-same': { type: 'boolean' }, thread: { type: 'string' } }, allowPositionals: true }); // a session name (the form before 0.3.11) gets the line below
  if (!o.self) {
    process.stdout.write('restart.mjs restarts only the master (--self). A background worker loads new settings and plugins at its next answer; in your own sessions, type /reload-plugins.\n');
    process.exit(1);
  }
  // ONSCOPE_TMUX is a test-only seam (a fake tmux); nothing else sets it.
  const tmux = (args) => spawnSync(process.env.ONSCOPE_TMUX || 'tmux', args, { encoding: 'utf8', timeout: 10000 });
  // NAME=value, or -NAME for one removed; read from the server's global and the pane's session environment.
  const names = !process.env.TMUX ? [] : [['-g'], ['-t', process.env.TMUX_PANE ?? '']].flatMap((a) => envNames(tmux(['show-environment', ...a]).stdout));
  const fresh = !o['resume-same'];
  const master = masterProcess();
  const r = selfRespawn(process.env, master?.argv ?? [], names, { resume: !fresh, old: master });
  const h = r.error || !fresh ? {} : o.thread ? findHandoff(o.thread, r.sid) : { error: 'a fresh restart needs --thread <the thread holding its handoff note>; or restart with --resume-same' };
  if (r.error || h.error) {
    process.stdout.write(`${MASTER_NAME}: skipped: ${r.error || h.error}\n`);
    process.exit(1);
  }
  const parentOf = (pid) => Number(psOut(['-o', 'ppid=', '-p', String(pid)]).trim()) || 0;
  if (!paneHolds(tmux, process.env.TMUX_PANE, parentOf)) {
    process.stdout.write(`${MASTER_NAME}: skipped: tmux pane ${process.env.TMUX_PANE} does not run this master (its TMUX_PANE came from elsewhere); to restart it, quit it and type in its tab: ${r.manual}\n`);
    process.exit(1);
  }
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
  // Where the fresh master finds its handoff: master-start.mjs reads it once (docs/formats.md, master-handoff.json).
  const handoff = join(process.env.ONSCOPE_MASTER, 'master-handoff.json');
  if (fresh && !o['dry-run']) writeJsonAtomic(handoff, { from: r.sid, domain: h.domain, thread: h.thread, at: new Date().toISOString() });
  const notes = [refreshed, fresh ? `a fresh session (new id); it reads its handoff in ${h.thread}` : ''].filter(Boolean);
  process.stdout.write(`${MASTER_NAME}: ${o['dry-run'] ? 'would run' : 'restarting; this turn ends here:'} tmux ${r.args.map(quote).join(' ')}\n${notes.map((n) => `${MASTER_NAME}: note: ${n}\n`).join('')}`);
  if (o['dry-run']) process.exit(0);
  const t = tmux(r.args);
  // Reached only when tmux did not end this session (given a few seconds to).
  if (t.status === 0) await sleep(5000);
  // tmux refused: this master runs on, so its next start is no fresh restart. After a respawn tmux carried out (this
  // process outlived the pane), the fresh master may not have read the record yet; it counts for 10 minutes only.
  if (fresh && t.status !== 0) rmSync(handoff, { force: true });
  if (wrote) {
    try {
      writeJsonAtomic(settings, before, { unchangedSince: wrote });
    } catch (err) {
      process.stdout.write(`${MASTER_NAME}: note: the master settings were not put back (${err.message})\n`);
    }
  }
  process.stdout.write(`${MASTER_NAME}: failed: tmux ${t.status === 0 ? 'did not end this session' : `refused: ${(t.stderr || t.error?.message || '').trim()}`}\n`);
  process.exit(1);
}
