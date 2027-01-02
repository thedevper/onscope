// SessionStart hook of the master (its own entry in hooks/hooks.json, beside the core's scripts/session-start.mjs):
// the worker claim, the master page and the master settings notes. It prints nothing when it has nothing to say,
// so a session with no master set up gets no context from it. Every part fails alone, never the hook.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, realpathSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { claudeArgv } from '../../../scripts/lib/caller.mjs';
import { readStdin, writeJsonAtomic } from '../../../scripts/lib/io.mjs';
import { staleToolKeys } from '../../../scripts/lib/install.mjs';
import { foldMaster, roleOf } from '../../../scripts/lib/inbox.mjs';
import { desktopEntry, desktopMaster, quote, SESSION_ID } from '../../../scripts/lib/master.mjs';
import { configDir, dataDir, home, pluginRoot, real } from '../../../scripts/lib/paths.mjs';
import { installedRoot, TARGETS, writeShims } from './shim.mjs';

// The master's rules, or a recorded session's own (rules/session.md), with the registered repos.
function masterPage(D, rules = 'master.md') {
  const page = readFileSync(join(pluginRoot(), 'rules', rules), 'utf8').trim();
  let repos = [];
  try {
    repos = JSON.parse(readFileSync(join(D, 'broker.json'), 'utf8')).repos ?? [];
  } catch {}
  const list = Array.isArray(repos) && repos.length ? repos.map((r) => `- ${r}`).join('\n') : '- none yet';
  return `${page}\n\nRegistered repos (workers start only here):\n${list}`;
}

// Notes about the master, from its settings file (none: no master set up, nothing said).
// - A session in the master's folder that is not the master is told how to open one (owner 2026-11-04:
//   asked to open the master, a session opened a plain one).
// - In the master, settings that do not name the shims (D/bin/worker.mjs and D/bin/map.mjs, copies of shim.mjs that
//   run the installed version at call time), or shims that differ from this version's shim.mjs, are rewritten. The
//   session start's writeShims (below) has already fixed the shims of an installed master, so here a differing shim
//   is left after that write failed, or with no install record; kept as that fallback.
//   Settings from before the shims named a version's own worker.mjs, which went stale on every update: a terminal
//   that restores the master (cmux) resumed it with its old copy, and the master ran the old version's worker.mjs
//   and briefed workers from it (2026-11-03).
// - Settings from before 0.3.1 record full paths of node, git and claude (ONSCOPE_NODE, ONSCOPE_GIT,
//   ONSCOPE_CLAUDE), which onscope no longer reads: they are ignored, said once, and rewritten the same way.
// The master runs worker.mjs with `node`, found on PATH (a recorded versioned node went with an upgrade).
const readSettings = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};
// Both shims hold this version's shim.mjs (a later onscope may change it).
function shimsCurrent(D) {
  try {
    const text = readFileSync(join(pluginRoot(), 'skills', 'master', 'scripts', 'shim.mjs'), 'utf8');
    return Object.keys(TARGETS).every((n) => readFileSync(join(D, 'bin', n), 'utf8') === text);
  } catch {
    return false;
  }
}
function masterNotes(cwd) {
  const file = join(dataDir(), 'master-settings.json');
  const m = readSettings(file);
  if (!m) return '';
  const worker = realpathSync.native(join(pluginRoot(), 'skills', 'master', 'scripts', 'worker.mjs'));
  const D = dataDir();
  const shim = join(D, 'bin', 'worker.mjs');
  const home = m.env?.ONSCOPE_CWD;
  if (!process.env.ONSCOPE_MASTER) {
    if (DESKTOP) return '';
    if (!home || !cwd || real(cwd) !== home) return '';
    return `This folder is the onscope master's folder, but this session is not the master. When the owner asks for the master ("open the master", "เปิด master"), run \`node ${worker} --master-settings --open\` at once and say where it opened; never start a plain session for it.`;
  }
  const stale = staleToolKeys(m);
  const why = stale.length ? `The master settings still record ${stale.join(', ')}, full tool paths onscope no longer reads (it finds node, git and claude on PATH); they were ignored. ` : '';
  const allow = m.permissions?.allow;
  if (!stale.length && Array.isArray(allow) && allow.includes(`Bash(node ${shim} *)`) && shimsCurrent(D)) {
    // The file is current, but a terminal that restores the master (cmux) passes its own older copy with
    // --settings: the master then still runs with the old version's rules until it is restarted.
    const argv = claudeArgv();
    const loaded = argv[argv.indexOf('--settings') + 1];
    let text = '';
    try {
      if (argv.includes('--settings') && loaded) text = readFileSync(loaded, 'utf8');
    } catch {}
    if (!text || text.includes(shim)) return '';
    return `This master was started with settings from an older onscope (${loaded}). Run worker.mjs only as: node ${shim} (never an older version's copy, even where an earlier message in this session names one). Tell the owner once to restart the master (ask for "เปิด master" from a normal session) to load the current settings.`;
  }
  // Only the installed plugin rewrites them. A dev copy (claude --plugin-dir, a worktree, an eval) run with a master's
  // env pointed the real master at that copy's scripts (2026-11-04). The path as given counts, so a linked install does.
  const plugins = join(configDir(), 'plugins');
  const dirs = [plugins, real(plugins)].map((d) => d + sep);
  if (![resolve(pluginRoot()), real(pluginRoot())].some((p) => dirs.some((d) => p.startsWith(d)))) {
    return `${why}This session runs onscope from ${pluginRoot()}, not the installed plugin, so the master settings were left as they are.`;
  }
  // An older version still in the cache (a master that has not restarted since an update) leaves them, or it would
  // write its older shims over the installed version's.
  const installed = installedRoot(configDir());
  if (installed && real(installed) !== real(pluginRoot())) return `${why}This master runs onscope from ${pluginRoot()}, not the installed version (${installed}), so the master settings were left as they are. Run worker.mjs only as: node ${shim} (never an older version's copy, even where an earlier message in this session names one). Tell the owner once to restart the master to load the installed version.`;
  const env = { ...process.env };
  delete env.ONSCOPE_MASTER;
  const r = spawnSync(process.execPath, [worker, '--master-settings'], { cwd: home, env, encoding: 'utf8', timeout: 5000 });
  if (r.status !== 0) return `${why}${stale.length ? 'The master settings could not be rewritten.' : 'The master settings or their shims are out of date.'} Tell the owner once: run \`node ${existsSync(shim) ? shim : worker} --master-settings\` from a normal session in ${home}, then restart the master. (${(r.stderr || r.error?.message || '').trim()})`;
  return `${why}${stale.length ? 'The master settings were rewritten without them.' : 'The master settings were rewritten to run the installed onscope through its shims, whatever its version.'} Run worker.mjs only as: node ${shim} (never an older version's copy, even where an earlier message in this session names one). Tell the owner once that the master can be restarted when convenient to load the new settings.`;
}

