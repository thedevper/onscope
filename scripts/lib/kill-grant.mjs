// #1025: the owner's kill grant. Once, in the master chat, the owner lets the master kill one named process of the
// owner's own user that the master did not start (a stuck user daemon): scripts/kill-grant.mjs --ask <pid> reads the
// live process and prints a grant id for the master to show; --grant records it only on the owner's own typed yes in
// the master transcript, checked by ownerProof as push-grant.mjs --grant checks one. scripts/kill-guard.mjs then lets
// the master's next `kill [-<signal>] <pid>` of exactly that process through once and records it used. Every line is
// one JSON object in D/kill-grants.jsonl: kind `ask`, `grant` (the owner's yes) or `used`.
// The process is named by pid, uid, start time and command, so a pid the system gave to another process since (pid
// reuse) is no granted one. Node built-ins only: the kill guard loads this file on every kill line.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, readlinkSync } from 'node:fs';
import { basename, join } from 'node:path';

export const GRANTS_FILE = 'kill-grants.jsonl';
// An ask is open, and a grant usable, for 10 minutes from when it was written.
export const GRANT_MS = 10 * 60 * 1000;

const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 8);
// The id has a question's shape (a-<8 hex>), so ownerProof reads "yes a-…" as it reads a question's.
export const killGrantId = (p) => `a-${hash(['kill-grant', p.pid, p.uid, p.start, p.command].join('\n'))}`;

// The live process: { pid, uid, start, command, comm }, or null when no process has the pid. start is ps's lstart in
// UTC (to the second), command the whole command line, comm the executable's name or path. Throws when ps fails.
export function processOf(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  const env = { ...process.env, LC_ALL: 'C', TZ: 'UTC0' };
  const ps = (field) => spawnSync('ps', ['-ww', '-o', field, '-p', String(pid)], { encoding: 'utf8', env });
  const a = ps('uid=,lstart=,command=');
  // No such process: exit 1 with nothing on stdout or stderr. Any other failure is no proof it is gone.
  if (a.status === 1 && !a.stdout.trim() && !a.stderr.trim()) return null;
  if (a.status !== 0) throw new Error(`ps failed: ${a.error?.message ?? a.stderr.trim()}`);
  const m = /^\s*(\d+)\s+(\w{3} \w{3} +\d+ \d\d:\d\d:\d\d \d{4})\s+(.*)$/.exec(a.stdout.replace(/\n$/, ''));
  if (!m) throw new Error(`ps gave a line this reader cannot read: ${a.stdout.slice(0, 80)}`);
  // The name decides launchd and claude: a failed read refuses rather than judge by the command text.
  const c = ps('comm=');
  // Ended between the two reads: gone, as the first read says of a pid no process holds (#1033).
  if (c.status === 1 && !c.stdout.trim() && !c.stderr.trim()) return null;
  if (c.status !== 0) throw new Error(`ps failed: ${c.error?.message ?? c.stderr.trim()}`);
  return { pid, uid: +m[1], start: m[2].replace(/ +/g, ' '), command: m[3].trim(), comm: c.stdout.trim() };
}

// A claude process by its name, its command's first word, or (Linux, which keeps 15 characters of a name) its executable.
// A native install's versions/<v> or npm's claude.exe, " (deleted)" after it once an update has replaced the file
// (#938); kill-guard.mjs reads it too.
export const isClaudeExe = (exe) => /\/claude\/versions\/[^/]+$|\/claude-code\/bin\/claude\.exe$/.test(exe.replace(/ \(deleted\)$/, ''));
function exeOf(pid) {
  try {
    return readlinkSync(`/proc/${pid}/exe`);
  } catch {
    return '';
  }
}
const isClaude = (p) => [p.comm, p.command.split(/\s/)[0]].some((x) => /(^|\/)claude$/i.test(x) || isClaudeExe(x)) || isClaudeExe(exeOf(p.pid));

// The one pid-1 check: kill-guard.mjs asks it before any ps read, neverWhy after one.
export const pid1Why = (pid) => (pid === 1 ? "pid 1, the system's first process" : '');

