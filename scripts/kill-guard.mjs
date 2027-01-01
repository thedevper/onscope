#!/usr/bin/env node
// PreToolUse guard on Bash (#805): a pkill or killall by pattern that would reach a claude process, or any process
// outside this session's own process tree, is refused in every permission mode. A worker's sub-agent once ran
// pkill -f 'go test|…|User|…' to stop its own test run; User matched every /Users/… command line and every Claude
// Code session on the machine went down, the master too.
//
// How: the line is read with shell-words (wrappers, sh -c, eval, a shell's here-document, and the literal text or words the
// runners of runText run: trap, su, flock, setsid, watch, tmux, find -exec, …); each pkill is run again as
// pgrep with the same words, each killall as killall -s (macOS: a dry run) or, elsewhere, an exact process-name match. The
// session's tree is everything whose nearest claude ancestor is the guard's own (a child session's processes are not this one's).
// A line whose target the guard cannot read passes and is logged as passed-unread (owner, 2027-01-01): a word the shell
// expands, and the tool named where no command this guard reads runs it.
// Threat model: a session's own careless pkill or killall by pattern, written in one Bash call, on macOS and Linux
// (procps pkill, psmisc killall; tests/kill-guard.test.mjs runs on both, #938). It is not a sandbox. A process is
// known by the name its kernel keeps, as pkill and killall know it: on Linux one that renames itself (Node names its
// main thread node-MainThread) goes by that name; Claude Code's own claude keeps claude there.
// #1025: a plain kill reads its literal pids too (killPid below; a process group -<pgid> by its leader): pid 1, -1, launchd, claude daemon run, any claude
// process and another user's process are refused, grant or not; the owner's kill grant (scripts/kill-grant.mjs) lets
// the master's one `kill [-<signal>] <pid>` of exactly the granted process through once; any other kill of the user's
// own processes runs as before.
// On Windows (#1366), where nothing lists what a kill by name reaches, every pkill, killall, tskill and taskkill /IM is
// refused, but for one with a word the shell expands ("$X"), which passes as unread; kill <pid> and taskkill /PID are read by the Windows process list; no kill grant.
// Not covered: a kill hidden in code (python3 -c, node -e, awk, a script file, PowerShell or cmd text), in a variable or a
// substitution's output (kill $(pgrep …), kill $PID), behind a pipe or in xargs' input, in a here-document's $(…),
// or handed to a runner that is not in runText (ssh localhost, git rebase -x, npx -c, make CMD=…, env -S '…'),
// on Windows wmic process … delete|terminate and start taskkill from the Bash tool, and a deliberate bypass.
// Refused though harmless: a runner named by its path whose program's words quote a kill (/usr/bin/nohup git commit -m 'pkill -f x').
// A job started with & in an earlier Bash call is reparented to init once that call's shell exits, so a pkill of it by
// pattern is refused: kill its PID.
import { spawnSync } from 'node:child_process';
import { readlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { basename, join } from 'node:path';
import { guardLog } from './lib/guard-log.mjs';
import { readJson, readStdin } from './lib/io.mjs';
import { dataDir, real } from './lib/paths.mjs';
import { withLock } from './lib/lock.mjs';
import { GRANTS_FILE, grantsOf, isClaudeExe, liveGrants, neverWhy, pid1Why, processOf, record, sameProcess, winWhy } from './lib/kill-grant.mjs';
import { powershellAnswer } from './powershell-guard.mjs';
import { progName as programOf, SHELLS, WIN, WRAPPERS, shellBody, shellWords, skipWrapper, subEnd, wrapperFlag } from './shell-words.mjs';

// Named with quotes or backslashes taken out (p'k'ill, \\pkill), as the shell reads it, in any case: macOS finds PKILL
// on its case-blind disk. On Linux such a spelling is no command, and is read as the lower-case one all the same.
// On Windows (#1366) its own kill commands too; there every kill by name is refused, since nothing lists what it reaches.
const TOOLS = WIN ? 'pkill|killall|taskkill|tskill' : 'pkill|killall';
const MENTIONS = new RegExp(TOOLS, 'i');
const TOOL = new RegExp(`^(${TOOLS})$`);
const mentions = (s) => MENTIONS.test(s.replace(/[\\'"]/g, ''));
const progName = (t) => programOf(t).toLowerCase();
const isClaude = (comm) => /(^|\/)claude( |$)/i.test(comm) || /\/claude\/versions\//.test(comm);
// Linux keeps 15 characters of a name and no path, so a claude started by its versions path is named 2.1.x there: its
// executable (readable for the user's own processes) is read too, a native install's versions/<v> or npm's claude.exe,
// " (deleted)" after it once an update has replaced the file (#938). It only marks the process as a claude: kill-all
// matches the kernel's name (comm), as killall does.
export { isClaudeExe };
export function exeLink(pid) {
  try {
    return readlinkSync(`/proc/${pid}/exe`);
  } catch {
    return ''; // gone, or another user's
  }
}
const isClaudeProc = (p) => isClaude(p.comm) || Boolean(p.exe);

// Every process: pid -> { ppid, comm, exe }, exe only for a claude Linux names otherwise. ps -A -o works on macOS and
// Linux (procps). platform and exeOf are for tests.
export function processTable({ platform = process.platform, exeOf = exeLink } = {}) {
  const r = spawnSync('ps', ['-A', '-o', 'pid=,ppid=,comm='], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ps failed: ${r.error?.message ?? r.stderr}`);
  const t = new Map();
  for (const l of r.stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l);
    if (!m) continue;
    const comm = m[3].trim();
    const exe = platform === 'linux' && !isClaude(comm) ? exeOf(+m[1]) : '';
    t.set(+m[1], { ppid: +m[2], comm, ...(exe && isClaudeExe(exe) && { exe }) });
  }
  return t;
}

// The ancestors of pid, nearest first, up to init.
function* ancestors(t, pid) {
  for (let p = t.get(pid)?.ppid, n = 0; p > 1 && n < 200; p = t.get(p)?.ppid, n++) yield p;
}

// The nearest claude process above pid, or 0.
export function sessionRoot(t, pid) {
  for (const p of ancestors(t, pid)) if (isClaudeProc(t.get(p) ?? { comm: '' })) return p;
  return 0;
}

// Why pid must not be killed from a session rooted at root, or '' when it is the session's own.
// A child session's processes are its own, not this one's: pid's nearest claude ancestor must be root itself.
export function outside(t, pid, root) {
  const p = t.get(pid);
  if (!p) return ''; // gone since the match
  if (isClaudeProc(p)) return `${pid} is a claude process (${p.exe ?? p.comm})`;
  if (root && sessionRoot(t, pid) === root) return '';
  return `${pid} (${p.comm}) is outside this session's process tree`;
}

const FIND_EXEC = /^-(exec|execdir|ok|okdir)$/;
// Programs that run their argument text as a command line on this machine (#861 review).
const RUNS_TEXT = /^(tmux|screen|watch|concurrently|parallel|script|entr|nodemon|flock|su|runuser|expect|gdb|lldb|unbuffer|nohup|setsid|caffeinate|chronic|ts-node|tsx|dtach|abduco|zellij|byobu|osascript|launchctl|at|batch|crontab|systemd-run|start-stop-daemon|daemonize)$/;
// A wrapper or shell named by its path (/usr/bin/env, /usr/bin/sudo) is that program; only a word in program place.
const byName = (x) => (x && !x.dyn && x.t.includes('/') && Object.hasOwn(WRAPPERS, basename(x.t)) ? { ...x, t: basename(x.t) } : x);
// zsh runs =pkill as the pkill its PATH names (#1201), a wrapper too (=sudo kill 1); bash finds no such command.
const unEquals = (w) => (w?.[0]?.src?.startsWith('=') ? [{ ...w[0], t: w[0].t.slice(1), src: w[0].src.slice(1) }, ...w.slice(1)] : w);
const unwrap = (w) => {
  let r = skipWrapper(w, () => true);
  while (!r.uncertain && unEquals(r.w) !== r.w) r = skipWrapper(unEquals(r.w), () => true);
  return r;
};
// The same, and past each wrapper named by its path (/usr/bin/env kill 1, #1201), each shown to onPath first.
const unwrapNamed = (w, onPath = () => {}) => {
  let r = unwrap(w);
  while (!r.uncertain && r.w?.length && byName(r.w[0]) !== r.w[0]) {
    onPath(r.w);
    r = unwrap([byName(r.w[0]), ...r.w.slice(1)]);
  }
  return r;
};
// A word the shell expands where pgrep would read it as it is: ~ and zsh's =cmd at its start, or a { } brace.
const expands = (x) => x.dyn || x.sub || x.glob || x.br || /^[~=]/.test(x.src ?? x.t);
// What the shell puts in place of a substitution or find's {} is not known: such a word is read as one with a variable.
const UNKNOWN = '"${_}"';
function literal(x) {
  if (!x.sub || !x.src) return x;
  let s = '';
  for (let i = 0; i < x.src.length; i++) {
    const open = /^(?:[$<>]\(|`)/.exec(x.src.slice(i, i + 2))?.[0];
    if (x.src[i] === '\\') s += x.src.slice(i, ++i + 1);
    else if (open) {
      i = subEnd(x.src, i + open.length, open === '`' ? '`' : ')');
      s += '${_}';
    } else s += x.src[i];
  }
  return shellWords(s)[0]?.w[0] ?? x;
}

// The text a command runs as a command line of its own, read for a kill as the line is (#1033): a shell's -c text,
// eval's words, trap's action, what xargs, watch or parallel run, find's -exec … ;, and a program that runs its argument
// text (RUNS_TEXT: su -c, tmux, flock -c, setsid, …), each of its words and its words after its leading flags (a kill
// later among another program's words is that program's: flock f npm test -- kill 1). A reader's words stay text
// (echo kill 1, git commit -m "kill 1").
function runText(w) {
  const name = progName(w[0].t);
  const a = w.slice(1).map(literal);
  // eval, watch and parallel join their words into a shell line; the others run them as argv, so each word
  // stays one word there, as written (xargs sh -c 'kill 1').
  const text = (ws) => ws.map((x) => x.t).join(' ');
  const argv = (ws) => ws.map((x) => x.src ?? `'${x.t.replace(/'/g, "'\\''")}'`).join(' ');
  if (SHELLS.test(name)) {
    // A body with an expansion is read too, for what it holds beside it (sh -c "kill 123 $X").
    const b = shellBody([w[0], ...a]);
    return b ? [b.t] : [];
  }
  if (name === 'eval') return [text(a[0]?.t === '--' ? a.slice(1) : a)];
  // flock [options] <file> <command …> or <file> -c '<command>'; -w and -E take a value.
  if (name === 'flock') {
    while (a[0]?.t.startsWith('-')) if (/^(-[wE]|--(timeout|wait|conflict-exit-code))$/.test(a.shift().t)) a.shift();
    const rest = a.slice(1);
    return /^(-c|--command)$/.test(rest[0]?.t ?? '') ? [rest[1]?.t ?? ''] : [argv(rest)];
  }
  if (name === 'trap') return a.filter((x) => x.t !== '--').slice(0, 1).map((x) => x.t);
  if (name === 'xargs' || name === 'watch' || name === 'parallel') {
    // A flag it does not know is passed over too, never read as the program (xargs --null -n 1 kill 1).
    while (a[0]?.t.startsWith('-')) wrapperFlag(name, a.shift(), a);
    return [name === 'xargs' ? `${argv(a)} ${UNKNOWN}` : text(a)]; // xargs adds words of its input
  }
  if (name === 'find') {
    const out = [];
    a.forEach((x, i) => {
      if (!FIND_EXEC.test(x.t)) return;
      const e = a.findIndex((y, j) => j > i && /^[;+]$/.test(y.t));
      out.push(argv(a.slice(i + 1, e < 0 ? a.length : e).map((y) => (y.t === '{}' ? { src: UNKNOWN } : y))));
    });
    return out;
  }
  if (RUNS_TEXT.test(name)) {
    const i = a.findIndex((x) => !x.t.startsWith('-'));
    return [...new Set([...a.map((x) => x.t), ...(i < 0 ? [] : [argv(a.slice(i))])])];
  }
  return [];
}

// The word kill as the shell may join it: k'i'll, k\ill and k\<newline>ill are kill.
const mayKill = (s) => /kill/i.test(s.replace(/\\\n|[\\'"]/g, ''));

// Each command of a line, past its wrappers, and of the text a command on it runs: visit(words, raw). pkill and kill are
// both read by it. seen: the texts read, with their depth.
function walk(line, visit, depth = 0, seen = new Map()) {
  // A text already read at this depth or a lesser one was read then; read again, a chain of runners doubles per layer.
  const read = (t) => {
    if (seen.get(t) <= depth + 1) return;
    seen.set(t, depth + 1);
    walk(t, visit, depth + 1, seen);
  };
  // /usr/bin/nohup and its like are read as their bare name is, and by runText too, which passes an unknown option:
  // below, the innermost first, so each tail is read once.
  const paths = [];
  const onPath = (w) => paths.unshift(w);
  // A text a runner runs is read only when it may hold a kill, and to a fixed depth.
  if (depth && (depth > 8 || !mayKill(line))) return;
  for (const c of shellWords(line)) {
    // A wrapper's option that is not known: what follows is read from the tool's or a shell's name on (env -v pkill x).
    const past = (w) => {
      const r = unwrapNamed(w, onPath);
      if (!r.uncertain) return r.w;
      const i = w.findIndex((x) => !x.dyn && (TOOL.test(progName(x.t)) || SHELLS.test(progName(x.t))));
      return i < 0 ? undefined : unwrapNamed(w.slice(i)).w;
    };
    let w = past(c.w);
    // coproc runs the command after it, or after a NAME a compound command follows (coproc X { kill 1; }, coproc X if
    // kill 1; …), and a coproc inside its { … } is read the same way (coproc { coproc kill 1; }, #1122). function f { kill 1; }
    // holds its first command the same way.
    while (/^(coproc|function)$/.test(w?.[0]?.t) && !w[0].dyn) {
      const named = w[0].t === 'function' || (/^[A-Za-z_]\w*$/.test(w[1]?.t ?? '') && /^(\(|(\{|\[\[|if|while|until|for|case|select)$)/.test(w[2]?.t ?? ''));
      w = past(w.slice(named ? 2 : 1));
    }
    // sudo -s, sudo -i: the wrapper's own shell reads the here-document or here-string (sudo -s <<< 'kill 1').
    if (w && !w.length && c.body && c.w.some((x) => Object.hasOwn(WRAPPERS, basename(x.t)))) read(c.body);
    if (!w?.length || w[0].dyn) continue;
    runText(w).forEach(read);
    // A shell's here-document or here-string is its script (sh <<EOF … kill 1 … EOF).
    const name = progName(w[0].t);
    if (c.body && (SHELLS.test(name) || /^(su|source|\.)$/.test(name))) read(c.body);
    visit(w, c.raw);
  }
  for (const w of paths) runText(w).forEach(read);
}

// The pkill and killall commands of a line, as { prog, args } with literal args, or { unreadable } for one with a word the
// shell expands.
export function killCommands(line) {
  const out = [];
  walk(line, ([p, ...a], raw) => {
    const name = progName(p.t);
    // With no word after it, it kills nothing (the word alone among a runner's words).
    if (a.length && TOOL.test(name)) out.push(a.some(expands) ? { unreadable: raw } : { prog: name, args: a.map((x) => x.t) });
  });
  return out;
}

// A signal word as pkill reads it first, in any case: -9, -KILL, -sigterm, -io. A signal name made of pgrep's own flag
// letters (-io is SIGIO, not -i -o) must go, or pgrep would list fewer processes than pkill signals.
const SIGNAL = /^-(\d+|(sig)?(hup|int|quit|ill|trap|abrt|iot|emt|fpe|kill|bus|segv|sys|pipe|alrm|term|urg|stop|tstp|cont|chld|cld|ttin|ttou|io|poll|xcpu|xfsz|vtalrm|prof|winch|info|pwr|stkflt|usr1|usr2|rtmin(\+\d+)?|rtmax(-\d+)?))$/i;
// pkill's words as pgrep's: the signal word left out (macOS -9 / -KILL first, Linux --signal X). An unknown -WORD stays,
// so pgrep refuses it and the guard with it.
// Linux pkill takes its signal word anywhere, macOS only first.
// -n and -o (newest, oldest) leave out too, so every match is checked: pkill picks its one when it runs, and the guard's
// own pgrep would pick among other processes. Linux -c (count) leaves out, or pgrep would print a count, not PIDs.
export function pgrepArgs(args, platform = process.platform) {
  const a = [...args];
  const i = platform === 'darwin' ? (SIGNAL.test(a[0] ?? '') ? 0 : -1) : a.findIndex((x) => SIGNAL.test(x));
  if (i >= 0) a.splice(i, 1);
  // -n, -o (newest, oldest; Linux -c, count) narrow or change what pkill reaches, so pgrep lists without them, in any
  // bundle up to the first letter that takes a value (-nU root, -ou user, -nP 1); that letter's value is kept as is.
  const drop = platform === 'darwin' ? 'no' : 'noc';
  const takes = 'dFgGJMNPrstuU';
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--') break;
    if (a[i] === '--signal') a.splice(i--, 2);
    else if (/^--(signal=|newest$|oldest$)/.test(a[i]) || (platform !== 'darwin' && a[i] === '--count')) a.splice(i--, 1);
    else if (/^-[^-]/.test(a[i])) {
      let kept = '-';
      let j = 1;
      for (; j < a[i].length && !takes.includes(a[i][j]); j++) if (!drop.includes(a[i][j])) kept += a[i][j];
      const next = j === a[i].length - 1; // the value letter ends the word: its value is the next word
      kept += a[i].slice(j);
      if (kept === '-') a.splice(i--, 1);
      else {
        a[i] = kept;
        if (next) i++;
      }
    }
  }
  return a;
}

const failure = (r) => (r.error?.message ?? r.stderr ?? '').trim() || `exit ${r.status}`;

// taskkill's words: { pids, tree } or { error }. A flag is /X, or //X or -X as Git Bash needs it, in any case.
export function taskkillArgs(args) {
  const pids = [];
  let tree = false;
  for (let i = 0; i < args.length; i++) {
    const f = /^(?:\/\/?|-)([a-z]+|\?)$/i.exec(args[i])?.[1].toLowerCase();
    if (f === 'pid' && /^\d+$/.test(args[i + 1] ?? '')) pids.push(Number(args[++i]));
    else if (f === 't') tree = true;
    else if (f !== 'f' && f !== '?') return { error: `${args[i]} is not read by this guard, only /PID <number>, /F and /T` };
  }
  return { pids, tree };
}

// The PIDs a kill command would reach, or { error }.
function targets(k) {
  if (WIN) return { error: 'on Windows nothing can list what it reaches' };
  if (k.prog === 'pkill') {
    const r = spawnSync('pgrep', pgrepArgs(k.args), { encoding: 'utf8' });
    if (r.status === 1) return [];
    const pids = (r.stdout ?? '').split('\n').map((l) => /^\s*(\d+)/.exec(l)?.[1]).filter(Boolean).map(Number);
    if (r.status !== 0 || !pids.length) return { error: `pgrep could not list what it matches (${failure(r)})` };
    return pids;
  }
  if (process.platform === 'darwin') {
    const r = spawnSync('killall', ['-s', ...k.args], { encoding: 'utf8' });
    const pids = [...(r.stdout ?? '').matchAll(/^kill -\S+ (\d+)$/gm)].map((m) => +m[1]);
    if (r.status === 1 && !pids.length && /no matching processes/i.test(r.stderr ?? '')) return [];
    if (r.status !== 0 || !pids.length) return { error: `killall -s could not list what it matches (${failure(r)})` };
    return pids;
  }
  // Linux killall: signal and quiet flags only, then exact names (the kernel keeps 15 characters of a name).
  const names = [];
  for (let i = 0; i < k.args.length; i++) {
    const x = k.args[i];
    if (x === '-s' || x === '--signal') i++;
    else if (SIGNAL.test(x) || /^-[qvw]+$/.test(x) || x.startsWith('--signal=')) continue;
    else if (x.startsWith('-')) return { error: `killall option ${x} is not read by this guard` };
    else if (x.includes('/')) return { error: `killall by path (${x}) is not read by this guard` };
    else names.push(x.slice(0, 15));
  }
  return [...processTable()].filter(([, p]) => names.includes(basename(p.comm).slice(0, 15))).map(([pid]) => pid);
}

export function check(command) {
  return checkWhy(command).why;
}

// check's answer with the fixed id of the check that fired (rule), for the guard log: no why when the line passes, and
// passed-unread as its rule when it names a tool but a target, or every one, was not read.
export function checkWhy(command) {
  if (!mentions(command)) return { why: '' };
  const all = killCommands(command);
  let kills = all.filter((k) => !k.unreadable);
  const pass = { why: '', ...((!kills.length || kills.length < all.length) && { rule: 'passed-unread' }) };
  for (const k of kills.filter((x) => x.prog === 'taskkill')) {
    const { error, pids, tree } = taskkillArgs(k.args);
    if (error) return { why: `taskkill ${k.args.join(' ')}: ${error}`, rule: 'target-unread' };
    try {
      const why = winWhy(pids, { tree, command });
      if (why) return { why: `taskkill ${k.args.join(' ')} would reach ${why}`, rule: 'never-kill' };
    } catch (err) {
      return { why: `the kill guard could not read the process (${err.message})`, rule: 'process-unread' };
    }
  }
  kills = kills.filter((x) => x.prog !== 'taskkill');
  if (!kills.length) return pass;
  const found = kills.map((k) => ({ k, pids: targets(k) }));
  const bad = found.find((f) => f.pids.error);
  if (bad) return { why: `${bad.k.prog} ${bad.k.args.join(' ')}: ${bad.pids.error}`, rule: 'target-unread' };
  // One table, read after every match, so a process started meanwhile is in it, not taken for gone.
  const t = processTable();
  const root = sessionRoot(t, process.pid);
  for (const { k, pids } of found) {
    // The claude processes first: they are what the guard is for.
    const why = pids.map((pid) => outside(t, pid, root)).filter(Boolean).sort((a, b) => /claude process/.test(b) - /claude process/.test(a));
    if (why.length) return { why: `${k.prog} ${k.args.join(' ')} would reach ${why.slice(0, 3).join('; ')}${why.length > 3 ? ` and ${why.length - 3} more` : ''}`, rule: 'outside-session' };
  }
  return pass;
}

// #1025: the literal pids of each plain kill on the line (kill, /bin/kill, after a wrapper, in the text a runner runs),
// as numbers; a pid not written as a number ($PID, %1, $(pgrep …)) is not read. kill -l and -L list signals and kill
// nothing.
export function killPids(line, depth, seen) {
  const out = [];
  walk(line, (w) => {
    // macOS finds /bin/KILL on its case-blind disk, as it finds PKILL.
    if (progName(w[0].t) !== 'kill') return;
    const a = w.slice(1);
    let i = 0;
    if (/^-[lL]$/.test(a[0]?.t ?? '')) return;
    if (/^(-[sn]|--signal)$/.test(a[0]?.t ?? '')) i = 2;
    else if (/^-./.test(a[0]?.t ?? '') && a[0].t !== '--' && a.length > 1) i = 1;
    // Signal 0 only asks whether the process is alive.
    if ((i === 2 ? a[1]?.t : i === 1 ? a[0].t.slice(1) : '') === '0') return;
    if (a[i]?.t === '--') i++;
    // The shell reads +690 as 690, and a quoted ' 1' or '1 ' as 1.
    out.push(...a.slice(i).filter((x) => !x.dyn && !x.sub && /^\s*[+-]?\d+\s*$/.test(x.t)).map((x) => Number(x.t)));
  }, depth, seen);
  return [...new Set(out)];
}

// The one form a kill grant passes: the whole line is one kill of one pid, with at most a signal.
const GRANTED_FORM = /^\s*kill(?:\s+-[A-Za-z0-9]+)?\s+([1-9]\d*)\s*$/;

// #1025: { deny } for a kill of a process never killed (pid 1, -1, launchd, claude daemon run, a claude process, another
// user's) or of a granted pid now held by another process (pid reuse); { allow, grant } for the master's one kill a live
// grant names; null for any other kill, which runs as before. D: the onscope data folder; session: the hook's session.
// agent: the hook's agent_id, which Claude Code sets only on a sub-agent's call; a sub-agent shares the master's
// session id but never spends its grant.
export function killPid(command, { session, agent, D = dataDir(), uid = process.getuid?.() } = {}) {
  if (!mayKill(command)) return null;
  const pids = [...new Set(killPids(command))];
  if (!pids.length) return null;
  if (pids.includes(-1)) return { deny: 'kill -1 reaches every process of this user, the claude ones too', rule: 'kill-all' };
  if (pids.includes(0)) return { deny: 'kill 0 reaches every process in the shell\'s process group, which may hold claude', rule: 'kill-group' };
  // Before any read: a ps that reads pid 1 as gone must not let its kill through.
  const first = pids.map(pid1Why).find(Boolean);
  if (first) return { deny: `kill would reach ${first}: never killed from a session, grant or not`, rule: 'never-kill' };
  // A process group (-<pgid>) is read by its leader, the process whose pid is the group's id.
  let procs;
  try {
    if (WIN) {
      // No kill grant there: kill-grant.mjs --ask names a process by a ps Windows lacks (#1366).
      const why = winWhy(pids, { msys: true, command });
      return why ? { deny: `kill would reach ${why}: never killed from a session`, rule: 'never-kill' } : null;
    }
    procs = pids.map((pid) => [pid, processOf(Math.abs(pid))]);
  } catch (err) {
    return { deny: `the kill guard could not read the process (${err.message})`, rule: 'process-unread' };
  }
  for (const [, p] of procs) {
    const why = p && neverWhy(p, uid);
    if (why) return { deny: `kill would reach ${why}: never killed from a session, grant or not`, rule: 'never-kill' };
  }
  const live = liveGrants(grantsOf(D));
  // A pid with live grants none of which names its process now (an older grant of a process since ended may stand
  // beside a new one).
  for (const [pid, p] of procs) {
    const gs = live.filter((x) => x.pid === Math.abs(pid)); // kill -- -<pid>: the group its leader leads
    const g = gs[0];
    // A new ask and the owner's yes for the process the pid holds now can lift this one.
    if (g && !gs.some((x) => sameProcess(x, p))) return { deny: `pid ${pid} is no longer the process kill grant ${g.id} named (${p ? 'another start time or command: the pid was reused' : 'it has ended'})`, grantable: true, rule: 'grant-stale' };
  }
  const m = GRANTED_FORM.exec(command);
  const g = m && live.find((x) => x.pid === Number(m[1]) && sameProcess(x, new Map(procs).get(x.pid)));
  if (!g || agent || !session || session !== readJson(join(D, 'master-session.json'))?.sessionId) return null;
  // Used once: a second hook run for the same grant, or a kill racing it, finds it used. Spent here, at this hook's
  // allow, even when another hook's deny or a permission deny rule then blocks the call (#1122): hooks run in parallel
  // and a deny anywhere wins, so this hook cannot know it is the last allow, and spending later (PostToolUse) would
  // let a signal that leaves the process alive (kill -STOP) through twice in between. A blocked kill costs the owner
  // one more yes, never a second kill.
  const spent = withLock(join(D, GRANTS_FILE), () => {
    if (!liveGrants(grantsOf(D)).some((x) => x.id === g.id)) return false;
    record(D, { at: new Date().toISOString(), kind: 'used', id: g.id, pid: g.pid, session, command: command.trim().slice(0, 200) });
    return true;
  });
  return spent ? { allow: `onscope: kill grant ${g.id} (the owner's yes) lets this one kill of pid ${g.pid} (${g.command.slice(0, 120)}) through; the grant is now used`, grant: g.id, rule: 'grant' } : null;
}

if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const input = await readStdin({ strict: true }); // input it cannot read refuses (onFailure block)
  // No guard reads PowerShell: on Windows every such call comes here (hooks.json) and gets its answer, elsewhere none.
  if (input?.tool_name === 'PowerShell') {
    if (WIN) console.log(JSON.stringify(powershellAnswer(input)));
    process.exit(0);
  }
  const command = input?.tool_input?.command;
  if (typeof command !== 'string') process.exit(0);
  const { why, rule } = checkWhy(command);
  const k = why ? null : killPid(command, { session: input.session_id, agent: input.agent_id });
  // Logged when the guard read something: a deny, a grant's allow, or a line naming pkill or killall (or a kill it read
  // pids from) that it let through. A line with no kill in it was not checked, so it is not logged.
  let read = !!(why || k) || mentions(command);
  try {
    read ||= mayKill(command) && killPids(command).length > 0;
  } catch {}
  if (read) guardLog('kill-guard', why || k?.deny ? 'deny' : 'allow', k?.rule ?? rule ?? 'clean', input.session_id);
  if (k?.deny) {
    // Name the grant path only where a grant can lift the refusal.
    const reason = k.grantable
      ? `onscope: ${k.deny}. Read the pid's process again (ps -p <pid>) before any kill; for a process of your own user the owner names, the master asks kill-grant.mjs --ask <pid> and the owner's typed yes grants one kill.`
      : `onscope: ${k.deny}. No kill grant lifts this.`;
    console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
  } else if (k?.allow) {
    console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: k.allow } }));
  }
  if (why) {
    // #1242: what is enforced and the way that works: a kill by PID passes outside the session's tree too (killPid).
    const BY_PID = WIN ? 'Find the PID (tasklist //V //FI "IMAGENAME eq node.exe"), check it is the process you or the user mean, and run taskkill //PID <number> //F in the Bash tool.' : 'Find the PID (pgrep -fl <pattern>, or $! of what you start), check it is the process you or the user mean, and kill <pid>.';
    const RULE = WIN ? "on Windows kill only the PIDs you have checked, never by name, and never a claude's or another user's" : "pkill and killall run only when every process they reach is this session's own; else kill only the PIDs you have checked";
    const reason = `onscope: ${RULE}. ${why}. ${BY_PID}`;
    console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
  }
}