// #787: Claude Code writes fullscreenAutoDisabled ({ version, at, strikes }) to its .claude.json after fullscreen
// problems and then runs every session on the main screen: a master whose settings ask fullscreen gets its pane inline
// above the prompt, cut short, with nothing saying why. Read where Claude Code reads it (worker.mjs trustFile). Said once
// per auto-disable: fullscreen-noted.json keeps the key's `at` last told, since the master starts with --resume as often
// as fresh (restart.mjs, the master's own start line).
function fullscreenNote() {
  const M = process.env.ONSCOPE_MASTER;
  if (readSettings(join(M, 'master-settings.json'))?.tui !== 'fullscreen') return '';
  const file = process.env.CLAUDE_CONFIG_DIR ? join(process.env.CLAUDE_CONFIG_DIR, '.claude.json') : join(home(), '.claude.json');
  const off = readSettings(file)?.fullscreenAutoDisabled;
  if (!off || typeof off !== 'object') return '';
  const noted = join(M, 'fullscreen-noted.json');
  const at = JSON.stringify(off.at ?? off);
  if (JSON.stringify(readSettings(noted)?.at ?? null) === at) return '';
  writeFileSync(noted, JSON.stringify({ at: off.at ?? off }), { mode: 0o600 });
  const strikes = Number.isFinite(off.strikes) ? `${off.strikes} strikes` : 'strikes not given';
  return `Claude Code auto-disabled fullscreen (fullscreenAutoDisabled in ${file}, ${strikes}${typeof off.version === 'string' ? `, Claude Code ${off.version}` : ''}), so this master runs on the main screen and its pane, once /master-pane opens it, draws inline above the prompt, not docked right, though the master settings ask fullscreen. Tell the owner in one line; on their yes, remove that key from ${file} and restart the master.`;
}