// Why the process is never killed from a session, grant or not, or ''. uid is the session's own user.
export function neverWhy(p, uid = process.getuid()) {
  if (pid1Why(p.pid)) return pid1Why(p.pid);
  if (p.uid !== uid) return `${p.pid} (${p.comm}) belongs to another user (uid ${p.uid})`;
  if (basename(p.comm) === 'launchd') return `${p.pid} is launchd`;
  if (/(^|\/)claude\s+daemon\s+run\b/.test(p.command)) return `${p.pid} is claude daemon run, Claude Code's shared background supervisor`;
  if (isClaude(p)) return `${p.pid} is a claude process (${p.comm})`;
  return '';
}

// Windows (#1366). Git Bash's kill takes an msys pid (ps -a: PID, PPID, PGID, WINPID, a state letter before some rows);
// kill -f takes a Windows pid too, and ps -W writes one as itself + 4194304. taskkill takes a Windows pid.
export function msysRows(text) {
  return text.split(/\r?\n/).flatMap((l) => {
    const m = /^[A-Z]?\s*(\d+)\s+\d+\s+(\d+)\s+(\d+)\s/.exec(l);
    return m ? [{ pid: +m[1], pgid: +m[2], win: +m[3] }] : [];
  });
}
// Every Windows pid that `kill <n>` may mean: each reading counts, since the wrong one could be a claude.
export const winPidsOf = (n, rows) =>
  n < 0 ? rows.filter((r) => r.pgid === -n).map((r) => r.win) : [n, ...(n > 4194304 ? [n - 4194304] : []), ...rows.filter((r) => r.pid === n).map((r) => r.win)];

const isWinClaude = (p) => {
  const exe = (p.exe ?? '').replaceAll('\\', '/').toLowerCase();
  return /^claude(\.exe)?$/i.test(p.name ?? '') || isClaudeExe(exe) || /[\\/]@anthropic-ai[\\/]+claude-code[\\/]/i.test(p.command ?? '');
};
// Why one of the Windows pids is never killed, or ''. table: { me, procs: [{ pid, ppid, name, exe, command, sid }] }, sid
// (the owner) read for the asked pids alone and judged for `owned`. tree: taskkill /T, which ends every process below too.
export function winNeverWhy(pids, { me, procs }, tree = false, owned = pids) {
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const asked = pids.map((n) => byPid.get(n)).filter(Boolean); // a pid no process holds ends nothing
  const all = new Set(asked);
  if (tree) for (const p of all) for (const c of procs) if (c.ppid === p.pid) all.add(c);
  for (const p of all) if (isWinClaude(p)) return `${p.pid} is a claude process (${p.name})`;
  for (const p of asked.filter((x) => owned.includes(x.pid))) {
    if (!p.sid) return `${p.pid} (${p.name}), whose owner cannot be read`;
    if (p.sid !== me) return `${p.pid} (${p.name}) belongs to another user`;
  }
  return '';
}

const PS_READ = (pids) => `$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
$ask=@(${pids.join(',')})
$procs=@(Get-CimInstance Win32_Process | ForEach-Object {
  $sid=$null
  if ($ask -contains $_.ProcessId) { try { $sid=(Invoke-CimMethod -InputObject $_ -MethodName GetOwnerSid).Sid } catch {} }
  @{pid=$_.ProcessId;ppid=$_.ParentProcessId;name=$_.Name;exe=$_.ExecutablePath;command=$_.CommandLine;sid=$sid}
})
@{me=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;procs=$procs} | ConvertTo-Json -Compress -Depth 3`;

