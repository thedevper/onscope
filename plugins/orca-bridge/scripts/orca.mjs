#!/usr/bin/env node
// orca-bridge: the onscope master in a tab of Orca's project for the master folder (onscope #616; README.md).
//   node orca.mjs open [--dry-run]      open the master there; --dry-run prints the tab's command and calls Orca for nothing
//   node orca.mjs open --resume [<session id>] [--dry-run]   the same on an earlier master conversation (#1107): the id,
//                                       else the one master-session.json recorded, else the newest titled onscope-master,
//                                       with the permission mode it last ran with
//   node orca.mjs restart [--fresh] [--dry-run] [--owner-asked]   run by the master itself: it comes back in a new tab
//                                       there on the same conversation, or with --fresh as a new session (onscope's
//                                       restart.mjs --self records its handoff first, #1278); never while its input box
//                                       holds a draft (#1239), and with a box that cannot be read only with
//                                       --owner-asked
//   node orca.mjs bot install <template> [--bot <name>] [--dry-run]   a read-only bot template (bots/) as an Orca
//                                       automation; --dry-run prints the orca call and runs nothing
// Run open from a session that is not the master, after onscope's master is set up (`worker.mjs --master-settings` in the
// master folder). Exit 0 opened (or printed), 1 not, 2 (restart --fresh only) Orca did not say whether the tab opened.
//
// Standalone: Node's own modules only, nothing imported from onscope, so onscope runs as before without this plugin.
// What it needs from onscope is its documented data (<config>/onscope/master-settings.json, master-session.json,
// <config>/sessions/) and the start line its stable copy <config>/onscope/bin/worker.mjs --master-settings prints.
//
// With the ORCA_* names every Orca terminal has, Orca's PermissionRequest hook in settings.json decides a request itself,
// beside onscope's broker (README, "Who decides a permission request"). So the master's tab drops what Orca adds to its
// own login environment before claude starts, and keeps the rest: the owner's exports stay as in any terminal.
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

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
  // The tab's pane key, under a name the unset leaves: a restart finds the master's own tab by it (#1345).
  'ONSCOPE_ORCA_PANE=${ORCA_PANE_KEY-}; export ONSCOPE_ORCA_PANE',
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
  // `refused`: Orca did not do it (no CLI, or its own ok: false). After any other failure (a timeout, a crash, an answer
  // of another shape) it may have done it all the same.
  if (r.error?.code === 'ENOENT') throw Object.assign(new Error(`Orca's CLI is not at ${ORCA}: install Orca (orca-bridge README)`), { refused: true });
  if (r.error) throw new Error(`${what} did not run: ${r.error.message}`);
  let d;
  try {
    d = JSON.parse(r.stdout);
  } catch {
    throw new Error(`${what} failed (exit ${r.status}): ${(r.stderr || r.stdout).trim().split('\n')[0] || 'no output'}`);
  }
  if (d?.ok !== true) throw Object.assign(new Error(`${what} failed: ${d?.error?.message ?? JSON.stringify(d?.error ?? d).slice(0, 300)}`), { refused: d?.ok === false });
  if (!d.result) throw new Error(`${what} answered ok with no result`);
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
  let t;
  try {
    t = orca(['terminal', 'create', '--worktree', `path:${at}`, '--title', TITLE, '--command', line, '--focus']).terminal;
  } catch (e) {
    throw Object.assign(e, { maybeOpened: !e.refused }); // a call before this one opens nothing, whatever it said
  }
  return `tab "${TITLE}" in project ${repo?.displayName ?? folder}${found ? '' : ' (added it to Orca as a folder project)'}${repo?.hiddenAt ? ' (the project is hidden in Orca\'s sidebar: show it there)' : ''}, terminal ${t?.handle ?? 'unknown'}`;
}

const SESSION_ID = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;

// onscope's start line with `flags` and, given a `sid`, `--resume <sid>` put in: before and after its own words, as a
// restart does.
function resumeLine(begin, flags, sid) {
  const tail = ' --name onscope-master';
  if (!begin.endsWith(tail) || !/^claude /.test(begin)) throw new Error(`onscope's start line is not claude … --name onscope-master: ${begin}`);
  return `claude ${[...flags, begin.slice('claude '.length, -tail.length)].join(' ')}${sid ? ` --resume ${sid}` : ''}${tail}`;
}

