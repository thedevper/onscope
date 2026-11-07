#!/usr/bin/env node
// The master restarts itself, so it picks up new settings and plugins:
//   node restart.mjs --self [--dry-run]                   (only inside tmux)
// Other sessions are not restarted by onscope: a background worker starts afresh, with the new settings and
// plugins, at its next answer from the pane, and the owner's own sessions take /reload-plugins (Claude Code's own).
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { readJson, writeJsonAtomic } from '../../../scripts/lib/io.mjs';
import { claudeArgv } from '../../../scripts/lib/caller.mjs';
import { MASTER_NAME, masterStartLine, modeFlags, noBackslash, quote } from '../../../scripts/lib/master.mjs';
import { configDir, pluginRoot, real } from '../../../scripts/lib/paths.mjs';
import { which } from '../../../scripts/lib/tools.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
// The --model on a command line, quoted.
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
  const { values: o } = parseArgs({ options: { 'dry-run': { type: 'boolean' }, self: { type: 'boolean' } }, allowPositionals: true }); // a session name (the form before 0.3.11) gets the line below
  if (!o.self) {
    process.stdout.write('restart.mjs restarts only the master (--self). A background worker loads new settings and plugins at its next answer; in your own sessions, type /reload-plugins.\n');
    process.exit(1);
  }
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