// The live lists, read once for one command however many kills it holds: Git Bash's own (rows, or why they cannot be
// read) and Windows' (table), with the owner of each pid the command names as a number. 2 s and 9 s at most, so the hook
// answers inside its 15 s.
function readWindows(command) {
  const root = process.env.SystemRoot || 'C:\\Windows';
  // Windows looks for a bare name in the working folder first: never the repo's own ps.exe.
  const p = spawnSync('ps', ['-a'], { encoding: 'utf8', timeout: 2000, cwd: root });
  const unread = p.status !== 0 || !/WINPID/.test(p.stdout) ? `Git's ps failed: ${p.error?.message ?? p.stderr.trim()}` : '';
  const rows = unread ? [] : msysRows(p.stdout);
  const named = [...new Set((command.replace(/["'\\]/g, '').match(/\d+/g) ?? []).map(Number))].filter((n) => n < 2 ** 32);
  const ask = [...new Set(named.flatMap((n) => [...winPidsOf(n, rows), ...winPidsOf(-n, rows)]))];
  const exe = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  // At most 1000 owners, so the script stays inside Windows' longest command line; a pid past them has no owner read.
  const r = spawnSync(exe, ['-NoProfile', '-NonInteractive', '-Command', PS_READ(ask.slice(0, 1000))], { encoding: 'utf8', timeout: 9000, maxBuffer: 64 << 20, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.status !== 0) throw new Error(`the Windows process list failed: ${r.error?.message ?? r.stderr.trim().slice(0, 200)}`);
  const table = JSON.parse(r.stdout);
  if (!table.me || !table.procs?.length) throw new Error('the Windows process list came back empty');
  return { unread, rows, table };
}
let last;
// winNeverWhy for pids of the command, on the live lists; throws when a list it needs cannot be read. msys: pids as Git
// Bash's kill reads them, else Windows pids.
export function winWhy(pids, { msys = false, tree = false, command }) {
  if (last?.command !== command) {
    last = { command };
    try {
      last.read = readWindows(command);
    } catch (err) {
      last.err = err;
    }
  }
  if (last.err) throw last.err;
  const { unread, rows, table } = last.read;
  if (msys && unread) throw new Error(unread);
  if (!msys) return winNeverWhy(pids, table, tree);
  // Any reading that is a claude refuses. The owner is judged on Git Bash's own process when it has that number, since
  // kill then ends that one: a Windows process that happens to share the number is not reached.
  // Not with kill -W, which takes the number as a Windows pid.
  const own = (n) => (/\s-(?:\w*W|-winpid)/.test(command) ? [] : rows.filter((r) => r.pid === n).map((r) => r.win));
  return winNeverWhy(pids.flatMap((n) => winPidsOf(n, rows)), table, tree, pids.flatMap((n) => (own(n).length ? own(n) : winPidsOf(n, rows))));
}

// Every record, a line that is no JSON object skipped; [] when the file cannot be read.
export function grantsOf(D) {
  let text = '';
  try {
    text = readFileSync(join(D, GRANTS_FILE), 'utf8');
  } catch {
    return [];
  }
  return text.split('\n').flatMap((l) => {
    try {
      const r = l.trim() ? JSON.parse(l) : null;
      return r && typeof r === 'object' && typeof r.id === 'string' ? [r] : [];
    } catch {
      return [];
    }
  });
}
export function record(D, rec) {
  appendFileSync(join(D, GRANTS_FILE), `${JSON.stringify(rec)}\n`, { mode: 0o600 });
}

// A record whose fields hash to its id, written under 10 minutes ago: a line added by hand with another process is none.
const fresh = (r, now) => killGrantId(r) === r.id && now - Date.parse(r.at) < GRANT_MS;
const after = (recs, kind, r) => recs.some((x) => x.kind === kind && x.id === r.id && Date.parse(x.at) >= Date.parse(r.at));
// The open ask of `id`: asked under 10 minutes ago and not granted since.
export function openAsk(recs, id, now = Date.now()) {
  const ask = recs.findLast((r) => r.kind === 'ask' && r.id === id);
  return ask && fresh(ask, now) && !after(recs, 'grant', ask) ? ask : undefined;
}
export const openAsks = (recs, now = Date.now()) => recs.filter((r) => r.kind === 'ask' && openAsk(recs, r.id, now) === r);
// The grants that stand: granted under 10 minutes ago and not used since.
export const liveGrants = (recs, now = Date.now()) => recs.filter((r) => r.kind === 'grant' && fresh(r, now) && !after(recs, 'used', r));
// Whether the live process is the one a record names (pid reuse: another start time or command under the same pid).
export const sameProcess = (r, p) => !!p && r.pid === p.pid && r.uid === p.uid && r.start === p.start && r.command === p.command;
