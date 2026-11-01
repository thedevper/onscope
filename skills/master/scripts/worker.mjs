// Start one onscope worker from a master session:
//   node worker.mjs --repo <path> --name <n> --domain <d> --thread <thread:id> --destination <text>
//                   [--owns <files>] [--master <session id>] [--dry-run]
//   node worker.mjs --end <name>        remove a finished worker (registry entry and session marker)
//   node worker.mjs --master-settings   write D/master-settings.json and print how to start a master
// A start: checks (master settings, registered repo) -> own git worktree -> registry entry (session
// pending, one-time claim token) -> `claude --bg --name <n> --permission-mode default --setting-sources
// user --settings {"env":{"ONSCOPE_CLAIM":<token>}} "<brief>"` -> the worker's SessionStart claims the
// entry -> the session id is checked against `claude agents --json`. Any failure after the worktree
// exists stops the session and removes the entry; the worktree and branch go only if the worktree is clean.
// This script runs outside the master's sandbox, so it never runs code the repo controls: git runs with
// hooks and fsmonitor off, and the worker skips the repo's project settings (--setting-sources user).
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readJson, writeJsonAtomic } from '../../../scripts/lib/io.mjs';
import { dataDir, pluginRoot } from '../../../scripts/lib/paths.mjs';
import { markerPath, readRegistry, updateRegistry } from './registry.mjs';

const fail = (msg) => {
  process.stderr.write(`onscope worker: ${msg}\n`);
  process.exit(1);
};
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
mkdirSync(dataDir(), { recursive: true });
const D = realpathSync.native(dataDir());
const SELF = realpathSync.native(fileURLToPath(import.meta.url));
const settingsFile = join(D, 'master-settings.json');

function isoLocal(ms) {
  const off = -new Date(ms).getTimezoneOffset();
  const pad = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  return `${new Date(ms + off * 60000).toISOString().slice(0, 19)}${off < 0 ? '-' : '+'}${pad(off / 60)}:${pad(off % 60)}`;
}

function sh(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (res.status !== 0) throw new Error(`${cmd} ${args.find((a) => !a.startsWith('-') && !a.includes('=')) ?? ''} failed: ${(res.stderr || res.error?.message || '').trim()}`);
  return res.stdout.trim();
}
// git with every repo-controlled hook off: no hooks, no fsmonitor command.
const SAFE_GIT = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false'];
const git = (args, opts) => sh('git', [...SAFE_GIT, ...args], opts);
const gitTry = (args) => spawnSync('git', [...SAFE_GIT, ...args], { encoding: 'utf8' });

// The master session's settings, passed with --settings so only that session gets them. The Bash
// sandbox denies writes to all of D and the plugin, and reads of the queue; Edit/Write deny rules cover
// the file tools. Two scripts run outside the sandbox, each through one exact excludedCommands entry
// (a compound call, env prefix or other quoting stays sandboxed: spike 2026-11-01): this one (registry,
// worktrees, worker start) and the map script (threads and facts under D/domains). Neither can be changed
// by the model, because the plugin root is write-denied.
// Paths are resolved to their on-disk case (realpathSync.native): macOS is case-insensitive, and a
// deny rule or a comparison must name the folder exactly as it is.
function masterSettings() {
  const root = realpathSync.native(pluginRoot());
  const map = join(root, 'skills', 'map', 'scripts', 'map.mjs');
  return {
    env: { ONSCOPE_MASTER: D },
    sandbox: {
      enabled: true, allowUnsandboxedCommands: false, failIfUnavailable: true,
      excludedCommands: [`node ${SELF} *`, `node ${map} *`],
      filesystem: { denyWrite: [D, root], denyRead: [join(D, 'queue')] },
    },
    permissions: {
      allow: [`Bash(node ${SELF} *)`, `Bash(node ${map} *)`],
      deny: ['Edit', 'Write'].flatMap((t) => [`${t}(/${D}/**)`, `${t}(/${root}/**)`]),
    },
  };
}

const { values: o } = parseArgs({
  options: Object.fromEntries(
    ['repo', 'name', 'domain', 'thread', 'destination', 'owns', 'master', 'end'].map((k) => [k, { type: 'string' }])
      .concat([['dry-run', { type: 'boolean' }], ['master-settings', { type: 'boolean' }]]),
  ),
});
const startLine = `node ${SELF} --master-settings, then start the master with: claude --settings "${settingsFile}"`;

