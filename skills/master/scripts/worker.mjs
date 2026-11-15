// Start one onscope worker from a master session, and end it:
//   node worker.mjs --repo <folder> --name <n> --domain <d> [--thread <thread>] [--parent <thread>]
//                   --destination <text> [--type feat|fix|hotfix|release|chore] [--owns <files>] [--check <command>]
//                   [--out-of-scope <text>] [--master <session id>] [--dry-run]
//   node worker.mjs --end <name>        stop a worker's background session, then take it out of the registry
//                                       (an old terminal worker, from 0.3.10 or before, is only taken out)
//   node worker.mjs --end <name> --stopped   one whose start never bound a session, its jobs stopped by hand: a ps
//                                       or claude agents --end could not read counts as nothing left
//   node worker.mjs --wake <name> "<message>"   the master's message to a background worker whose process has ended
//                                       (stop-then-wake, as the pane does); one that runs is left for SendMessage
//   node worker.mjs --scope <name> --owns <files>   set the files an existing worker owns
//   node worker.mjs --rebrief <name>|all   rewrite a running worker's brief from the current brief.md
//   node worker.mjs --rethread <name> --thread <thread>   move a worker to its own thread (registry and brief)
//   node worker.mjs --trust <folder>    open a session in a registered repo not trusted yet, for its trust dialog
//   node worker.mjs --master-settings [--open]   write D/master-settings.json and print how to start a master;
//                                                --open also starts it (a new cmux workspace or Terminal window)
// Owner's model (2026-11-02): a worker is an ordinary Claude Code session in the repo's own folder, the
// folder the map binds or broker.json registers. A start writes the brief to D/briefs/<name>.md, then
// starts a new session there as a Claude Code background session (claude --bg, card D1-A, measured in
// docs/spikes/worker-event-stream.md), in bypassPermissions like the owner's own sessions, with the brief as
// its first prompt, in its own git worktree (claude --worktree <name>, native, branched from origin's default
// branch). An idle session already open in the folder is never taken
// (owner 2026-11-04): it is likely the owner's own, with uncommitted work.
// The worker commits, pushes its branch and opens a PR itself (push follows the owner's switch). Its
// questions go to the thread's waiting_on_owner; the master pane shows them and sends the owner's answer
// straight to the worker session.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readJson, writeJsonAtomic } from '../../../scripts/lib/io.mjs';
import { configDir, dataDir, home, pluginRoot, real, under } from '../../../scripts/lib/paths.mjs';
import { boundDomains, checkName, domainDir, frontmatter, listDomains, readText, sessionSlug } from '../../map/scripts/store.mjs';
import { claudeLine, MASTER_NAME, masterStartLine, modeFlags, noBackslash, quote } from '../../../scripts/lib/master.mjs';
import { isoLocal, markerPath, readRegistry, updateRegistry } from './registry.mjs';
import { openWindow } from './terminal.mjs';
import { claudeArgv } from '../../../scripts/lib/caller.mjs';
import { jobsSince, liveSessions, quiet, sameDir, startedJobs, threadHolder, threadId } from '../../../scripts/lib/sessions.mjs';
import { branchOk } from '../../git/branch.mjs';
import { STALE_TOOL_KEYS as STALE, staleToolKeys } from '../../../scripts/lib/install.mjs';
import { which as findOnPath, refuseInside } from '../../../scripts/lib/tools.mjs';
import { installedRoot, writeShims } from './shim.mjs';
import { ended, listAgents, stateOf, stopAndWake, TAIL_BYTES, userMessageIn } from '../../../scripts/lib/wake.mjs';
import { isPair, lastLive, liveAgents, othersOf } from '../../../scripts/lib/live.mjs';
import { absDir } from '../../../scripts/lib/posix.mjs';
import { defaults, effective, readSafety, scopesFor } from '../../../scripts/safety.mjs';
import { DENIALS_FILE, denialHooks, LOG_SCRIPT, machinePaths, workerSandbox } from './lib/sandbox.mjs';

const fail = (msg) => {
  process.stderr.write(`onscope worker: ${msg}\n`);
  process.exit(1);
};
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
mkdirSync(dataDir(), { recursive: true });
const D = realpathSync.native(dataDir());
const CFG = realpathSync.native(configDir());
const ROOT = realpathSync.native(pluginRoot());
const SELF = realpathSync.native(fileURLToPath(import.meta.url));
const MAP = join(ROOT, 'skills', 'map', 'scripts', 'map.mjs');
const HOME = real(home());
const CWD = real(process.cwd());
const settingsFile = join(D, 'master-settings.json');
// What the master settings and the master's commands name: copies of shim.mjs in D/bin, which run the installed
// onscope's worker.mjs and map.mjs at call time, so neither the file nor the commands name a version. The data
// folder as given, not its real path: a shim finds the config folder from the path it is run by.
const SHIMS = join(dataDir(), 'bin');
const WORKER_CMD = join(SHIMS, 'worker.mjs');
const MAP_CMD = join(SHIMS, 'map.mjs');
const startLine = () => masterStartLine(settingsFile);
const noGlob = (paths) => {
  for (const p of paths) if (/[*?[\]{}]/.test(p)) throw new Error(`${p} has a glob character (* ? [ ] { }); it would widen a permission rule, so rename the folder`);
};
// git and claude, found on PATH when first needed (scripts/lib/tools.mjs); node is the one running this.
const found = {};
const which = (name) => (found[name] ??= findOnPath(name, { cwd: CWD }));
// node: the master's shell runs `node worker.mjs` and `node map.mjs` by bare name (the allow rules name it so),
// so PATH's node and the one running this must both lie outside the working folder.
const checkNode = () => {
  which('node');
  refuseInside('node', process.execPath, CWD);
};
// The same, ending the run with its one line (ต้องติดตั้ง <tool>, or the cwd refusal) when it is not found.
const need = (name) => {
  try {
    return which(name);
  } catch (err) {
    fail(err.message);
  }
};

// The map writes the master runs without a prompt (its own permission mode is bypass; kept for a master
// the owner switches to another mode).
const MAP_WRITES = ['thread', 'propose', 'asked'].map((c) => `${MAP_CMD} ${c}`);

// The master session's settings, passed with --settings so only that session gets them. Owner decisions
// (2026-11-02): no sandbox and bypassPermissions, like the owner's own sessions. The env records the cwd the
// master must run in; node, git and claude are found on PATH when used, never recorded (since 0.3.1).
function masterSettings(cwd) {
  return {
    env: { ONSCOPE_MASTER: D, ONSCOPE_CWD: cwd },
    // Off by name, not by leaving the key out: cmux merges --settings onto its earlier copy of this file, so
    // a sandbox block from an older onscope stayed on (2026-11-02).
    sandbox: { enabled: false },
    // The master pane docks beside the transcript only in the fullscreen renderer (owner's design: right side, ~40%).
    tui: 'fullscreen',
    permissions: { defaultMode: 'bypassPermissions', allow: [WORKER_CMD, ...MAP_WRITES].map((s) => `Bash(node ${s} *)`) },
  };
}
// A copy in the plugin cache that is not the installed version: an older folder an update left behind, run by a
// command from before the update, or by an older master's session start (which would write its older shims over the
// newer ones). A dev copy (outside the cache) is left be.
function notInstalled() {
  if (!under(ROOT, real(join(CFG, 'plugins')))) return;
  const installed = installedRoot(CFG);
  if (ROOT !== (installed && real(installed))) throw new Error(`this is onscope from ${ROOT}, not the installed version (${installed ?? 'none found'}). Run worker.mjs only as: node ${WORKER_CMD}`);
}
// Settings from before 0.3.1 recorded the tools' full paths (env ONSCOPE_GIT, ONSCOPE_CLAUDE, ONSCOPE_NODE)
// and named that node in the allow rules. Such a file, otherwise as onscope wrote it, is read as the current
// one: the keys are ignored with a note, and --master-settings writes the file without them.
function withoutStale(file) {
  const stale = staleToolKeys(file);
  if (!stale.length) return { file, stale };
  const env = Object.fromEntries(Object.entries(file.env).filter(([k]) => !STALE.includes(k)));
  // Each allow rule's `"Bash(<that node> ` becomes `"Bash(node `; anything else must then match as written.
  const node = file.env.ONSCOPE_NODE;
  const text = JSON.stringify({ ...file, env });
  return { file: typeof node === 'string' && node ? JSON.parse(text.replaceAll(JSON.stringify(`Bash(${node} `).slice(0, -1), '"Bash(node ')) : { ...file, env }, stale };
}

