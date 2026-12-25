// Change watch (owner 2026-12-05): work stops less because someone is woken on a real change, and a quiet period
// costs no model tokens. Plain code, no model. Two parts:
// - changeWatch(): read by the broker's watch (scripts/broker.mjs --watch) every changePollMs (default 5 minutes); its
//   [key, line] pairs wake the master once per key, as the watch's other lines. It names what the rest of the watch
//   does not: the default branch's CI red on a registered repo (after a merge nobody's PR is watched any more), and a
//   registered background worker whose session died mid-turn (listed working with no process, wake.mjs stalled) with
//   no unread message (inbox-watch.mjs names that one), so nobody would ever wake it. A failed CI or remote read is
//   read again after RETRY_MS, the wait about doubling up to everyMs, and is said only once it has failed for FAIL_WAKE_MS (#1080).
// - `node skills/master/scripts/lib/change-watch.mjs --beat`, run by a scheduler outside the master (launchd every 5 minutes; `--plist`
//   prints the job, installed by hand), since the watch above dies with the master session: it reads whether the
//   master session runs and whether its broker watch runs, compares with the last state saved in D/change-watch.json,
//   exits silently when nothing changed, and on a change prints one line and shows a local notification (nothing leaves
//   the machine). Once a day it shows a heartbeat, so a dead beat is noticed by its silence. A read that fails is the
//   state `unknown`, never `down`.
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readJson, writeJsonAtomic } from '../../../../scripts/lib/io.mjs';
import { unread } from '../../../../scripts/lib/inbox.mjs';
import { quote } from '../../../../scripts/lib/quote.mjs';
import { liveAgents } from '../../../../scripts/lib/live.mjs';
import { listAgents, MASTER_VAR, STALL_SETTLE_MS, stalled } from '../../../../scripts/lib/wake.mjs';
import { FAIL_WAKE_MS, failStreaks, githubRepo, isCarryOn, RETRY_MS } from './inbox-watch.mjs';

export { FAIL_WAKE_MS, RETRY_MS };
export const CHANGE_POLL_MS = 300_000;
export const BEAT_DAY_MS = 86_400_000;
const DEAD_LIST = ' dead-list'; // the session listing's streak id: no clone path starts with a space
const first = (s) => String(s ?? '').trim().split('\n')[0].slice(0, 160);