// The repo is the main working tree (also when --repo is a linked worktree), and the owner must have
// registered it in broker.json, which the master cannot write.
function resolveRepo(path) {
  const top = git(['-C', path, 'rev-parse', '--show-toplevel']);
  const common = git(['-C', path, 'rev-parse', '--path-format=absolute', '--git-common-dir']);
  const repo = realpathSync.native(basename(common) === '.git' ? dirname(common) : top);
  if (repo === realpathSync.native(process.env.HOME || homedir())) throw new Error(`${path} resolves to your home folder as its git repo; pass the project's own repo`);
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

try {
  if (o['master-settings']) {
    writeJsonAtomic(settingsFile, masterSettings());
    process.stdout.write(`wrote ${settingsFile}\nstart the master with: claude --settings "${settingsFile}"\n`);
    process.exit(0);
  }
  if (o.end) {
    let session;
    updateRegistry((ws) => ws.filter((w) => (w.name === o.end ? ((session = w.session), false) : true)));
    const marker = markerPath(session);
    if (marker) rmSync(marker, { force: true });
    process.stdout.write(`removed ${o.end} from the worker registry\n`);
    process.exit(0);
  }
  for (const k of ['repo', 'name', 'domain', 'thread', 'destination']) if (!o[k]?.trim()) fail(`--${k} is required`);
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/i.test(o.name)) fail('--name must be letters, digits and dashes, at most 40');
  if (!o['dry-run']) {
    // ONSCOPE_MASTER is only a hint that this session loaded the master settings; the file check below
    // makes sure those settings are the exact ones onscope generates.
    if (process.env.ONSCOPE_MASTER !== D) fail(`this is not an onscope master session (the master-settings sandbox is off). Run ${startLine}`);
    if (JSON.stringify(readJson(settingsFile) ?? null) !== JSON.stringify(masterSettings())) fail(`${settingsFile} is missing or differs from what onscope generates. Run ${startLine}`);
  }
  if (readRegistry().workers?.some((w) => w.name === o.name)) fail(`a worker named ${o.name} is already registered`);
} catch (err) {
  fail(err.message);
}

let repo, registered;
try {
  ({ repo, registered } = resolveRepo(o.repo));
} catch (err) {
  fail(err.message);
}
if (!o['dry-run'] && !registered) fail(`${repo} is not registered for workers. The owner adds it to "repos" in ${join(D, 'broker.json')} from a normal session.`);
const worktree = join(dirname(repo), `${basename(repo)}-wt`, o.name);
const branch = `onscope/${o.name}`;
const fill = { name: o.name, destination: o.destination.trim(), domain: o.domain, thread: o.thread, worktree, branch, owns: o.owns || 'whatever the destination needs in this repo' };
const brief = readFileSync(join(pluginRoot(), 'skills', 'master', 'brief.md'), 'utf8').replace(/\{\{(\w+)\}\}/g, (_, k) => fill[k]);
const token = randomBytes(16).toString('hex');
const flags = ['--bg', '--name', o.name, '--permission-mode', 'default', '--setting-sources', 'user', '--settings'];
const entry = { name: o.name, session: null, claim: token, master: o.master || null, repo: basename(repo), worktree, thread: o.thread, started: isoLocal(Date.now()) };

if (o['dry-run']) {
  const { claim, ...shown } = entry;
  process.stdout.write(JSON.stringify({ dryRun: true, registered, command: ['claude', ...flags, '<claim token>'], cwd: worktree, branch, brief, entry: shown }, null, 2) + '\n');
  process.exit(0);
}

try {
  git(['-C', repo, 'worktree', 'add', '-q', '-b', branch, worktree]);
} catch (err) {
  fail(err.message);
}
let shortId;
try {
  entry.worktree = realpathSync.native(worktree);
  updateRegistry((ws) => [...ws, entry]);
  const out = sh('claude', [...flags, JSON.stringify({ env: { ONSCOPE_CLAIM: token } }), brief], { cwd: worktree });
  shortId = /backgrounded\W+([0-9a-f]{6,})/.exec(out)?.[1];
  if (!shortId) throw new Error(`claude --bg printed no session id: ${out}`);
  let session;
  const tries = Number(process.env.ONSCOPE_LOOKUP_TRIES || 40);
  for (let i = 0; i < tries && !session; i++) {
    if (i) sleep(250);
    const claimed = readRegistry().workers?.find((w) => w.name === o.name)?.session;
    let listed;
    try {
      listed = JSON.parse(sh('claude', ['agents', '--json']) || '[]').find((a) => a.id === shortId)?.sessionId;
    } catch {}
    if (claimed && listed) {
      if (claimed !== listed || !listed.startsWith(shortId)) throw new Error(`session id mismatch: registry ${claimed}, claude agents ${listed}`);
      session = listed;
    }
  }
  if (!session) throw new Error(`session ${shortId} was not confirmed (its SessionStart claim or the claude agents listing is missing)`);
  process.stdout.write(`started ${o.name} in ${entry.worktree} (branch ${branch}, session ${session})\n`);
} catch (err) {
  if (shortId) spawnSync('claude', ['stop', shortId], { encoding: 'utf8' });
  let session;
  try {
    updateRegistry((ws) => ws.filter((w) => (w.name === o.name ? ((session = w.session), false) : true)));
  } catch {}
  const marker = markerPath(session);
  if (marker) rmSync(marker, { force: true });
  // Never force: a worktree with changes is kept, with its branch, for the owner to look at.
  const removed = gitTry(['-C', repo, 'worktree', 'remove', worktree]).status === 0;
  if (removed) gitTry(['-C', repo, 'branch', '-D', branch]);
  fail(`${err.message}; stopped and rolled back (session, registry entry${removed ? ', worktree, branch' : `; worktree kept at ${worktree} because it has changes`})`);
}
