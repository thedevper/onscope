#!/usr/bin/env node
// worker.mjs --harness agy (#1240): one worker that runs on the Antigravity CLI instead of Claude Code, for a docs-only change
// or a small code change with a check. agy has no detached session, so a supervisor (this file, run detached) runs the agy
// adapter in a child (this file's `run`), and whatever way that ends, writes the result in the worker's workers.json entry
// and a report in the master's inbox. The entry is `kind: "headless"` with session null, so every reader of background
// workers skips it.
// Threat model: stops a task that is neither docs only nor a small code change with a check (codeRefusal), a repo with a git
// hook, a submodule, or a git config that runs a program the worker may write or holds a login (scripts/harness/git-config.mjs),
// a worktree holding ignored files (an .env agy would send to its provider), and an agy helper it would have to rewrite (every
// shell command would fail) from starting; and a branch with a file the worker does not own, or a code change whose check did
// not pass in its sandbox (no network, no login), from being pushed.
// Does not judge what the docs say, or wrong code that passes its check (the master's review of the PR does), and a
// supervisor killed outright reports nothing (lib/inbox-watch.mjs names it).
// usage: node harness-start.mjs supervise|run <worker> <run id>
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agy, checkCommit, endCheck, summarize, switchAsks } from '../../../../scripts/harness/agy.mjs';
import { OWN_BRANCH } from '../../../../scripts/harness/agy-policy.mjs';
import { SANDBOX_EXEC } from '../../../../scripts/harness/agy-sandbox.mjs';
import { configRefusal } from '../../../../scripts/harness/git-config.mjs';
import { boxOf, send } from '../../../../scripts/lib/inbox.mjs';
import { ownerFiles } from '../../../../scripts/lib/judge-merges.mjs';
import { dataDir, real, under } from '../../../../scripts/lib/paths.mjs';
import { parseStarts, psStartArgv, sameStart } from '../../../../scripts/lib/proc.mjs';
import { alive } from '../../../../scripts/lib/sessions.mjs';
import { readRegistry, updateRegistry } from '../registry.mjs';
import { globsOf, ownsMatcher } from './globs.mjs';
import { proposeTier } from './model-tier.mjs';
import { git } from './worktrees.mjs';

const SELF = fileURLToPath(import.meta.url);

// The options of a start that agy cannot follow, and why. --model names a Claude model; agy runs on its own default.
const NOT_ON_AGY = { role: 'it loads no role plugin', 'keep-tools': 'it has no connectors', parent: 'it cannot read a map thread', model: 'it runs on its own default model', why: 'it has no model tier to give a reason for', shares: 'it cannot hear from the workers it would share with', adopt: 'it has no open session' };

// Docs for agy, a file or a glob: what model-tier.mjs takes as docs nobody runs, but no .txt (requirements.txt, robots.txt),
// no .mdx (code at build), no file an agent reads as its rules, and nothing under a dot folder (.github/).
const NO_DOC = /\.(txt|mdx)$|(^|\/)(GEMINI|CLAUDE|AGENTS|SKILL)(\.[\w-]+)*\.md$|(^|\/)\./i;
const isDocs = (f) => !NO_DOC.test(f) && proposeTier({ owns: [f] }).tier === 'haiku';

// The one place that says a task is mechanical enough for agy: why not, or ''. Its files alone must be docs, and the whole
// start must propose the lowest tier, so a riskiest row in the destination refuses.
export function notMechanical({ owns, type, destination }) {
  const globs = globsOf(owns).split(' ').filter(Boolean);
  if (!globs.length) return '--owns names no file';
  const other = globs.find((g) => !isDocs(g));
  if (other) return `--owns ${other} is not docs only`;
  const p = proposeTier({ owns: globs, type, destination });
  return p.tier === 'haiku' ? '' : p.reasons.join('; ');
}

