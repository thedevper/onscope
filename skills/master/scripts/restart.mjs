#!/usr/bin/env node
// Restarts idle Claude Code sessions in their own cmux surfaces, so they pick up new settings and plugins.
//   node restart.mjs [--dry-run] [<session name>...]      (no names: every idle session)
//   node restart.mjs --self [--dry-run]                   (the master restarts itself, only inside tmux)
// Each one is stopped and resumed with the same session id and the same name (--name): a worker keeps its
// worker name, any other session its current one (owner 2026-11-03: a resume without --name renamed
// sessions, and messages to the old names were lost). A worker, and any session that ran with prompt
// suggestions off (one the pane reopened, a worker since ended), comes back with them off; a worker is known by
// its registry session id, or by its worktree when that id is null or no longer running (workerOf). Never restarted:
// the master (it uses --self), this session, a session that is busy or waiting, one outside cmux (a Terminal
// tab or a tmux pane: the master skill says what to do instead), and one whose prompt holds a draft that
// spans lines. A one-line draft is not typed back: the screen cannot tell the owner's draft from Claude
// Code's dim prompt suggestion, and typing a suggestion back turns it into text one Enter sends (a restart
// once left "merge PR #1" in ten prompt boxes). It is printed instead, for the owner to retype.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { readJson, writeJsonAtomic } from '../../../scripts/lib/io.mjs';
import { claudeArgv, splitCommand } from '../../../scripts/lib/caller.mjs';
import { claudeLine, MASTER_NAME, masterStartLine, modeFlags, noBackslash, quote, SUGGESTIONS_OFF } from '../../../scripts/lib/master.mjs';
import { configDir, dataDir, pluginRoot, real } from '../../../scripts/lib/paths.mjs';
import { which } from '../../../scripts/lib/tools.mjs';
import { draftOf, envOf, inTmux, readScreen, surfaceOf, typeLine } from './cmux.mjs';

// The flags a session is resumed with: its permission mode and model, from its own command line. Its
// first prompt, --name, --resume, --session-id and the --settings the cmux wrapper adds are left out.
// `suggestionsOff`: resumed with prompt suggestions off, always by the shell assignment on a bare `claude`:
// typed into the session's own shell, `claude` there is cmux's shim, which adds cmux's --settings (status and
// notification hooks); the absolute path the process shows is the real binary behind the shim, a versioned
// symlink, and resuming by it would drop them.
export function resumeLine(argv, sessionId, name, { suggestionsOff = false } = {}) {
  const keep = [];
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dangerously-skip-permissions') keep.push(a);
    else if ((a === '--permission-mode' || a === '--model') && argv[i + 1]) keep.push(a, argv[++i]);
    else if (/^--(permission-mode|model)=/.test(a)) keep.push(a);
  }
  return claudeLine('claude', [...keep, '--resume', sessionId, '--name', name], { suggestionsOff });
}

// The resume line for a planned session: suggestions stay off for a worker, and for a session whose own
// environment (`env`, its process's, as envOf gives it) had them off.
export const lineFor = (s, argv, env) => resumeLine(argv, s.sessionId, s.name, { suggestionsOff: s.worker || env.split(/\s+/).includes(SUGGESTIONS_OFF) });

// The worker a live session is: the registry entry with its session id, else one whose id is null (its start
// was cut off) or no longer running (resumed under a new id) and whose worktree is the session's folder
// and the one live session there (`sessions` is every live one; a resume without --name renames a session, so
// its name is not asked; two sessions in one worktree, a worker and the owner's own, leave both unmatched).
export function workerOf(s, sessions, workers) {
  const byId = workers.find((w) => w.session === s.sessionId);
  if (byId || !s.cwd) return byId;
  const cwd = real(s.cwd);
  if (sessions.filter((x) => x.cwd && real(x.cwd) === cwd).length !== 1) return undefined;
  return workers.find((w) => w.worktree && real(w.worktree) === cwd && (!w.session || !sessions.some((x) => x.sessionId === w.session)));
}

// Which sessions to restart, and why the others are left alone.
export function plan(sessions, workers, { names = [], self, master } = {}) {
  return sessions
    .map((s) => [s, workerOf(s, sessions, workers)])
    .filter(([s, worker]) => !names.length || names.includes(s.name) || names.includes(worker?.name))
    .map(([s, worker]) => {
      const name = worker?.name ?? s.name;
      // A background session has no surface to type into. The pane stops and wakes it for every answer, a new
      // process each time, so its next answer loads the new settings and plugins.
      const skip = s.sessionId === self ? 'this session' : s.sessionId === master || s.name === MASTER_NAME ? 'the master (in tmux it restarts itself with --self)' : s.kind === 'bg' ? 'a background session: it starts afresh, with the new settings and plugins, at its next answer from the pane' : s.status !== 'idle' ? s.status : '';
      return { ...s, was: s.name, name, skip, worker: !!worker };
    });
}