// The statuses an older master is ended in at once: no turn runs, or it waits on the owner (owner 2026-11-21: one on a
// prompt is ended too; the prompt is kept in its conversation).
const IDLE = new Set(['idle', 'waiting']);
// The waiter ends one only once its turn has ended: idle, or waiting for the owner's next input. A permission prompt
// mid-turn ("waitingFor": "permission prompt") is a turn under way, never cut off. Status shell (a background shell of
// it still runs, #1051) is waited for too: worker.mjs turnEnded passes shell only when the session's job file
// (<config>/jobs/<jobId>/state.json) lists no task still running, and an interactive master has no job.
const turnEnded = (s) => s?.status === 'idle' || (s?.status === 'waiting' && s.waitingFor === 'input needed');
// How often, and how long, the waiter reads a busy older master's session file.
const WAIT_EVERY_MS = 1000;
const WAIT_FOR_MS = 12 * 3600e3;
// A ps that gives no start this many times in a row is broken here (not allowed, or cut off every time), not slow:
// the waiter gives up then, as it did on the first one before #538, never signalling and no ps a second for 12 h.
const UNREAD_MAX = 10;
// The waiter nameLines leaves for a busy older master (not the hook: no stdin is read).
if (process.argv[2] === '--end-when-idle') {
  await endWhenIdle(JSON.parse(process.argv[3]));
  process.exit(0);
}
const input = await readStdin();
// A background session is never the master (issue #401). Claude Code's background service (`claude daemon run`) keeps
// the environment of the `claude --bg` that started it, and every background session takes the service's, not its
// caller's (ps -E, 2026-11-20): once a master, or a wake run from it, started the service, every worker started or
// woken after had ONSCOPE_MASTER and got the master page. Its master variables are dropped here, before any part reads
// them. A background session's hooks get CLAUDE_JOB_DIR (its job folder); the master, a foreground session, has none
// (both read on Claude Code 2.1.329). The session's own variable, not its command line: a hook run by a test under a
// background worker would read the worker's.
const INHERITED = process.env.ONSCOPE_MASTER;
if (process.env.CLAUDE_JOB_DIR) delete process.env.ONSCOPE_MASTER;
// A worker started by the master claims its registry entry before its first turn. Only a session with a claim
// token loads the registry (and the map store under it): 40 ms to 30 ms for every other session start.
try {
  if (process.env.ONSCOPE_CLAIM) (await import('./registry.mjs')).claimWorker(input);
} catch (err) {
  process.stderr.write(`onscope claim: ${err.message}\n`);
}
// The master records its own session id at every start: the one master --approve and the
// handoff read (docs/formats.md, master-session.json). Only from the claude a master start line runs (`--name onscope-master`,
// scripts/lib/master.mjs), in the foreground: a session the master's process starts inherits ONSCOPE_MASTER (workers
// woken from the pane got the master page, 2026-11-06), and one recording its id would lock the master out. Seen in
// ps 2026-11-08: background sessions run as `claude bg-spare --bg-spare …`, or with plain flags and their own --name.
const MASTER_ID = /^[A-Za-z0-9-]{8,64}$/;
const HANDOFF_RECORD_MS = 10 * 60 * 1000; // how long a fresh restart's handoff record counts (handoffLine)
let handoff = '';
let nameNote = '';
try {
  const D = dataDir();
  const argv = process.env.ONSCOPE_MASTER ? claudeArgv() : [];
  const named = argv.some((a, i) => a === '--name' && argv[i + 1] === 'onscope-master');
  const foreground = named && !argv.some((a) => a === 'bg-spare' || a.startsWith('--bg') || a === '-p' || a === '--print');
  if (foreground && real(process.env.ONSCOPE_MASTER) === real(D) && MASTER_ID.test(input.session_id ?? '')) {
    const file = join(D, 'master-session.json');
    let before;
    try {
      before = JSON.parse(readFileSync(file, 'utf8')).sessionId;
    } catch {}
    writeJsonAtomic(file, { sessionId: input.session_id, at: new Date().toISOString() });
    // Any session: a session that ran worker.mjs --session-master and is opened as the master under the same id
    // (restart.mjs --into-master, --self --resume-same) is the master only from here: its record goes, and its
    // workers' unread reports move into the master's box. A failure is said and stops nothing.
    try {
      foldMaster(D);
    } catch (err) {
      process.stderr.write(`onscope master-session: this session's record from --session-master could not be folded in (${err.message}); worker.mjs tries again\n`);
    }
    if (typeof before === 'string' && before && before !== input.session_id) await handOver(before, input.session_id);
    handoff = await handoffLine(D, input.session_id);
    nameNote = await nameLines(D, input.session_id);
  }
} catch (err) {
  process.stderr.write(`onscope master-session: ${err.message}\n`);
}
// #614: anything the master's Bash starts inherits its environment, and a long-lived one (another app's daemon) opened
// a plain session in another repo later that had ONSCOPE_MASTER and got the master page. A session that carries the
// master's variables is not the master when two signals agree: master-session.json names another id, and it runs outside
// the master folder (ONSCOPE_CWD, else the master settings; a folder below it is inside). Either alone can fail for the
// real master (ps or the record write above fails under load and leaves the old id; a hook run outside its folder), so
// it needs both to lose its status; #614's leak, in another repo with the master's id recorded, meets both. A background
// session (CLAUDE_JOB_DIR) is never the master. Known limit: a leak inside the master folder keeps the page, as before.
// Its variables are dropped here and, through CLAUDE_ENV_FILE, from its Bash. Claude Code gives a session's hooks and
// Bash its own session id, messaging socket and token (a claude -p started under fake inherited ones, 2.1.331), so those
// go only when the hook still sees another session's id.
function notMaster(M) {
  const rec = readSettings(join(M, 'master-session.json'))?.sessionId;
  if (typeof rec !== 'string' || !rec || rec === input.session_id) return false;
  const home = process.env.ONSCOPE_CWD || readSettings(join(M, 'master-settings.json'))?.env?.ONSCOPE_CWD;
  if (typeof home !== 'string' || home === '') return false;
  // A folder below it too: the master's /cd or a worktree under it, then a /clear or a compaction (as master-pane.tsx).
  const at = real(typeof input.cwd === 'string' ? input.cwd : process.cwd()); // the hook runs in the session's folder
  return at !== real(home) && !at.startsWith(`${real(home)}${sep}`);
}
try {
  if (INHERITED && (!process.env.ONSCOPE_MASTER || notMaster(process.env.ONSCOPE_MASTER))) {
    const drop = ['ONSCOPE_MASTER', 'ONSCOPE_CWD'];
    // Only the master's recorded id: a session's own stale id (CLAUDE_CODE_SESSION_ID may not follow a /clear) keeps
    // its own socket and token.
    const own = process.env.CLAUDE_CODE_SESSION_ID;
    const rec = readSettings(join(INHERITED, 'master-session.json'))?.sessionId;
    if (own && own !== input.session_id && own === rec) drop.push('CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN');
    for (const n of drop) delete process.env[n];
    if (process.env.CLAUDE_ENV_FILE) appendFileSync(process.env.CLAUDE_ENV_FILE, `unset ${drop.join(' ')}\n`);
  }
} catch (err) {
  // Failed while deciding: the session stays as it was (the real master must not lose its status on an error).
  process.stderr.write(`onscope master env: ${err.message}\n`);
}
// A master under a new id (a fresh restart, /clear, a master opened again) is the same master: the workers the last
// one started (workers.json `master`) are moved to it, so the map's --take still sees it as their master. Fails alone.
async function handOver(from, to) {
  try {
    const { readRegistry, updateRegistry } = await import('./registry.mjs');
    if (!(readRegistry().workers ?? []).some((w) => w?.master === from)) return;
    updateRegistry((ws) => ws.map((w) => (w.master === from ? { ...w, master: to } : w)));
  } catch (err) {
    process.stderr.write(`onscope master hand-over: ${err.message}\n`);
  }
}
// One live session holds the master's name (#445): workers report with SendMessage to "onscope-master", which is
// refused while several live sessions carry it (seen with three: masters opened again in cmux workspaces, left idle
// beside the new one). Claude Code has no way to rename another session, so the new master ends each older one,
// with SIGTERM, and says so. Only an older master of this onscope: a live interactive session file named
// onscope-master, not this session id nor a process this hook runs under (/clear keeps the process under a new id),
// whose process still has the start time the file records (procStart; ps lstart read in UTC, as Claude Code writes
// it), so a reused pid is never signalled, and whose command line's --settings file sets ONSCOPE_MASTER to this data
// folder (the master settings, or cmux's copy of them). Older: started before this master's own claude (read as
// restart.mjs masterProcess reads it), so two masters starting together never end each other, and nothing is ended
// when this one's own process cannot be read. One idle, or waiting on a prompt or a question (status "waiting": no
// work runs; its conversation is kept, `claude --resume` opens it), is ended at once. One in a turn (busy), or whose
// status is not written, is never cut off: a detached waiter (--end-when-idle) ends it once its status reads idle or
// waiting (#456; an older master kept the name while busy or waiting, and every worker report was refused). Any other
// session with the name is left running and named.
// The settings a command line names (`--settings <file>` or `--settings=<file>`), read as JSON. ps loses the quoting,
// so a path with a space reads as several words: the shortest run of words from the flag on that is a settings file.
function settingsOf(command) {
  const m = /(?:^|\s)--settings(?:=|\s+)(\S.*)$/.exec(command);
  const words = m ? m[1].split(' ') : [];
  for (let n = 1; n <= words.length; n++) {
    const s = readSettings(words.slice(0, n).join(' '));
    if (s) return s;
  }
  return undefined;
}
async function nameLines(D, id) {
  const { liveSessions, readStarts } = await import('../../../scripts/lib/sessions.mjs');
  const others = liveSessions(configDir()).filter((s) => s.kind === 'interactive' && s.name === 'onscope-master' && s.sessionId !== id);
  if (!others.length) return '';
  const { masterProcess } = await import('./restart.mjs');
  const { sameStart, startWords } = await import('../../../scripts/lib/proc.mjs');
  const ps = (args) => spawnSync('ps', args, { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC0' }, timeout: 5000 }).stdout ?? '';
  const me = masterProcess(ps);
  const since = (t) => Date.parse(`${startWords(t)} GMT`);
  const starts = readStarts(others.map((s) => s.pid));
  const isMaster = (s) => {
    if (sameStart(s.pid, s.procStart, starts) !== true || !(since(starts.get(s.pid)) < since(me?.start))) return false;
    const env = settingsOf(ps(['-ww', '-o', 'command=', '-p', String(s.pid)]).trim())?.env;
    return typeof env?.ONSCOPE_MASTER === 'string' && real(env.ONSCOPE_MASTER) === real(D);
  };
  const [ended, later, left] = [[], [], []];
  for (const s of others.filter((x) => x.pid !== me?.pid)) {
    const what = `${s.sessionId} (pid ${s.pid}, ${s.status ?? 'status unknown'})`;
    const file = join(configDir(), 'sessions', `${s.pid}.json`);
    try {
      if (!isMaster(s)) left.push(what);
      // its status read again after isMaster's ps calls (up to seconds): a prompt sent meanwhile makes it busy
      else if (IDLE.has(stillSession(readSettings(file), s)?.status)) (process.kill(s.pid, 'SIGTERM') ? ended : left).push(what);
      else {
        const job = { file, pid: s.pid, procStart: s.procStart, sessionId: s.sessionId, D, id, me: { pid: me.pid, start: me.start } };
        spawn(process.execPath, [fileURLToPath(import.meta.url), '--end-when-idle', JSON.stringify(job)], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
        later.push(what);
      }
    } catch {
      left.push(what);
    }
  }
  return [
    ended.length ? `Older master sessions that still carried the name onscope-master were ended (SIGTERM; each conversation is kept, claude --resume opens it), so a worker's message to onscope-master now reaches only this one: ${ended.join(', ')}. Tell the owner in one line.` : '',
    later.length ? `Older master sessions in a turn also carry the name onscope-master; each is ended once its turn ends (idle, or waiting for the owner's input), never cut off: ${later.join(', ')}. Until then a worker's message to onscope-master is refused as ambiguous. Tell the owner in one line.` : '',
    left.length ? `Also carrying the name onscope-master, and left running because each is not confirmed as an older master of this onscope: ${left.join(', ')}; until each is renamed (/rename in it) or quit, a worker's message to onscope-master is refused as ambiguous. Tell the owner in one line.` : '',
  ].filter(Boolean).join('\n');
}
// The waiter: ends `job.pid` once its turn has ended (turnEnded), its file read again right before the signal. It stops, signalling nothing, when that file
// is gone or no longer shows the same session under the master's name (quit, renamed; a file caught mid-write is read
// again), when the pid runs another process than the one recorded (proc.mjs sameStart; a start ps cannot give is
// read again), when the master that left it has quit (`job.me`, its claude: the owner may have gone back to the older one), when a newer master took the data
// folder (master-session.json names another id; that one leaves its own waiter), or after WAIT_FOR_MS.
// `now` (a session file just read) when it still shows session `was` under the master's name, else undefined.
function stillSession(now, was) {
  return now?.sessionId === was.sessionId && now.name === 'onscope-master' ? now : undefined;
}
async function endWhenIdle(job) {
  const { readStarts } = await import('../../../scripts/lib/sessions.mjs');
  const { sameStart } = await import('../../../scripts/lib/proc.mjs');
  const read = readSettings; // a file that cannot be read or parsed: null
  let unread = 0;
  for (const end = Date.now() + WAIT_FOR_MS; Date.now() < end; await new Promise((r) => setTimeout(r, WAIT_EVERY_MS))) {
    const s = read(job.file);
    if (s === null && existsSync(job.file)) continue;
    if (!stillSession(s, job)) return;
    if (read(join(job.D, 'master-session.json'))?.sessionId !== job.id) return;
    try {
      // both still run: no ps each second, only before the signal
      process.kill(job.pid, 0);
      process.kill(job.me.pid, 0);
    } catch {
      return;
    }
    if (turnEnded(s)) {
      // Another process on either pid (false): stop. A start ps did not give (undefined: ps cut off at its timeout or
      // failed, as under heavy load, #538): never signalled on it, read again at the next poll instead of giving up.
      const starts = readStarts([job.pid, job.me.pid]);
      const same = [sameStart(job.pid, job.procStart, starts), sameStart(job.me.pid, job.me.start, starts)];
      if (same.includes(false)) return;
      if (same.includes(undefined)) {
        if (++unread >= UNREAD_MAX) return;
        continue;
      }
      unread = 0;
      // read again after ps: a prompt sent meanwhile started a turn, and the wait goes on
      if (!turnEnded(stillSession(read(job.file), job))) continue;
      try {
        process.kill(job.pid, 'SIGTERM');
      } catch {}
      return;
    }
  }
}
// The handoff of a fresh restart (restart.mjs --self writes D/master-handoff.json just before it respawns the pane):
// one line telling the new master where its note is, read once and removed. Only a record from another session,
// written in the last 10 minutes, whose thread file is there, counts; anything else is removed unread. The map store
// (its name rule and folders) loads only when there is a record.
async function handoffLine(D, id) {
  const file = join(D, 'master-handoff.json');
  let h;
  try {
    h = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return '';
  }
  rmSync(file, { force: true });
  const { checkName, domainDir } = await import('../../map/scripts/store.mjs');
  const name = String(h?.thread ?? '').replace(/^thread:/, '');
  try {
    if (!String(h?.thread).startsWith('thread:')) return '';
    checkName(name);
    checkName(h.domain);
  } catch {
    return '';
  }
  if (!MASTER_ID.test(h.from ?? '') || h.from === id || !(Date.now() - Date.parse(h.at) < HANDOFF_RECORD_MS)) return '';
  const note = join(domainDir(h.domain), 'threads', `${name}.md`);
  if (!existsSync(note)) return '';
  return `This master was restarted fresh: a new session (${id}); the last one (${h.from}) has ended and its context did not carry over. Its handoff note is in ${h.thread} (domain ${h.domain}): run \`node ${quote(join(D, 'bin', 'worker.mjs'))} --handoff ${h.domain}/${name}\` now (its Next whole and the newest handoff, cut to size) and read the file its Next names, if any. The whole thread is ${note}: read more of it only by grep or a line range, and if the command fails, tell the owner in one line and read its Next that way. Take the thread over with \`node ${quote(join(D, 'bin', 'map.mjs'))} thread ${h.domain} ${name} --session ${id} --take --note "picked up after a fresh restart"\`, and go on from its Next without waiting for "ต่อ".`;
}
// Every session start puts the shims in D/bin (shim.mjs writeShims): missing ones, and ones that differ from the
// installed version's, never an older or dev copy's over it. So `node <D>/bin/map.mjs` works for any session, not
// only once a master has opened. A write that fails (a read-only folder) is skipped: one stderr line, the hook goes on.
try {
  writeShims(pluginRoot(), join(dataDir(), 'bin'), { cfg: configDir() });
} catch (err) {
  process.stderr.write(`onscope shims: ${err.message}\n`);
}
// A desktop master (#591): no ONSCOPE_MASTER, its record in D/master-session.json names this session and folder.
let DESKTOP = false;
if (!process.env.ONSCOPE_MASTER && desktopEntry(process.env.CLAUDE_CODE_ENTRYPOINT)) try {
  DESKTOP = desktopMaster(JSON.parse(readFileSync(join(dataDir(), 'master-session.json'), 'utf8')), input.session_id, real(input.cwd));
} catch {}
// Any session (docs/design/any-session.md): a session worker.mjs --session-master recorded reads its page again when its
// context starts over (a compaction, a resume). Never a worker or a background session, whatever file is there; a
// session with no record pays one failed read.
let SESSION = false;
let took = [];
if (!process.env.ONSCOPE_MASTER && !DESKTOP && !process.env.CLAUDE_JOB_DIR && !process.env.ONSCOPE_CLAIM && SESSION_ID.test(input.session_id ?? '')) try {
  // By the one identity rule (inbox.mjs roleOf): not one that is the master's recorded id or a registered worker now.
  // First its own past: /clear (or /resume in place) gave this process a new id, so what the old id had is this one's, and a
  // session resumed in a new process is recorded with it (lib/takeover.mjs). Only where some session is recorded: ps is run.
  if (existsSync(join(dataDir(), 'masters'))) try {
    const [{ leaves, sessionStarts, settle }, { masterProcess }, { liveSessions }] = await Promise.all([import('./lib/takeover.mjs'), import('./restart.mjs'), import('../../../scripts/lib/sessions.mjs')]);
    const D = dataDir();
    settle(D, { waitMs: 2000 });
    const proc = masterProcess();
    const live = liveSessions(configDir());
    const self = live.find((x) => x.pid === proc?.pid);
    if (self?.sessionId === input.session_id) took = sessionStarts(D, { proc, self, live, argv: proc.argv, waitMs: 2000 });
    else leaves(D, { proc, self, to: input.session_id, waitMs: 2000 }); // a /resume in place: the file names the id left
  } catch (err) {
    process.stderr.write(`onscope takeover: ${err.message}\n`); // the session's next worker.mjs command tries again
  }
  SESSION = roleOf(dataDir(), input.session_id) === 'session';
} catch {}
const parts = [];
// A master session (ONSCOPE_MASTER, set only by the master settings) gets the master page and the repos
// registered for workers, so it hands repo work to workers instead of doing it itself.
try {
  if (process.env.ONSCOPE_MASTER) parts.push(masterPage(process.env.ONSCOPE_MASTER));
  else if (DESKTOP) parts.push(masterPage(dataDir()));
  else if (SESSION) parts.push(masterPage(dataDir(), 'session.md'));
} catch {}
// The owner's open orders (lib/jobs.mjs), a few lines, only when one is open; loaded only when there is a list.
try {
  if ((process.env.ONSCOPE_MASTER || DESKTOP || SESSION) && existsSync(join(dataDir(), 'jobs.json'))) {
    const open = (await import('./lib/jobs.mjs')).startText(dataDir());
    if (open) parts.push(open);
  }
} catch (err) {
  parts.push(`The job list could not be read (${err.message}): run worker.mjs --jobs once that is fixed. Tell the owner in one line.`);
}
if (took.length) {
  const { hadText } = await import('./lib/takeover.mjs');
  parts.push(`This session had another id until now (/clear or /resume gave it this one), and what it had is its own still: ${took.map((t) => hadText(t.had)).join('; ')}. The watch of the old id ends by itself: while a worker of this session runs, start one again in the background, broker.mjs --watch --once --fresh, which says all that is open.`);
}
if (handoff) parts.push(handoff);
if (nameNote) parts.push(nameNote);
try {
  const note = masterNotes(input.cwd);
  if (note) parts.push(note);
} catch {}
try {
  // At the master's start, fresh or resumed; once per auto-disable (fullscreenNote), never at a /clear or compaction.
  const note = process.env.ONSCOPE_MASTER && ['startup', 'resume'].includes(input.source ?? 'startup') ? fullscreenNote() : '';
  if (note) parts.push(note);
} catch {}
// writeSync: process.stdout to a pipe is async on macOS, so an exit right after write() could cut it.
if (parts.length) writeSync(1, JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: parts.join('\n\n') } }));
