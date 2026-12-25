// The macOS sandbox (sandbox-exec) one agy run sits in, with its guard hook and every command it starts (#1240).
// Writes are denied by default; reads of the home folder, other disks and temp folders are denied but for a short
// list. In a profile the LAST matching rule wins, so each deny inside an allowed folder comes after it. A deny names a
// path, so a folder with a denied child must not be moved (file-write-unlink): at its new path the deny is gone. A rule
// for one operation (file-write-create, file-read-data) beats a file-write* or file-read* rule wherever it stands
// (measured). Finished git objects are shared with every worktree of the clone: they are only added. Measured with agy
// 1.6.1: docs/harness-adapter.md "The sandbox".
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OWN_BRANCH } from './agy-policy.mjs';

export const SANDBOX_EXEC = '/usr/bin/sandbox-exec';
// The folders between root and p, neither included.
const between = (root, p) => {
  const out = [];
  for (let d = dirname(p); d.startsWith(`${root}/`); d = dirname(d)) out.push(d);
  return out;
};
const SCRIPTS = fileURLToPath(new URL('..', import.meta.url));

const git = (env, worktree, ...args) => {
  const r = spawnSync('git', ['-C', worktree, ...args], { encoding: 'utf8', env });
  if (r.error || r.status !== 0) throw new Error(`git ${args.join(' ')} in ${worktree} failed: ${String(r.stderr || r.error?.message || '').trim()}`);
  return r.stdout.trim();
};
// git's hooks folder when core.hooksPath names one, else undefined.
function hooksPath(worktree, env) {
  const r = spawnSync('git', ['-C', worktree, 'config', '--get', 'core.hooksPath'], { encoding: 'utf8', env });
  if (r.error || (r.status !== 0 && r.status !== 1)) throw new Error(`git config could not be read in ${worktree}`);
  return r.stdout.trim() ? resolve(worktree, r.stdout.trim().replace(/^~(?=\/)/, env.HOME)) : undefined;
}

// Every config file git reads in this worktree, the ones an include or includeIf names too (git opens some of those only
// to test a condition, and stops when it cannot).
function configFiles(worktree, env) {
  const out = new Set();
  const list = git(env, worktree, 'config', '--list', '--show-origin', '-z').split('\0');
  for (let i = 0; i + 1 < list.length; i += 2) {
    if (!list[i].startsWith('file:')) continue;
    const file = resolve(worktree, list[i].slice(5));
    out.add(file);
    const inc = /^include(?:if\..*)?\.path\n(.+)$/is.exec(list[i + 1])?.[1];
    if (inc) out.add(resolve(dirname(file), inc.replace(/^~(?=\/)/, env.HOME)));
  }
  return [...out];
}

// What agy itself writes under ~/.gemini/antigravity-cli (measured: names only). Its settings, plugins and hooks are not here.
const AGY_DIRS = ['brain', 'cache', 'conversations', 'implicit', 'log', 'presence', 'persistent_terminals', 'media_cas', 'crashes'];
const AGY_FILES = ['conversation_summaries.db', 'conversation_summaries.db-shm', 'conversation_summaries.db-wal', 'antigravity-oauth-token'];