// An earlier master conversation of `folder`, from Claude Code's transcripts (<config>/projects/<folder, every
// character but a letter or digit as "-">/<session id>.jsonl): `id` when given (it must have a transcript there), else
// the one master-session.json recorded, else the newest transcript titled onscope-master. Its permission mode is the
// last permission-mode line of the transcript, kept as `--permission-mode <mode>` (a plain word only). Only a session
// id is read (a recorded one that is not is passed over), and a transcript only from its end (#1122): a live master's
// passes 300 MB, more than one string holds.
export function resumeTarget(cfg, folder, master, id) {
  const dir = join(cfg, 'projects', real(folder).replace(/[^A-Za-z0-9]/g, '-'));
  const file = (sid) => join(dir, `${sid}.jsonl`);
  if (id !== undefined && !SESSION_ID.test(id)) throw new Error(`"${id}" is not a session id`);
  if (id !== undefined && !existsSync(file(id))) throw new Error(`no conversation ${id} in ${dir}`);
  let sid = id ?? (SESSION_ID.test(master ?? '') && existsSync(file(master)) ? master : undefined);
  if (sid === undefined) {
    let names = [];
    try {
      names = readdirSync(dir).filter((f) => f.endsWith('.jsonl') && SESSION_ID.test(f.slice(0, -6)));
    } catch {}
    const newest = names
      .map((f) => {
        try {
          return { f, t: statSync(join(dir, f)).mtimeMs };
        } catch {} // a dangling link, or removed mid-scan
      })
      .filter(Boolean)
      .sort((a, b) => b.t - a.t);
    sid = newest.map(({ f }) => f.slice(0, -6)).find((s) => lastAfter(file(s), '"customTitle":"')?.startsWith('onscope-master"'));
  }
  if (sid === undefined) throw new Error(`no earlier master conversation for ${folder} in ${dir}; name one with --resume <session id>`);
  const mode = /^[A-Za-z]+(?=")/.exec(lastAfter(file(sid), '"type":"permission-mode","permissionMode":"') ?? '')?.[0];
  return { sid, flags: mode ? ['--permission-mode', mode] : [] };
}

// The text just after the last `needle` (ASCII) in a file, read backwards in 1 MB chunks, else undefined.
function lastAfter(path, needle, n = 80) {
  let fd;
  try {
    fd = openSync(path, 'r');
    const size = fstatSync(fd).size;
    const keep = needle.length + n;
    for (let end = size; end > 0; ) {
      const start = Math.max(0, end - (1 << 20));
      const buf = Buffer.alloc(Math.min(size, end + keep) - start);
      readSync(fd, buf, 0, buf.length, start);
      const at = buf.toString('latin1').lastIndexOf(needle);
      if (at >= 0) return buf.subarray(at + needle.length, at + keep).toString('utf8');
      end = start;
    }
  } catch {
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// `resume`: true for the last master conversation, or a session id.
export function open({ dryRun = false, resume } = {}) {
  if (process.env.ONSCOPE_MASTER) throw new Error('this is the master; to bring it back in Orca on this conversation, run orca.mjs restart');
  const { D, folder, live, master } = masterSetup();
  if (master && live.some((s) => s.sessionId === master)) throw new Error(`the master already runs (session ${master}); use it, or quit it first`);
  let start = startLine(D, folder);
  let what = 'the master';
  if (resume !== undefined && resume !== false) {
    const { sid, flags } = resumeTarget(configDir(), folder, master, resume === true ? undefined : resume);
    if (live.some((s) => s.sessionId === sid)) throw new Error(`session ${sid} already runs; use it, or quit it first`);
    start = resumeLine(start, flags, sid);
    what = `the master on session ${sid}${flags.length ? ` (${flags.join(' ')})` : ''}`;
  }
  const line = cleanLine(start, process.env.CLAUDE_CONFIG_DIR);
  if (dryRun) return `would open ${what} in Orca, in ${folder}, with: ${line}`;
  return `opened ${what} in Orca: ${openTab(folder, line)}`;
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

// The first step of a fresh restart's tab, before waitOld: with no claude on the PATH the new master would start with, it
// says so and ends there, so the old master is not ended with none to follow it.
const HAS_CLAUDE = `( ${CLEAN}; command -v claude ) >/dev/null 2>&1 || { echo "onscope: claude is not on this tab's PATH, so the old master was left running and no new one was started"; exit 1; }`;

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

// What Claude Code's input box holds on a screen read: 'draft', 'maybe', 'empty' or 'unread'. The same function as in onscope's
// skills/master/scripts/lib/input-box.mjs, which says how the box is drawn (tests/orca-bridge/orca.test.mjs keeps the
// two equal).
export function boxState(lines, screen) {
  // A row without its colours and, unless `all`, without its dim text (SGR 2, until 0 or 22). The 2 of a colour
  // (38;5;2, 48;2;r;g;b, 58:2::r:g:b) is not dim.
  const row = (line, all) => {
    let dim = false;
    return String(line).split(/(\x1b\[[0-9;:]*m)/).map((part) => {
      const sgr = /^\x1b\[([0-9;:]*)m$/.exec(part);
      if (!sgr) return dim && !all ? '' : part;
      for (const code of sgr[1].replace(/\b[345]8(?::[\d:]*|;5;\d*|;2;;?\d*;\d*;\d*)/g, '38').split(';')) {
        if (code === '2') dim = true;
        else if (code === '22' || code === '' || code === '0') dim = false;
      }
      return '';
    }).join('').trimEnd();
  };
  const raw = lines.map((l) => row(l, true));
  const bottom = raw.findLastIndex((r) => /^─{10,}$/.test(r));
  const rules = raw.flatMap((r, i) => (i < bottom && /^─{3,}.*─$/.test(r) ? [i] : []));
  const top = rules.at(-1) ?? -1;
  if (top < 0 || bottom - top < 2) return 'unread';
  if (/↑ \d+ more/.test(raw[top])) return 'draft';
  const prompt = (i) => /^[❯!]/.test(raw[i]);
  if (!prompt(top + 1)) return 'unread';
  if (rules.filter((i) => prompt(i + 1)).length > 1) return 'draft'; // two boxes: which one is live is not known
  if (raw.slice(Math.max(0, top - 3), top).some((r) => /\bdraft stashed\b/.test(r))) return 'draft';
  // Upwards from the box to the first row of the turn itself (a tool, its output, the spinner): a waiting message.
  for (let i = top - 1; i >= 0 && !/^\s*[⏺●⎿·✢✳✶✻✽*]/.test(raw[i]) && !rules.includes(i); i--) if (/^[❯!] ?\S/.test(raw[i])) return 'draft';
  const all = raw.slice(top + 1, bottom).filter((r) => r.trim());
  if (all[0].startsWith('!') || /Press up to edit queued messages|\[(?:Pasted text|Image)\b/.test(all.join(' '))) return 'draft';
  const typed = lines.slice(top + 1, bottom).map((l) => row(l, screen !== 'colours')).filter((r) => r.trim());
  const text = typed.join('\n').replace(/^[❯!]/, '').trim(); // a dim prompt sign is gone already
  if (!text) return 'empty';
  if (screen === 'colours' || typed.length > 1) return 'draft';
  if (screen === 'cut') return 'empty';
  return /^Try "[^"]*["…]$/.test(text) ? 'maybe' : 'draft';
}

// The pane of the tab this master runs in, as Orca's terminal list names one (<tabId>:<leafId>): Orca's ORCA_PANE_KEY,
// or the copy the clean line keeps, since it unsets the ORCA_* names. Unknown inside a multiplexer, whose server may
// hand on the key of the tab it was started in.
const ownPane = (env) => (env.TMUX || env.STY || env.ZELLIJ ? undefined : env.ORCA_PANE_KEY || env.ONSCOPE_ORCA_PANE || undefined);

// The input box of the master in `folder` (#1239), as boxState says it, and the titles of the tabs that hold a draft.
// Orca cuts what is typed there out of the screen it gives and names it `draft` (Orca 1.4.316, 2026-12-22); a hint and a
// shell-mode draft stay in the screen. Only the tabs of the folder that still run a claude count (Orca drops
// agentIdentity once it ended). The restart ends only the master, so when exactly one of them is the master's own pane
// only that one is read (#1345); else any of them may be it: a draft in any is a draft, and it is empty only when each
// one's box is.
function masterBox(folder, pane) {
  try {
    const all = orca(['terminal', 'list']).terminals.filter((t) => t?.connected && t.agentIdentity === 'claude' && typeof t.worktreePath === 'string' && real(t.worktreePath) === real(folder));
    const own = all.filter((t) => pane && `${t.tabId}:${t.leafId}` === pane);
    const tabs = own.length === 1 ? own : all;
    const states = tabs.map(({ handle }) => {
      try {
        const s = orca(['terminal', 'read', '--terminal', handle, '--screen']).terminal;
        return s?.draft ? 'draft' : s?.source === 'screen' && Array.isArray(s.tail) ? boxState(s.tail, 'cut') : 'unread';
      } catch {
        return 'unread'; // this tab only: a draft in another still counts
      }
    });
    const box = states.includes('draft') ? 'draft' : states.length && states.every((s) => s === 'empty') ? 'empty' : 'unread';
    // A title only, with control and format characters out: it goes to a terminal.
    const drafts = tabs.filter((_, i) => states[i] === 'draft').map((t) => `tab "${String(t.title || 'untitled').replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 80)}"`);
    return { box, drafts };
  } catch {
    return { box: 'unread' }; // Orca did not answer
  }
}

const psOf = (pid, field) => spawnSync('/bin/ps', ['-ww', '-o', `${field}=`, '-p', String(pid)], { encoding: 'utf8' }).stdout ?? '';

// The master, run from inside itself (onscope #644): brings it back in a new Orca tab on the same conversation, as
// onscope's restart.mjs --self does in tmux or cmux. Its own session record is found by its claude process (the nearest
// ancestor with a running record: after a /clear the record follows the conversation, CLAUDE_CODE_SESSION_ID may not).
// onscope's start line with this claude's permission and model flags and --resume <its session id>, Orca's variables
// cleaned (cleanLine), after the tab has ended this master (waitOld). Returns what it did. `fresh` (#1278): the same
// without --resume, so a new session starts; its handoff record is the caller's (onscope's restart.mjs), and exit code 2
// tells it that Orca gave no clear answer, so the tab may still open and need that record.
export function restart({ dryRun = false, ownerAsked = false, fresh = false } = {}) {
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
  if (!SESSION_ID.test(String(sid))) throw new Error(`this master's session record (pid ${own.pid}) names no session id, so it cannot be resumed; nothing was opened`);
  if (master && master !== sid && live.some((s) => s.sessionId === master)) throw new Error(`another master runs (session ${master}); this session is not the recorded master, so nothing was opened`);
  const start = typeof own.procStart === 'string' ? words(own.procStart) : psStart(own.pid);
  if (!/^[A-Za-z0-9: ]+$/.test(start)) throw new Error(`the start time of this master's process (pid ${own.pid}) could not be read, so it cannot be ended safely; nothing was opened`);
  // Read before anything is written, and again just before the tab opens: onscope's start line takes a while.
  const look = () => {
    const { box, drafts } = dryRun ? { box: 'empty' } : masterBox(folder, ownPane(process.env));
    if (box === 'draft') throw new Error(`the input box holds an unsent draft, text that looks like one, or a sent message still waiting its turn, in ${drafts.join(' and ')}, and a restart could lose it; nothing was opened. Ask the owner to send, copy or clear it there, then restart on their next message`);
    if (box === 'unread' && !ownerAsked) throw new Error('the input box could not be read, so an unsent draft there could be lost; nothing was opened. Tell the owner in one line, and once they answer with a yes run it again with --owner-asked');
  };
  look();
  const settings = join(D, 'master-settings.json');
  const before = readFileSync(settings, 'utf8');
  const begin = startLine(D, folder);
  const wrote = readFileSync(settings, 'utf8');
  const next = resumeLine(begin, keptFlags(psOf(own.pid, 'command')), fresh ? undefined : sid);
  const wait = waitOld(own.pid, start);
  const line = cleanLine(next, process.env.CLAUDE_CONFIG_DIR, fresh ? `${HAS_CLAUDE}; ${wait}` : wait);
  if (dryRun) return `would restart the master in Orca, in ${folder}, ${fresh ? 'as a fresh session' : `on session ${sid}`}, with: ${line}`;
  try {
    look();
  } catch (e) {
    // The running master keeps the settings file it started with, unless someone else wrote it since.
    // A put-back that fails is said after why nothing was opened, never instead of it.
    try {
      if (wrote !== before && readFileSync(settings, 'utf8') === wrote) {
        const tmp = `${settings}.${process.pid}.tmp`;
        writeFileSync(tmp, before, { mode: statSync(settings).mode & 0o777 });
        renameSync(tmp, settings);
      }
    } catch (back) {
      throw new Error(`${e.message}. ${settings} could not be put back as it was: ${back.message}`);
    }
    throw e;
  }
  let tab;
  try {
    tab = openTab(folder, line);
  } catch (e) {
    if (!fresh || !e.maybeOpened) throw e;
    throw Object.assign(new Error(`${e.message}. Orca did not say whether the tab opened: if it did, it ends this master (pid ${own.pid}) in about 2 s and starts a fresh one there; look at Orca before another restart`), { exitCode: 2 });
  }
  return `restarting the master in Orca: ${tab}. In about 2 s it ends this master (pid ${own.pid}) and starts it there again ${fresh ? 'as a fresh session' : `with --resume ${sid}`}; this turn ends here. The old tab stays at its shell: close it once the new one is up.`;
}

// A read-only bot template (bots/<id>.json, README "Morning report bot") as the `orca automations create` arguments that
// install it: its schedule, in its time zone, with its prompt, whose one command has {file} set to the file the template
// reads (`reads`, a name in <config>/onscope/). It runs on a bot of the owner's (`bot`) or else as a claude automation in
// the master folder. Orca has no file it loads a template from, so this is the install. Returns the template and the args.
const BOTS = join(dirname(fileURLToPath(import.meta.url)), '..', 'bots');
export function botArgs(id, { bot, folder, D }) {
  if (!/^[a-z0-9-]+$/.test(String(id))) throw new Error(`no bot template "${id}"`);
  const t = readJson(join(BOTS, `${id}.json`));
  if (!t?.readOnly || ![t.command, t.prompt, t.reads, t.schedule?.cron, t.schedule?.timezone].every((v) => typeof v === 'string') || !/^[\w.-]+$/.test(t.reads)) throw new Error(`no read-only bot template "${id}" in ${BOTS}`);
  const file = join(D, t.reads);
  if (/["'$`\\\x00-\x1f\x7f]/.test(file)) throw new Error(`the path ${JSON.stringify(file)} holds a quote, $, \`, \\ or a control character, which the template's command cannot hold`);
  // A function replacer: the command's own $ signs are never read as replacement patterns ($&, $').
  const prompt = t.prompt.replace('{command}', () => t.command.replace('{file}', () => file));
  const where = bot ? ['--bot', bot] : ['--provider', 'claude', '--workspace', `path:${real(folder)}`];
  // "local": this Mac's own zone, named for Orca, since the launchd job that writes the report runs on the Mac's clock.
  const zone = t.schedule.timezone === 'local' ? Intl.DateTimeFormat().resolvedOptions().timeZone : t.schedule.timezone;
  return { t, zone, args: ['automations', 'create', '--name', t.name, '--trigger', t.schedule.cron, '--timezone', zone, '--prompt', prompt, ...where] };
}

const shellQuote = (a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);

// Installs a bot template in Orca, once: an automation of the same name already there is left as it is.
export function installBot(id, { bot, dryRun = false } = {}) {
  if (bot !== undefined && !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/.test(bot)) throw new Error(`"${bot}" is not a bot name`);
  const { D, folder } = masterSetup();
  const { t, zone, args } = botArgs(id, { bot, folder, D });
  if (dryRun) return `would run: orca ${args.map(shellQuote).join(' ')}`;
  if ((orca(['automations', 'list']).automations ?? []).some((a) => a?.name === t.name)) return `Orca already has the automation "${t.name}"; left as it is`;
  const made = orca(args);
  return `installed "${t.name}" as a scheduled automation in Orca (${t.schedule.cron} ${zone}), automation ${made?.automation?.id ?? made?.id ?? 'unknown'}. Find it on Orca's Automations page, not in the Bots list (Orca's bots are made in the app).`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const usage = 'usage: node orca.mjs open [--resume [<session id>]] [--dry-run] | restart [--fresh] [--dry-run] [--owner-asked] | bot install <template> [--bot <name>] [--dry-run]\n';
  let a;
  try {
    a = parseArgs({ allowPositionals: true, options: { 'dry-run': { type: 'boolean' }, 'owner-asked': { type: 'boolean' }, fresh: { type: 'boolean' }, bot: { type: 'string' }, resume: { type: 'boolean' } } });
  } catch {}
  const [cmd, ...pos] = a?.positionals ?? [];
  const dryRun = !!a?.values['dry-run'];
  const resume = a?.values.resume;
  const isBot = cmd === 'bot' && pos[0] === 'install' && pos.length === 2 && !resume;
  // open --resume takes one optional session id; nothing else takes a positional.
  const isOpen = cmd === 'open' && pos.length <= (resume ? 1 : 0);
  if (!a || !(isBot || isOpen || (cmd === 'restart' && !pos.length && !resume)) || (!isBot && a.values.bot !== undefined) || (cmd !== 'restart' && (a.values['owner-asked'] || a.values.fresh))) {
    process.stderr.write(usage);
    process.exit(1);
  }
  try {
    process.stdout.write(`${isBot ? installBot(pos[1], { bot: a.values.bot, dryRun }) : cmd === 'open' ? open({ dryRun, resume: resume ? (pos[0] ?? true) : undefined }) : restart({ dryRun, ownerAsked: !!a.values['owner-asked'], fresh: !!a.values.fresh })}\n`);
  } catch (e) {
    process.stderr.write(`orca.mjs: ${e.message}\n`);
    process.exit(e.exitCode ?? 1);
  }
}
