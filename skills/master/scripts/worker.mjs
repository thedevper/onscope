// Start one onscope worker from a master session, and take its work back:
//   node worker.mjs --repo <path> --name <n> --domain <d> --thread <thread:id> --destination <text>
//                   [--owns <files>] [--master <session id>] [--dry-run]
//   node worker.mjs --fetch <name>      take onscope/<name> from the worker's clone into the repo, after checks
//   node worker.mjs --end <name>        remove a finished worker (its session marker stays as a tombstone)
//   node worker.mjs --master-settings   write D/master-settings.json and print how to start a master
// A start: checks (master settings, recorded tools and cwd, registered repo, clone folder) -> a separate
// clone of the repo under ~/onscope-workers/<repo>/<name> on branch onscope/<name> -> registry entry
// (session pending, hash of a one-time claim token) -> `claude --strict-mcp-config --mcp-config <empty>
// --bg --name <n> --permission-mode default --setting-sources user --settings <worker settings> "<brief>"`
// -> the worker's SessionStart claims the entry -> the session id is checked against `claude agents
// --json`. A failure stops the session and removes the entry; the clone goes only if no session started.
// A clone, not a linked worktree: the worker's sandbox may write only its own clone, never the repo's .git,
// so it cannot move the repo's branches or plant a commondir there.
// This script runs outside the master's sandbox, so it never runs code the repo, a worker or the caller's
// env controls: git and claude are the binaries recorded by --master-settings, run with a minimal env (no
// global or system git config, no NODE_OPTIONS, a fixed PATH), git runs with hooks and fsmonitor off, a
// repo or clone whose .git is not a plain folder of its own is refused, and the only git that touches a clone
// is the upload-pack of --fetch (recorded git, minimal env, objects checked with fsck).
import { spawnSync } from 'node:child_process';
import { accessSync, constants, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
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
const CWD = real(process.cwd());
// Every worker clone lives here, write-denied to the master.
const WROOT = join(HOME, 'onscope-workers');
const settingsFile = join(D, 'master-settings.json');
const MCP = ['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}'];
const startLine = `claude ${MCP[0]} ${MCP[1]} '${MCP[2]}' --setting-sources user --settings "${settingsFile}"`;
const under = (p, dir) => p === dir || p.startsWith(dir.endsWith(sep) ? dir : dir + sep);

function isoLocal(ms) {
  const off = -new Date(ms).getTimezoneOffset();
  const pad = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  return `${new Date(ms + off * 60000).toISOString().slice(0, 19)}${off < 0 ? '-' : '+'}${pad(off / 60)}:${pad(off % 60)}`;
}

// A binary this script may run: absolute, executable, and neither it nor its target writable by group or
// others, nor inside the cwd or TMPDIR (where the master's shell can write).
function checkTool(name, p) {
  try {
    accessSync(p, constants.X_OK);
  } catch {
    throw new Error(`${name} ${p || '(none)'} is not an executable file`);
  }
  if (!isAbsolute(p) || !statSync(p).isFile()) throw new Error(`${name} ${p} is not an absolute path to a file`);
  for (const q of [p, realpathSync.native(p)]) {
    if (lstatSync(q).mode & 0o022) throw new Error(`${name} ${q} is writable by others`);
    if ([CWD, real(process.env.TMPDIR || tmpdir())].some((d) => under(real(q), d) || under(q, d))) throw new Error(`${name} ${q} is inside the cwd or TMPDIR`);
  }
  return p;
}
function which(name) {
  const hit = (process.env.PATH || '').split(':').filter(isAbsolute).map((d) => join(d, name)).find((p) => {
    try {
      accessSync(p, constants.X_OK);
      return statSync(p).isFile();
    } catch {
      return false;
    }
  });
  if (!hit) throw new Error(`${name} was not found on PATH`);
  return hit;
}

// The Bash sandbox block shared by the master and its workers: writes denied to all of D, the plugin, the
// config dir (user settings, and the jobs folder `claude --bg` needs: spike 2026-11-01) and the extra
// folders; the queue unreadable; no unsandboxed retry. An excluded script runs outside only as one exact,
// uncompounded call with the recorded node (spike: an env prefix, other quoting or a chain stays inside).
function block(rec, allowWrite, excluded, extraDirs, files = []) {
  const deny = [D, ROOT, CFG, ...extraDirs, ...files];
  return {
    sandbox: {
      enabled: true, allowUnsandboxedCommands: false, failIfUnavailable: true,
      excludedCommands: excluded.map((s) => `${rec.node} ${s} *`),
      filesystem: { allowWrite, denyWrite: deny, denyRead: [join(D, 'queue')] },
    },
    deny: ['Edit', 'Write'].flatMap((t) => deny.map((p) => `${t}(/${p}/**)`)).concat(['Edit', 'Write'].flatMap((t) => files.map((p) => `${t}(/${p})`))),
  };
}

// The master session's settings, passed with --settings so only that session gets them. Its shell writes
// only to its cwd and TMPDIR (the sandbox defaults), minus the cwd's .claude and .mcp.json, which a later
// session there would load. Two scripts run outside, and are allowed: this one and the map script
// (threads and facts under D/domains; it ships with the map skill, so until that is installed the exclusion
// names a missing file). The plugin root is write-denied, so the model cannot change either. The env
// records the git, claude and node this script runs and the cwd the master must run in, read back from
// this file, which the master cannot write.
function masterSettings(rec) {
  const { sandbox, deny } = block(rec, [], [SELF, MAP], [WROOT, join(rec.cwd, '.claude')], [join(rec.cwd, '.mcp.json')]);
  return {
    env: { ONSCOPE_MASTER: D, ONSCOPE_GIT: rec.git, ONSCOPE_CLAUDE: rec.claude, ONSCOPE_NODE: rec.node, ONSCOPE_CWD: rec.cwd },
    sandbox,
    permissions: { allow: [SELF, MAP].map((s) => `Bash(${rec.node} ${s} *)`), deny },
  };
}
// A worker gets the same block, writes only its own clone (minus its .claude), and has no allow rule: every
// permission request goes to the owner. The map script is excluded so its thread writes can work, each one
// approved by the owner.
function workerSettings(rec, clone, token) {
  const { sandbox, deny } = block(rec, [clone], [MAP], [join(clone, '.claude')]);
  return { env: { ONSCOPE_CLAIM: token }, sandbox, permissions: { deny } };
}

const { values: o } = parseArgs({
  options: Object.fromEntries(
    ['repo', 'name', 'domain', 'thread', 'destination', 'owns', 'master', 'end', 'fetch'].map((k) => [k, { type: 'string' }])
      .concat([['dry-run', { type: 'boolean' }], ['master-settings', { type: 'boolean' }]]),
  ),
});
const redo = `Run node ${SELF} --master-settings from the master's project folder, then start the master with: ${startLine}`;
const master = !o['master-settings'] && !o.end && !o['dry-run'];

// git, claude and node: the recorded ones; a dry run or --end outside a master falls back to PATH.
let rec;
try {
  if (o['master-settings']) {
    if (process.env.ONSCOPE_MASTER) throw new Error('this is already a master session; run --master-settings from a normal session');
    if (under(HOME, CWD)) throw new Error('the master must run in a project folder, not your home folder or a folder that holds it');
    rec = { git: checkTool('git', which('git')), claude: checkTool('claude', which('claude')), node: checkTool('node', process.execPath), cwd: CWD };
  } else {
    const env = readJson(settingsFile)?.env ?? {};
    rec = { git: env.ONSCOPE_GIT, claude: env.ONSCOPE_CLAUDE, node: env.ONSCOPE_NODE, cwd: env.ONSCOPE_CWD };
    if (master) {
      // ONSCOPE_MASTER and the tool values in the env only show this session loaded the settings; the file
      // must be the exact one onscope generates, and the binaries must still pass the checks.
      if (process.env.ONSCOPE_MASTER !== D) throw new Error(`this is not an onscope master session (the master-settings sandbox is off). ${redo}`);
      const complete = Object.values(rec).every((v) => typeof v === 'string' && isAbsolute(v));
      if (!complete || JSON.stringify(readJson(settingsFile) ?? null) !== JSON.stringify(masterSettings(rec))) throw new Error(`${settingsFile} is missing or differs from what onscope generates. ${redo}`);
      for (const k of ['GIT', 'CLAUDE', 'NODE']) if (process.env[`ONSCOPE_${k}`] !== env[`ONSCOPE_${k}`]) throw new Error(`ONSCOPE_${k} in this session differs from ${settingsFile}. ${redo}`);
      if (CWD !== rec.cwd) throw new Error(`the master runs in ${CWD}, not the folder recorded in ${settingsFile} (${rec.cwd}). ${redo}`);
      for (const k of ['git', 'claude', 'node']) checkTool(k, rec[k]);
    } else {
      rec = { git: which('git'), claude: which('claude'), node: process.execPath, cwd: CWD };
    }
  }
} catch (err) {
  fail(err.message);
}
const PATH = [...new Set([rec.git, rec.claude, rec.node].map((p) => dirname(p)).concat('/usr/bin', '/bin', '/usr/sbin', '/sbin'))].join(':');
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
const git = (args) => sh(rec.git, [...SAFE_GIT, ...args], { env: GIT_ENV });
const gitTry = (args) => spawnSync(rec.git, [...SAFE_GIT, ...args], { encoding: 'utf8', env: GIT_ENV });
const claude = (args, opts = {}) => sh(rec.claude, args, { env: CLAUDE_ENV, ...opts });

// <dir>/.git must be a plain folder of its own: not a link, not a `gitdir:` file, and with no commondir,
// which would point git at another folder's config and filters (review round 4: reproduced).
function ownGitDir(dir) {
  const st = lstatSync(join(dir, '.git'), { throwIfNoEntry: false });
  if (!st?.isDirectory()) throw new Error(`${dir}/.git is not a plain folder (a link or a gitdir file); refused`);
  if (lstatSync(join(dir, '.git', 'commondir'), { throwIfNoEntry: false })) throw new Error(`${dir}/.git has a commondir file; refused`);
}

// The repo is the main working tree (also when --repo is a linked worktree), and the owner must have
// registered it in broker.json, which the master cannot write.
function resolveRepo(path) {
  // rev-parse runs no filter or hook; what it reports is checked before any git command that checks out.
  const top = git(['-C', path, 'rev-parse', '--show-toplevel']);
  const common = realpathSync.native(git(['-C', path, 'rev-parse', '--path-format=absolute', '--git-common-dir']));
  const repo = realpathSync.native(basename(common) === '.git' ? dirname(common) : top);
  if (repo === HOME) throw new Error(`${path} resolves to your home folder as its git repo; pass the project's own repo`);
  ownGitDir(repo);
  if (common !== join(repo, '.git')) throw new Error(`${repo}'s git dir is ${common}, not its own .git; refused`);
  const registered = (readJson(join(D, 'broker.json'))?.repos ?? []).some((r) => {
    try {
      return realpathSync.native(r) === repo;
    } catch {
      return false;
    }
  });
  return { repo, registered };
}

// Project skills, agents and commands may load in a worker even under --setting-sources user, and a hooks:
// key in their frontmatter would run outside the sandbox. Spike F/G is not run yet, so this is the assumed
// worst case: a repo that has such a file at HEAD is refused.
function hookedProjectFiles(repo) {
  return git(['-C', repo, 'ls-tree', '-r', '-z', '--name-only', 'HEAD']).split('\0')
    .filter((f) => /(^|\/)\.claude\/(skills|agents|commands)\//i.test(f))
    .filter((f) => /^hooks\s*:/m.test(/^---\r?\n([\s\S]*?)\r?\n---/.exec(git(['-C', repo, 'cat-file', 'blob', `HEAD:${f}`]))?.[1] ?? ''));
}

// The clone goes to ~/onscope-workers/<repo>/<name>. Both folders above it must be absent or real folders
// (not links) whose real path is exactly that, and the clone itself must not exist.
function checkDestination(clone) {
  if ([D, ROOT, CFG].some((p) => under(clone, p))) throw new Error(`${clone} would be inside onscope's data, the plugin or the Claude config folder`);
  for (const dir of [WROOT, dirname(clone)]) {
    const st = lstatSync(dir, { throwIfNoEntry: false });
    if (!st) return;
    if (st.isSymbolicLink()) throw new Error(`${dir} is a link; worker clones go only into real folders`);
    if (!st.isDirectory() || realpathSync.native(dir) !== dir) throw new Error(`${dir} must be a real folder`);
  }
  if (lstatSync(clone, { throwIfNoEntry: false })) throw new Error(`${clone} already exists`);
}

// --owns globs: **/ any folders (or none), ** anything, * any name part, ? one character; comma or space
// separated. Matched case-sensitively, which only refuses more: git paths that differ in case are different
// paths to git.
const GLOB = { '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' };
const ownsMatcher = (owns) => {
  const res = owns.split(/[\s,]+/).filter(Boolean).map((g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/|\*\*|\*|\?/g, (m) => GLOB[m])}$`));
  return (f) => res.some((re) => re.test(f));
};
// Case-insensitive: on a case-insensitive volume .Claude/ is .claude/.
const SPECIAL = /(^|\/)(\.gitattributes|\.gitmodules|\.mcp\.json)$|(^|\/)\.claude(\/|$)/i;
// Files that change how other tools behave: listed for the owner, not refused.
const TOOLING = /(^|\/)(\.vscode|\.husky|\.github\/workflows)\/|(^|\/)(\.npmrc|\.envrc|\.lfsconfig|claude\.md|claude\.local\.md)$/i;
const q = (p) => `'${p.replaceAll("'", `'\\''`)}'`;

// --fetch: the worker's branch comes into the repo only if it builds on its base, its objects pass fsck, it
// stays within --owns (both sides of every change: renames are split), adds no link or gitlink, changes no
// file mode, and touches nothing that changes how git or Claude Code behave. git runs in the repo; in the
// clone only the recorded git's upload-pack runs, with the same minimal env.
function fetchWorker(name) {
  const w = readRegistry().workers?.find((x) => x.name === name);
  if (!w) throw new Error(`no worker named ${name} in the registry`);
  if (!w.repoPath || !w.base || !w.worktree) throw new Error(`${name} has no clone to fetch from`);
  const { repo, registered } = resolveRepo(w.repoPath);
  if (!registered) throw new Error(`${repo} is not registered for workers`);
  if (realpathSync.native(w.worktree) !== w.worktree || !under(w.worktree, WROOT)) throw new Error(`${w.worktree} is not a real folder under ${WROOT}`);
  ownGitDir(w.worktree);
  const incoming = `refs/onscope-incoming/${name}`;
  try {
    git(['-c', 'transfer.fsckObjects=true', '-C', repo, 'fetch', '-q', '--no-tags', `--upload-pack=${q(rec.git)} upload-pack`, join(w.worktree, '.git'), `+refs/heads/onscope/${name}:${incoming}`]);
    const tip = git(['-C', repo, 'rev-parse', '--verify', incoming]);
    if (gitTry(['-C', repo, 'merge-base', '--is-ancestor', w.base, tip]).status !== 0) throw new Error(`onscope/${name} does not build on its base ${w.base.slice(0, 12)}`);
    // --raw -z: ":<old mode> <new mode> <old sha> <new sha> <status>\0<path>\0", with a second path for a
    // rename or copy. --no-renames reports a rename as a delete plus an add; both paths are checked anyway.
    const raw = git(['-C', repo, 'diff', '--raw', '--no-renames', '--no-abbrev', '-z', w.base, tip]).split('\0');
    const changes = [];
    for (let i = 0; raw[i]?.startsWith(':'); ) {
      const [from, to, , , status] = raw[i++].slice(1).split(' ');
      for (const path of /^[RC]/.test(status) ? [raw[i++], raw[i++]] : [raw[i++]]) changes.push({ from, to, status: status[0], path });
    }
    const files = changes.map((c) => c.path);
    const list = (xs) => xs.map((c) => c.path).join(', ');
    const special = files.filter((f) => SPECIAL.test(f));
    if (special.length) throw new Error(`the owner reviews onscope/${name} by hand: it touches ${special.join(', ')}`);
    const links = changes.filter((c) => c.status !== 'D' && /^(120000|160000)$/.test(c.to));
    if (links.length) throw new Error(`the owner reviews onscope/${name} by hand: it adds a link or gitlink: ${list(links)}`);
    const modes = changes.filter((c) => c.status === 'M' && c.from !== c.to);
    if (modes.length) throw new Error(`the owner reviews onscope/${name} by hand: it changes a file mode: ${list(modes)}`);
    if (!w.owns) throw new Error(`${name} was started without --owns; the owner reviews this branch by hand`);
    const outside = files.filter((f) => !ownsMatcher(w.owns)(f));
    if (outside.length) throw new Error(`onscope/${name} changes files outside --owns (${w.owns}): ${outside.join(', ')}`);
    git(['-C', repo, 'update-ref', `refs/heads/onscope/${name}`, tip]);
    const exe = changes.filter((c) => c.status === 'A' && c.to === '100755');
    const tooling = files.filter((f) => TOOLING.test(f));
    return [
      `fetched onscope/${name} at ${tip.slice(0, 12)} into ${repo}: ${files.length} files, all within --owns, built on ${w.base.slice(0, 12)}.`,
      ...(exe.length ? [`new executable files: ${list(exe)}`] : []),
      ...(tooling.length ? [`the owner should review these tool settings before merging: ${tooling.join(', ')}`] : []),
      `Merge with: git merge --ff-only onscope/${name}`,
    ].join('\n');
  } finally {
    gitTry(['-C', repo, 'update-ref', '-d', incoming]);
  }
}

try {
  if (o['master-settings']) {
    writeJsonAtomic(settingsFile, masterSettings(rec));
    mkdirSync(WROOT, { recursive: true });
    process.stdout.write(`wrote ${settingsFile}\nstart the master in ${CWD} with: ${startLine}\nin the master, run worker.mjs with this exact command (the sandbox exclusion matches only it): ${rec.node} ${SELF} --repo ...\n`);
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
  if (o.fetch) {
    process.stdout.write(`${fetchWorker(o.fetch)}\n`);
    process.exit(0);
  }
  for (const k of ['repo', 'name', 'domain', 'thread', 'destination']) if (!o[k]?.trim()) fail(`--${k} is required`);
  // Lowercase only: on a case-insensitive volume Worker-1 and worker-1 would share a ref and a clone.
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(o.name)) fail('--name must be lowercase letters, digits and dashes, at most 40');
  if (readRegistry().workers?.some((w) => w.name === o.name)) fail(`a worker named ${o.name} is already registered`);
} catch (err) {
  fail(err.message);
}

let repo, registered, clone;
try {
  ({ repo, registered } = resolveRepo(o.repo));
  const hooked = hookedProjectFiles(repo);
  if (hooked.length) throw new Error(`${repo} has project skills, agents or commands that declare hooks (${hooked.join(', ')}). Such hooks could run outside the worker's sandbox; whether they load under --setting-sources user is unverified, so onscope assumes the worst and refuses this repo`);
  clone = join(WROOT, basename(repo), o.name);
  checkDestination(clone);
} catch (err) {
  fail(err.message);
}
if (!o['dry-run'] && !registered) fail(`${repo} is not registered for workers. The owner adds it to "repos" in ${join(D, 'broker.json')} from a normal session.`);
const branch = `onscope/${o.name}`;
const fill = { name: o.name, destination: o.destination.trim(), domain: o.domain, thread: o.thread, worktree: clone, branch, owns: o.owns || 'whatever the destination needs in this repo' };
const brief = readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8').replace(/\{\{(\w+)\}\}/g, (_, k) => fill[k]);
const token = randomBytes(16).toString('hex');
// The MCP flags come first: --mcp-config takes several values and would swallow what follows (spike).
const flags = [...MCP, '--bg', '--name', o.name, '--permission-mode', 'default', '--setting-sources', 'user', '--settings'];
const entry = { name: o.name, session: null, claim: claimHash(token), master: o.master || null, repo: basename(repo), repoPath: repo, base: null, owns: o.owns?.trim() || null, worktree: clone, thread: o.thread, started: isoLocal(Date.now()) };

if (o['dry-run']) {
  const { claim, base, ...shown } = entry;
  process.stdout.write(JSON.stringify({ dryRun: true, registered, command: ['claude', ...flags, '<worker settings>'], cwd: clone, branch, brief, entry: shown }, null, 2) + '\n');
  process.exit(0);
}

let cloned = false;
try {
  // Make the folders here, then check again: they must still be real folders, so git never follows a link.
  mkdirSync(dirname(clone), { recursive: true, mode: 0o755 });
  checkDestination(clone);
  entry.base = git(['-C', repo, 'rev-parse', '--verify', 'HEAD']);
  // --no-local: objects come through the pack protocol, never copied or hard-linked from the repo's .git.
  git(['clone', '-q', '--no-local', '--no-checkout', repo, clone]);
  cloned = true;
  git(['-C', clone, 'checkout', '-q', '-b', branch, entry.base]);
} catch (err) {
  // Only a clone this run made: a folder that appeared meanwhile belongs to another start.
  if (cloned) rmSync(clone, { recursive: true, force: true });
  fail(err.message);
}
let shortId;
try {
  // The name is reserved inside the lock: the check above runs before it, so a concurrent start may have
  // taken the name meanwhile.
  updateRegistry((ws) => {
    if (ws.some((w) => w.name === o.name)) throw new Error(`a worker named ${o.name} is already registered`);
    return [...ws, entry];
  });
  const out = claude([...flags, JSON.stringify(workerSettings(rec, clone, token)), brief], { cwd: clone });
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
  process.stdout.write(`started ${o.name} in ${clone} (branch ${branch}, session ${session})\n`);
} catch (err) {
  if (shortId) spawnSync(rec.claude, ['stop', shortId], { encoding: 'utf8', env: CLAUDE_ENV });
  let session;
  try {
    // Only this run's entry (its claim hash), never a concurrent start's entry with the same name.
    updateRegistry((ws) => ws.filter((w) => (w.name === o.name && w.claim === entry.claim ? ((session = w.session), false) : true)));
  } catch {}
  // The session is stopped, so its marker goes too.
  const marker = markerPath(session);
  if (marker) rmSync(marker, { force: true });
  // A session that started may have written to the clone, which is then worker-controlled, so it stays.
  if (!shortId) rmSync(clone, { recursive: true, force: true });
  fail(`${err.message}; stopped and rolled back (session, registry entry; ${shortId ? `clone kept at ${clone}: it is worker-controlled, so never run git or open an IDE in it; bring work in with --fetch, or delete the folder` : 'clone removed'})`);
}