// The kernel matches real paths (/tmp is /private/tmp).
const real = (p) => (existsSync(p) ? realpathSync.native(p) : p);
const q = (p) => {
  if (!String(p).startsWith('/')) throw new Error(`a sandbox profile needs a full path, not ${p}`); // no HOME: undefined would deny nothing
  if (/["\\\n]/.test(p)) throw new Error(`${p} cannot be written in a sandbox profile`);
  return `"${p}"`;
};
const sub = (...ps) => ps.map((p) => `(subpath ${q(p)})`).join(' ');
const lit = (...ps) => ps.map((p) => `(literal ${q(p)})`).join(' ');

// The profile of a code worker's check (agy.mjs checkCommit), which runs code agy wrote: stricter than agy's own, which
// needs the network and its sign-in. It writes only in `dir`, its temp folder, and reads there, the clone's shared git
// folder and the main clone's node_modules (`modules`); no network, local ports and sockets included, no agy state, no git
// config of the owner. Every system service is denied: one could fetch a URL for it. Nor can it read another process's
// arguments and environment (kern.procargs), where a login may stand. It is run by checkCommand only: launchd itself is out
// of a profile's reach.
export function checkProfile({ dir, common, modules, home }) {
  return `(version 1)
(allow default)
(deny file-write*)
(allow file-write* ${sub(real(dir))} ${lit('/dev/null', '/dev/tty', '/dev/dtracehelper')} (regex #"^/dev/(fd/|ptmx)"))
(deny file-read-data (regex #"^/dev/ttys") ${sub(real(home), '/Volumes', '/private/tmp', '/private/var/folders', '/Library/Keychains')})
(allow file-read-data ${sub(real(dir), real(common), ...(modules ? [real(modules)] : []))} ${lit(process.execPath, real(process.execPath))})
(allow file-read* file-read-data file-write* (require-all (regex #"^/dev/ttys") (extension "com.apple.sandbox.pty")))
(deny mach-lookup)
(deny network*)
(deny sysctl-read (sysctl-name-prefix "kern.procargs"))
(deny process-info* (target others))
(deny user-preference-read user-preference-write)
(deny appleevent-send)
(deny lsopen)
(deny job-creation)
(deny signal)
(allow signal (target same-sandbox))
`;
}

// Every process is born with a port to launchd, which no sandbox rule closes (measured on macOS 27.2: under (deny default)
// launchctl still printed the environment of the user's services, and with mach-lookup denied launchd took a disable). So the check starts without one:
// this script, run by macOS's own osascript, gives its port up, closes what osascript left open and becomes the command in
// argv. A port given up cannot be asked for again, by it or by any child. If it cannot, it ends with an error and nothing runs.
const NO_LAUNCHD = `function run(argv) {
  const bind = (name, back, ...takes) => ObjC.bindFunction(name, [back, takes]);
  bind('task_self_trap', 'unsigned int');
  bind('task_set_special_port', 'int', 'unsigned int', 'int', 'unsigned int');
  bind('strdup', 'unsigned long', 'char *');
  bind('close', 'int', 'int');
  bind('execv', 'int', 'char *', 'void *');
  ObjC.import('Foundation');
  // argv as C has it: the address of each string in 8 bytes, the low one first, then a 0. JavaScript reaches memory as base64.
  const bytes = [...argv.map((a) => Number($.strdup(a))), 0].flatMap((p) => Array.from({ length: 8 }, (_, i) => Math.floor(p / 256 ** i) % 256));
  while (bytes.length % 3) bytes.push(0);
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let text = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = bytes[i] * 65536 + bytes[i + 1] * 256 + bytes[i + 2];
    text += abc[n >> 18] + abc[(n >> 12) & 63] + abc[(n >> 6) & 63] + abc[n & 63];
  }
  const args = $.NSData.alloc.initWithBase64EncodedStringOptions(text, 0);
  const bootstrap = 4;
  if ($.task_set_special_port($.task_self_trap(), bootstrap, 0) !== 0) throw new Error('the port to launchd could not be given up');
  for (let fd = 3; fd < 256; fd++) $.close(fd);
  $.execv(argv[0], args.bytes);
  throw new Error(argv[0] + ' could not be started');
}`;

// The program and arguments that run `argv` in the check's sandbox (box: checkProfile's text) with no port to launchd.
export const checkCommand = (box, argv) => ['/usr/bin/osascript', ['-l', 'JavaScript', '-e', NO_LAUNCHD, SANDBOX_EXEC, '-p', box, ...argv]];

// The profile text for one run. o: { worktree, branch, denyLog, hookDir, bin, env }; bin is agy's path,
// env the one agy runs with (its HOME decides which git config and which agy state are meant).
export function profile({ worktree, branch, denyLog, hookDir, bin, env }) {
  // The name goes into the paths below: a .. would fold out of refs/heads.
  if (!OWN_BRANCH.test(branch)) throw new Error(`${branch} is not a branch name`);
  const wt = real(worktree);
  const h = real(env.HOME);
  const gitDir = real(resolve(wt, git(env, wt, 'rev-parse', '--absolute-git-dir')));
  const common = real(resolve(wt, git(env, wt, 'rev-parse', '--git-common-dir')));
  const log = join(real(join(denyLog, '..')), denyLog.split('/').pop());
  const agy = join(h, '.gemini', 'antigravity-cli');
  const hooks = hooksPath(wt, env);
  const objects = join(common, 'objects');
  const rx = (p) => q(p).slice(1, -1).replace(/[.*+?^${}()|[\]]/g, '\\$&');
  const ref = join(common, 'refs', 'heads', branch);
  const reflog = join(common, 'logs', 'refs', 'heads', branch);
  return `(version 1)
(allow default)
(deny file-write*)
(allow file-write* ${sub(wt, `${log}.tmp`)} ${lit(log, `${log}.hooked`, '/dev/null', '/dev/tty', '/dev/dtracehelper')} (regex #"^/dev/(fd/|ptmx)"))
(allow file-write* ${sub(...AGY_DIRS.map((d) => join(agy, d)))} ${lit(...AGY_FILES.map((f) => join(agy, f)))})
(deny file-write* ${sub(join(wt, '.git'), join(wt, '.agents'))})
(allow file-write* ${sub(gitDir === common ? join(common, 'logs', 'HEAD') : gitDir)} ${lit(ref, `${ref}.lock`, reflog, ...['HEAD', 'index', 'COMMIT_EDITMSG'].flatMap((f) => [join(gitDir, f), join(gitDir, `${f}.lock`)]))})
(allow file-write-create ${sub(objects)} ${lit(...between(common, ref), ...between(common, reflog))})
(allow file-write* (regex #"^${rx(objects)}/([0-9a-f][0-9a-f]/tmp_obj_|tmp_objdir-)"))
(deny file-write-create ${sub(join(objects, 'info'), join(objects, 'pack'))})
(deny file-write* ${sub(join(objects, 'info'), join(objects, 'pack'))} ${lit(...['gitdir', 'commondir', 'config.worktree'].map((f) => join(gitDir, f)))})
(deny file-write-unlink ${lit(wt, gitDir, objects, `${log}.tmp`)})
(deny file-read-data (regex #"^/dev/ttys") ${sub(h, '/Volumes', '/private/tmp', '/private/var/folders', '/Library/Keychains')})
(allow file-read-data ${sub(wt, common, `${log}.tmp`, real(hookDir), real(SCRIPTS), agy, join(h, '.gemini', 'config', 'projects'), ...(hooks ? [real(hooks)] : []))} ${lit(log, `${log}.hooked`, h, join(h, '.config', 'git', 'ignore'), join(h, '.config', 'git', 'attributes'), ...[bin, process.execPath].filter(Boolean).flatMap((f) => [f, real(f)]), ...configFiles(wt, env).flatMap((f) => [f, real(f)]))})
(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc") (global-name "com.apple.securityd"))
(allow file-read* file-read-data file-write* (require-all (regex #"^/dev/ttys") (extension "com.apple.sandbox.pty")))
(deny user-preference-read user-preference-write)
(deny appleevent-send)
(deny lsopen)
(deny job-creation)
(deny network-outbound (subpath "/"))
(allow network-outbound (literal "/private/var/run/mDNSResponder"))
(deny signal)
(allow signal (target same-sandbox))
`;
}