function liveSessions() {
  const dir = join(configDir(), 'sessions');
  let files = [];
  try { files = readdirSync(dir); } catch {}
  return files.filter((f) => f.endsWith('.json')).flatMap((f) => {
    try {
      const s = JSON.parse(readFileSync(join(dir, f), 'utf8'));
      return (s.kind === 'interactive' || s.kind === 'bg') && s.sessionId && Number.isInteger(s.pid) && s.pid > 1 && alive(s.pid) ? [s] : [];
    } catch {
      return [];
    }
  });
}

const argvOf = (pid) => {
  // ps loses quoting: splitCommand keeps a claude path with a space whole; the flags kept carry no spaces.
  const line = (spawnSync('ps', ['-ww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).stdout ?? '').trim();
  return splitCommand(line) ?? line.split(/\s+/);
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// `dry`: every check the real run makes (surface, draft), then stop before anything is ended or typed.
async function restart(s, dry) {
  const env = envOf(s.pid);
  const surface = surfaceOf(s.pid, env);
  // A Terminal tab or a tmux pane: the master stops it and types this line there (skills/master).
  if (!surface) return `skipped: ${inTmux(env) ? 'in tmux, where the cmux ids it carries are not its own' : 'not in a cmux surface (cmux ids it may carry came from the terminal that opened it)'}; to restart it, stop it and type in its tab or pane: ${lineFor(s, argvOf(s.pid), env)}`;
  const draft = draftOf(readScreen(surface));
  if (draft === undefined) return 'skipped: its prompt holds a draft of several lines, or could not be read';
  const line = lineFor(s, argvOf(s.pid), env);
  if (dry) return `would restart as "${s.name}"`;
  process.kill(s.pid, 'SIGTERM');
  for (let i = 0; i < 16 && alive(s.pid); i++) await sleep(500);
  if (alive(s.pid)) return 'failed: it did not stop';
  await sleep(1000);
  if (!typeLine(surface, line, { paste: false })) return `failed: could not type the resume line; type it in that tab: ${line}`;
  let back;
  for (let i = 0; i < 40 && !back; i++) {
    await sleep(500);
    back = liveSessions().find((x) => x.sessionId === s.sessionId);
  }
  if (!back) return `failed: it did not come back; type in that tab: ${line}`;
  return draft ? `restarted as "${s.name}"; its prompt showed (a draft or a suggestion, not typed back): ${draft}` : `restarted as "${s.name}"`;
}

// The master restarting itself (--self), only inside tmux: `tmux respawn-pane -k` on its own pane (TMUX_PANE)
// ends it and runs, in that same pane and its recorded folder, its start line with --resume <its id> (same
// id, same name), then the shell, so the pane keeps one. tmux does it all: nothing is typed into any session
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
// hooks are not added in that pane. Returns { args } for tmux, the start line and a `note` for the owner,
// or { error } (with the line to start it by hand when there is one). The caller still checks that the pane
// holds this process (paneHolds): TMUX_PANE can leak in from elsewhere too.
export function selfRespawn(env, argv, tmuxNames = []) {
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
  // No command line found (ps gave none, or no claude ancestor within its hops): the settings' default mode.
  const note = argv.length ? '' : "its command line was not found, so it comes back in the master settings' default mode";
  const clear = [...new Set(['CLAUDE_CODE_SESSION_ID', 'CLAUDE_SESSION_ID', ...[...Object.keys(env), ...tmuxNames].filter((n) => /^CMUX_[A-Z0-9_]+$/.test(n) && n !== 'CMUX_SOCKET_PATH').sort()])];
  let line;
  try {
    noBackslash([cwd, shell, env.PATH ?? '']);
    // The master's own PATH, not the tmux server's (fixed when the server started, maybe without node): the
    // respawned master runs `node worker.mjs` and `node map.mjs` by bare name.
    line = `env ${clear.map((n) => `-u ${n}`).join(' ')} PATH=${quote(env.PATH ?? '')} ${masterStartLine(file, [...modeFlags(argv), ...modelOf(argv)], { claude, resume: sid })}`;
  } catch (err) {
    return { error: err.message };
  }
  if (!env.TMUX || !/^%\d+$/.test(env.TMUX_PANE ?? '')) return { error: `the master is not in tmux; to restart it, quit it and type in its tab: ${line}`, line };
  return { line, note, args: ['respawn-pane', '-k', '-t', env.TMUX_PANE, '-c', cwd, `${line}; exec ${quote(shell)} -l`] };
}
// The --model on a command line, quoted, as resumeLine keeps it.
function modelOf(argv) {
  const i = argv.findIndex((a, j) => j > 0 && (a === '--model' || a.startsWith('--model=')));
  if (i < 0) return [];
  return argv[i] === '--model' ? (argv[i + 1] ? ['--model', quote(argv[i + 1])] : []) : [quote(argv[i])];
}

// The installed onscope's worker.mjs, by Claude Code's record of installed plugins (CFG/plugins/installed_plugins.json),
// or undefined. Not this script's own copy: after an update the master that runs this is still the old
// version, and its worker.mjs would write the old settings again.
export function installedWorker(cfg = configDir()) {
  let plugins;
  try {
    plugins = readJson(join(cfg, 'plugins', 'installed_plugins.json'))?.plugins;
  } catch {} // a record that is not JSON: none found, and the restart goes on with a note
  for (const [key, list] of Object.entries(plugins && typeof plugins === 'object' ? plugins : {})) {
    if (!key.startsWith('onscope@') || !Array.isArray(list)) continue;
    // A user install first: the master starts with user settings only (--setting-sources user).
    for (const p of [...list].sort((a, b) => (b?.scope === 'user') - (a?.scope === 'user'))) {
      const worker = typeof p?.installPath === 'string' && isAbsolute(p.installPath) ? join(p.installPath, 'skills', 'master', 'scripts', 'worker.mjs') : '';
      if (worker && existsSync(worker)) return worker;
    }
  }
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
// `tmux` runs tmux with the given arguments; `parentOf` gives a pid's parent pid.
export function paneHolds(tmux, pane, parentOf, pid = process.pid) {
  const r = tmux(['display-message', '-p', '-t', pane, '#{pane_pid}']);
  const panePid = r.status === 0 ? Number(String(r.stdout).trim()) : NaN;
  if (!Number.isInteger(panePid) || panePid <= 1) return false;
  for (let hop = 0; hop < 16 && pid > 1; hop++, pid = parentOf(pid)) if (pid === panePid) return true;
  return false;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const { values: o, positionals } = parseArgs({ options: { 'dry-run': { type: 'boolean' }, self: { type: 'boolean' } }, allowPositionals: true });
  if (o.self) {
    // ONSCOPE_TMUX is a test-only seam (a fake tmux); nothing else sets it.
    const tmux = (args) => spawnSync(process.env.ONSCOPE_TMUX || 'tmux', args, { encoding: 'utf8', timeout: 10000 });
    // NAME=value, or -NAME for one removed; read from the server's global and the pane's session environment.
    const names = !process.env.TMUX ? [] : [['-g'], ['-t', process.env.TMUX_PANE ?? '']].flatMap((a) => (tmux(['show-environment', ...a]).stdout ?? '').split('\n').map((l) => /^-?([A-Za-z_][A-Za-z0-9_]*)/.exec(l)?.[1]).filter(Boolean));
    const r = selfRespawn(process.env, claudeArgv(), names);
    if (r.error) {
      process.stdout.write(`${MASTER_NAME}: skipped: ${r.error}\n`);
      process.exit(1);
    }
    const parentOf = (pid) => Number(spawnSync('ps', ['-o', 'ppid=', '-p', String(pid)], { encoding: 'utf8' }).stdout?.trim()) || 0;
    if (!paneHolds(tmux, process.env.TMUX_PANE, parentOf)) {
      process.stdout.write(`${MASTER_NAME}: skipped: tmux pane ${process.env.TMUX_PANE} does not run this master (its TMUX_PANE came from elsewhere); to restart it, quit it and type in its tab: ${r.line}\n`);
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
    const notes = [r.note, refreshed].filter(Boolean);
    process.stdout.write(`${MASTER_NAME}: ${o['dry-run'] ? 'would run' : 'restarting; this turn ends here:'} tmux ${r.args.map(quote).join(' ')}\n${notes.map((n) => `${MASTER_NAME}: note: ${n}\n`).join('')}`);
    if (o['dry-run']) process.exit(0);
    const t = tmux(r.args);
    // Reached only when tmux did not end this session (given a few seconds to).
    if (t.status === 0) await sleep(5000);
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
  const workers = readJson(join(dataDir(), 'workers.json'))?.workers ?? [];
  const masterSid = process.env.ONSCOPE_MASTER ? (process.env.CLAUDE_CODE_SESSION_ID || process.env.CLAUDE_SESSION_ID) : undefined;
  const list = plan(liveSessions(), workers, { names: positionals, self: (process.env.CLAUDE_CODE_SESSION_ID || process.env.CLAUDE_SESSION_ID), master: masterSid });
  for (const n of positionals) if (!list.some((s) => s.name === n || s.was === n)) process.stdout.write(`${n}: no live session of that name\n`);
  for (const s of list) {
    const result = s.skip ? `skipped: ${s.skip}` : await restart(s, o['dry-run']);
    process.stdout.write(`${s.name}: ${result}\n`);
  }
}