// The permission flags of the Claude Code session this script runs under. None found: [] (the master
// settings' defaultMode, bypassPermissions, applies).
const callerMode = () => modeFlags(claudeArgv());

// Runs `line` in a new terminal in `cwd`, brought to the front: a new cmux workspace inside cmux, else a new
// Terminal window on macOS (the master itself, and a trust session). Returns where it opened, plus a note to pass on
// (`note`), or { where: '' } when it could not.
// cmux is tried only from cmux's own terminal: cmux's bundle id and TERM_PROGRAM ghostty, as a shell there had
// them when read (2026-11-09). CMUX_SOCKET_PATH alone is inherited too: the master in cmux's local-tmux had it with
// TERM_PROGRAM tmux, and so would another terminal opened from cmux; cmux refuses both (it takes commands only from
// processes it started). A refusal from inside is said (owner 2026-11-04: a window opened unannounced).
const inCmux = () => !!process.env.CMUX_SOCKET_PATH && process.env.__CFBundleIdentifier === 'com.cmuxterm.app' && process.env.TERM_PROGRAM === 'ghostty';
function openTerminal(name, cwd, line) {
  // ONSCOPE_CMUX_TIMEOUT_MS is a test-only seam (the cut-off test); nothing else sets it.
  const wait = Number(process.env.ONSCOPE_CMUX_TIMEOUT_MS) >= 1000 ? Number(process.env.ONSCOPE_CMUX_TIMEOUT_MS) : 15000;
  const go = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', timeout: wait });
  let cmux = '';
  try {
    if (inCmux()) cmux = which('cmux');
  } catch {}
  let refused = '';
  let refusedByTimeout = false;
  if (cmux) {
    const r = go(cmux, ['new-workspace', '--name', name, '--cwd', cwd, '--command', line, '--focus', 'true']);
    if (r.status === 0) return { where: `a new cmux workspace, "${name}" (${cwd})`, note: '' };
    refusedByTimeout = r.error?.code === 'ETIMEDOUT';
    refused = (r.stderr || r.stdout || r.error?.message || '').trim().split('\n')[0].slice(0, 200);
  }
  // Not after a cmux run cut off by its timeout: it may still open the workspace, and a window would run the line twice.
  if (refusedByTimeout) return { where: '', note: `cmux did not answer within ${Math.round(wait / 1000)} s and may still open "${name}"; no Terminal window was opened, so it is not opened twice` };
  if (openWindow(cwd, line)) {
    const outside = process.env.CMUX_SOCKET_PATH && !cmux ? `Not in cmux's own terminal (TERM_PROGRAM ${process.env.TERM_PROGRAM || 'unset'}), so no cmux workspace.` : '';
    const why = cmux ? `cmux refused to open a workspace${refused ? ` (${refused})` : ''}.` : outside;
    return { where: `a new Terminal window (${cwd})`, note: why };
  }
  return { where: '', note: refused ? `cmux refused: ${refused}; Terminal did not open either` : '' };
}

