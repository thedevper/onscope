#!/usr/bin/env node
// PreToolUse guard on Bash (#805): a pkill or killall by pattern that would reach a claude process, or any process
// outside this session's own process tree, is refused in every permission mode. A worker's sub-agent once ran
// pkill -f 'go test|…|User|…' to stop its own test run; User matched every /Users/… command line and every Claude
// Code session on the machine went down, the master too.
//
// How: the line is read with shell-words (wrappers, sh -c, eval, here-documents); each pkill is run again as pgrep with
// the same words, each killall as killall -s (macOS: a dry run) or, elsewhere, an exact process-name match. The session's
// tree is everything whose nearest claude ancestor is the guard's own (a child session's processes are not this one's).
// A form whose targets cannot be read is refused: a $ word, a substitution, a glob, ~ or a brace, a pgrep error, pkill
// in the words of a program that may run them (trap, a function, find -exec), and, on a line that names the word, any
// program fed a pipe (every command of a group or compound after the pipe too), a here-document, a < redirect or a
// process substitution that is not a known-safe reader (cat, grep, sort, find without -exec, sed without e, awk without
// system or getline, …), xargs running anything but a plain program, and a leading assignment that names the word
// (PAGER='pkill …' man ls).
// Threat model: a session's own careless pkill or killall by pattern, written in one Bash call, on macOS and Linux
// (procps pkill, psmisc killall; tests/kill-guard.test.mjs runs on both, #938). It is not a sandbox. A process is
// known by the name its kernel keeps, as pkill and killall know it: on Linux one that renames itself (Node names its
// main thread node-MainThread) goes by that name; Claude Code's own claude keeps claude there.
// #1025: a plain kill reads its literal pids too (killPid below; a process group -<pgid> by its leader): pid 1, -1, launchd, claude daemon run, any claude
// process and another user's process are refused, grant or not; the owner's kill grant (scripts/kill-grant.mjs) lets
// the master's one `kill [-<signal>] <pid>` of exactly the granted process through once; any other kill of the user's
// own processes runs as before.
// On Windows (#1366), where nothing lists what a kill by name reaches: every one is refused, taskkill /IM and a kill word
// handed to PowerShell, cmd or wmic too; kill <pid> and taskkill /PID are read by the Windows process list; no kill grant.
// Not covered: kill of a pid not written as a number (kill $(pgrep …), kill %1, kill $PID), a kill inside a script file or another language, a script written
// and run on the same line (cat > s.sh <<EOF … EOF; sh s.sh) or across two calls, an alias or a function defined in an
// earlier call, a variable or config file set in an earlier call (export PAGER=…, git config core.pager …), a kill
// through a program the guard cannot read, and a deliberate bypass: $'pk\x69ll', pk$(true)ill, pk\<newline>ill,
// <<"E\"OF" and <<'' delimiters, bash <<< ''$(…), awk -f<file> attached, bash --rcfile x -c ….
// A job started with & in an earlier Bash call is reparented to init once that call's shell exits, so a pkill of it by
// pattern is refused: kill its PID.
import { spawnSync } from 'node:child_process';
import { readlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { basename, isAbsolute, join } from 'node:path';
import { guardLog } from './lib/guard-log.mjs';
import { readJson, readStdin } from './lib/io.mjs';
import { dataDir, home, pluginRoot, real, under } from './lib/paths.mjs';
import { withLock } from './lib/lock.mjs';
import { GRANTS_FILE, grantsOf, isClaudeExe, liveGrants, neverWhy, pid1Why, processOf, record, sameProcess, winWhy } from './lib/kill-grant.mjs';
import { powershellAnswer } from './powershell-guard.mjs';
import { CODE, CODE_ATTACHED, codeWords, INTERP, SCRIPT, KEYWORDS, progName as programOf, SHELLS, WIN, WRAPPERS, shellBody, shellWords, skipWrapper, subEnd, wrapperFlag } from './shell-words.mjs';

// Named with quotes or backslashes taken out (p'k'ill, \\pkill), as the shell reads it, in any case: macOS finds PKILL
// on its case-blind disk. On Linux such a spelling is no command, and is read as the lower-case one all the same.
// On Windows (#1366) its own kill commands too; there every kill by name is refused, since nothing lists what it reaches.
const TOOLS = WIN ? 'pkill|killall|taskkill|tskill|stop-process|spps' : 'pkill|killall';
const MENTIONS = new RegExp(TOOLS, 'i');
const mentions = (s = '') => MENTIONS.test(s.replace(/[\\'"]/g, ''));
const progName = (t) => programOf(t).toLowerCase();
// Windows programs that read their words in a language this guard does not, refused when the words may end a process.
const WIN_SHELLS = 'powershell|pwsh|cmd|wmic|tskill|start';
const WIN_SHELL = new RegExp(`^(${WIN_SHELLS})$`);
const NAMES_WIN_SHELL = new RegExp(`\\b(${WIN_SHELLS})\\b`, 'i');
// powershell -EncodedCommand (any start of the name, -ec too) hands it a script nobody can read here. Only its own options
// count, up to -Command, -File or the first plain word: what follows is the script's (-c Get-Content x -Encoding UTF8).
// A switch takes no value; any other option takes the next word. scriptAt: the index of that script's first word, or -1
// for an encoded one. It reads no word past it, so a long text is not read again for each powershell in it.
const PS_SWITCH = /^(?:no[a-z]*|sta|mta|l|login|i|interactive|h|help|\?)$/;
function scriptAt(words) {
  let i = -1;
  let value = false; // the next word is an option's value
  let script = false; // the next word is the script
  for (const w of words) {
    i++;
    if (script) return i;
    if (value) {
      value = false;
      continue;
    }
    const [, o, attached] = /^(?:--?|\/\/?)([a-z?]+)(:.*)?$/i.exec(w) ?? [];
    if (!o) return i;
    const n = o.toLowerCase();
    if (n === 'ec' || 'encodedcommand'.startsWith(n)) return -1;
    script = 'command'.startsWith(n) || 'file'.startsWith(n);
    value = !script && !PS_SWITCH.test(n) && !attached;
  }
  return i + 1;
}
const encoded = (words) => scriptAt(words) < 0;
// The same for a powershell in a command's own place in a text: its first word, after a pipe, &, ; or a bracket, behind
// cmd /c or start, in another PowerShell's script, in what echo hands to a pipe. One that is only an argument (winget
// install powershell -e) is none. Quotes do not hide a separator, which can only refuse more.
const PS = /^(powershell|pwsh)$/;
const PS_WORD = /"[^"]*"|'[^']*'|[^\s"&|;(){}<`]+/g;
const encodedIn = (s) => /powershell|pwsh/i.test(s) && [0, ...[...s.matchAll(/[&|;(){}<\n`]/g)].map((m) => m.index + 1)].some((i) => encodedAt(s.slice(i)));
function encodedAt(s) {
  const m = /^[\s@]*(?:"(?="[^"\s]))?(?:"([^"]*)"|'([^']*)'|([^\s&|;(){}<`]+))/.exec(s);
  if (!m) return false;
  const quoted = m[1] ?? m[2] ?? '';
  if (/\s/.test(quoted) && encodedAt(quoted)) return true; // a whole command in quotes
  const name = progName((quoted || (m[3] ?? '')).replace(/['"]/g, ''));
  const rest = s.slice(m[0].length);
  const after = (re) => {
    const r = re.exec(rest);
    return Boolean(r) && encodedAt(rest.slice(r[0].length));
  };
  if (PS.test(name)) {
    let at = 0;
    const words = function* () {
      for (const w of rest.matchAll(PS_WORD)) {
        at = w.index;
        yield w[0].replace(/['"]/g, '');
      }
    };
    return encoded(words()) || encodedAt(rest.slice(at));
  }
  if (name === 'cmd') return after(/^(?:\s+\/{1,2}(?![ckr])\S+)*\s+\/{1,2}[ckr]/i);
  // start ["title"] [options] program: its first quoted word is the title.
  if (name === 'start') return after(/^(?:\s+\/{1,2}(?:(?:d|affinity|node|machine)\s+(?:"[^"]*"|\S+)|\S+))*(?:\s+"[^"]*"(?=\s))?(?:\s+\/{1,2}(?:(?:d|affinity|node|machine)\s+(?:"[^"]*"|\S+)|\S+))*/i);
  if (name === 'wmic') return after(/^.*?\bcreate\s+(?:commandline\s*=\s*)?/i);
  if (/^(?:call|do|else)$/.test(name)) return encodedAt(rest);
  // What stands behind the condition of cmd's if, or in the words echo hands on, is found by its name alone.
  if (name !== 'if' && !(/^(?:echo|printf)$/.test(name) && rest.includes('|'))) return false;
  const words = /^[^&|;(){}<\n`]*/.exec(rest)[0].split(/[\s"'@]+/);
  return words.some((t, i) => PS.test(progName(t)) && encoded(words.slice(i + 1)));
}
// What ends a process. taskkill, tskill and stop-process count anywhere in the text; kill, spps and terminate only as a word
// of their own or a method (.Kill()), not as a part of a file name, a script's name or a URL (npm run kill-port,
// scripts/kill-port.ps1, http://localhost:3000/kill). kill.exe may have a path.
const ENDS = String.raw`(?=$|[\s;|&(){}"'\x60,<>/@=])`;
const WIN_KILLS = new RegExp(String.raw`taskkill|tskill|stop-process|(?:^|[\s;|&(){}"'\x60,<>@=])(?:(?:[^\s;|&(){}"'\x60]*/)?kill\.exe|spps|kill|terminate)${ENDS}|\.\s*(?:kill|terminate)\s*\(`, 'i');
const WMIC_DELETE = new RegExp(String.raw`\sdelete${ENDS}`, 'i');
const winKills = (s) => WIN_KILLS.test(s.replace(/\\/g, '/')) || (/\bwmic\b/i.test(s) && WMIC_DELETE.test(s));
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

const unreadable = (what) => ({ unreadable: what });
// Programs that only read their words, so a pkill among them is text (git commit -m '… pkill …'), in the forms known
// to run nothing (safe below). Not awk or sed (system(), sed's e), not less (LESSOPEN, +!).
// cd, test, stat and the like take names.
const INERT = new Set(['echo', 'printf', 'grep', 'egrep', 'fgrep', 'rg', 'git', 'gh', 'cat', 'head', 'tail', 'wc', 'ls', 'man', 'which', 'type', 'pgrep', 'cd', 'test', '[', 'stat', 'file', 'basename', 'dirname']);
// git's global options before the subcommand that take the next word as their value.
const GIT_VALUE = /^(-C|-c|--git-dir|--work-tree|--namespace|--config-env|--attr-source|--super-prefix)$/;
// git subcommands that run no command of the line's own but through the options below.
const GIT_SAFE = new Set(['add', 'blame', 'branch', 'cat-file', 'checkout', 'cherry', 'cherry-pick', 'commit', 'describe', 'diff', 'diff-tree', 'fetch', 'for-each-ref', 'grep', 'log', 'ls-files', 'ls-remote', 'ls-tree', 'merge', 'merge-base', 'mv', 'name-rev', 'notes', 'patch-id', 'pull', 'push', 'range-diff', 'rebase', 'reflog', 'remote', 'reset', 'restore', 'rev-list', 'rev-parse', 'rm', 'shortlog', 'show', 'show-ref', 'stash', 'status', 'switch', 'tag', 'worktree']);
// The options of those that run a program: long names (git takes any unique start of one, --rec), and short letters in a
// bundle before a letter that takes a value (rebase -ix, grep -nOpkill; a bare -O opens the configured pager).
const GIT_RUN_LONG = ['exec', 'extcmd', 'receive-pack', 'upload-pack', 'open-files-in-pager'];
const GIT_RUN_SHORT = { rebase: /^-[^-sXC]*x/, grep: /^-[^-efABCm]*O./ };
function gitSafe(a) {
  let i = 0;
  for (; i < a.length && a[i].startsWith('-'); i++) {
    const v = /^-c./.test(a[i]) ? a[i].slice(2) : a[i] === '-c' ? a[i + 1] ?? '' : null;
    if (v != null && mentions(v)) return false; // -c alias.x='!pkill …', core.pager=…
    if (GIT_VALUE.test(a[i])) i++;
  }
  const [sub, ...rest] = a.slice(i);
  const long = (x) => /^--[^=]/.test(x) && GIT_RUN_LONG.some((n) => n.startsWith(x.slice(2).split('=')[0]));
  return GIT_SAFE.has(sub) && !rest.some((x) => long(x) || GIT_RUN_SHORT[sub]?.test(x));
}
// Known-safe forms: git by subcommand, rg without --pre or --hostname-bin, man with only -k -f -a -w, gh but alias and
// extension (both run a command).
const safe = {
  git: gitSafe,
  rg: (a) => !a.some((x) => /^--(pre|hostname-bin)(=|$)/.test(x)),
  man: (a) => a.every((x) => !x.startsWith('-') || /^-[kfaw]+$/.test(x)),
  gh: (a) => !/^(alias|extension|ext)$/.test(a[0] ?? ''),
};
const inert = (name, w) => INERT.has(name) && (safe[name]?.(w.slice(1).map((x) => x.t)) ?? true);
// Programs that read their input as data, never as a command, and take their words as names or text: any other one fed
// a pipe, a here-document, a < redirect or a process substitution on a line that names the word may run what it reads
// (at, su, sudo -s, parallel, …). read is the shell's own (while read x).
const READERS = new Set(['cat', 'grep', 'egrep', 'fgrep', 'wc', 'head', 'tail', 'tee', 'cut', 'tr', 'uniq', 'jq', 'column', 'nl', 'diff', 'comm', 'cp', 'mv', 'rm', 'trash', 'touch', 'mkdir', 'read', 'pbcopy', 'col', 'less', 'more', 'fmt', 'fold', 'rev', 'paste', 'tac', 'xxd', 'od', 'base64', 'strings', 'shasum', 'sha256sum', 'md5', 'iconv', 'expand']);
// What xargs and find -exec may run with the words they add: programs that take them as names or text, never as a command.
const XARGS_SAFE = new Set(['grep', 'egrep', 'fgrep', 'cat', 'head', 'tail', 'wc', 'ls', 'echo', 'printf', 'cp', 'mv', 'rm', 'trash', 'stat', 'file', 'touch', 'du', 'mkdir', 'basename', 'dirname']);
// sort runs --compress-program (any start of the name); find runs -exec, -execdir, -ok, -okdir (and -delete deletes):
// a program from XARGS_SAFE there runs nothing of the line's own (find -exec grep -l pkill {} +, #826).
const FIND_EXEC = /^-(exec|execdir|ok|okdir)$/;
const FORMS = {
  sort: (a) => !a.some((x) => /^--[^=]/.test(x) && 'compress-program'.startsWith(x.slice(2).split('=')[0])),
  less: (a) => !a.some((x) => /^\+/.test(x)),
  more: (a) => !a.some((x) => /^\+/.test(x)),
  find: (a) => !a.includes('-delete') && a.every((x, i) => !FIND_EXEC.test(x) || XARGS_SAFE.has(basename(a[i + 1] ?? ''))),
};
// A sed script read as sed reads it: true when s///e (any delimiter) runs its replacement, false when it runs nothing,
// null when this reader cannot follow it (the e command among those: sedReads refuses a null script holding an e).
export function sedRuns(s) {
  let i = 0;
  const upTo = (re) => {
    while (i < s.length && !re.test(s[i])) i += s[i] === '\\' ? 2 : 1;
  };
  // The text up to an unescaped dl (a regex, s's replacement), i then after it; false at the end.
  const part = (dl) => {
    upTo({ test: (c) => c === dl });
    return i++ < s.length;
  };
  const regex = () => {
    const dl = s[i++];
    return !!dl && !/[\n\\]/.test(dl) && part(dl);
  };
  const addr = () => {
    if (/\d/.test(s[i])) while (/[\d~]/.test(s[i] ?? '')) i++;
    else if (s[i] === '$') i++;
    else if (s[i] === '/' || s[i] === '\\') {
      if (s[i] === '\\') i++;
      if (!regex()) return false;
      while (/[IM]/.test(s[i] ?? '')) i++;
    } else return null;
    return true;
  };
  for (;;) {
    while (/[\s;]/.test(s[i] ?? '')) i++;
    if (i >= s.length) return false;
    const a = addr();
    if (a === false) return null;
    if (a && s[i] === ',') {
      i++;
      if (/[+~]/.test(s[i] ?? '')) for (i++; /\d/.test(s[i] ?? ''); ) i++;
      else if (!addr()) return null;
    }
    while (/[ \t!]/.test(s[i] ?? '')) i++;
    const cmd = s[i++] ?? '';
    if (cmd === 's' || cmd === 'y') {
      if (!regex()) return null;
      i--; // the delimiter that ended the first part starts the second
      if (!regex()) return null;
      if (cmd === 's') {
        for (; /[gpiImMe\d]/.test(s[i] ?? ''); i++) if (s[i] === 'e') return true;
        if (s[i] === 'w') upTo(/\n/);
      }
    } else if ('aicrRwW#'.includes(cmd)) upTo(/\n/); // text, a file name or a comment, to the line's end
    else if ('btT:v'.includes(cmd)) upTo(/[;\n]/); // a label
    else if ('qQlL'.includes(cmd)) while (/[\s\d]/.test(s[i] ?? '') && s[i] !== '\n') i++;
    else if (cmd === '{') continue; // a block's first command may follow at once
    else if (!'}=dDgGhHnNpPxzF'.includes(cmd) || !cmd) return null;
    while (/[ \t]/.test(s[i] ?? '')) i++;
    if (i < s.length && !/[;\n}#]/.test(s[i])) return null;
  }
}
// sed's words: the scripts of -e and --expression, else its first other word; -f reads a script it cannot see. macOS
// sed -i takes the next word as its suffix. A script this reader cannot follow runs nothing unless it holds an e (sed
// refuses a script it cannot parse before it runs any).
function sedReads(a, platform = process.platform) {
  const scripts = [];
  let first;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    if (x === '--') {
      first ??= a[i + 1];
      break;
    }
    const l = /^--([^=]+)(=?)/.exec(x);
    if (l) {
      const has = (n) => n.startsWith(l[1]);
      if (has('file')) return false;
      if (has('expression')) scripts.push(l[2] ? x.slice(x.indexOf('=') + 1) : a[++i] ?? '');
      else if (has('line-length') && !l[2]) i++;
    } else if (/^-./.test(x)) {
      for (let j = 1; j < x.length; j++) {
        const f = x[j];
        const rest = x.slice(j + 1);
        if (f === 'e' || f === 'l') {
          const v = rest || a[++i] || '';
          if (f === 'e') scripts.push(v);
          break;
        }
        if (f === 'i') {
          if (!rest && platform === 'darwin') i++;
          break;
        }
        if (!'EnrsuzaI'.includes(f)) return false;
      }
    } else first ??= x;
  }
  if (!scripts.length && first != null) scripts.push(first);
  return scripts.every((x) => {
    const r = sedRuns(x);
    return r === false || (r === null && !/e/.test(x));
  });
}
const reads = (name, w) => {
  const a = w.slice(1).map((x) => x.t);
  if (name === 'sed') return sedReads(a);
  // awk runs a command through system(), getline or a | to or from a string; a | inside a /regex/ in a pattern's place
  // is alternation (#826), but a / that divides ($1 / 2; system(…); $2 / 2) hides nothing.
  if (/^[gmn]?awk$/.test(name)) return !a.some((x) => x === '-f' || /system|getline|\|/.test(x.replace(/"(?:\\.|[^"\\\n])*"/g, '""').replace(/(^|[~(,!{;&|]\s*)\/(?:\\.|[^/\\\n])*\//g, '$1')));
  if (FORMS[name]) return FORMS[name](a);
  return READERS.has(name) || inert(name, w);
};
// A test run, whose words are file paths and name filters (node --test tests/pkill.test.mjs, npm test -- pkill, npx jest
// pkill, pytest -k killall, go test -run Pkill): not node -e or --print, not npx -c, not go test -exec or -toolexec.
const RUNNERS = /^(jest|vitest|mocha|ava|playwright)$/;
function testRun(name, a) {
  const pos = a.filter((x) => !x.startsWith('-'));
  if (name === 'node') return a.includes('--test') && !a.some((x) => /^(-[ep]+|--(eval|print)(=.*)?)$/.test(x));
  if (/^(npm|pnpm|yarn|bun)$/.test(name)) return /^(test|t|tst)$/.test(pos[0] ?? '') || (/^(run|run-script)$/.test(pos[0] ?? '') && /^test/.test(pos[1] ?? ''));
  if (name === 'npx' || name === 'bunx') {
    for (let i = 0; i < a.length; i++) {
      if (/^(-c|--call)(=|$)/.test(a[i])) return false;
      if (/^(-p|--package)$/.test(a[i])) i++;
      else if (!a[i].startsWith('-')) return RUNNERS.test(a[i]);
    }
    return false;
  }
  if (RUNNERS.test(name) || name === 'pytest') return true;
  if (/^python3?$/.test(name)) return a[0] === '-m' && a[1] === 'pytest';
  if (name === 'go') return pos[0] === 'test' && !a.some((x) => /^--?(exec|toolexec)(=|$)/.test(x));
  return false;
}
// Programs that run their words on another machine or in a container (ssh host 'pkill …', docker exec app pkill …):
// what they reach is not this machine's process table (#826).
// Programs that run their argument text as a command line on this machine (#861 review).
const RUNS_TEXT = /^(tmux|screen|watch|concurrently|parallel|script|entr|nodemon|flock|su|runuser|expect|gdb|lldb|unbuffer|nohup|setsid|caffeinate|chronic|ts-node|tsx|dtach|abduco|zellij|byobu|osascript|launchctl|at|batch|crontab|systemd-run|start-stop-daemon|daemonize)$/;
const REMOTE = /^(ssh|mosh|docker|podman|kubectl|oc|adb|limactl|multipass|vagrant)$/;
// ssh localhost and a container that shares this machine's process table (--pid=host) reach this machine's processes.
// ssh runs a ProxyCommand, LocalCommand or KnownHostsCommand (-o, attached or not, = or a blank, any case) and mosh its
// --ssh on this machine (#867): their text is a local command line, read as one.
const LOCAL_RUN = /^\s*(proxycommand|localcommand|knownhostscommand)\b/i;
// An -o after ssh's flags that take no value, bundled or not (-qo, -qoProxyCommand=…).
const SSH_O = /^-[46AaCfGgKkMNnqsTtVvXxYy]*o(.*)$/;
const runsHere = (a) =>
  a.filter((x, i) => {
    const o = SSH_O.exec(x)?.[1];
    if (o) return LOCAL_RUN.test(o);
    const prev = a[i - 1] ?? '';
    return /^--ssh=/.test(x) || prev === '--ssh' || (SSH_O.exec(prev)?.[1] === '' && LOCAL_RUN.test(x));
  });
const local = (a) => a.some((x) => /^(?:[^@\s]*@)?(localhost|127\.0\.0\.1|::1|\[::1\])$/i.test(x) || /^--pid(=|$)/.test(x) && /host/.test(x + ' ' + a[a.indexOf(x) + 1]));
// A word that runs the tool as a command, read with quotes and backslashes taken out: the tool alone or by path, or the
// tool after a command boundary or a word that runs the rest (concurrently 'pkill -f x', tmux send-keys 'a; pkill',
// --exec=pkill, !pkill). The tool named inside text (claude -p "explain pkill", --note "… let pkill -f x through") or
// in a file name (scripts/killall.js, pkill.log) is not (#826).
const RUN_WORD = String.raw`(?:then|do|else|exec|sudo|env|nohup|time|command|xargs|nice|spawn|shell|system|timeout \S+)`;
const TOOL = String.raw`(?:[^\s;&|()]*\/)?(?:${TOOLS})${WIN ? String.raw`(?:\.exe)?` : ''}(?=$|[\s;&|)\`])`;
const RUNS_TOOL = new RegExp(String.raw`(?:^|[;&|(){}\`\n!=]|(?:^|\s)-[a-zA-Z]+?(?=${TOOLS})|\b${RUN_WORD})\s*${TOOL}`, 'i');
// #939: prose handed to one of the repo's own scripts is text (node bin/worker.mjs --wake w -- "step 2 (pkill -f x) is
// refused; sudo pkill too"). Only such a word is read with startsTool, which refuses it when the tool starts it (alone
// or by path, after a NAME= or --name=, any of ! ( { and a backquote, an attached short option or run-words); every
// other word as before, with runsTool. Prose: the value of a named prose option or a word after a bare --, given to a
// script an interpreter runs from bin/ or scripts/ of the repo, onscope's plugin root or its data folder's bin/ (never
// node_modules, .yarn or a .bin), with no code option, shell, runner or interpreter named before it.
const STARTS_TOOL = new RegExp(String.raw`^(?:-{0,2}[\w-]+=)?[\s!({\`]*(?:-[a-zA-Z]+?(?=${TOOLS}))?(?:${RUN_WORD}\s*)*${TOOL}`, 'i');
const PROSE = 'note|message|destination|dest|why|title|body|decision|next|waiting|done|park|blocker|reason|summary|description|comment|subject|text';
const PROSE_OPT = new RegExp(`^(-m|--(${PROSE}))$`);
const PROSE_ATTACHED = new RegExp(`^--(${PROSE})=`);
const unquote = (s = '') => s.replace(/[\\'"]/g, '');
const runsTool = (s) => RUNS_TOOL.test(unquote(s));
const startsTool = (s) => STARTS_TOOL.test(unquote(s));
function ownScript(p) {
  if (/(^|\/)(node_modules|\.yarn|\.bin|\.\.)(\/|$)/.test(p)) return false;
  if (/^(\.\/)?(bin|scripts)\/./.test(p)) return true;
  const abs = p.replace(/^~(?=\/)/, home());
  return isAbsolute(abs) && (under(abs, pluginRoot()) || under(abs, join(dataDir(), 'bin')));
}
// Scripts named for a runner of command lines (bin/concurrently.js, node_modules/.bin/run-p): never prose.
const RUNNER_SCRIPT = /^(concurrently|npm-run-all\d?|run-p|run-s|cross-env(-shell)?|start-server-and-test|nodemon|pm2|tsx|ts-node|foreman|ansible)$/;
// A word that runs what follows it: a code option, a shell, a runner or an interpreter (-- bash -c "…", -- tmux …).
const runsNext = (x) => CODE.test(x) || CODE_ATTACHED.test(x) || x === 'eval' || isShell(basename(x)) || RUNS_TEXT.test(basename(x)) || INTERP.test(basename(x)) || /^(npx|bunx|pnpx|npm|pnpm|yarn|xargs)$/.test(basename(x));
// The command's words as written (quotes and substitutions included, comments not); a test run's are text. A program
// this guard reads in its unsafe form (git, rg, man, gh, sed, awk, sort, find) and an interpreter's code refuse any
// mention; another program only a word that runs the tool (runsTool), and a remote runner none.
function says(c, name, before = '') {
  const at = c.w.findIndex((x) => progName(x.t) === name);
  if (testRun(name, c.w.slice(at + 1).map((x) => x.t))) return false;
  const args = c.w.slice(at + 1).map((x) => x.t);
  if (REMOTE.test(name) && runsHere(args).some((x) => mentions(x))) return true;
  if (REMOTE.test(name) && !local(args)) return false;
  const words = [...c.w, ...c.out].map((x) => x.src ?? x.t);
  if (INERT.has(name) || FORMS[name] || name === 'sed' || /^[gmn]?awk$/.test(name)) return words.some((x) => mentions(x));
  const a = c.w.slice(at + 1);
  // A program that runs its argument text as a command on this machine refuses any mention, as before #826: its text is
  // a shell line, whatever words come before the tool (tmux send-keys "sudo -n pkill …", watch 'xargs -r pkill').
  const sub = a.filter((x) => !x.t.startsWith('-')).map((x) => basename(x.t)); // npx concurrently, pnpm dlx tsx
  const via = /^(npx|bunx|pnpx)$/.test(name) ? sub[0] : /^(pnpm|yarn)$/.test(name) && /^(dlx|exec)$/.test(sub[0] ?? '') ? sub[1] : name;
  if (RUNS_TEXT.test(via)) return words.some((x) => mentions(x));
  if (INTERP.test(name) && codeWords(name, a).some((x) => mentions(x.src ?? x.t))) return true;
  const argWords = a.map((x) => x.t);
  // The script: node's or python3's first word, with no option, subcommand or cd before it (review round 4: bun x …,
  // node --no-warnings …, cd elsewhere && node bin/…), not named for a runner (bin/concurrently.js).
  const file = /^(node|nodejs|python3(\.\d+)?)$/.test(name) && SCRIPT.test(argWords[0] ?? '') && !argWords[0].startsWith('-') ? 0 : -1;
  const own = file === 0 && !/(^|[\s;&|(])(cd|pushd)\s/.test(before) && ownScript(argWords[0]) && !runsNext(basename(argWords[0]).replace(/\.[^.]*$/, '')) && !RUNNER_SCRIPT.test(basename(argWords[0]).replace(/\.[^.]*$/, ''));
  const prose = (x, i) => {
    if (!own || i <= file || argWords.slice(file + 1, i).some(runsNext)) return false;
    // A word whose text runs a command anywhere ($( … ), a backquote, <( or >(, also inside $(( ))) is no prose: shell-words
    // marks it dyn (a substitution's command is read on its own and sets sub beside dyn; $(( )) keeps its text in the
    // word, read below with runsTool). The same signs in quoted text run nothing (#985: a review quoting `pkill -f x` in
    // single quotes), so the word's source is not searched for them.
    if (a[i].dyn) return false;
    // After a bare --, the words are prose only when the first is quoted text (it holds a space): a bare word there is a
    // program, whose words are a command line (-- ssh localhost "a; pkill …", -- make CMD="…", review round 3).
    const dd = argWords.indexOf('--', file + 1);
    return PROSE_OPT.test(argWords[i - 1]) || PROSE_ATTACHED.test(x) || (dd >= 0 && dd < i && /\s/.test(argWords[dd + 1]));
  };
  return argWords.some((x, i) => (prose(x, i) ? startsTool(x) : runsTool(x))) || c.out.map((x) => x.src ?? x.t).some(runsTool);
}
function xargsSafe(w) {
  const a = w.slice(1);
  while (a[0]?.t.startsWith('-')) if (!wrapperFlag('xargs', a.shift(), a)) return false;
  if (!a.length) return true; // echo
  const r = skipWrapper(a, () => true);
  const p = r.w?.[0];
  if (p && !p.dyn && basename(p.t) === 'sed') return sedReads(r.w.slice(1).map((x) => x.t)); // xargs sed -i 's/pkill/x/'
  return !!p && XARGS_SAFE.has(basename(p.t)); // an uncertain wrapper gives no word, a $ word is no name in the set
}
const isShell = (name) => /^(eval|source|\.)$/.test(name) || SHELLS.test(name);
// A wrapper or shell named by its path (/usr/bin/env, /usr/bin/sudo) is that program; only a word in program place.
const byName = (x) => (x && !x.dyn && x.t.includes('/') && Object.hasOwn(WRAPPERS, basename(x.t)) ? { ...x, t: basename(x.t) } : x);
// zsh runs =pkill as the pkill its PATH names (#1201), a wrapper too (=sudo kill 1); bash finds no such command.
const unEquals = (w) => (w?.[0]?.src?.startsWith('=') ? [{ ...w[0], t: w[0].t.slice(1), src: w[0].src.slice(1) }, ...w.slice(1)] : w);
const unwrap = (w, onSet) => {
  let r = skipWrapper(w, onSet);
  while (!r.uncertain && unEquals(r.w) !== r.w) r = skipWrapper(unEquals(r.w), onSet);
  return r;
};
// The same, and past each wrapper named by its path (/usr/bin/env kill 1, #1201), each shown to onPath first.
const unwrapNamed = (w, onSet, onPath = () => {}) => {
  let r = unwrap(w, onSet);
  while (!r.uncertain && r.w?.length && byName(r.w[0]) !== r.w[0]) {
    onPath(r.w);
    r = unwrap([byName(r.w[0]), ...r.w.slice(1)], onSet);
  }
  return r;
};
// A word the shell expands where pgrep would read it as it is: ~ and zsh's =cmd at its start, or a { } brace.
const expands = (x) => x.dyn || x.sub || x.glob || x.br || /^[~=]/.test(x.src ?? x.t);
// The compound commands a pipeline stage may be ({ }, if, while, until, for, select, case), by their first words.
const OPENS = /^(\{|if|while|until|for|select|case)$/;
const CLOSES = /^(\}|fi|done|esac)$/;
const opens = (w) => {
  let n = 0;
  for (const x of w) {
    if (x.dyn || !(OPENS.test(x.t) || CLOSES.test(x.t) || KEYWORDS.test(x.t) || /^\(+$/.test(x.t))) break;
    n += OPENS.test(x.t) ? 1 : CLOSES.test(x.t) ? -1 : 0;
  }
  return n;
};

// Python code that only reads and edits data, told by Python's own parser: the code is parsed, never run. Every module,
// every name after a dot and every imported name is on a list, so os.system, subprocess, a __dunder__ or a name built at
// run time (getattr, eval) is off it. A list, not a search for what is bad: what it does not know refuses.
const PYTHON_READS = `
import ast, base64, collections, csv, datetime, difflib, fnmatch, functools, glob, io, itertools, json, math, pathlib, random, re, statistics, string, sys, textwrap
lists = [base64, collections, csv, difflib, fnmatch, functools, glob, json, random, re, statistics, string, textwrap]
kinds = [str, bytes, int, float, list, dict, set, tuple, re.Pattern, re.Match, io.TextIOWrapper, io.BufferedReader, io.StringIO, pathlib.Path, collections.Counter, collections.OrderedDict, collections.defaultdict, collections.deque, datetime.datetime, datetime.timedelta]
names = set('Path StringIO BytesIO path datetime date timedelta timezone utc argv stdin stdout stderr exit buffer listdir makedirs getcwd sep linesep exists expanduser basename dirname isfile isdir getsize getmtime abspath realpath splitext relpath time sleep strftime localtime gmtime perf_counter sha1 sha256 md5 hexdigest name normalize category'.split())
for m in lists: names |= set(m.__all__)
for m in [itertools, math] + kinds: names |= {n for n in dir(m) if n[0] != '_'}
modules = {m.__name__ for m in lists} | set('datetime hashlib io itertools math os os.path pathlib sys time unicodedata'.split())
banned = set('eval exec compile getattr setattr delattr vars globals locals breakpoint help input'.split())
def reads(n):
    if isinstance(n, ast.Import): return all(a.name in modules for a in n.names)
    if isinstance(n, ast.ImportFrom): return n.level == 0 and n.module in modules and all(a.name in names for a in n.names)
    if isinstance(n, ast.Attribute): return n.attr in names
    if isinstance(n, ast.Name): return n.id not in banned and (not n.id.startswith('__') or n.id == '__name__')
    return type(n).__name__ != 'MatchClass'
code = sys.stdin.buffer.read()
if sys.argv[1:] == ['-c']: code = code.decode() # python3 -c reads text, and heeds no coding line; a here-document is bytes
sys.exit(0 if all(reads(n) for n in ast.walk(ast.parse(code))) else 1)
`;
const PYTHON = /^python3(\.\d+)?$/;
const PYTHON_MS = 3000;
// Whether a python3 command of the line runs only such code: python3 -c '…', or python3 [-] <<'EOF' with the delimiter
// quoted. Not behind a wrapper, an assignment, or a line that may make python3 another program. When the code or what it
// is given may hold the tool's name, every other command must be a plain reader, so the line does not run a script it
// wrote by naming it. Not stopped (the header's same-line limit): a git hook it writes that a git commit then runs, or a
// module it writes that a python3 of the line then imports. cmds: the line's commands; ctx.nested: the line is itself a shell's text, whose outer commands are not seen.
function pythonReads(c, line, cmds, unread, ctx) {
  const w = c.w; // as written: skipWrapper takes a ) off the last word
  if (!PYTHON.test(w[0].t) || c.tick || ctx.python >= 3) return false;
  if (/\bPYTHON\w*=|\bPATH=|\balias\b|\bpython[\d.]*\s*(\(\s*\)|\{)/.test(line.slice(0, c.start))) return false;
  let i = 1;
  while (/^-[BEIPSsu]+$/.test(w[i]?.t ?? '')) i++;
  const inline = w[i]?.t === '-c';
  if (inline ? c.here || !w[i + 1] || w[i + 1].dyn || w[i + 1].sub : !c.hereQuoted || unread || !/^-?$/.test(w[i]?.t ?? '') || !/^[^<]*[^<\d]<<[^<-][^<]*$/.test(c.raw)) return false;
  const code = inline ? w[i + 1].t : c.body;
  const given = w.slice(i + (inline ? 2 : 1));
  if (given.some((x) => mentions(x.src ?? x.t))) return false;
  const plain = (x) => {
    const r = unwrapNamed(x.w, () => true);
    if (!r.w?.length || r.w[0].dyn || r.w[0].sub) return false; // no words: a wrapper it cannot follow
    const name = progName(r.w[0].t);
    return reads(name, r.w) || /^(pkill|killall|sleep|true)$/.test(name);
  };
  const holds = mentions(code) || unread || [...given, ...c.out].some((x) => x.dyn || mentions(x.src ?? x.t));
  if (holds && (ctx.nested || !cmds.every((x) => x === c || plain(x)))) return false;
  ctx.python++;
  return spawnSync('python3', ['-I', '-S', '-c', PYTHON_READS, ...(inline ? ['-c'] : [])], { input: code, cwd: '/', timeout: PYTHON_MS, stdio: ['pipe', 'ignore', 'ignore'] }).status === 0;
}

// The pkill and killall commands of a line, as { prog, args } with literal args, or { unreadable } for a form whose
// targets the guard cannot read. named: the whole line names pkill or killall.
export function killCommands(line, named = mentions(line), ctx = { python: 0 }) {
  const out = [];
  const groups = []; // [open, close] of each ( ) group fed a pipe, or a >(…): every command inside reads that input
  let stage = 0; // the compounds still open in a pipeline stage fed a pipe (| { a; sh; }, | while …; do sh; done)
  const cmds = shellWords(line);
  for (const c of cmds) {
    const raw = c.raw ?? '';
    // A $(( )) whose end sh, bash and zsh may read differently (a quote, a backslash, a backquote or ${ } in it) can hide
    // a command, in any word of the command (#1006).
    if (named && c.unsure) out.push(unreadable(raw || line));
    const before = line.slice(0, c.start);
    // Input the guard does not read: a pipe (into a group or compound too), a >(…) it sits in, a < redirect or <(…),
    // or a here-string made by a substitution. The outermost ( the pipe opens holds every command up to its own ).
    // A comment or a backslash-newline after the pipe still feeds the next command (echo … | # c<newline>sh, #826).
    const opened = /(?:^|[^|])\|&?(?:[\s({]|\\\n|#[^\n]*(?:\n|$))*$|>\([\s({]*$/.exec(before);
    const paren = opened ? before.indexOf('(', opened.index) : -1;
    if (paren >= 0) groups.push([paren, subEnd(line, paren + 1, ')')]);
    // Inside the group only: the command that holds a >(…) is not fed by it (node --test … >(cat), #826).
    const piped = stage > 0 || !!opened || groups.some(([o, e]) => c.start > o && c.start < e);
    stage = piped ? Math.max(0, stage + opens(c.w)) : 0;
    // A < inside quotes is text (node -e "for(i=0;i<3;i++)", psql -c "… 1 < 2", #826).
    const bare = raw.replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, '""');
    const unread = piped || /<(?!<)/.test(bare.replace(/<<<?-?\s*\S+/g, '')) || /<<<[^'\n]*(\$\(|`)/.test(raw);
    const fed = unread || c.here;
    let set = false; // a leading assignment or env word names the word (PAGER='pkill …' man ls)
    const onSet = (x) => ((set ||= mentions(x.t)), true);
    const r = unwrapNamed(c.w, onSet);
    const w = r.w;
    if (r.uncertain) {
      if (mentions(raw) || (fed && named)) out.push(unreadable(raw));
      continue;
    }
    // A here-document with an unquoted delimiter runs $(…) and `…` in its text, whatever program reads it; on a line that
    // names the word, the substitution may build it from a variable (K=pkill; cat <<EOF … $($K -f x), #826); bash 5.3
    // runs a ${ cmd; } there too (#1029). A backslash-newline joins $ to ( or { in it, and in a ` ` substitution's text, where
    // \\ is one \ when it runs, \\<newline> does too (master review).
    const join = c.tick ? '(?:\\\\{1,2}\\n)*' : '(?:\\\\\\n)*';
    const runs = new RegExp(`\\$${join}\\(|\`|\\$${join}\\{${join}[\\s|]`);
    if ((c.body && !c.hereQuoted && runs.test(c.body) && (named || mentions(c.body))) || (set && w.length)) {
      out.push(unreadable(raw));
      continue;
    }
    if (!w.length) {
      // sudo -s, sudo -i: the wrapper's own shell reads a here-document, a pipe or a < redirect (a bare } or done does not).
      if (fed && named && c.w.some((x) => x.dyn || Object.hasOwn(WRAPPERS, basename(x.t)))) out.push(unreadable(raw));
      continue;
    }
    const p = w[0];
    if (p.dyn || p.sub) {
      out.push(unreadable(raw)); // a program named at run time may be pkill
      continue;
    }
    const name = progName(p.t);
    // A loop's or case's words are text, its commands come after; a closing word runs nothing; break and continue neither.
    if (/^(for|select|case|break|continue)$/.test(name) || CLOSES.test(name)) continue;
    // Its script may also come from a pipe, a here-document or a file: then a kill word anywhere on the line counts.
    const words = w.map((x) => x.t);
    if (WIN && WIN_SHELL.test(name) && ([words.join(' '), raw, ...(fed ? [line, unquote(line)] : [])].some((s) => winKills(s) || encodedIn(s)) || name === 'tskill' || (/^(powershell|pwsh)$/.test(name) && encoded(words.slice(1))))) out.push({ ...unreadable(raw), win: true });
    else if (name === 'pkill' || name === 'killall' || (WIN && name === 'taskkill')) {
      out.push(w.slice(1).some(expands) ? unreadable(raw) : { prog: name, args: w.slice(1).map((x) => x.t) });
    } else if (isShell(name)) {
      // sh -c '…', eval …, its here-document or here-string: each is read; a pipe or < input is not.
      const body = name === 'eval' ? { t: w.slice(1).map((x) => x.t).join(' '), dyn: w.slice(1).some((x) => x.dyn || x.sub) } : SHELLS.test(name) ? shellBody(w) : undefined;
      if (body?.dyn || body?.sub || (unread && named)) out.push(unreadable(raw));
      else {
        ctx.nested = true;
        if (body) out.push(...killCommands(body.t, named, ctx));
        if (c.body) out.push(...killCommands(c.body, named, ctx));
      }
    } else if (name === 'xargs') {
      if (named && !xargsSafe(w)) out.push(unreadable(raw)); // xargs pkill, xargs sh -c, xargs -I{} {}
    }
    // Any other program fed input on such a line, or naming the word, may run it (trap, a function, find -exec, coproc,
    // su -c, at); a plain reader does not.
    else if (!reads(name, w) && ((fed && named) || says(c, name, before)) && !pythonReads(c, line, cmds, unread, ctx)) out.push(unreadable(raw));
  }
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

const UNREAD = 'cannot tell which processes this reaches';
// An interpreter's code on the line: node -e, python3 -c, node - <<'EOF'.
const CODE_LINE = /^\s*(node|nodejs|bun|deno|python[\d.]*|ruby|perl)\s+(?:-\S+\s+)*?(-[a-zA-Z]*[ceEp]\b|--eval|--print|eval\s|-\s[^\n]*<<|<<)/;

export function check(command) {
  return checkWhy(command).why;
}

// check's answer with the fixed id of the check that fired (rule), for the guard log: { why: '' } when none did.
export function checkWhy(command) {
  const plain = unquote(command);
  const winKill = (s) => winKills(s) || winKills(unquote(s));
  if (!mentions(command) && !(WIN && (NAMES_WIN_SHELL.test(plain) || NAMES_WIN_SHELL.test(command)) && (winKill(command) || /\s[-/]+e/i.test(plain)))) return { why: '' };
  let kills = killCommands(command);
  // A line that names none of the tools is here for a Windows shell: a $ program on it counts only with a kill word of its own.
  if (!mentions(command)) kills = kills.filter((k) => k.win || winKill(k.unreadable ?? ''));
  const unread = kills.find((k) => k.unreadable);
  if (unread) return { why: `${UNREAD}: ${unread.unreadable.trim().slice(0, 200)}`, rule: 'unreadable', code: CODE_LINE.test(unread.unreadable) };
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
  if (!kills.length) return { why: '' };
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
  return { why: '' };
}

// The text a command runs as a command line of its own, read for a kill as the line is (#1033): a shell's -c text,
// eval's words, trap's action, what xargs, watch or parallel run, find's -exec … ;, and a program that runs its argument
// text (RUNS_TEXT: su -c, tmux, flock -c, setsid, …), each of its words and its words after its leading flags (a kill
// later among another program's words is that program's: flock f npm test -- kill 1). A reader's words stay text
// (echo kill 1, git commit -m "kill 1").
function runText(w) {
  const name = progName(w[0].t);
  const a = w.slice(1);
  // eval, watch and parallel join their words into a shell line; xargs and find -exec run them as argv, so each word
  // stays one word there (xargs sh -c 'kill 1').
  const text = (ws) => ws.map((x) => x.t).join(' ');
  const argv = (ws) => ws.map((x) => `'${x.t.replace(/'/g, "'\\''")}'`).join(' ');
  if (SHELLS.test(name)) {
    // A body with an expansion is read too: killPids reads only its literal pids (sh -c "kill 123 $X").
    const b = shellBody(w);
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
    return [name === 'xargs' ? argv(a) : text(a)];
  }
  if (name === 'find') {
    const out = [];
    a.forEach((x, i) => {
      if (!FIND_EXEC.test(x.t)) return;
      const e = a.findIndex((y, j) => j > i && /^[;+]$/.test(y.t));
      out.push(argv(a.slice(i + 1, e < 0 ? a.length : e)));
    });
    return out;
  }
  if (RUNS_TEXT.test(name)) {
    const i = a.findIndex((x) => !x.t.startsWith('-'));
    return [...new Set([...a.map((x) => x.t), ...(i < 0 ? [] : [text(a.slice(i))])])];
  }
  return [];
}

// The word kill as the shell may join it: k'i'll, k\ill and k\<newline>ill are kill.
const mayKill = (s) => /kill/i.test(s.replace(/\\\n|[\\'"]/g, ''));

// #1025: the literal pids of each plain kill on the line (kill, /bin/kill, after a wrapper, in the text a runner runs),
// as numbers; a pid not written as a number ($PID, %1, $(pgrep …)) is not read. kill -l and -L list signals and kill
// nothing.
export function killPids(line, depth = 0, seen = new Map()) {
  const out = [];
  // A text already read at this depth or a lesser one gave its pids then; read again, a chain of runners doubles per layer.
  const read = (t) => {
    if (seen.get(t) <= depth + 1) return;
    seen.set(t, depth + 1);
    out.push(...killPids(t, depth + 1, seen));
  };
  // /usr/bin/nohup and its like are read as their bare name is, and by runText too, which passes an unknown option:
  // below, the innermost first, so each tail is read once.
  const paths = [];
  const onPath = (w) => paths.unshift(w);
  // A text a runner runs is read only when it may hold a kill, and to a fixed depth.
  if (depth && (depth > 8 || !mayKill(line))) return out;
  for (const c of shellWords(line)) {
    const r = unwrapNamed(c.w, () => true, onPath);
    let w = r.uncertain ? undefined : r.w;
    // coproc runs the command after it, or after a NAME a compound command follows (coproc X { kill 1; }, coproc X if
    // kill 1; …), and a coproc inside its { … } is read the same way (coproc { coproc kill 1; }, #1122).
    while (w?.[0]?.t === 'coproc' && !w[0].dyn) {
      const rest = w.slice(/^[A-Za-z_]\w*$/.test(w[1]?.t ?? '') && /^(\(|(\{|\[\[|if|while|until|for|case|select)$)/.test(w[2]?.t ?? '') ? 2 : 1);
      const r2 = unwrapNamed(rest, () => true, onPath);
      w = r2.uncertain ? undefined : r2.w;
    }
    // sudo -s, sudo -i: the wrapper's own shell reads the here-document or here-string (sudo -s <<< 'kill 1').
    if (w && !w.length && c.body && c.w.some((x) => Object.hasOwn(WRAPPERS, basename(x.t)))) read(c.body);
    if (!w?.length || w[0].dyn) continue;
    runText(w).forEach(read);
    // A shell's here-document or here-string is its script (sh <<EOF … kill 1 … EOF).
    if (c.body && SHELLS.test(progName(w[0].t))) read(c.body);
    // macOS finds /bin/KILL on its case-blind disk, as it finds PKILL.
    if (progName(w[0].t) !== 'kill') continue;
    const a = w.slice(1);
    let i = 0;
    if (/^-[lL]$/.test(a[0]?.t ?? '')) continue;
    if (/^(-[sn]|--signal)$/.test(a[0]?.t ?? '')) i = 2;
    else if (/^-./.test(a[0]?.t ?? '') && a[0].t !== '--' && a.length > 1) i = 1;
    // Signal 0 only asks whether the process is alive.
    if ((i === 2 ? a[1]?.t : i === 1 ? a[0].t.slice(1) : '') === '0') continue;
    if (a[i]?.t === '--') i++;
    // The shell reads +690 as 690, and a quoted ' 1' or '1 ' as 1.
    out.push(...a.slice(i).filter((x) => !x.dyn && !x.sub && /^\s*[+-]?\d+\s*$/.test(x.t)).map((x) => Number(x.t)));
  }
  for (const w of paths) runText(w).forEach(read);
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
  const { why, rule, code } = checkWhy(command);
  const k = why ? null : killPid(command, { session: input.session_id, agent: input.agent_id });
  // Logged when the guard read something: a deny, a grant's allow, or a line naming pkill or killall (or a kill it read
  // pids from) that it let through. A line with no kill in it was not checked, so it is not logged.
  let read = !!(why || k) || mentions(command);
  try {
    read ||= mayKill(command) && killPids(command).length > 0;
  } catch {}
  if (read) guardLog('kill-guard', why || k?.deny ? 'deny' : 'allow', why ? rule : k?.rule ?? 'clean', input.session_id);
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
    const BY_PID = WIN ? 'find the PID (tasklist //V //FI "IMAGENAME eq node.exe"), check it is the process you or the user mean, and run taskkill //PID <number> //F in the Bash tool.' : 'find the PID (pgrep -fl <pattern>, or $! of what you start), check it is the process you or the user mean, and kill <pid>.';
    const fix = code
      ? 'This line hands an interpreter code the guard cannot show to kill nothing, on a line that names the word. If it kills nothing, write the code to a file with the Write tool and run that file in a call of its own that does not name the word (node tmp/check.mjs, python3 tmp/check.py), or run the part that names the word in another call; if it kills, ' + BY_PID
      : why.startsWith(UNREAD)
      ? `This line names ${WIN ? 'a command that ends processes' : 'pkill or killall'} in a form` + ' the guard cannot read. If it kills nothing, write it without the word (a path glob such as pk?ill.log, or a variable); if the word is only text a program reads (a message, a note), not code it or a shell runs, write that text to a file and pass "$(cat file)"; if it kills, ' + BY_PID
      : BY_PID[0].toUpperCase() + BY_PID.slice(1);
    const RULE = WIN ? "on Windows kill only the PIDs you have checked, never by name, and never a claude's or another user's" : "pkill and killall run only when every process they reach is this session's own; else kill only the PIDs you have checked";
    const reason = `onscope: ${RULE}. ${why}. ${fix}`;
    console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
  }
}
