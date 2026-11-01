// Start one onscope worker from a master session:
//   node worker.mjs --repo <path> --name <n> --domain <d> --thread <thread:id> --destination <text>
//                   [--owns <files>] [--master <session id>] [--dry-run]
//   node worker.mjs --end <name>        remove a finished worker (its session marker stays as a tombstone)
//   node worker.mjs --master-settings   write D/master-settings.json and print how to start a master
// A start: checks (master settings, registered repo, worktree folder) -> own git worktree -> registry entry
// (session pending, hash of a one-time claim token) -> `claude --strict-mcp-config --mcp-config <empty>
// --bg --name <n> --permission-mode default --setting-sources user --settings <worker settings> "<brief>"`
// -> the worker's SessionStart claims the entry -> the session id is checked against `claude agents
// --json`. Any failure after the worktree exists stops the session and removes the entry; the worktree and
// branch go only if the worktree is clean.
// This script runs outside the master's sandbox, so it never runs code the repo or the caller's env
// controls: git and claude are the binaries recorded by --master-settings, run with a minimal env (no
// global or system git config, no NODE_OPTIONS, a fixed PATH), git runs with hooks and fsmonitor off, and
// the worker skips the repo's project settings and MCP servers.
import { spawnSync } from 'node:child_process';
import { accessSync, constants, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { basename, dirname, isAbsolute, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readJson, writeJsonAtomic } from '../../../scripts/lib/io.mjs';
import { configDir, dataDir, pluginRoot, real } from '../../../scripts/lib/paths.mjs';
import { claimHash, markerPath, readRegistry, updateRegistry } from './registry.mjs';

const fail = (msg) => {
  process.stderr.write(`onscope worker: ${msg}\n`);
  process.exit(1);
};
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// Paths are resolved to their on-disk case (realpathSync.native): macOS is case-insensitive, and a deny
// rule or a comparison must name the folder exactly as it is.
mkdirSync(dataDir(), { recursive: true });
const D = realpathSync.native(dataDir());
const CFG = realpathSync.native(configDir());
const ROOT = realpathSync.native(pluginRoot());
const SELF = realpathSync.native(fileURLToPath(import.meta.url));
const MAP = join(ROOT, 'skills', 'map', 'scripts', 'map.mjs');
const HOME = real(isAbsolute(process.env.HOME || '') ? process.env.HOME : homedir());
const settingsFile = join(D, 'master-settings.json');
const startLine = `claude --setting-sources user --settings "${settingsFile}"`;

function isoLocal(ms) {
  const off = -new Date(ms).getTimezoneOffset();
  const pad = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  return `${new Date(ms + off * 60000).toISOString().slice(0, 19)}${off < 0 ? '-' : '+'}${pad(off / 60)}:${pad(off % 60)}`;
}

const executable = (p) => {
  try {
    accessSync(p, constants.X_OK);
    return isAbsolute(p) && statSync(p).isFile();
  } catch {
    return false;
  }
};
function which(name) {
  const hit = (process.env.PATH || '').split(':').filter(isAbsolute).map((d) => join(d, name)).find(executable);
  if (!hit) throw new Error(`${name} was not found on PATH`);
  return hit;
}

// The Bash sandbox block shared by the master and its workers: writes denied to all of D, the plugin and
// the config dir (user settings, and the jobs folder `claude --bg` needs: spike 2026-11-01), the queue
// unreadable, no unsandboxed retry. An excluded script runs outside only as one exact, uncompounded call
// (spike: an env prefix, other quoting or a chained call stays sandboxed).
const sandbox = (allowWrite, excluded) => ({
  enabled: true, allowUnsandboxedCommands: false, failIfUnavailable: true,
  excludedCommands: excluded.map((s) => `node ${s} *`),
  filesystem: { allowWrite, denyWrite: [D, ROOT, CFG], denyRead: [join(D, 'queue')] },
});
const denyFiles = () => ['Edit', 'Write'].flatMap((t) => [D, ROOT, CFG].map((p) => `${t}(/${p}/**)`));

// The master session's settings, passed with --settings so only that session gets them. Its shell writes
// only to its cwd and TMPDIR (the sandbox defaults; allowWrite adds nothing). Two scripts run outside, and
// are allowed: this one (registry, worktrees, worker start) and the map script (threads and facts under
// D/domains; it ships with the map skill, so until that is installed the exclusion names a missing file).
// Neither can be changed by the model, because the plugin root is write-denied. The env records the git
// and claude binaries this script will run, read back from this file, which the master cannot write.
function masterSettings(tools) {
  return {
    env: { ONSCOPE_MASTER: D, ONSCOPE_GIT: tools.git, ONSCOPE_CLAUDE: tools.claude },
    sandbox: sandbox([], [SELF, MAP]),
    permissions: { allow: [SELF, MAP].map((s) => `Bash(node ${s} *)`), deny: denyFiles() },
  };
}
// A worker gets the same block. It may write its repo's .git (objects, refs and its worktree's admin
// folder; spike: a sandboxed commit works with it, .git/hooks and .git/config stay protected). The map
// script is excluded so its thread writes can work, with no allow rule: each one goes to the owner.
const workerSettings = (repo, token) => ({
  env: { ONSCOPE_CLAIM: token },
  sandbox: sandbox([join(repo, '.git')], [MAP]),
  permissions: { deny: denyFiles() },
});

const { values: o } = parseArgs({
  options: Object.fromEntries(
    ['repo', 'name', 'domain', 'thread', 'destination', 'owns', 'master', 'end'].map((k) => [k, { type: 'string' }])
      .concat([['dry-run', { type: 'boolean' }], ['master-settings', { type: 'boolean' }]]),
  ),
});
const redo = `Run node ${SELF} --master-settings, then start the master with: ${startLine}`;

// git and claude: the recorded binaries; a dry run outside a master falls back to PATH.
let tools;
try {
  if (o['master-settings']) tools = { git: which('git'), claude: which('claude') };
  else {
    const env = readJson(settingsFile)?.env;
    const recorded = env && executable(env.ONSCOPE_GIT ?? '') && executable(env.ONSCOPE_CLAUDE ?? '');
    if (recorded) tools = { git: env.ONSCOPE_GIT, claude: env.ONSCOPE_CLAUDE };
    else if (o['dry-run'] || o.end) tools = { git: which('git'), claude: which('claude') };
    else fail(`${settingsFile} is missing or names no usable git and claude. ${redo}`);
  }
} catch (err) {
  fail(err.message);
}
const PATH = [...new Set([tools.git, tools.claude, process.execPath].map((p) => dirname(p)).concat('/usr/bin', '/bin', '/usr/sbin', '/sbin'))].join(':');
const pick = (keys) => Object.fromEntries(keys.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
const GIT_ENV = { PATH, ...pick(['LANG']), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1' };
const CLAUDE_ENV = { PATH, ...pick(['HOME', 'USER', 'LOGNAME', 'LANG', 'TERM', 'TMPDIR', 'CLAUDE_CONFIG_DIR']) };

function sh(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (res.status !== 0) throw new Error(`${basename(cmd)} ${args.find((a) => !a.startsWith('-') && !a.includes('=')) ?? ''} failed: ${(res.stderr || res.error?.message || '').trim()}`);
  return res.stdout.trim();
}
// git with every repo-controlled hook off: no hooks, no fsmonitor command.
const SAFE_GIT = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false'];
const git = (args) => sh(tools.git, [...SAFE_GIT, ...args], { env: GIT_ENV });
const gitTry = (args) => spawnSync(tools.git, [...SAFE_GIT, ...args], { encoding: 'utf8', env: GIT_ENV });
const claude = (args, opts = {}) => sh(tools.claude, args, { env: CLAUDE_ENV, ...opts });

// The repo is the main working tree (also when --repo is a linked worktree), and the owner must have
// registered it in broker.json, which the master cannot write.
function resolveRepo(path) {
  const top = git(['-C', path, 'rev-parse', '--show-toplevel']);
  const common = git(['-C', path, 'rev-parse', '--path-format=absolute', '--git-common-dir']);
  const repo = realpathSync.native(basename(common) === '.git' ? dirname(common) : top);
  if (repo === HOME) throw new Error(`${path} resolves to your home folder as its git repo; pass the project's own repo`);
  if (!lstatSync(join(repo, '.git')).isDirectory()) throw new Error(`${repo}/.git is not a folder; pass a normal repo`);
  const registered = (readJson(join(D, 'broker.json'))?.repos ?? []).some((r) => {
    try {
      return realpathSync.native(r) === repo;
    } catch {
      return false;
    }
  });
  return { repo, registered };
}

// The worktree goes to <repo>-wt/<name> beside the repo. That folder must be absent or a real folder (not
// a link) whose real path is exactly that, the worktree itself must not exist, and nothing may land in
// onscope's data, the plugin or the config dir.
function checkDestination(parent, worktree) {
  if ([D, ROOT, CFG].some((p) => worktree.startsWith(p + sep))) throw new Error(`${worktree} would be inside onscope's data, the plugin or the Claude config folder`);
  let st;
  try {
    st = lstatSync(parent);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    return;
  }
  if (st.isSymbolicLink()) throw new Error(`${parent} is a link; worktrees go only into a real folder beside the repo`);
  if (!st.isDirectory() || realpathSync.native(parent) !== parent) throw new Error(`${parent} must be a real folder beside the repo`);
  try {
    lstatSync(worktree);
  } catch (err) {
    if (err.code === 'ENOENT') return;
    throw err;
  }
  throw new Error(`${worktree} already exists`);
}

try {
  if (o['master-settings']) {
    writeJsonAtomic(settingsFile, masterSettings(tools));
    process.stdout.write(`wrote ${settingsFile}\nstart the master with: ${startLine}\nin the master, start workers with this exact path (the sandbox exclusion matches only it): node ${SELF} --repo ...\n`);
    process.exit(0);
  }
  if (o.end) {
    let ended;
    updateRegistry((ws) => ws.filter((w) => (w.name === o.end ? ((ended = w), false) : true)));
    // The marker stays as a tombstone: the broker denies the ended worker's requests instead of letting
    // them hang (spike S-b2: a hook that answers nothing leaves a bg session blocked).
    const marker = markerPath(ended?.session);
    if (marker) writeJsonAtomic(marker, { worker: o.end, ended: isoLocal(Date.now()) });
    process.stdout.write(`removed ${o.end} from the worker registry\n`);
    process.exit(0);
  }
  for (const k of ['repo', 'name', 'domain', 'thread', 'destination']) if (!o[k]?.trim()) fail(`--${k} is required`);
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/i.test(o.name)) fail('--name must be letters, digits and dashes, at most 40');
  if (!o['dry-run']) {
    // ONSCOPE_MASTER is only a hint that this session loaded the master settings; the file check below
    // makes sure those settings are the exact ones onscope generates.
    if (process.env.ONSCOPE_MASTER !== D) fail(`this is not an onscope master session (the master-settings sandbox is off). ${redo}`);
    if (JSON.stringify(readJson(settingsFile) ?? null) !== JSON.stringify(masterSettings(tools))) fail(`${settingsFile} is missing or differs from what onscope generates. ${redo}`);
    // In the home folder the master's shell could write dotfiles that later sessions run.
    if (real(process.cwd()) === HOME) fail('the master is running in your home folder; start it from a project folder');
  }
  if (readRegistry().workers?.some((w) => w.name === o.name)) fail(`a worker named ${o.name} is already registered`);
} catch (err) {
  fail(err.message);
}

let repo, registered;
const parentOf = (r) => join(dirname(r), `${basename(r)}-wt`);
try {
  ({ repo, registered } = resolveRepo(o.repo));
  checkDestination(parentOf(repo), join(parentOf(repo), o.name));
} catch (err) {
  fail(err.message);
}
if (!o['dry-run'] && !registered) fail(`${repo} is not registered for workers. The owner adds it to "repos" in ${join(D, 'broker.json')} from a normal session.`);
const worktree = join(parentOf(repo), o.name);
const branch = `onscope/${o.name}`;
const fill = { name: o.name, destination: o.destination.trim(), domain: o.domain, thread: o.thread, worktree, branch, owns: o.owns || 'whatever the destination needs in this repo' };
const brief = readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8').replace(/\{\{(\w+)\}\}/g, (_, k) => fill[k]);
const token = randomBytes(16).toString('hex');
// The MCP flags come first: --mcp-config takes several values and would swallow what follows (spike).
const flags = ['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--bg', '--name', o.name, '--permission-mode', 'default', '--setting-sources', 'user', '--settings'];
const entry = { name: o.name, session: null, claim: claimHash(token), master: o.master || null, repo: basename(repo), worktree, thread: o.thread, started: isoLocal(Date.now()) };

if (o['dry-run']) {
  const { claim, ...shown } = entry;
  process.stdout.write(JSON.stringify({ dryRun: true, registered, command: ['claude', ...flags, '<worker settings>'], cwd: worktree, branch, brief, entry: shown }, null, 2) + '\n');
  process.exit(0);
}

try {
  // Make the parent here, then check again: it must still be the real folder, so git never follows a link.
  mkdirSync(parentOf(repo), { recursive: false, mode: 0o755 });
} catch (err) {
  if (err.code !== 'EEXIST') fail(err.message);
}
try {
  checkDestination(parentOf(repo), worktree);
  git(['-C', repo, 'worktree', 'add', '-q', '-b', branch, worktree]);
} catch (err) {
  fail(err.message);
}
let shortId;
try {
  entry.worktree = realpathSync.native(worktree);
  updateRegistry((ws) => [...ws, entry]);
  const out = claude([...flags, JSON.stringify(workerSettings(repo, token)), brief], { cwd: worktree });
  shortId = /backgrounded\W+([0-9a-f]{6,})/.exec(out)?.[1];
  if (!shortId) throw new Error(`claude --bg printed no session id: ${out}`);
  let session;
  const tries = Number(process.env.ONSCOPE_LOOKUP_TRIES || 40);
  for (let i = 0; i < tries && !session; i++) {
    if (i) sleep(250);
    const claimed = readRegistry().workers?.find((w) => w.name === o.name)?.session;
    let listed;
    try {
      listed = JSON.parse(claude(['agents', '--json']) || '[]').find((a) => a.id === shortId)?.sessionId;
    } catch {}
    if (claimed && listed) {
      if (claimed !== listed || !listed.startsWith(shortId)) throw new Error(`session id mismatch: registry ${claimed}, claude agents ${listed}`);
      session = listed;
    }
  }
  if (!session) throw new Error(`session ${shortId} was not confirmed (its SessionStart claim or the claude agents listing is missing)`);
  process.stdout.write(`started ${o.name} in ${entry.worktree} (branch ${branch}, session ${session})\n`);
} catch (err) {
  if (shortId) spawnSync(tools.claude, ['stop', shortId], { encoding: 'utf8', env: CLAUDE_ENV });
  let session;
  try {
    updateRegistry((ws) => ws.filter((w) => (w.name === o.name ? ((session = w.session), false) : true)));
  } catch {}
  // The session is stopped, so its marker goes too.
  const marker = markerPath(session);
  if (marker) rmSync(marker, { force: true });
  // Never force: a worktree with changes is kept, with its branch, for the owner to look at.
  const removed = gitTry(['-C', repo, 'worktree', 'remove', worktree]).status === 0;
  if (removed) gitTry(['-C', repo, 'branch', '-D', branch]);
  fail(`${err.message}; stopped and rolled back (session, registry entry${removed ? ', worktree, branch' : `; worktree kept at ${worktree} because it has changes`})`);
}