// A code file agy may own: a source file by its extension, so no manifest, lock file, workflow, Dockerfile or shell script
// is one. ownerFiles (what a merge leaves to the owner: data, infrastructure, deploys) and the riskiest rows come first;
// NO_CODE is what they leave: source files that are a manifest or a config, that a tool runs by their name (a build, an
// install, a git event, a test runner's start), that deploy or release, or that say who may do what. A list of names cannot
// be complete: the master picks the files and reviews the diff, and this only stops the plain slips.
const SOURCE = /\.([cm]?[jt]sx?|py|rb|go|rs|java|kt|swift|c|h|cc|cpp|hpp|cs|php|vue|svelte|s?css|html)$/i;
const NO_CODE = [
  /(^|\/)\./,
  /(^|\/)(setup|conftest|settings|fabfile|noxfile|tasks|dodo|manage|conanfile|sitecustomize)\.py$|(^|\/)(build\.rs|package\.swift|(gulp|grunt)file(\.\w+)+)$|(^|\/)node_modules\//i,
  /(^|[/.])(config|conf)\.\w+$|(^|\/)(config|environments?)\//i,
  /(^|\/)(pre|post)-?(install|uninstall|publish|pack|build|test|start|version)(?=[/._-])|(^|\/)(prepare|(global|jest|vitest|test)[.-]?setup|setup-?tests?|vitest\.workspace)(?=[/._-])/i,
  /(^|\/)((un)?install|(tests?|spec|__tests__)\/setup)\.\w+$|[._-](pre|post)-?(un)?install(?=[/._-])/i,
  /(^|[/._-])((pre|post)-(commit|push|merge|checkout|rewrite|receive)|commit-msg|ci|(pre|post)?-?deploy|deploy(er|ment)?s?|rollback|infra|terraform|helm|k8s|pulumi|cdk)(?=[/._-])|(^|\/)cd(?=[/.])/i,
  /(^|\/)[\w-]*git-?hooks?\/|(^|\/)hooks?\/(?!([^/]+\/)*(use[^/]*|index\.[jt]sx?)$)/i,
  /(^|[/._-])(sandbox|permissions?|acl|rbac)(?=[/._-])/i,
];
// These words are ordinary in the name of a page or a component (settings/page.tsx, PublishButton.tsx).
const VIEW = /\.([jt]sx|vue|svelte|html|s?css)$/i;
const NO_CODE_BUT_VIEWS = /(^|\/)settings\/|(^|[/._-])(publish|polic(y|ies)|release)(?=[/._-])/i;
// A name in camel case as separate words, as every list here reads them (authService.ts, userPermissions.ts, ACLManager.ts).
const words = (f) => f.replace(/([a-z\d])(?=[A-Z])|([A-Z])(?=[A-Z][a-z])/g, '$&-');

// Why a task that is not docs only is no small code change either, or ''. Every word of --owns is one file by its path.
export function codeRefusal({ owns, type, destination, check }) {
  const files = String(owns ?? '').split(/[\s,]+/).filter(Boolean);
  const wide = files.find((f) => /[*?]|^\/|\/$|(^|\/)\.\.?(\/|$)/.test(f));
  if (!files.length || wide) return `a code task names each file by its path in the repo${wide ? `, and ${wide} is none` : ''}`;
  const off = (f) => NO_CODE.some((re) => re.test(f)) || (!VIEW.test(f) && NO_CODE_BUT_VIEWS.test(f)) || ownerFiles([f], { owner: [], files: [] }).length > 0;
  const bad = files.find((f) => !isDocs(f) && (!SOURCE.test(f) || off(f) || off(words(f))));
  if (bad) return `${bad} is no ordinary source file (CI, deploy, hooks, manifests, lock files, config, permissions and data stay off agy)`;
  const p = proposeTier({ owns: files.flatMap((f) => [f, words(f)]), type, destination });
  if (p.tier === 'opus') return p.reasons.join('; ');
  return check ? '' : 'a code task needs --check "<command>", which decides whether it is pushed';
}

const askText = (line) => `the ${line} switch asks before a ${line} here (or cannot be read), and agy commits and is pushed with nobody to ask`;

// Why agy's helper would fail every shell command of a worker (#1369), or ''. agy rewrites it at its first shell command after
// an update, which the sandbox denies, so one written for a binary that is gone refuses. Only read, never opened to write.
function helperRefusal(home, exists) {
  const file = join(home, '.gemini', 'antigravity-cli', 'bin', 'agentapi');
  const fix = 'run one shell command in agy first';
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    const what = err.code === 'ENOENT' ? 'is missing' : `cannot be read (${err.code})`;
    return `agy's helper ${file} ${what}, and a worker's sandbox cannot write it: ${fix}`;
  }
  const binary = /^exec "([^"\n]+)" agentapi /m.exec(text)?.[1];
  if (!binary) return `agy's helper ${file} names no binary in a form onscope knows, so it is not known to work: ${fix}, and if this stays, report it to onscope`;
  return exists(binary) ? '' : `agy was updated: its helper ${file} still runs ${binary}, which is gone, and a worker's sandbox cannot rewrite it: ${fix}`;
}