// The GitHub repo and default branch of a local clone, from git alone (no network), through the watch's async runner
// so a slow disk never holds up the queue's lines: { repo, branch }, null (no origin, or not on GitHub), or { error }
// when git failed, which is never read as "nothing to watch". No hooks and no fsmonitor, as every master read of a clone.
export async function repoOf(run, dir) {
  // No cwd of the clone's own (-C names it), so a clone folder that is gone is git's own "cannot change to" error.
  const git = (...args) => run(['git', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-C', dir, ...args], 10_000);
  const r = await git('remote', 'get-url', 'origin');
  if (r?.exitCode === 2 && /no such remote/i.test(r.stderr)) return null;
  if (r?.exitCode !== 0) return { error: r ? first(r.stderr) || `git exited ${r.exitCode}` : 'git did not run or ran past 10 s' };
  const repo = githubRepo(r.stdout);
  if (!repo) return null;
  const h = await git('symbolic-ref', '--short', 'refs/remotes/origin/HEAD');
  const branch = h?.exitCode === 0 && h.stdout.trim().replace(/^origin\//, '');
  if (branch) return { repo, branch };
  // origin/HEAD unset locally (a clone made by remote add): GitHub's default branch, never a guessed main, whose empty
  // run list would read green forever on a repo whose default is another branch.
  const v = await run(['gh', 'repo', 'view', repo, '--json', 'defaultBranchRef', '-q', '.defaultBranchRef.name'], 30_000);
  const name = v?.exitCode === 0 && v.stdout.trim();
  return name ? { repo, branch: name } : { error: `no origin/HEAD and gh repo view failed (${v ? first(v.stderr) || `gh exited ${v.exitCode}` : 'gh did not run or ran past 30 s'})` };
}

// One watcher: `changeLines()` returns the pairs now, reading at most every `everyMs` (the last pairs in between).
// `run` is the watch's runner (argv, timeout, cwd) -> { exitCode, stdout, stderr } or undefined; `repos` the registered
// clones' paths (broker.json `repos`, unchecked); `claude` the found claude or null.
// `mine(w)`: the workers this watch looks after (all by default).
export function changeWatch({ D, run, claude, repos, everyMs, mine = () => true, now = Date.now, repoOf: of = repoOf }) {
  everyMs = Math.min(Math.max(Number(everyMs) || CHANGE_POLL_MS, 60_000), 3_600_000);
  const dirs = Array.isArray(repos) ? repos.filter((r) => typeof r === 'string') : [];
  const where = new Map(); // dir -> { repo, branch } or null: a clone's remote does not move while the watch runs
  const at = async (dir) => {
    if (where.has(dir)) return where.get(dir);
    const w = await of(run, dir);
    if (!w?.error) where.set(dir, w); // a failed git read is read again next time
    return w;
  };
  let gone = [];
  let goneAt = -Infinity;
  const dead = new Map(); // worker -> first time read stalled, so a session starting (no pid for ~2 s) is not dead
  // repo:run id -> the last verdict of a job read that worked (neverRan), saved in D since every --once is a new process
  // (#1122), and kept only for runs still red, so it does not grow.
  const ranFile = join(D, 'change-watch-runs.json');
  const ran = new Map();
  try {
    for (const [k, v] of Object.entries(readJson(ranFile) ?? {})) if (typeof v === 'boolean') ran.set(k, v);
  } catch {} // missing or damaged: no verdict yet
  let ranSaved = JSON.stringify(Object.fromEntries(ran));
  const redOf = new Map(); // dir -> the red lines of its last read that worked, kept open through a failed read
  const listed = new Set(); // repos whose run list a read in this process got: only their verdicts are pruned
  const nextAt = new Map(); // dir -> when its CI is read again
  // #1080: a transient GitHub 5xx is no wake: a clone's failing CI or remote read (and the session listing, under
  // DEAD_LIST) is said only once it has failed for FAIL_WAKE_MS (failStreaks), and is read again after its failing
  // time (RETRY_MS at least, everyMs at most): the wait about doubles.
  const streaks = failStreaks(join(D, 'change-watch-reads.json'), everyMs);
  const readRepo = async (dir, t) => {
    const l = await readRed(dir);
    const fail = l.find(([k]) => k.startsWith('main-read-failed:'));
    const wait = streaks.step(dir, fail, t);
    if (!fail) redOf.set(dir, l);
    else nextAt.set(dir, t + wait);
  };
  const failLine = (dir) => streaks.line(dir);
  const readRed = async (dir) => {
    const w = await at(dir);
    if (!w) return [];
    if (w.error) return [[`main-read-failed:${dir}`, `the change watch could not read the remote of ${dir} (${w.error}): a red default branch there goes unseen until it can`]];
    const { repo, branch } = w;
    const r = await run(['gh', 'run', 'list', '-R', repo, '--branch', branch, '--event', 'push', '--limit', '20', '--json', 'databaseId,status,conclusion,headSha,workflowName,url'], 30_000, D);
    let runs;
    try {
      runs = r?.exitCode === 0 ? JSON.parse(r.stdout) : undefined;
    } catch {} // not JSON: a failed read below
    if (!Array.isArray(runs)) return [[`main-read-failed:${repo}`, `the change watch could not read ${repo}'s ${branch} CI (${r ? first(r.stderr) || `gh exited ${r.exitCode}` : 'gh did not run or ran past 30 s'}): a red ${branch} there goes unseen until it can`]];
    listed.add(repo);
    // The newest finished run of each workflow (gh lists newest first); red when it failed.
    const last = new Map();
    // A cancelled or skipped run says nothing about the branch (a newer push cancels one), so it never hides a red one.
    for (const x of runs) if (x?.status === 'completed' && !['cancelled', 'skipped'].includes(x.conclusion) && !last.has(x.workflowName)) last.set(x.workflowName, x);
    const failed = [...last.values()].filter((x) => ['failure', 'timed_out', 'startup_failure'].includes(x.conclusion));
    return Promise.all(failed.map(async (x) => {
      const key = `main-red:${repo}:${x.databaseId}`;
      // Its own key: a run first said red because the job read failed still gets the right line once a read works.
      if (await neverRan(repo, x.databaseId)) return [`main-norun:${repo}:${x.databaseId}`, `${repo} ${branch} CI did not run: runner not acquired, rerun it (${x.url})`];
      return [key, `${repo} ${branch} CI is red: ${x.workflowName} ${x.conclusion} on ${String(x.headSha).slice(0, 8)} (${x.url}): find the merge that broke it and start a fix before the next merge lands on it`];
    }));
  };
  // A failed run whose jobs all ended cancelled or skipped without one step that ran (a hosted runner never picked the job
  // up) tested nothing. Any failed read or unexpected shape is false: it never hides red.
  const neverRan = async (repo, id) => {
    const r = await run(['gh', 'run', 'view', String(id), '-R', repo, '--json', 'jobs'], 30_000, D);
    const memo = `${repo}:${id}`;
    try {
      const jobs = r?.exitCode === 0 ? JSON.parse(r.stdout)?.jobs : undefined;
      if (!Array.isArray(jobs)) return ran.get(memo) ?? false; // a failed read keeps the verdict of a read that worked
      const v = jobs.length > 0 && jobs.every((j) => ['cancelled', 'skipped'].includes(j?.conclusion) && Array.isArray(j.steps) && j.steps.length === 0) && jobs.some((j) => j.conclusion === 'cancelled');
      ran.set(memo, v);
      return v;
    } catch {
      return ran.get(memo) ?? false;
    }
  };
  const mainRed = (t) => Promise.all(dirs.filter((d) => t >= (nextAt.get(d) ?? -Infinity)).map((d) => (nextAt.set(d, t + everyMs), readRepo(d, t))));
  const deadWorkers = async (t) => {
    let workers = [];
    try {
      workers = (readJson(join(D, 'workers.json'))?.workers ?? []).filter((w) => w && w.kind === 'bg' && typeof w.name === 'string' && mine(w));
    } catch {} // a registry being rewritten: the next read
    if (!workers.length) return [];
    const list = claude ? await listAgents(run, claude) : undefined;
    const wait = streaks.step(DEAD_LIST, list ? undefined : ['dead-list-failed', `claude agents --json ${claude ? 'failed' : 'was not found'}, so the change watch cannot tell which workers died mid-turn`], t, FAIL_WAKE_MS);
    // A failed read keeps the dead: keys already open, so the same worker is not announced again after it (#1001).
    if (!list) {
      goneAt = t + wait;
      return [...streaks.line(DEAD_LIST), ...gone.filter(([k]) => workers.some((w) => k.startsWith(`dead:${w.name}:`)))];
    }
    const found = liveAgents(workers, list);
    const lines = [];
    for (const w of workers) {
      const a = found.get(w.name);
      if (!a || !stalled(a)) {
        dead.delete(w.name);
        continue;
      }
      const since = dead.get(w.name) ?? t;
      dead.set(w.name, since);
      if (t - since < STALL_SETTLE_MS) continue;
      let mail = [];
      try {
        mail = unread(D, w.name).filter((m) => !isCarryOn(m)); // as inbox-watch.mjs counts it, else nobody names this worker (#1278)
      } catch {} // a name no inbox can have
      if (mail.length) continue; // inbox-watch.mjs names it with its unread messages
      lines.push([`dead:${w.name}:${a.sessionId}`, `${w.name}'s session died mid-turn (listed working with no process) and nothing in its inbox would wake it: wake it now with worker.mjs --nudge ${w.name}`]);
    }
    return lines;
  };
  return async function changeLines() {
    const t = now();
    const reads = [mainRed(t)];
    if (t >= goneAt) {
      goneAt = t + everyMs; // a read that throws is tried again in everyMs
      reads.push(
        deadWorkers(t).then((l) => {
          gone = l;
          // A stalled worker needs a second read past the settle time: soon, not in everyMs.
          if ([...dead.values()].some((s) => t - s < STALL_SETTLE_MS)) goneAt = t + STALL_SETTLE_MS;
        }),
      );
    }
    await Promise.all(reads);
    streaks.save((d) => d === DEAD_LIST || dirs.includes(d));
    // Verdicts of runs no read still shows red are dropped (a key's tail after its prefix is the memo's repo:run id).
    const red = new Set([...redOf.values()].flat().map(([k]) => k.slice(k.indexOf(':') + 1)));
    // Only repos whose run list was read in this process: a new watcher's first failed read knows no red run yet.
    for (const k of ran.keys()) if (listed.has(k.slice(0, k.lastIndexOf(':'))) && !red.has(k)) ran.delete(k);
    const kept = JSON.stringify(Object.fromEntries(ran));
    if (kept !== ranSaved) {
      try {
        writeJsonAtomic(ranFile, Object.fromEntries(ran));
        ranSaved = kept;
      } catch {} // an unwritable data folder: the verdicts live in this process only
    }
    return [...dirs.flatMap((d) => [...failLine(d), ...(redOf.get(d) ?? [])]), ...gone];
  };
}

// --beat's state now: { master: up|down|unknown, watch: up|down|unknown }. `agents` is the claude agents list (or
// undefined when it failed), `session` the master's session id (D/master-session.json), `ps` the process list's text
// (or undefined).
export function beatState({ agents, session, ps }) {
  let master = 'unknown';
  if (agents && session) master = agents.some((a) => a?.sessionId === session && a.pid != null) ? 'up' : 'down';
  // The watch's own process: node (any flags, a path with spaces) running broker.mjs --watch, never a shell or grep
  // line that only names it.
  const watch = typeof ps === 'string' ? (/^\s*(?:\S*\/)?node\s[^\n]*?\bbroker\.mjs --watch\b/m.test(ps) ? 'up' : 'down') : 'unknown';
  return { master, watch };
}

// What --beat says, from the saved { state, beatAt, watchGoneAt } and the state now: { say: [lines], save }. Nothing
// to say on the same state inside a day; the first beat says only a down or unknown part. The watch is gone for a
// moment on every wake (a --once exits on its line and is started again after the master's turn; a Monitor watch
// every 30 minutes), so it reads down only once gone for WATCH_GRACE_MS.
export const WATCH_GRACE_MS = 1_800_000;
export function beatStep(saved, state, t) {
  // A ps read that failed keeps the grace start, so an unknown beat never restarts it.
  let watchGoneAt = state.watch === 'unknown' ? Number(saved?.watchGoneAt) || undefined : undefined;
  if (state.watch === 'down') {
    watchGoneAt = Number(saved?.watchGoneAt) || t;
    if (t - watchGoneAt < WATCH_GRACE_MS) state = { ...state, watch: saved?.state?.watch ?? 'up' };
  }
  const say = [];
  const old = saved?.state;
  for (const k of ['master', 'watch']) {
    const was = old?.[k];
    if (was === state[k] || (was === undefined && state[k] === 'up')) continue;
    const what = k === 'master' ? 'the onscope master session' : "the master's broker watch";
    say.push(`${what} is ${state[k] === 'unknown' ? 'unknown (it could not be read)' : state[k]}${was ? ` (was ${was})` : ''}`);
  }
  let beatAt = Number(saved?.beatAt) || (saved ? 0 : t); // a first beat says no heartbeat
  if (!say.length && t - beatAt >= BEAT_DAY_MS) say.push(`heartbeat: change watch alive; master ${state.master}, watch ${state.watch}`);
  if (say.length) beatAt = t;
  return { say, save: { state, beatAt, ...(watchGoneAt ? { watchGoneAt } : {}) } };
}

const LABEL = 'com.onscope.change-watch';
// The launchd job that runs --beat every 5 minutes (macOS); printed for the owner to install by hand. launchd gives a
// job only /usr/bin:/bin:/usr/sbin:/sbin, where claude is not found and the master would always read unknown: the
// job carries the PATH (and CLAUDE_CONFIG_DIR, when set) of the shell that printed it. Like scripts/morning-report.plist
// it finds the installed onscope (Claude Code's install record, a user install first) and node (on that PATH) at each
// run, never a versioned plugin cache folder or a Homebrew Cellar node that the next update removes (#1013). `config`:
// the Claude config folder whose install record it reads.
export function plist(config, env = process.env) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const vars = ['PATH', 'CLAUDE_CONFIG_DIR'].filter((k) => env[k]).map((k) => `    <key>${k}</key><string>${esc(env[k])}</string>\n`).join('');
  const find = `const p=require(process.argv[1]).plugins;const e=Object.entries(p).flatMap(([k,l])=>k.startsWith("onscope@")?l:[]).sort((a,b)=>(b.scope==="user")-(a.scope==="user"))[0];if(!e)process.exit(1);console.log(e.installPath)`;
  const sh = `root="$(node -e ${quote(find)} ${quote(join(config, 'plugins', 'installed_plugins.json'))})" || { echo "change-watch: FAIL onscope is not installed"; exit 1; }; exec node "$root/skills/master/scripts/lib/change-watch.mjs" --beat`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!--
  onscope's change watch beat (skills/master/scripts/lib/change-watch.mjs, its beat), every 5 minutes. It runs the installed
  onscope's copy with the node on PATH, both found at each run. It reads no repo, so it needs no Removable Volumes or
  Full Disk Access grant (the morning report's job does, for a repo on an external volume).
-->
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/sh</string>
    <string>-c</string>
    <string>${esc(sh)}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
${vars}  </dict>
  <key>StartInterval</key><integer>300</integer>
  <key>ProcessType</key><string>Background</string>
</dict>
</plist>
`;
}

// Without the master's variables (#401), as the broker's runner, should the beat be started from a master shell.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !MASTER_VAR.test(k)));
const sh = (argv, timeout = 20_000) =>
  new Promise((res) => execFile(argv[0], argv.slice(1), { encoding: 'utf8', timeout, maxBuffer: 8_000_000, env }, (err, stdout, stderr) => res(err && typeof err.code !== 'number' ? undefined : { exitCode: err ? err.code : 0, stdout: stdout ?? '', stderr: stderr ?? '' })));

async function beat() {
  const { dataDir } = await import('../../../../scripts/lib/paths.mjs');
  const { which } = await import('../../../../scripts/lib/tools.mjs');
  const D = dataDir();
  let claude = null;
  try {
    claude = which('claude');
  } catch {} // no claude on PATH: master unknown
  const agents = claude ? await listAgents(sh, claude) : undefined;
  let session;
  try {
    session = readJson(join(D, 'master-session.json'))?.sessionId;
  } catch {} // unreadable: master unknown
  const p = await sh(['ps', '-xo', 'command']); // this user's processes only, never another user's watch
  const state = beatState({ agents, session, ps: p?.exitCode === 0 ? p.stdout : undefined });
  const file = join(D, 'change-watch.json');
  let saved;
  try {
    saved = readJson(file);
  } catch {} // damaged: read as a first beat
  const { say, save } = beatStep(saved, state, Date.now());
  // Said before it is saved, so a data folder that cannot be written never hides the change it would say.
  if (say.length) {
    const text = say.join('; ');
    process.stdout.write(`onscope change watch: ${text}\n`);
    if (process.platform === 'darwin') await sh(['osascript', '-e', `display notification ${JSON.stringify(text)} with title "onscope"`]);
  }
  // Saved on any change, a silent one too (the watch's grace start).
  if (JSON.stringify(save) !== JSON.stringify(saved)) writeJsonAtomic(file, save);
}

// argv[1] by its real path: node loads the module by its real one, and the job names it through the install record's
// path, which may run through a link (gemini review of #1014: a linked path ran nothing and exited 0).
let started = process.argv[1];
try {
  started = realpathSync.native(started);
} catch {}
if (started && fileURLToPath(import.meta.url) === started) {
  const arg = process.argv[2];
  if (arg === '--beat') await beat();
  else if (arg === '--plist') process.stdout.write(plist((await import('../../../../scripts/lib/paths.mjs')).configDir()));
  else {
    process.stderr.write('usage: change-watch.mjs --beat | --plist\n');
    process.exit(2);
  }
}