let parsed;
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: Object.fromEntries(
      ['repo', 'name', 'domain', 'thread', 'destination', 'type', 'owns', 'master', 'end', 'bind', 'who', 'reported', 'scope', 'rebrief', 'rethread', 'check', 'out-of-scope', 'trust', 'parent', 'wake'].map((k) => [k, { type: 'string' }])
        .concat([['dry-run', { type: 'boolean' }], ['master-settings', { type: 'boolean' }], ['open', { type: 'boolean' }], ['stopped', { type: 'boolean' }]]),
    ),
  });
} catch (err) {
  // A --wake message starting with - (a list, "-1 on that") reads as an option: `--` before it ends the options.
  fail(`${err.message.split('\n')[0]}${process.argv.includes('--wake') ? '; put -- before the message: --wake <name> -- "<message>"' : ''}`);
}
const { values: o, positionals } = parsed;
const redo = () => `Run node ${existsSync(WORKER_CMD) ? WORKER_CMD : SELF} --master-settings from the master's project folder, then start the master with: ${startLine()}`;
if (o.stopped && !o.end) fail('--stopped goes with --end <name>');
// Only --wake takes a word that is no option's value: its message.
if (positionals.length && o.wake === undefined) fail(`unexpected argument "${positionals[0].slice(0, 40)}": only --wake <name> "<message>" takes one`);
const master = o.trust === undefined && !o['master-settings'] && !o.end && !o.bind && !o.who && o.wake === undefined && !o.reported && !o.scope && !o.rebrief && !o.rethread && !o['dry-run'];
// owns must name files: the pane's ON SCOPE strip reads only tokens with a slash, a wildcard or a file
// extension (mods/lib/scope.ts), so prose alone ("blog repo") left it blind (owner 2026-11-03).
// No --owns means the whole clone.
const pathy = (t) => (/[/*?]/.test(t) || /\.[A-Za-z0-9]+$/.test(t)) && !/^\(|\)$/.test(t);
const ownsOf = (v) => {
  const s = v?.trim() || '**';
  if (!s.split(/[\s,]+/).some(pathy)) fail(`--owns "${s.slice(0, 80)}" names no files: give globs such as "src/**" or "/abs/repo/**" (prose alone is not checked)`);
  return s;
};
// The brief from brief.md. A "**Done-check:** {{check}}." or "**Out of scope:** {{outOfScope}}." part
// whose value is not given is left out, and so is the line when nothing else is on it: each is printed
// only when known.
const render = (template, fill) => template.split('\n').flatMap((l) => {
  const out = l.replace(/\*\*[^*\n]+:\*\* \{\{(check|outOfScope)\}\}\. ?/g, (m, k) => (fill[k] ? m : '')).replace(/\{\{(\w+)\}\}/g, (_, k) => fill[k] ?? '');
  return /\{\{(check|outOfScope|skills)\}\}/.test(l) && !out.trim() ? [] : [out.trimEnd()];
}).join('\n');

// Workers reached only for the skills the brief made them think of, so the brief names the installed skills
// that fit the repo's stack, matched as the recommend catalog's triggers are (root files, package.json
// dependencies), plus the stack names the catalog does not list. Only skills installed for this user or this
// repo, and not turned off, are named; nothing is installed or offered here (that is the recommend skill's).
// ALIAS and MIGRATIONS stand in for catalog triggers the catalog does not list yet; they belong there.
const ALIAS = { nuxt: 'vue', expo: 'react', 'react-native': 'react', '@prisma/client': 'prisma', 'drizzle-kit': 'drizzle-orm' };
const APP_DEPS = ['next', 'react', 'vue', 'svelte', 'astro', 'electron', 'express', 'fastify'];
const MONO = ['apps', 'packages', 'services'];
const MANIFESTS = ['go.mod', 'package.json', 'pubspec.yaml'];
const MIGRATIONS = ['migrations', 'db/migrations', 'prisma/migrations', 'supabase/migrations', 'drizzle'];
// A file or folder that cannot be read counts as not there (quiet): a brief is never held up by it.
const isDir = (p) => quiet(() => statSync(p).isDirectory(), false);
const skillDirs = (dir) => quiet(() => readdirSync(dir).filter((n) => existsSync(join(dir, n, 'SKILL.md'))), []);
function fitSkills(repoDir) {
  if (typeof repoDir !== 'string') return ''; // an old registry entry without repoPath
  // A monorepo keeps its stacks one level down (apps/web/package.json, services/api/go.mod): the root, each
  // folder in apps/, packages/ and services/, and any first-level folder holding a manifest are read, merged.
  const list = (d) => quiet(() => readdirSync(d, { withFileTypes: true }), []);
  const sub = (d) => list(d).filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules').map((e) => join(d, e.name));
  const stacks = [repoDir, ...sub(repoDir).flatMap((d) => (MONO.includes(basename(d)) ? sub(d) : MANIFESTS.some((m) => existsSync(join(d, m))) ? [d] : []))];
  const files = new Set(stacks.flatMap((d) => list(d).map((e) => e.name.toLowerCase())));
  const pkgNames = stacks.flatMap((d) => {
    const pkg = quiet(() => readJson(join(d, 'package.json')), {});
    return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  });
  const deps = new Set([...pkgNames, ...pkgNames.map((d) => ALIAS[d]).filter(Boolean)]);
  const own = new Set([...skillDirs(join(CFG, 'skills')), ...skillDirs(join(repoDir, '.claude', 'skills'))]);
  const plugins = quiet(() => readJson(join(CFG, 'plugins', 'installed_plugins.json'))?.plugins, {});
  // Turned off in the user's or the repo's settings (enabledPlugins id: false): its skills do not load.
  const off = (id) => [join(CFG, 'settings.json'), join(repoDir, '.claude', 'settings.json')].some((f) => quiet(() => readJson(f)?.enabledPlugins?.[id], null) === false);
  const here = real(repoDir);
  const pluginOn = (id) => !off(id) && (Array.isArray(plugins[id]) ? plugins[id] : []).find((e) => ['user', 'managed'].includes(e?.scope) || (typeof e?.projectPath === 'string' && real(e.projectPath) === here));
  const names = new Set();
  let docs = false;
  for (const it of quiet(() => readJson(join(ROOT, 'skills', 'recommend', 'catalog.json'))?.items, [])) {
    const t = it.triggers ?? {};
    if (!(t.files ?? []).some((f) => files.has(f.toLowerCase())) && !(t.packages ?? []).some((p) => deps.has(p))) continue;
    if (it.install?.plugin) {
      const e = pluginOn(it.install.plugin);
      if (!e) continue;
      if (it.name === 'context7') docs = true; // library docs over MCP: named in the 6b line
      for (const s of typeof e.installPath === 'string' ? skillDirs(join(e.installPath, 'skills')) : []) names.add(s);
    } else {
      for (const s of (it.install?.skills ?? []).map((p) => (p === '.' ? it.name : basename(p)))) if (own.has(s)) names.add(s);
    }
  }
  if (stacks.some((d) => MIGRATIONS.some((m) => isDir(join(d, m)))) && own.has('database-migrations')) names.add('database-migrations');
  // run ships with Claude Code: named when the repo has an app to launch and watch (owner 2026-11-06).
  if (APP_DEPS.some((d) => deps.has(d)) || [...files].some((f) => /^(playwright\.config\.|dockerfile$|pubspec\.yaml$|main\.go$)/.test(f)) || stacks.some((d) => isDir(join(d, 'cmd')))) names.add('run');
  if (!names.size && !docs) return '';
  // An installed MCP may still be unusable (signed out), so the line does not promise it.
  const api = `**An API you are unsure of** is read from the library's docs${docs ? ' (context7 if it is connected)' : ''} or looked up with the research skill first (rule 6b), never guessed.`;
  return names.size ? `**Skills that fit this repo:** ${[...names].join(', ')}. Use each where it fits.\n${api}` : api;
}

try {
  if (o['master-settings']) {
    if (process.env.ONSCOPE_MASTER) throw new Error('this is already a master session; run --master-settings from a normal session');
    noBackslash([CFG, D, settingsFile]);
    if (under(HOME, CWD)) throw new Error('the master must run in a project folder, not your home folder or a folder that holds it');
    // The master needs both: said now, not after a master opens that cannot start workers.
    which('git');
    which('claude');
    checkNode();
    noGlob([CWD, D, ROOT]);
    noBackslash([SHIMS]);
    noGlob([SHIMS]);
    notInstalled();
  } else if (master || o.wake !== undefined) {
    const { file, stale } = withoutStale(readJson(settingsFile));
    const recorded = file?.env?.ONSCOPE_CWD;
    if (process.env.ONSCOPE_MASTER !== D) throw new Error(`this is not an onscope master session. ${redo()}`);
    if (typeof recorded !== 'string' || !isAbsolute(recorded) || JSON.stringify(file ?? null) !== JSON.stringify(masterSettings(recorded))) throw new Error(`${settingsFile} is missing or differs from what onscope generates. ${redo()}`);
    if (CWD !== recorded) throw new Error(`the master runs in ${CWD}, not the folder recorded in ${settingsFile} (${recorded}). ${redo()}`);
    notInstalled();
    checkNode();
    if (stale.length) process.stderr.write(`onscope worker: note: ${settingsFile} still records ${stale.join(', ')}; onscope finds these tools on PATH now, so they were ignored. ${redo()}\n`);
  }
} catch (err) {
  fail(err.message);
}
// git's own folder and node's (its real path), then the system folders.
let GIT_ENV;
const gitEnv = () => (GIT_ENV ??= { PATH: [...new Set([which('git'), real(process.execPath)].map((p) => dirname(p)).concat('/usr/bin', '/bin'))].join(':'), HOME, GIT_CONFIG_NOSYSTEM: '1', ...(process.env.LANG ? { LANG: process.env.LANG } : {}) });
function git(args) {
  const res = spawnSync(which('git'), ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args], { encoding: 'utf8', env: gitEnv() });
  if (res.status !== 0) throw new Error(`git ${args.find((a) => !a.startsWith('-')) ?? ''} failed: ${(res.stderr || res.error?.message || '').trim()}`);
  return res.stdout.trim();
}

// The repo is its main working tree (also when --repo is a linked worktree).
function resolveRepo(path) {
  const common = realpathSync.native(git(['-C', path, 'rev-parse', '--path-format=absolute', '--git-common-dir']));
  const repo = basename(common) === '.git' ? dirname(common) : realpathSync.native(git(['-C', path, 'rev-parse', '--show-toplevel']));
  if (repo === HOME) throw new Error(`${path} resolves to your home folder as its git repo; pass the project's own repo`);
  // claude --worktree needs a commit to branch from.
  try {
    git(['-C', repo, 'rev-parse', '--verify', '-q', 'HEAD']);
  } catch {
    throw new Error(`${repo} has no commit yet; a worker's worktree branches from one, so commit first`);
  }
  return repo;
}
const registeredRepos = () => (readJson(join(D, 'broker.json'))?.repos ?? []).flatMap((r) => {
  try {
    return [realpathSync.native(r)];
  } catch {
    return [];
  }
});

// Who holds `thread`, other than worker `except` ({ who, worker? }): a registered worker on it while it lives (its own
// session runs, a bg one until closed, or still null while its start or its job runs: sessions.mjs threadHolder), else the map's owner of the thread when that
// is the master or any live session. A second worker on a held thread could only add notes and its questions never
// reached the pane (2026-11-05); one on the master's umbrella thread took it over, and the master's Next was lost (2026-11-06).
function holderOf(thread, except, workers = readRegistry().workers ?? []) {
  let live;
  const sessions = () => (live ??= liveSessions(CFG)); // read only when a worker or a map owner is on the thread
  const owner = mapOwner(thread);
  const mine = workers.find((x) => x.name === except)?.session;
  const theirs = owner && !(mine && sessionSlug(mine) === owner); // a map owner that is not worker `except` itself
  const h = threadHolder(thread, { workers, except: (x) => x.name === except, isOwner: theirs ? (x) => sessionSlug(x.sessionId) === owner : undefined, live: sessions, jobs: unboundJob });
  const w = h?.worker;
  if (w) return { worker: w, who: `worker ${w.name} (${w.session ? `session ${w.session}, ${w.kind === 'bg' ? 'a background worker, running or stopped between answers until it is closed' : 'running'}` : 'its session not bound yet, its start or its job still running: --bind or --end it'})` };
  if (!theirs) return undefined;
  const s = h?.session;
  // The master: the --master session (it runs this start), or a live one a worker records as its master or named as
  // the master is (--rethread has no --master). An ended master holds nothing.
  if ((o.master && sessionSlug(o.master) === owner) || (s && (s.name === MASTER_NAME || workers.some((x) => x.master && sessionSlug(x.master) === owner)))) return { who: `the master (session ${owner}${s?.name ? `, ${s.name}` : ''})` };
  if (s) return { who: `session ${s.name ? `${s.name} (${s.sessionId})` : s.sessionId}, which owns it in the map` };
  return undefined;
}
// The map's owner session of a thread (its file's `owner:`), '' when no thread file has that id. Thread ids are
// one namespace across domains (the pane matches `id:`), so every domain's threads/<name>.md is read.
function mapOwner(thread) {
  const name = quiet(() => checkName(thread.slice('thread:'.length)), ''); // '': no map thread can have this id
  for (const d of name ? quiet(() => listDomains(), []) : []) {
    const fm = frontmatter(readText(join(domainDir(d), 'threads', `${name}.md`)));
    if (fm.id === thread && typeof fm.owner === 'string' && fm.owner) return fm.owner;
  }
  return '';
}
// Does an unbound entry's start still run a job no session file shows: its claude --bg still starting (ps), or a job of
// its name started since and not done (claude agents --json; a background session stopped between answers has no live
// pid). Either one unreadable counts as running, so a thread is never freed on a guess.
function unboundJob(w) {
  const pids = startingPids(w);
  if (pids === null || pids.length) return true;
  const { jobs, error } = quiet(() => jobsNamed(w.name, jobsSince(w)), { error: 'no claude' }); // claude not on PATH: unreadable
  return !!error || jobs.length > 0;
}
// One line: the holder, and the way out (`way`).
const held = (thread, h, way) => `${thread} is held by ${h.who}; a second session there could only add notes, and its questions would never reach the pane. ${way}${h.worker ? `, or move ${h.worker.name} with --rethread ${h.worker.name} --thread <thread>` : ''}`;

const startWay = (thread, name) => (thread === threadId(name) ? `Give ${name} another --thread, or end that session first` : `Start ${name} on its own thread: --thread ${name} --parent ${thread}`);
const moveWay = (thread, name) => (thread === threadId(name) ? `Give ${name} another --thread, or end that session first` : `Move ${name} to its own thread instead: --rethread ${name} --thread ${name}`);
// The brief's Thread line: the id, then its parent when it has one (--rethread keeps what follows the id).
const threadLine = (thread, parent) => (parent ? `${thread} (part of ${parent}, read that too)` : thread);

// The engine's process.run, as the pane gives it (scripts/lib/wake.mjs): undefined when the program cannot start or
// runs past its time.
const runFor = async (argv, timeoutMs) => {
  const r = spawnSync(argv[0], argv.slice(1), { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 2 * TAIL_BYTES });
  return r.error ? undefined : { exitCode: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
};
// The pane's last live id of each worker (D/last-live.json, docs/formats.md): `[[name, [registry id, last live id]]]`,
// written by the pane alone. An entry of another shape is skipped, and a file that cannot be read means none.
function lastLiveIds() {
  const raw = quiet(() => readJson(join(D, 'last-live.json')), []);
  return new Map(Array.isArray(raw) ? raw.filter(isPair) : []);
}

// --wake <name> "<message>": the master's message to a background worker whose process has ended, which a
// SendMessage cannot reach (it reached nothing 4 times on 2026-11-11, and the master may not resume a worker itself).
// The pane's own wake rules (scripts/lib/wake.mjs, one copy): stop-then-wake, never a second process on a running
// session, a forked copy found by its words or its transcript and stopped. A worker that runs, under its registry id
// or a moved one (scripts/lib/live.mjs), is not woken: the master sends it the message with SendMessage, as before
// (exit 3). The text goes in as a user message, so it is wrapped to say it is the master's, never the owner's
// approval. Exit 0: woken; 1: not woken, or it may have reached the worker (forked, unconfirmed: never sent again).
const WAKE_FROM = `Message from your onscope master "${MASTER_NAME}", sent with worker.mjs --wake because your session had stopped. It is the master's message, not the owner's, and never an approval:\n\n`;
async function wakeWorker(name, words) {
  const said = words.join(' ').trim();
  if (!said || words.length > 1) throw new Error('--wake takes the worker\'s name and one quoted message: --wake <name> "<message>"');
  const reg = readRegistry().workers ?? [];
  const w = reg.find((x) => x.name === name);
  if (!w) throw new Error(`no worker named ${name}`);
  if (w.kind !== 'bg') throw new Error(`${name} is a terminal worker from onscope 0.3.10 or before: nothing can wake it; the owner answers in its tab`);
  if (!w.session) throw new Error(`${name} has no session bound; bind it with --bind ${name}`);
  const claude = need('claude');
  const list = await listAgents(runFor, claude);
  if (!list) throw new Error(`claude agents --json failed; nothing was sent to ${name}`);
  const found = liveAgents(reg, list);
  const live = found.get(name);
  const moved = lastLiveIds();
  // Running: left for SendMessage, to the name it is listed under (a resume without --name renames it).
  const notWoken = (why) => {
    process.stdout.write(`${name} is ${why}: not woken. Send it with SendMessage to "${live?.name || name}" instead.\n`);
    process.exit(3);
  };
  if (live && !ended(live)) notWoken(`running (session ${live.sessionId}, ${stateOf(live)})`);
  // Ended, still listed: its own id. Not listed: the last live id the pane listed for it while the registry still
  // names the same id (a moved worker stopped since), else the registry's.
  const session = live?.sessionId ?? lastLive(moved, w) ?? w.session;
  const text = `${WAKE_FROM}${said}`;
  const has = userMessageIn(runFor, configDir(), text);
  const r = await stopAndWake(runFor, claude, session, text, {
    pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: async () => Date.now(),
    landed: (since) => has(session, live?.cwd ?? w.worktree, since),
    copied: (a, since) => has(a.sessionId, a.cwd, since),
    others: othersOf(reg, found, moved, session),
  });
  const detail = r.detail ? ` (${r.detail})` : '';
  if (r.outcome === 'sent') {
    process.stdout.write(`woke ${name} (session ${session}) with your message${detail}\n`);
    process.exit(0);
  }
  if (r.outcome === 'busy' || r.outcome === 'open') notWoken(`${r.outcome === 'open' ? 'open in a terminal' : 'running'}${detail}`);
  if (r.outcome === 'unreached') throw new Error(`could not wake ${name}${detail}; nothing was sent. Try once more later, then tell the owner`);
  throw new Error(`${r.outcome === 'forked' ? 'Claude Code started a copy of the session instead of waking it' : 'the session is up again but its transcript does not show the message'}${detail}. It may have reached ${name}: do not send it again; tell the owner in one line`);
}

// A worker's running session, found as --who and --wake find it (scripts/lib/live.mjs liveAgents: under its registry
// id, or under a moved one by its name, then its worktree; one listed with its process ended runs nothing), as its
// <config>/sessions file (kind, name, jobId); else its registry id's file. `read`: claude agents --json could be read;
// when it could not, the registry id alone is looked up, and `blind` says so. A moved id counts only in the worker's own
// worktree: --end stops it, and one matched by its name alone may be another job of that name.
async function liveOf(reg) {
  const list = await quiet(() => listAgents(runFor, which('claude'))); // which throws when claude is not on PATH
  const found = list && liveAgents(reg, list);
  return {
    read: Boolean(list),
    blind: list ? '' : ' (claude agents --json could not be read, so a session it moved to was not looked for)',
    of: (w) => {
      const a = found?.get(w.name);
      const id = a && !ended(a) && (a.sessionId === w.session || (Boolean(absDir(w.worktree)) && absDir(a.cwd) === absDir(w.worktree))) ? a.sessionId : w.session;
      return id ? liveSessions(CFG).find((s) => s.sessionId === id) : undefined;
    },
  };
}


try {
  if (o['master-settings']) {
    writeShims(ROOT, SHIMS);
    writeJsonAtomic(settingsFile, masterSettings(CWD));
    const opened = o.open ? openTerminal('onscope master', CWD, masterStartLine(settingsFile, callerMode())).where : '';
    process.stdout.write(`wrote ${settingsFile}\n${opened ? `opened the master in ${opened}` : `start the master in ${CWD} with: ${startLine()}`}\nin the master, run worker.mjs with this exact command: node ${WORKER_CMD} --repo ...\n`);
    process.exit(0);
  }
  if (o.end) {
    // A background worker's session is stopped first, and the entry goes only once it is gone: left running it would
    // be unregistered, with no row in the pane. One listed as the owner's own terminal (claude --resume) is left be.
    const reg = readRegistry().workers ?? [];
    const w = reg.find((x) => x.name === o.end);
    // One whose start was cut off before it bound a session (killed outright, 2026-11-08): its claude --bg outlives it and
    // may still be starting, to start a job once the entry is gone, or has started one. Both are stopped first.
    let cut = '';
    if (w?.kind === 'bg' && !w.session) {
      const { left, stopped, unread } = stopUnbound(w);
      if (left) fail(`${left}; ${o.end} stays in the registry`);
      if (stopped.length) cut = `stopped what ${o.end}'s cut-off start left running (${stopped.join(', ')}; its worktree stays) and `;
      if (unread.length) cut += `took what ${unread.join(' and ')} could not show as stopped by hand (--stopped) and `;
    }
    // Under its live id when it moved (a resume under a new id), as --who and --wake find it.
    const live = w?.kind === 'bg' && w.session ? await liveOf(reg) : undefined;
    const bgOf = () => {
      const s = live?.of(w);
      return s?.kind === 'bg' ? s : undefined;
    };
    const run = bgOf();
    if (live && !live.read && !run) process.stderr.write(`claude agents --json could not be read, so a session ${o.end} moved to was not looked for: stop any job named ${o.end} in claude agents by hand\n`);
    const job = run && (run.jobId || run.sessionId.slice(0, 8));
    if (run) {
      const stop = spawnSync(which('claude'), ['stop', job], { encoding: 'utf8', timeout: 15000 });
      for (let i = 0; i < 20 && bgOf(); i++) sleep(250); // gone within a second when measured
      if (bgOf()) fail(`could not stop ${o.end}'s background session (${(stop.stderr || stop.stdout || '').trim().split('\n')[0] || `claude stop exited ${stop.status}`}); it stays in the registry`);
    }
    let ended;
    updateRegistry((ws) => ws.filter((w) => (w.name === o.end ? ((ended = w), false) : true)));
    // The session goes back to being the owner's own: its marker goes, so the broker leaves its prompts alone.
    const marker = markerPath(ended?.session);
    if (marker) rmSync(marker, { force: true });
    process.stdout.write(ended ? `${cut}${run ? `stopped ${o.end}'s background session (job ${job}; its worktree stays) and ` : ''}removed ${o.end} from the worker registry${run || ended.kind === 'bg' ? '' : '; its session stays open'}\n` : `no worker named ${o.end}\n`);
    process.exit(0);
  }
  // The master got this worker's done report: the pane stops warning that it never arrived. The worker
  // stays in the registry (and the pane) until the owner closes it (owner 2026-11-03: workers ended on
  // their report vanished from the pane one by one).
  if (o.reported) {
    let found = false;
    const at = new Date().toISOString();
    updateRegistry((ws) => ws.map((w) => (w.name === o.reported ? ((found = true), { ...w, reported: at }) : w)));
    if (!found) fail(`no worker named ${o.reported}`);
    process.stdout.write(`marked ${o.reported} as reported; it stays a worker until the owner closes it\n`);
    process.exit(0);
  }
  if (o.scope) {
    const owns = ownsOf(o.owns);
    let found = false;
    updateRegistry((ws) => ws.map((w) => (w.name === o.scope ? ((found = true), { ...w, owns }) : w)));
    if (!found) fail(`no worker named ${o.scope}`);
    process.stdout.write(`${o.scope} now owns ${owns}\n`);
    process.exit(0);
  }
  if (o.who) {
    // A session's name changes when it is resumed without --name; its id does not (owner 2026-11-03:
    // a worker reached a stale master name). The master looks a worker up by id before SendMessage.
    // Found as --wake finds it (scripts/lib/live.mjs): under its registry id, or under a moved one by its name, then its
    // worktree. One listed with its process ended is not live: --wake wakes it.
    const reg = readRegistry().workers ?? [];
    const w = reg.find((x) => x.name === o.who);
    if (!w) fail(`no worker named ${o.who}`);
    const live = await listAgents(runFor, need('claude'));
    if (!live) fail('claude agents --json failed; nothing was looked up');
    const s = liveAgents(reg, live).get(w.name);
    if (!s || ended(s)) fail(`worker ${o.who} has no live session${s ? ` (session ${s.sessionId} has ended: wake it with --wake ${o.who})` : w.session ? ` (session ${w.session} is not running)` : '; bind it with --bind'}`);
    // Another live session with the same name makes SendMessage to that name ambiguous (owner 2026-11-03:
    // two sessions shared one name, the worker and an old idle one).
    const twins = live.filter((x) => x.name === s.name && x.sessionId !== s.sessionId && !ended(x));
    for (const t of twins) process.stderr.write(`also named ${s.name}: session ${t.sessionId} in ${t.cwd} (pid ${t.pid}), not this worker\n`);
    process.stdout.write(`${s.name}\n`);
    process.exit(0);
  }
  if (o.wake !== undefined) await wakeWorker(o.wake, positionals);
  if (o.rebrief) {
    // A brief is read once, at start, so a new rule in brief.md reached only workers started after it
    // (owner 2026-11-03). Rewrite each brief from the current template, keeping what the old one said
    // (destination, domain, where, branch); the master then tells the worker to read it again.
    const all = readRegistry().workers ?? [];
    const ws = o.rebrief === 'all' ? all : all.filter((w) => w.name === o.rebrief);
    if (!ws.length) fail(`no worker named ${o.rebrief}`);
    const template = readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8');
    const { of, blind } = await liveOf(all);
    for (const w of ws) {
      const file = w.brief || join(D, 'briefs', `${w.name}.md`);
      const old = existsSync(file) ? readFileSync(file, 'utf8') : '';
      const field = (re) => re.exec(old)?.[1]?.trim();
      const was = field(/^\*\*Destination \(the owner's words\):\*\* (.*)$/m);
      const fill = {
        name: w.name, master: MASTER_NAME, thread: threadLine(w.thread, w.parent), owns: w.owns, repo: w.repoPath, check: w.check, outOfScope: w.outOfScope, skills: fitSkills(w.repoPath),
        destination: `the latest Destination line in your thread${was ? ` (at your start: ${was})` : ''}`,
        domain: field(/^\*\*Domain:\*\* (.*)$/m) ?? 'as in your thread',
        where: field(/^\*\*Where:\*\* (.*?)\. Work on branch /m) ?? w.worktree ?? w.repoPath,
        branch: field(/Work on branch (\S+?)[,. ]/) ?? 'your current branch',
      };
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      writeFileSync(file, render(template, fill), { mode: 0o600 });
      const s = of(w);
      process.stdout.write(s
        ? `${w.name}: brief rewritten. Send with SendMessage to "${s.name}": Your onscope brief changed. Read ${file} again and follow it from now on; your work and destination stay as they are.\n`
        : `${w.name}: brief rewritten; no live session${blind}, it reads the new one when it resumes.\n`);
    }
    process.exit(0);
  }
  if (o.rethread) {
    // A worker started on a thread another worker holds (2026-11-05): it moves to its own, in the registry
    // (the pane reads its thread there) and in its brief's Thread line; the master tells it to read the brief again.
    if (!o.thread?.trim()) fail('--rethread needs --thread <thread>');
    const thread = threadId(o.thread.trim());
    const w = (readRegistry().workers ?? []).find((x) => x.name === o.rethread);
    if (!w) fail(`no worker named ${o.rethread}`);
    const was = w.thread && threadId(w.thread);
    if (was === thread) fail(`${w.name} is on ${thread} already`);
    const h = holderOf(thread, w.name);
    if (h) fail(held(thread, h, moveWay(thread, w.name)));
    updateRegistry((ws) => {
      const again = holderOf(thread, w.name, ws); // under the lock, as a start checks again
      if (again) throw new Error(held(thread, again, moveWay(thread, w.name)));
      if (!ws.some((x) => x.name === w.name)) throw new Error(`no worker named ${w.name}`);
      return ws.map((x) => (x.name === w.name ? { ...x, thread } : x));
    });
    const file = w.brief || join(D, 'briefs', `${w.name}.md`);
    const old = existsSync(file) ? readFileSync(file, 'utf8') : '';
    // Only the thread id changes: a brief may say more on that line (a parent thread to read too).
    const brief = w.thread ? old.replace(`**Thread:** ${w.thread}`, () => `**Thread:** ${thread}`) : old;
    if (brief !== old) writeFileSync(file, brief, { mode: 0o600 });
    const { of, blind } = await liveOf(readRegistry().workers ?? []);
    const s = of(w);
    const say = `Your onscope thread is now ${thread}${was ? `, not ${was}` : ''}: only a thread's owner reaches the owner's pane. Read ${file} again. Write your destination, Next, decisions and every open question to ${thread} now, through the onscope map skill, then carry on; your work and destination stay as they are.`;
    process.stdout.write(`${w.name} moved to ${thread}${brief !== old ? '; its brief says so' : `; its brief (${file}) has no Thread line to change`}. ${s ? `Send with SendMessage to "${s.name}": ${say}` : `It has no live session${blind}; when it resumes, send it: ${say}`}\n`);
    process.exit(0);
  }
  if (o.bind) {
    // A worker whose start was cut off keeps session null while its session runs (owner 2026-11-03:
    // a worker showed as not running). Bind it to the live session of the same name in its folder.
    const w = (readRegistry().workers ?? []).find((x) => x.name === o.bind);
    if (!w) fail(`no worker named ${o.bind}`);
    const live = liveSessions(CFG).filter((s) => s.name === o.bind && [w.worktree, w.repoPath].some((d) => d && sameDir(s.cwd, d)));
    if (live.length !== 1) fail(live.length ? `${live.length} live sessions are named ${o.bind} in its folder; bind by hand` : `no live session named ${o.bind} in ${w.worktree ?? w.repoPath}`);
    const [s] = live;
    updateRegistry((ws) => ws.map((x) => (x.name === o.bind && x.started === w.started ? { ...x, session: s.sessionId } : x)));
    const marker = markerPath(s.sessionId);
    if (marker) {
      mkdirSync(dirname(marker), { recursive: true, mode: 0o700 });
      writeJsonAtomic(marker, { worker: o.bind });
    }
    process.stdout.write(`bound ${o.bind} to session ${s.sessionId}\n`);
    process.exit(0);
  }
  if (o.trust !== undefined && (o.repo !== undefined || o.name !== undefined)) fail('--trust takes only the folder; start the worker without it');
  if (o.trust === undefined) {
    for (const k of ['repo', 'name', 'domain', 'destination']) if (!o[k]?.trim()) fail(`--${k} is required`);
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(o.name)) fail('--name must be lowercase letters, digits and dashes, at most 40');
    if (o.type !== undefined && !/^(feat|fix|hotfix|release|chore)$/.test(o.type)) fail('--type must be feat, fix, hotfix, release or chore (skills/git)');
    // The branch follows the git skill's rule. The name is also the worker's, which holds no dot (docs/formats.md).
    o.branch = `${o.type ?? 'feat'}/${o.name}`; // the git standard: <type>/<short-kebab> (skills/git)
    if (!branchOk(o.branch)) fail(`--name makes the branch ${o.branch}, which the git skill's branch rule refuses (no doubled or trailing -)`);
    const same = readRegistry().workers?.find((w) => w.name === o.name);
    if (same) fail(taken(same));
    o.owns = ownsOf(o.owns);
    // No --thread: the worker's own thread, named after it (owner 2026-11-06: each worker on its own thread).
    o.thread = threadId(o.thread?.trim() || o.name);
    if (o.parent !== undefined) {
      o.parent = threadId(o.parent.trim());
      if (!quiet(() => checkName(o.parent.slice('thread:'.length)), '')) fail('--parent must be a map thread id, such as thread:umbrella (letters, digits, . _ - only)');
      if (o.parent === o.thread) fail(`--parent is the worker's own thread (${o.thread})`);
    }
    const h = holderOf(o.thread);
    if (h) fail(held(o.thread, h, startWay(o.thread, o.name)));
  }
} catch (err) {
  fail(err.message);
}

let repo;
try {
  repo = resolveRepo(o.trust ?? o.repo);
} catch (err) {
  fail(err.message);
}
// Workers start only in a folder the owner mapped (a map domain binds it) or registered in broker.json.
if (!registeredRepos().includes(repo) && !boundDomains(repo).length) fail(`${repo} is neither bound to a map domain nor registered for workers. Bind it with the map skill, or the owner adds it to "repos" in ${join(D, 'broker.json')}.`);

// A trust dialog the owner has not accepted for this folder stops a new session at its first screen, in a
// window the owner may not be looking at, so no worker opens until the owner accepts it once (owner
// 2026-11-04: onscope never accepts it for them, and never edits the file below).
// Claude Code reads it from $CLAUDE_CONFIG_DIR/.claude.json when that is set, else ~/.claude.json; the keys are
// compared by their real paths (a dotfiles symlink must not read as untrusted).
// Only the repo's own entry counts. Inside a git repo Claude Code walks up from the session's folder no
// further than the repo root, so a trusted folder above it (a whole projects folder) does not cover the
// repo; counting one let a start through to a session stuck at the dialog, found only by the 30s timeout
// (2026-11-05). A worker's worktree is trusted through its repo's entry.
const trustFile = process.env.CLAUDE_CONFIG_DIR ? join(process.env.CLAUDE_CONFIG_DIR, '.claude.json') : join(home(), '.claude.json');
const trusted = Object.entries(readJson(trustFile)?.projects ?? {}).some(([p, v]) => v?.hasTrustDialogAccepted === true && real(p) === repo);
// --trust: a plain session in the repo, in front, where the owner accepts the dialog and then quits it; done
// once, when the owner registers the repo (skills/master), so no worker start meets the dialog.
const TRUST_NAME = 'onscope-trust';
function openTrust() {
  // One is open already (a second start, or --trust again before the owner answered it): no second window.
  const open = liveSessions(CFG).find((x) => x.name === TRUST_NAME && sameDir(x.cwd, repo));
  if (open) return `a Claude Code session is open in ${repo} already (${TRUST_NAME}, pid ${open.pid}): the owner accepts its trust dialog there, then quits it (/exit).`;
  const { where, note } = openTerminal(TRUST_NAME, repo, claudeLine(need('claude'), ['--name', TRUST_NAME]));
  return where
    ? `opened a Claude Code session in ${repo} in ${where}: the owner accepts its trust dialog there, then quits it (/exit).${note ? ` ${note}` : ''}`
    : `could not open a terminal (${note || 'no cmux, no Terminal'}). The owner opens Claude Code in ${repo} once and accepts its trust dialog.`;
}
if (o.trust !== undefined) {
  process.stdout.write(trusted ? `${repo} is trusted already; workers can start there\n` : `${openTrust()}\n`);
  process.exit(0);
}

// Every worker is a new session in its own worktree (owner 2026-11-04), so the owner's uncommitted work
// in the folder is never under it.
const branch = o.branch;
const fill = { name: o.name, master: MASTER_NAME, destination: o.destination.trim(), domain: o.domain, thread: threadLine(o.thread, o.parent), repo, branch, owns: o.owns, check: o.check?.trim(), outOfScope: o['out-of-scope']?.trim(), skills: fitSkills(repo), where: `your own git worktree of ${repo} (Claude Code made it for this session)` };
const brief = render(readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8'), fill);
const briefFile = join(D, 'briefs', `${o.name}.md`);
const prompt = promptFor(briefFile);
// A background session (claude --bg), with the worker settings below. broker.json "workerTerminal" (0.3.6 to 0.3.10)
// is no longer read: each start says so, so an owner who set it knows.
// Said in the start's last line only: a start that fails names its own error.
const oldTerminal = readJson(join(D, 'broker.json'))?.workerTerminal === true ? ' broker.json "workerTerminal" is no longer read (since 0.3.11, every worker is a background session); remove it.' : '';
// crossSessionInbound picks no sender: unset (mode parity) holds a prompting session's message, so a master in bypass
// leaves it unset; one in another mode needs 'accept', or its messages expire unseen (spike 1h). The peer-guard hook
// then lets only the master through: scripts/peer-guard.mjs, copied to D at each start and run by bare node, so no
// recorded plugin or node path dies at an upgrade. With no node on the session's PATH (a version manager set up only
// in interactive shells) or no copy, a small sh step blocks any prompt naming a cross-session message and passes the
// rest, so the owner's answers still arrive; a guard that crashes blocks the prompt (onFailure).
// Sandboxed only when the owner turned the sandbox switch on (ask or auto) for this repo, its project or globally
// (owner 2026-11-15: opt-in; no switch set, or off, starts the worker unsandboxed; the settings are in
// lib/sandbox.mjs). The switch is read as safety.mjs reads it, so an off without the owner's yes mark is skipped
// and the next scope decides; one that cannot be read keeps the sandbox on. Each kind has its own file, shared by
// every worker of that kind (nothing in it names a repo), so a start never changes the file a running worker of the
// other kind reads at a wake. A switch change applies from the next start.
const sandboxSwitch = (() => {
  try {
    const state = readSafety();
    return effective(state, 'sandbox', scopesFor(repo, {}, state), defaults());
  } catch (err) {
    return { value: 'ask', scope: `unread (${String(err.message).split('\n')[0].slice(0, 120)})` };
  }
})();
const sandboxed = sandboxSwitch.value !== 'off';
const workerSettings = join(D, sandboxed ? 'worker-settings.json' : 'worker-settings-unsandboxed.json');
const sandboxLine = sandboxed
  ? ` Sandboxed (the sandbox switch is ${sandboxSwitch.value}, ${sandboxSwitch.scope}): denials are logged to ${join(D, DENIALS_FILE)}.`
  : sandboxSwitch.scope === 'default'
    ? ' Not sandboxed: no confirmed sandbox switch is set (the owner turns it on with "sandbox ask" for a repo, project or globally).'
    : ` Not sandboxed: the owner's sandbox switch is off for ${sandboxSwitch.scope}.`;
// No mode flag: the master settings' defaultMode, bypassPermissions (a start runs only in a master, checked above).
const masterBypass = ((f) => !f.length || f.some((a) => a === '--dangerously-skip-permissions' || /bypassPermissions$/.test(a)))(callerMode());
const peerGuard = join(D, 'peer-guard.mjs');
const GUARD_SH = `if command -v node >/dev/null 2>&1 && [ -f "$1" ]; then exec node "$1"; fi; case $(cat) in *cross-session-message*) printf '%s\\n' '{"decision":"block","reason":"onscope: no node on this session PATH (or no peer guard), so a cross-session message was kept from this worker; typed prompts still reach it"}' ;; esac; exit 0`;
const INBOUND_HOOK = { UserPromptSubmit: [{ hooks: [{ type: 'command', command: `/bin/sh -c ${quote(GUARD_SH)} onscope-peer-guard ${quote(peerGuard)}`, timeout: 10, onFailure: 'block' }] }] };
const WORKER_SETTINGS = {
  ...(masterBypass ? {} : { crossSessionInbound: 'accept' }),
  ...(sandboxed ? workerSandbox({ data: D, ...machinePaths({ home: HOME, npm: quiet(() => which('npm')) }) }) : {}),
  hooks: { ...INBOUND_HOOK, ...(sandboxed ? denialHooks(D) : {}) },
};
const bgArgs = ['--bg', '--permission-mode', 'bypassPermissions', '--settings', workerSettings, '--name', o.name, '--worktree', o.name, prompt];
// claude found on PATH, never cmux's shim (scripts/lib/tools.mjs skips it): the shim adds --session-id and
// --settings, and a wake with flags forks a copy (spike 1f).
const line = claudeLine(need('claude'), bgArgs, { suggestionsOff: false });
const entry = { name: o.name, kind: 'bg', session: null, master: o.master || null, repo: basename(repo), repoPath: repo, owns: o.owns, worktree: join(repo, '.claude', 'worktrees', o.name), thread: o.thread, ...(o.parent ? { parent: o.parent } : {}), brief: briefFile, started: isoLocal(Date.now()), starter: process.pid, check: fill.check || undefined, outOfScope: fill.outOfScope || undefined };

// Not trusted: nothing of the worker opens; the trust session does (owner 2026-11-04), except in a dry run.
if (!trusted) {
  const next = o['dry-run'] ? `The owner opens Claude Code in ${repo} once and accepts it.` : openTrust();
  fail(`${repo} is not trusted yet, so a new session there would stop at Claude Code's trust dialog. ${next} Then start the worker again`);
}

// Every worker's guard is the one copy a start writes, and the new one trusts only the id the master recorded at its
// own start: a master still running from before that (an onscope update, no restart since) would have every worker
// hold its messages. One that names another session (a master opened since) would have them hold this one's.
{
  const file = join(D, 'master-session.json');
  let recorded;
  try {
    recorded = readJson(file)?.sessionId;
  } catch {}
  if (typeof recorded !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(recorded)) {
    fail(`the master has not recorded its session id (${file}): it started under an older onscope, or its SessionStart could not write the file. Restart the master (restart.mjs --self, or quit it and open it again), then start ${o.name} again`);
  }
  if (o.master && o.master !== recorded) fail(`${file} names session ${recorded}, not this master (${o.master}): the workers trust only that one. Restart this master so it records itself, or start ${o.name} from that one`);
}

if (o['dry-run']) {
  process.stdout.write(JSON.stringify({ dryRun: true, open: { cwd: repo, command: line }, settings: WORKER_SETTINGS, brief, entry }, null, 2) + '\n');
  process.exit(0);
}


// The background start: the worker settings, then claude --bg in the repo, run from node (onscope's nested-bypass
// guard reads Bash commands only; a Bash `claude --bg … bypassPermissions` is refused). Measured 2026-11-06: it
// prints "backgrounded · <job id> · <name>"; in a folder not trusted it exits 1 with "Workspace not trusted", at
// once (the trust check above runs first). The master's own variables are left out of its environment: a worker
// must never read as a master (ONSCOPE_MASTER) or as inside the master's cmux surface.
function startBackground() {
  // Written beside, then renamed over: a running worker's hook never reads one half-written.
  const install = (from, to) => {
    copyFileSync(from, `${to}.${process.pid}`);
    renameSync(`${to}.${process.pid}`, to);
  };
  install(join(ROOT, 'scripts', 'peer-guard.mjs'), peerGuard);
  install(join(ROOT, 'skills', 'master', 'scripts', 'lib', LOG_SCRIPT), join(D, LOG_SCRIPT));
  writeJsonAtomic(workerSettings, WORKER_SETTINGS);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ONSCOPE_|CMUX_)|^(CLAUDECODE|CLAUDE_CODE_ENTRYPOINT|CLAUDE_CODE_SSE_PORT)$/.test(k)));
  const r = spawnSync(which('claude'), bgArgs, { cwd: repo, env, encoding: 'utf8', timeout: 60000 });
  const job = /backgrounded\s+\S+\s+([0-9a-f]{8,})\b/.exec(r.stdout ?? '')?.[1];
  if (r.status === 0 && job) return { where: `a background session (job ${job})`, job };
  // Started, but its job line not read (other words) or the run cut off by the timeout: it may run, so it is looked up
  // by name among background sessions started since, never left unregistered.
  if (r.status === 0 || r.error?.code === 'ETIMEDOUT') return { where: 'a background session', job: '' };
  const why = (r.stderr || r.stdout || r.error?.message || '').trim().split('\n').find((l) => l && !/^Starting background service/.test(l)) ?? `exit ${r.status}`;
  throw new Error(`claude --bg did not start ${o.name}: ${why.slice(0, 300)}`);
}

// The ids of background jobs named `name` started since `since` and not done, from claude agents --json (it reads Claude
// Code's jobs, not only session files): { jobs } or { error }.
function jobsNamed(name, since) {
  const r = spawnSync(which('claude'), ['agents', '--json'], { encoding: 'utf8', timeout: 15000 });
  let list;
  try {
    list = JSON.parse(r.stdout);
  } catch {}
  if (!Array.isArray(list)) return { error: `claude agents --json could not be read (${(r.stderr || r.error?.message || `exit ${r.status}`).trim().split('\n')[0].slice(0, 200)})` };
  return { jobs: list.filter((a) => a?.kind === 'background' && a.state !== 'done' && a.name === name && typeof a.id === 'string' && /^[0-9a-f]{8,}$/.test(a.id) && (a.startedAt ?? 0) >= since).map((a) => a.id) };
}

// No job line read: jobs of this name started since are stopped as the job-id path does. Returns the rest of the start's
// last line.
function stopLate(runStart) {
  const { jobs, error } = jobsNamed(o.name, runStart - 2000);
  if (error) return `${error}, so a late session may still run: check claude agents and stop any named ${o.name}`;
  if (!jobs.length) return 'claude agents lists no job of it either. Start again';
  const failed = jobs.filter((id) => spawnSync(which('claude'), ['stop', id], { encoding: 'utf8', timeout: 15000 }).status !== 0);
  return failed.length ? `its job ${failed.join(', ')} could not be stopped: stop it in claude agents, then start again` : `its job ${jobs.join(', ')} was stopped. Start again`;
}

// --end of a background worker whose start never bound a session. Its claude --bg, if still starting, is ended first, found
// by its own last argument (the prompt naming this worker's brief), so it cannot start a job afterwards; then every job
// of its name started since the start (a live session, or listed by claude agents) is stopped. Returns { left }, what
// could not be done ('' when all was), and { stopped }, what was. With --stopped (the owner stopped them by hand) a ps or
// claude agents that cannot be read counts as nothing left; whatever can still be read is still ended or stopped.
// The pids of worker entry `w`'s claude --bg still starting, found by ps by its last argument (the prompt naming its
// brief), or null when ps cannot list processes.
function startingPids(w) {
  const prompt = promptFor(w.brief || join(D, 'briefs', `${w.name}.md`));
  const r = spawnSync('/bin/ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8', timeout: 15000 });
  if (r.status !== 0) return null;
  return r.stdout.split('\n').map((l) => /^\s*(\d+)\s+(.*)$/.exec(l)).filter((m) => m && Number(m[1]) !== process.pid && m[2].includes(' --bg ') && m[2].endsWith(` ${prompt}`)).map((m) => Number(m[1]));
}

function stopUnbound(w) {
  const prompt = promptFor(w.brief || join(D, 'briefs', `${w.name}.md`));
  const starting = () => startingPids(w);
  const ended = [];
  for (const sig of ['SIGTERM', 'SIGKILL']) {
    for (const pid of starting() ?? []) {
      if (sig === 'SIGTERM') ended.push(`claude --bg pid ${pid}`);
      try {
        process.kill(pid, sig);
      } catch {}
    }
    for (let i = 0; i < 20 && starting()?.length; i++) sleep(250);
  }
  const still = starting();
  const unread = []; // with --stopped: what could not be read, taken as stopped by hand
  const no = (left) => ({ left, stopped: ended, unread });
  // Nothing more can be done from here: the owner stops it by hand, and --stopped then takes the lookup as read.
  const job = `any job named ${w.name} in claude agents`;
  const byHand = (what, todo) => no(`${what}: ${todo} by hand, then run --end ${w.name} --stopped, which skips what cannot be read`);
  if (!still && o.stopped) unread.push('ps');
  else if (!still) return byHand('ps could not list processes, so its claude --bg, if still starting, could not be found', `end any claude --bg whose command line ends in "${prompt}" and stop ${job}`);
  if (still?.length) return no(`its claude --bg (pid ${still.join(', ')}) could not be ended`);
  const since = jobsSince(w);
  const live = () => startedJobs(w, liveSessions(CFG));
  const { jobs = [], error } = jobsNamed(w.name, since);
  if (error && o.stopped) unread.push('claude agents --json');
  else if (error) return byHand(`${error}, so a job it started could not be looked for`, `stop ${job}`);
  const ids = [...new Set([...live().map((x) => x.jobId || x.sessionId.slice(0, 8)), ...jobs])];
  const failed = ids.filter((id) => spawnSync(which('claude'), ['stop', id], { encoding: 'utf8', timeout: 15000 }).status !== 0);
  for (let i = 0; i < 20 && live().length; i++) sleep(250);
  const left = [...new Set([...failed, ...live().map((x) => x.jobId || x.sessionId.slice(0, 8))])];
  return { left: left.length ? `its job ${left.join(', ')} could not be stopped: stop it in claude agents` : '', stopped: [...ended, ...ids.filter((id) => !left.includes(id)).map((id) => `job ${id}`)], unread };
}

// A start refused because worker `w` has its name. One whose start was cut off before it bound a session: what that
// start left running is bound or stopped first.
function taken(w) {
  return `a worker named ${w.name} is already registered${w.kind === 'bg' && !w.session ? `, its start cut off before it bound a session: --bind ${w.name} to its session, or --end ${w.name}, which stops what that start left running` : ''}`;
}

// The first prompt of a worker, the last argument of its claude --bg, which names its brief.
function promptFor(brief) {
  return `Read your onscope worker brief at ${brief} and start.`;
}

// The parent link in the worker's thread, once the worker is bound: a map.mjs note, which leaves the thread's owner
// unset for the worker's first write. Not written: the start stands and says so (its brief names the parent too).
function linkParent() {
  const name = o.thread.slice('thread:'.length);
  const r = spawnSync(process.execPath, [MAP, 'thread', o.domain, name, '--note', `parent: ${o.parent} (this worker's part of it; the parent's destination and Next stay its owner's)`], { encoding: 'utf8', timeout: 15000 });
  return r.status === 0 ? ` Its thread ${o.thread} notes its parent, ${o.parent}.` : ` Note: ${o.thread} could not note its parent (${(r.stderr || r.error?.message || '').trim().split('\n')[0].slice(0, 200)}); its brief names it.`;
}

let reserved = false;
let bound = false;
const drop = () => {
  if (reserved && !bound) updateRegistry((ws) => ws.filter((w) => !(w.name === o.name && w.started === entry.started)));
};
// Stopped while it waits for the session (a tool timeout, Ctrl-C): the entry goes too, never left with
// session null (owner 2026-11-03).
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => {
    try {
      drop();
    } catch {}
    process.exit(130);
  });
}
try {
  updateRegistry((ws) => {
    const same = ws.find((w) => w.name === o.name);
    if (same) throw new Error(taken(same));
    // Checked again under the registry lock: two starts on one thread at once both passed the check above.
    const h = holderOf(o.thread, undefined, ws);
    if (h) throw new Error(held(o.thread, h, startWay(o.thread, o.name)));
    return [...ws, entry];
  });
  reserved = true;
  // Written only once the name is reserved, so a clashing start never overwrites a running worker's brief.
  mkdirSync(dirname(briefFile), { recursive: true, mode: 0o700 });
  writeFileSync(briefFile, brief, { mode: 0o600 });
  const runStart = Date.now();
  const { where, job } = startBackground();
  let found;
  const tries = Number(process.env.ONSCOPE_LOOKUP_TRIES || 60);
  for (let i = 0; i < tries && !found; i++) {
    if (i) await new Promise((r) => setTimeout(r, 500)); // async: a signal is handled while it waits
    // A background session's id starts with its job id (claude agents --json: id d9227961, sessionId d9227961-…).
    found = liveSessions(CFG).find((s) => s.name === o.name && s.kind === 'bg' && (job ? s.sessionId.startsWith(job) : (s.startedAt ?? 0) >= runStart - 2000));
  }
  if (!found) {
    drop();
    // A background session that never showed is stopped, so no worker runs unregistered (its worktree stays).
    if (job) spawnSync(which('claude'), ['stop', job], { encoding: 'utf8', timeout: 15000 });
    fail(job ? `started background job ${job}, but no session of it showed up in ${Math.round((tries * 500) / 1000)}s, so it was stopped. Start again` : `started ${where}, but no session named ${o.name} showed up in ${Math.round((tries * 500) / 1000)}s; ${stopLate(runStart)}`);
  }
  updateRegistry((ws) => ws.map((w) => (w.name === o.name && w.started === entry.started ? { ...w, session: found.sessionId, worktree: real(found.cwd) } : w)));
  bound = true;
  const marker = markerPath(found.sessionId);
  if (marker) {
    mkdirSync(dirname(marker), { recursive: true, mode: 0o700 });
    writeJsonAtomic(marker, { worker: o.name });
  }
  const linked = o.parent ? linkParent() : '';
  process.stdout.write(`started ${o.name} in ${where}, session ${found.sessionId}, in its own worktree ${found.cwd}. It reads its brief and starts on its own. The master pane sends it the owner's answers; the pane's เปิด session opens it (claude attach) for the owner to watch.${sandboxLine}${linked}${oldTerminal}\n`);
} catch (err) {
  try {
    drop();
  } catch {}
  fail(err.message);
}