// Why this start cannot run on agy, or ''. `asks`: switchAsks of the repo. Read before anything is written.
export function agyRefusal(o, { repo, env = process.env, asks, platform = process.platform, exists = existsSync }) {
  for (const [k, why] of Object.entries(NOT_ON_AGY)) if (o[k] !== undefined && o[k] !== '') return `--${k} does not go with --harness agy: ${why}`;
  const task = notMechanical(o);
  if (!task && o.check) return '--check does not go with a docs-only task on --harness agy: it runs none';
  const code = task && codeRefusal(o);
  if (code) return `${task}: --harness agy takes a docs-only task, or a small code change (${code})`;
  if (platform !== 'darwin' || !exists(SANDBOX_EXEC)) return `agy runs only in the macOS sandbox, and ${SANDBOX_EXEC} is not here`;
  if (!(env.PATH ?? '').split(':').some((d) => d.startsWith('/') && exists(join(d, 'agy')))) return 'agy is not on PATH';
  const home = env.HOME ?? homedir();
  // Only whether the file is there: its content is a login.
  if (!exists(join(home, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'))) return 'agy is not signed in: the owner runs agy once and signs in';
  const helper = helperRefusal(home, exists);
  if (helper) return helper;
  if (asks !== '') return askText(asks);
  if (!OWN_BRANCH.test(o.branch)) return `agy cannot work on branch ${o.branch}`;
  if (spawnSync('git', ['-C', repo, 'remote', 'get-url', 'origin'], { timeout: 10_000 }).status !== 0) return `${repo} has no remote named origin to push to`;
  return '';
}

// Why `tree` is not safe for agy, or '': a git hook, which may run a file the worker writes (what it runs cannot be read
// from its name, so every active one refuses), its git config (configRefusal), a submodule (its git dir is one the worker
// can write, and git status outside the sandbox runs what its config names), or ignored files left there.
const HOOKS = new Set(['pre-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit', 'pre-push', 'post-index-change', 'reference-transaction', 'post-rewrite', 'pre-auto-gc', 'fsmonitor-watchman']);
export function treeRefusal(tree) {
  // Plain git: worktrees.mjs's own turns core.hooksPath and the user's config off.
  const plain = (...a) => spawnSync('git', ['-C', tree, ...a], { encoding: 'utf8', timeout: 10_000 });
  const dir = plain('rev-parse', '--path-format=absolute', '--git-path', 'hooks');
  if (dir.status !== 0) return 'git could not name its hooks folder';
  const hooks = dir.stdout.trim();
  const active = existsSync(hooks) ? readdirSync(hooks).find((f) => HOOKS.has(f) && statSync(join(hooks, f), { throwIfNoEntry: false })?.mode & 0o111) : undefined;
  if (active) return `its git hook ${join(hooks, active)} runs on a commit or push, and may run a file the worker writes`;
  const cfg = configRefusal(tree);
  if (cfg) return cfg;
  const link = git(['-C', tree, 'ls-files', '-s', '-z'], true).split('\0').find((l) => l.startsWith('160000 '));
  if (link) return `it has a submodule (${link.slice(link.indexOf('\t') + 1)}), whose git folder the worker could write`;
  const ignored = git(['-C', tree, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory']).split('\n').filter(Boolean);
  if (ignored.length) return `it holds ignored files agy could read and send to its provider (${ignored.slice(0, 3).join(', ')})`;
  return '';
}

const COMMIT = { feat: 'feat', fix: 'fix', hotfix: 'fix' };
// The second and last turn of a code task whose check failed: what it printed goes back to the same conversation.
const retryBrief = (check, why) => `Your commit was not pushed: \`${check}\`, run on it, did not pass. ${why}

Find the cause in the code, fix it in the files you may change, then git add and git commit once more, by the same rules as before. This is the last try. End with the same two lines.
`;

// The whole brief: agy can read no file of onscope's data folder and run no node, so it holds no onscope command.
// `check`: a code task.
export const agyBrief = ({ tree, branch, destination, owns, outOfScope, check }) => `You make one ${check ? 'small code' : 'docs-only'} change in the git worktree ${tree}, on its branch ${branch}, alone and without asking anyone.

Task: ${destination.trim()}
Files you may change: ${owns}
${outOfScope?.trim() ? `Out of scope: ${outOfScope.trim()}\n` : ''}
How to work:
- Read a file before you change it, and change nothing the task does not name. Write only facts you read in the repo.
- Your shell takes only: git status, diff, log, show, add, commit; ls, cat, head, tail, wc, grep, echo, pwd, mkdir and sed -n '1,20p' <file>. No $, backtick, backslash or glob in a command. Anything else is refused, and one refused call fails the whole run.
- When the change is done, run git diff, then git add <the files> and git commit -m "${check ? COMMIT[branch.split('/')[0]] ?? 'chore' : 'docs'}: <what changed>". Do not push: that is done for you after you end.
${check ? `- You can run no code and no test. After you end, \`${check}\` is run on your commit, with no network, and only a pass is pushed: read the code and its tests with care, and never weaken a test to make it pass. If it fails, its output comes back to you once; so when a value can only be known by running the code, commit your best answer and say so.
` : ''}- End with two lines: what you changed, and anything you could not do.
`;

export const superviseArgs = (name, run) => [SELF, 'supervise', name, run];

// Starts the supervisor detached, in a process group of its own, and returns { pid, start }.
export async function startSupervisor({ name, run, cwd, env }) {
  const dir = join(dataDir(), 'harness');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const log = openSync(join(dir, `${name}.log`), 'a', 0o600);
  const child = spawn(process.execPath, superviseArgs(name, run), { cwd, env, detached: true, stdio: ['ignore', log, log] });
  await new Promise((ok, no) => child.once('spawn', ok).once('error', no));
  child.unref();
  return { pid: child.pid, start: startsOf([child.pid]).get(child.pid) ?? null };
}
const startsOf = (pids) => {
  const [bin, ...args] = psStartArgv(pids);
  return parseStarts(spawnSync(bin, args, { encoding: 'utf8', timeout: 15_000 }).stdout);
};

const me = () => ({ pid: process.pid, start: startsOf([process.pid]).get(process.pid) ?? null });
const entryOf = (name, run) => readRegistry().workers.find((x) => x.name === name && x.run === run);
const setEntry = (name, run, more) => updateRegistry((ws) => ws.map((x) => (x.name === name && x.run === run ? { ...x, ...more } : x)));

// Does the supervisor of entry `w` run, or its adapter? true, false, or undefined when ps could not say.
export const supervisorRuns = (w, starts) => runs(w.supervisor, starts);
export const adapterRuns = (w, starts) => runs(w.adapter, starts);
function runs({ pid, start } = {}, starts = startsOf) {
  // A pid that no process has needs no ps: a ps cut off under load would leave an ended run's --end in doubt (#1380).
  if (!Number.isInteger(pid) || pid <= 1 || !alive(pid)) return false;
  // This process is in every good reading, so a failed ps is never read as "ended".
  const now = starts([pid, process.pid]);
  if (!now.has(process.pid)) return undefined;
  return now.has(pid) ? sameStart(pid, start, now) : false;
}

// --end: TERM to the supervisor, which stops agy through its adapter and reports, then to the adapter, which outlives a
// supervisor killed outright. Never KILL: agy runs in a process group of its own and would outlive both, as it does when
// both were killed outright: then whatever still works in the worktree is named. Why one still runs, or ''.
export async function stopSupervisor(w, opts) {
  // The adapter is read once the supervisor is gone: it may have written its pid since `w` was read.
  const left = (await stop('supervisor', w.supervisor, opts)) || (await stop('adapter', (entryOf(w.name, w.run) ?? w).adapter, opts));
  if (left) return left;
  const now = entryOf(w.name, w.run) ?? w;
  // An adapter killed outright leaves its check running, in a folder of its own outside the worktree.
  const check = now.checkDir ? await endCheck(now.checkDir) : '';
  // A supervisor that ended by itself wrote how: only a run still marked running may have left agy behind.
  return check || (now.state === 'running' ? stillIn(w.worktree) : '');
}
// The process whose folder is in `tree`, given 5 s to go: agy ends a moment after its adapter.
async function stillIn(tree) {
  for (const until = Date.now() + 5000; ; await new Promise((r) => setTimeout(r, 200))) {
    const out = spawnSync('/usr/sbin/lsof', ['-w', '-n', '-P', '-a', '-d', 'cwd', '-u', String(process.getuid()), '-Fpcn'], { encoding: 'utf8', timeout: 15_000, maxBuffer: 1 << 26 }).stdout ?? '';
    const all = [...out.matchAll(/^p(\d+)\nc(.*)\nfcwd\nn(.*)$/gm)].map(([, pid, name, cwd]) => ({ pid: Number(pid), name, cwd }));
    // This process is in every good reading, so a failed lsof is never read as "none".
    if (!all.some((p) => p.pid === process.pid)) return `it cannot be told whether a process still works in ${tree}`;
    const p = all.find((x) => x.pid !== process.pid && under(x.cwd, real(tree)));
    if (!p) return '';
    if (Date.now() > until) return `its supervisor and adapter are gone, but pid ${p.pid} (${p.name}) still works in ${tree}: stop it, then --end again`;
  }
}
async function stop(what, p, { waitMs = 15_000 } = {}) {
  const on = runs(p);
  if (on === undefined) return `it cannot be told whether its ${what} (pid ${p.pid}) runs`;
  if (!on) return '';
  try {
    process.kill(p.pid, 'SIGTERM');
  } catch (err) {
    if (err.code !== 'ESRCH') return `its ${what} (pid ${p.pid}) could not be signalled (${err.code})`;
  }
  for (const until = Date.now() + waitMs; Date.now() < until; ) {
    if (runs(p) === false) return '';
    await new Promise((r) => setTimeout(r, 200));
  }
  return `its ${what} (pid ${p.pid}) did not stop in ${waitMs / 1000} s`;
}

// Why commit `sha` must not be pushed, or '': a file that any commit since the worker's base touched and that it does not
// own, or, for a docs task, that is no docs whatever its glob takes (a code task names each file). A push sends every commit, so one undone later counts too.
function strays(w, sha) {
  try {
    const own = ownsMatcher(globsOf(w.owns));
    const files = [...new Set(git(['-C', w.worktree, 'log', '--format=', '--name-only', '--no-renames', '-m', '-z', `${w.base}..${sha}`], true).split('\0'))].filter(Boolean);
    const said = (what, bad) => (bad.length ? `it changed files ${what}: ${bad.slice(0, 5).join(', ')}` : '');
    return said('it does not own', files.filter((f) => !own(f))) || (w.check ? '' : said('that are no docs', files.filter((f) => !isDocs(f))));
  } catch {
    return 'the files it changed could not be read';
  }
}

// What the supervisor says of a run: the adapter's summary (undefined when it printed none), the signal that stopped the
// supervisor, and the adapter's last words. Returns { state, text }.
// One line of plain characters: a file name or a hook's words may hold a newline, and would read as another message. The
// last words are ours: a report that ends in "restart me fresh" is the worker's ask (inbox-watch.mjs asksFresh).
export function outcome(o) {
  const { state, text } = said(o);
  return { state, text: `${text.replace(/[\s\p{C}]+/gu, ' ')} (end of the run's report)` };
}
function said({ w, summary, stopped, tail }) {
  if (stopped) return { state: 'stopped', text: `agy run stopped (${stopped}); what it committed is on ${w.branch} in ${w.worktree}, ${summary?.push?.pushed ? 'and pushed' : 'with no push confirmed'}` };
  if (!summary) return { state: 'failed', text: `agy run failed with no summary: ${tail || 'it printed nothing'}` };
  const push = summary.push?.pushed ? `${w.branch} is pushed; agy opens no PR and cannot merge` : `${w.branch} is not pushed (${summary.push?.why || 'no push was tried'})`;
  const ok = summary.ok && summary.push?.pushed;
  const why = [summary.ok ? '' : `status ${String(summary.status).slice(0, 40)}`, summary.denied?.length ? `denied: ${summary.denied.join('; ').slice(0, 300)}` : ''].filter(Boolean).join('; ');
  return { state: ok ? 'done' : 'failed', text: `agy run ${ok ? 'done' : 'failed'} in ${summary.minutes} min${why ? ` (${why})` : ''}${summary.retried ? ', after its check failed once' : ''}: ${push}.${ok && w.check ? ' Its check passed.' : ''} Read its diff before you use it. agy's own words: ${String(summary.response ?? '').slice(0, 600)}` };
}

// agy's own token counts: numbers under plain keys, nothing else it says.
export const counts = (usage) => Object.fromEntries(Object.entries(usage && typeof usage === 'object' ? usage : {}).filter(([k, v]) => /^\w{1,40}$/.test(k) && Number.isFinite(v)).slice(0, 20));

// The summary of a run and the one retry after it: the second's, with the time of both. agy counts a resumed run's tokens
// from the start of its conversation (measured, agy 1.6.4), so the second's are those of both.
const bothRuns = (a, b) => ({ ...b, retried: true, minutes: +(a.minutes + b.minutes).toFixed(2), usage: b.usage ?? a.usage });

// The supervisor's child: one adapter run, and for a code task whose check failed one more, its summary on stdout. It starts and pushes only while its supervisor runs.
async function adapterRun(name, run) {
  setEntry(name, run, { adapter: me() }); // first, so --end finds it when the supervisor is gone
  const w = entryOf(name, run);
  const alone = () => (process.ppid === w?.supervisor?.pid ? '' : 'its supervisor is gone');
  if (alone()) throw new Error(alone());
  let checked;
  let failed; // the files of the commit whose check failed: the same ones again are no second try, or a flaky check would pass them
  // Read again here: the owner may have set a switch while agy ran or its check did.
  const asked = () => {
    const line = switchAsks(w.worktree);
    return line && askText(line);
  };
  const mayPush = async (sha) => {
    const why = alone() || asked() || strays(w, sha);
    if (why || !w.check) return why;
    const files = git(['-C', w.worktree, 'rev-parse', '--verify', `${sha}^{tree}`], true).trim();
    if (files === failed) return 'its second run changed nothing';
    failed = files;
    checked = await checkCommit({ worktree: w.worktree, sha, command: w.check, onDir: (checkDir) => setEntry(name, run, { checkDir }) });
    setEntry(name, run, { checkDir: undefined });
    return checked.why || alone() || asked(); // the check takes minutes
  };
  const o = { worktree: w.worktree, branch: w.branch, mayPush };
  let s = summarize(name, await agy.spawn({ ...o, prompt: readFileSync(w.brief, 'utf8') }));
  const no = checked?.retry && (alone() || asked()); // a second turn commits again
  if (no) s.push.why += `; no second run: ${no}`;
  else if (checked?.retry && s.conversationId) {
    const { why } = checked;
    checked = undefined;
    s = bothRuns(s, summarize(name, await agy.resume({ ...o, conversation: s.conversationId, prompt: retryBrief(w.check, why) })));
    if (!checked) s.push.why += `; before that, ${why}`; // the second run ended before its check
  }
  process.stdout.write(`${JSON.stringify(s)}\n`);
}

async function supervise(name, run) {
  const w = entryOf(name, run);
  if (!w) throw new Error(`no worker ${name} with run ${run}`);
  // First, so a start killed before it wrote the pid leaves no supervisor --end cannot find.
  setEntry(name, run, { supervisor: me() });
  let stopped = '';
  let child;
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    process.on(sig, () => {
      stopped ||= sig;
      child?.kill('SIGTERM'); // the adapter kills agy's whole group on it
    });
  }
  let out = '';
  let err = '';
  child = spawn(process.execPath, [SELF, 'run', name, run], { cwd: w.worktree, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.setEncoding('utf8').on('data', (d) => (out += d));
  child.stderr.setEncoding('utf8').on('data', (d) => (err = (err + d).slice(-2000)));
  await new Promise((r) => child.once('close', r).once('error', (e) => ((err += e.message), r())));
  let summary;
  try {
    summary = JSON.parse(out);
  } catch {} // killed or crashed before its summary: the words on stderr say why
  const { state, text } = outcome({ w, summary, stopped, tail: err.trim().split('\n').slice(-3).join(' ').slice(0, 300) });
  // The report first: an entry that says it ended with no report would hide the run from the watch. The run id stands
  // where a session's id would, so --inbox shows the report as this worker's own.
  send(dataDir(), boxOf(dataDir(), w), { from: name, text, session: run, ...(state === 'done' ? {} : { kind: 'blocked' }) });
  setEntry(name, run, { state, ...(summary?.usage ? { usage: counts(summary.usage) } : {}) });
}

if (process.argv[1] === SELF) {
  const [cmd, name, run] = process.argv.slice(2);
  if (!['supervise', 'run'].includes(cmd) || !name || !run) {
    process.stderr.write('usage: node harness-start.mjs supervise|run <worker> <run id>\n');
    process.exit(2);
  }
  await (cmd === 'run' ? adapterRun : supervise)(name, run);
}
