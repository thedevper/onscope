// Start one onscope worker from a master session, and take its work back:
//   node worker.mjs --repo <path> --name <n> --domain <d> --thread <thread:id> --destination <text>
//                   [--owns <files>] [--master <session id>] [--dry-run]
//   node worker.mjs --fetch <name>      take onscope/<name> from the worker's clone into the repo, after checks
//   node worker.mjs --end <name>        remove a finished worker (its session marker stays as a tombstone)
//   node worker.mjs --master-settings [--open]   write D/master-settings.json and print how to start a master;
//                                                --open also starts it (a new cmux workspace or Terminal window)
// A start: checks (master settings, recorded tools and cwd, registered repo, clone folder) -> a separate
// clone of the repo beside it, in <repo>-workers/<name>, on branch onscope/<name> -> registry entry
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
import { accessSync, constants, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash, randomBytes } from 'node:crypto';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readJson, writeJsonAtomic } from '../../../scripts/lib/io.mjs';
import { configDir, dataDir, home, pluginRoot, real } from '../../../scripts/lib/paths.mjs';
import { boundDomains } from '../../map/scripts/store.mjs';
import { masterStartLine, MCP, noBackslash } from '../../../scripts/lib/master.mjs';
import { claimHash, isoLocal, markerPath, readRegistry, updateRegistry } from './registry.mjs';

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
const HOME = real(home());
const CWD = real(process.cwd());
const settingsFile = join(D, 'master-settings.json');
// Built when printed: a config path with a backslash throws there, inside the error handling.
const startLine = () => masterStartLine(settingsFile);
// Path classifiers fold case like APFS: /iu, so long s matches s and the Kelvin sign matches k (plain /i
// does not), tested on the path and on its NFC form (APFS ignores normalization too).
const folds = (re, p) => re.test(p) || re.test(p.normalize('NFC'));
const CLAUDE_DIR = /(^|\/)\.claude(\/|$)/iu;
const HOOKABLE = /(^|\/)\.claude\/(skills|agents|commands)\//iu;
const SPECIAL = /(^|\/)(\.gitattributes|\.gitmodules|\.mcp\.json)$|(^|\/)\.claude(\/|$)/iu;
const under = (p, dir) => p === dir || p.startsWith(dir.endsWith(sep) ? dir : dir + sep);
// These paths become sandbox and permission patterns, where * ? [ ] { } would match more than the folder.
const noGlob = (paths) => {
  for (const p of paths) if (/[*?[\]{}]/.test(p)) throw new Error(`${p} has a glob character (* ? [ ] { }); it would widen a sandbox or permission rule, so rename the folder`);
};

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
// A terminal's per-window wrapper shim (cmux puts <app data>/cmux-cli-shims/<window id> first on PATH) is not
// the tool: it disappears with its window and adds the terminal's own --settings and hooks to every call.
const SHIM_DIR = /(^|\/)cmux-cli-shims(\/|$)/;
function which(name) {
  const hit = (process.env.PATH || '').split(':').filter((d) => isAbsolute(d) && !SHIM_DIR.test(d)).map((d) => join(d, name)).find((p) => {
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
// folders; the queue unreadable; no unsandboxed retry. An excluded command ("<script> [subcommand]") runs
// outside only as one exact, uncompounded call with the recorded node (spike: an env prefix, other quoting
// or a chain stays inside). A ** glob in a deny path covers nested folders (local sandbox-runtime probe:
// <dir>/**/.claude denied api/.claude and .CLAUDE, a plain file still written).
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

// The map commands that write only under D/domains (store.mjs: names pass checkName, so no / or ..; files
// are written to a temp file and renamed over, so a link at the target is replaced, not followed). park
// writes into the repo (<repo>/.onscope/parked.md, through links) and stays sandboxed; the readers
// (domains, overview, show, search, inbox) need no exclusion. init, bind and answer also write only under
// D, but their text lands in the owner's own unsandboxed sessions (domain folders, owner answers), so a
// sandboxed session never gets them past the normal prompt.
const MAP_WRITES = ['thread', 'propose', 'asked'].map((c) => `${MAP} ${c}`);
// A worker's shell reaches package download hosts only; any other host (github.com, its API, the Go proxy and
// sum database, which fetch from an origin the request names) is denied without a prompt (strictAllowlist,
// honoured from --settings). It reads nothing in HOME but READ_BACK (when present), its clone, onscope's
// data except the queue, the plugin, the install folders of the recorded tools and the signing files it
// needs. Caches come back per tool, and no git config file in HOME does: its git reads no global config and
// gets no credential helper and no prompt, and npm reads no user config (NO_CREDS); the clone's own config
// carries the owner's name, email and signing settings. Spike S12: npm and git work, a file outside the set
// is denied, and the keychain returned nothing.
const DOMAINS = ['registry.npmjs.org', 'registry.yarnpkg.com', 'pypi.org', 'files.pythonhosted.org', 'codeload.github.com', 'objects.githubusercontent.com'];
const READ_BACK = ['.config/git/ignore', '.config/git/attributes', '.npm/_cacache', '.cache/uv', '.cache/pip', '.cache/node-gyp', 'Library/Caches/pip', 'Library/Caches/go-build', 'Library/Caches/Yarn', 'Library/Caches/pnpm', 'Library/Caches/node-gyp', 'go/pkg/mod', '.cargo/registry', '.nvm', '.volta', '.bun', '.local/bin', '.local/share/mise', '.asdf', '.pyenv', '.rustup', '.cargo/bin'];
// Owner decision (finding 2): the registries stay reachable, so a publish or registry-login command asks
// the owner. A warning, not a wall: a script or another spelling runs without the ask.
const PUBLISH = ['npm publish', 'yarn publish', 'yarn npm publish', 'pnpm publish', 'bun publish', 'npm adduser', 'npm login', 'npm token', 'twine upload', 'poetry publish', 'uv publish', 'cargo publish', 'gem push'];
const NO_CREDS = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'credential.helper', GIT_CONFIG_VALUE_0: '', GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '/usr/bin/false', GIT_CONFIG_GLOBAL: '/dev/null', NPM_CONFIG_USERCONFIG: '/dev/null' };

// Owner decision: worker clones sit beside their repo, in <parent>/<repo>-workers/<name>. That folder may
// not be in HOME or above it, inside onscope's data, the plugin or the config folder, or inside another
// registered repo, and no registered repo may be inside it. Compared with case and Unicode folded (APFS).
const fold = (p) => p.normalize('NFC').toUpperCase().toLowerCase();
const underFold = (p, dir) => under(fold(p), fold(dir));
const workersDir = (repo) => join(dirname(repo), `${basename(repo)}-workers`);
const registeredRepos = () => (readJson(join(D, 'broker.json'))?.repos ?? []).flatMap((r) => {
  try {
    return [realpathSync.native(r)];
  } catch {
    return [];
  }
});
function checkWorkersDir(repo) {
  const dir = workersDir(repo);
  noGlob([dir]);
  if (underFold(HOME, dirname(repo))) throw new Error(`${repo} sits in your home folder or a folder above it, so its workers folder ${dir} would too; keep the repo inside a project folder`);
  if ([D, ROOT, CFG].some((p) => underFold(dir, p))) throw new Error(`${dir} would be inside onscope's data, the plugin or the Claude config folder`);
  for (const other of registeredRepos()) {
    if (other !== repo && underFold(dir, other)) throw new Error(`${dir} would be inside the registered repo ${other}`);
    if (underFold(other, dir)) throw new Error(`the registered repo ${other} is inside ${dir}`);
  }
  return dir;
}

// The master session's settings, passed with --settings so only that session gets them. Owner decision
// (2026-11-02): the master runs without a sandbox, like the owner's own sessions. The sandboxed master could
// not run git, map init/bind, gh or a delete to the Trash, so it could not do its own work. What that
// gives up: the master's shell can now write onscope's data (the approval queue included), so a decision is
// guarded only by the nonce layer. Workers keep their sandbox. The env records the git, claude and node this
// script runs and the cwd the master must run in.
function masterSettings(rec) {
  return {
    env: { ONSCOPE_MASTER: D, ONSCOPE_GIT: rec.git, ONSCOPE_CLAUDE: rec.claude, ONSCOPE_NODE: rec.node, ONSCOPE_CWD: rec.cwd },
    // Off by name, not by leaving the key out: cmux merges --settings onto its earlier copy of this file, so
    // a sandbox block from an older onscope stayed on (2026-11-02).
    sandbox: { enabled: false },
    // The master pane docks beside the transcript only in the fullscreen renderer (owner's design: right side, ~40%).
    tui: 'fullscreen',
    // Owner decision (2026-11-02): the master runs in bypassPermissions, like the owner's own sessions;
    // auto mode asked too often. Workers keep their own settings and the owner's approvals.
    permissions: { defaultMode: 'bypassPermissions', allow: [SELF, ...MAP_WRITES].map((s) => `Bash(${rec.node} ${s} *)`) },
  };
}
// A worker gets the same block, writes only its own clone (minus any .claude in it, nested ones too), and
// runs without a prompt only the map writes pinned to it (pin: its thread, propose and asked in its
// domain); every other permission request goes to the owner. Its network is DOMAINS only. ~/.gnupg, ~/.ssh
// and the gpg home are never writable, by real path; with signing (signingSetup) the sandbox may also reach
// the signing agent's socket, and read back only the socket or public key inside a read-denied folder.
function workerSettings(rec, clone, token, sign, pin) {
  const keys = [...new Set([join(HOME, '.gnupg'), join(HOME, '.ssh'), ...(sign?.deny ?? [])].map(realOr))];
  const { sandbox, deny } = block(rec, [clone], MAP_WRITES, [join(clone, '.claude'), join(clone, '**', '.claude'), ...keys]);
  const fs = sandbox.filesystem;
  fs.denyRead.push(HOME, ...(sign?.denyRead ?? []));
  // A tool's install folder: <prefix>/bin/<tool> gives <prefix>, unless that is HOME, a folder right in it or
  // a shared root; a binary in any other folder (claude's versions/<v>) gives only that folder.
  const shared = ['.local/share', '.local', 'Library', '.config', '.cache'].map((f) => join(HOME, f));
  const prefix = (t) => {
    const r = realOr(t);
    const up = dirname(dirname(r));
    return basename(dirname(r)) === 'bin' && relative(HOME, up).split(sep).length >= 2 && !shared.includes(up) ? up : dirname(r);
  };
  const back = [clone, ROOT, ...readdirSync(D).filter((c) => c !== 'queue').map((c) => join(D, c)), ...READ_BACK.map((f) => join(HOME, f)).filter((f) => existsSync(f)).flatMap((f) => [f, realOr(f)]), ...[rec.node, rec.git, rec.claude].map(prefix), ...(sign?.read ?? []).map(realOr)];
  fs.allowRead = [...new Set(back)].filter((p) => under(p, HOME) && p !== HOME);
  sandbox.network = { allowedDomains: DOMAINS, strictAllowlist: true, ...(sign ? { allowUnixSockets: sign.sockets ?? [sign.socket] } : {}) };
  const allow = pin.map((c) => `Bash(${rec.node} ${MAP} ${c} *)`);
  const ask = PUBLISH.flatMap((c) => [`Bash(${c})`, `Bash(${c} *)`]);
  return { env: { ONSCOPE_CLAIM: token, ...NO_CREDS, ...sign?.env }, sandbox, permissions: { ...(allow.length ? { allow } : {}), ask, deny } };
}

// --open: start the master for the owner (the owner speaks, Claude runs) in a new terminal in CWD, with the
// start line: a new cmux workspace inside cmux, else a new Terminal window on macOS. Returns what it did, or
// '' when it could not, and the caller prints the start line instead.
function openMaster(line) {
  const ok = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 15000 }).status === 0;
  let cmux = '';
  try {
    if (process.env.CMUX_SOCKET_PATH) cmux = which('cmux');
  } catch {}
  if (cmux && ok(cmux, ['new-workspace', '--name', 'onscope master', '--cwd', CWD, '--command', line, '--focus', 'true'])) return `opened the master in a new cmux workspace, "onscope master" (${CWD})`;
  const script = ['on run argv', 'tell application "Terminal" to do script ("cd " & quoted form of (item 1 of argv) & " && " & (item 2 of argv))', 'tell application "Terminal" to activate', 'end run'];
  if (process.platform === 'darwin' && ok('/usr/bin/osascript', [...script.flatMap((l) => ['-e', l]), CWD, line])) return `opened the master in a new Terminal window (${CWD})`;
  return '';
}

const { values: o } = parseArgs({
  options: Object.fromEntries(
    ['repo', 'name', 'domain', 'thread', 'destination', 'owns', 'master', 'end', 'fetch'].map((k) => [k, { type: 'string' }])
      .concat([['dry-run', { type: 'boolean' }], ['master-settings', { type: 'boolean' }], ['open', { type: 'boolean' }]]),
  ),
});
const redo = () => `Run node ${SELF} --master-settings from the master's project folder, then start the master with: ${startLine()}`;
const master = !o['master-settings'] && !o.end && !o['dry-run'];

// git, claude and node: the recorded ones; a dry run or --end outside a master falls back to PATH.
let rec;
try {
  if (o['master-settings']) {
    if (process.env.ONSCOPE_MASTER) throw new Error('this is already a master session; run --master-settings from a normal session');
    noBackslash([CFG, D, settingsFile]);
    if (under(HOME, CWD)) throw new Error('the master must run in a project folder, not your home folder or a folder that holds it');
    rec = { git: checkTool('git', which('git')), claude: checkTool('claude', which('claude')), node: checkTool('node', process.execPath), cwd: CWD };
    noGlob([CWD, HOME, D, ROOT, CFG, rec.node]);
  } else {
    const file = readJson(settingsFile);
    const env = file?.env ?? {};
    rec = { git: env.ONSCOPE_GIT, claude: env.ONSCOPE_CLAUDE, node: env.ONSCOPE_NODE, cwd: env.ONSCOPE_CWD };
    if (master) {
      // ONSCOPE_MASTER and the tool values in the env only show this session loaded the settings; the file
      // must be the exact one onscope generates, and the binaries must still pass the checks.
      if (process.env.ONSCOPE_MASTER !== D) throw new Error(`this is not an onscope master session (the master-settings sandbox is off). ${redo()}`);
      const complete = Object.values(rec).every((v) => typeof v === 'string' && isAbsolute(v));
      if (!complete || JSON.stringify(file ?? null) !== JSON.stringify(masterSettings(rec))) throw new Error(`${settingsFile} is missing or differs from what onscope generates. ${redo()}`);
      for (const k of ['GIT', 'CLAUDE', 'NODE']) if (process.env[`ONSCOPE_${k}`] !== env[`ONSCOPE_${k}`]) throw new Error(`ONSCOPE_${k} in this session differs from ${settingsFile}. ${redo()}`);
      if (CWD !== rec.cwd) throw new Error(`the master runs in ${CWD}, not the folder recorded in ${settingsFile} (${rec.cwd}). ${redo()}`);
      noGlob([CWD, HOME, D, ROOT, CFG, rec.node]);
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

// Signing: a worker signs its commits the way the user does. The user's own git config is read the way the
// worker's git will read it (system, ~/.config/git/config and ~/.gitconfig, last value wins; --global would
// skip the XDG file once ~/.gitconfig exists), in the repo (includeIf and its local config count), with only
// PATH, HOME and LANG. With
// commit.gpgsign on, the clone gets the resolved settings, and the worker sandbox gets only the agent
// socket (openpgp: gpgconf's agent-socket; ssh: SSH_AUTH_SOCK) plus that env. ~/.gnupg, ~/.ssh and the gpg
// home stay write-denied either way. Signing that cannot work stops the start; it never falls back to
// unsigned commits.
// With trusted (the programs and the files they read), only a value from the system or global scope, set in
// a file outside the repo and the master's folder, counts.
function userConfig(repo, key, type, trusted) {
  const args = ['-C', repo, 'config', '--show-scope', '--show-origin', '-z', ...(type ? [`--type=${type}`] : []), '--get-all', key];
  const res = spawnSync(rec.git, [...SAFE_GIT, ...args], { encoding: 'utf8', env: { PATH, HOME, ...pick(['LANG']) } });
  if (res.status === 1 && !res.stderr) return null;
  if (res.status !== 0) throw new Error(`could not read ${key} from your git config: ${(res.stderr || res.error?.message || '').trim()}`);
  const parts = res.stdout.split('\0');
  const rows = Array.from({ length: Math.floor(parts.length / 3) }, (_, i) => parts.slice(i * 3, i * 3 + 3));
  const outside = (origin) => /^file:\//.test(origin) && ![repo, rec.cwd].some((d) => under(realOr(resolve(origin.slice(5))), d));
  return rows.filter(([scope, origin]) => !trusted || (['system', 'global'].includes(scope) && outside(origin))).at(-1)?.[2] ?? null;
}
const isSocket = (p) => isAbsolute(p || '') && Boolean(lstatSync(p, { throwIfNoEntry: false })?.isSocket());
function signingSetup(repo) {
  const cfg = (k, t) => userConfig(repo, k, t);
  const prog = (k) => userConfig(repo, k, null, true);
  // A repo-local false never switches the --fetch check off: a true in the system or global scope counts.
  const local = cfg('commit.gpgsign', 'bool') !== 'true';
  if (local && userConfig(repo, 'commit.gpgsign', 'bool', true) !== 'true') return null;
  const no = (why) => {
    throw new Error(`your git config signs commits (commit.gpgsign${local ? ' in the system or global config; a repo-local commit.gpgsign=false does not turn signing off for workers, so --fetch can still check signatures' : ''}), but ${why}. A worker never commits unsigned instead: fix signing, or turn commit.gpgsign off, then start again`);
  };
  const format = cfg('gpg.format') ?? 'openpgp';
  const noKey = (k) => no(`--fetch could not match signatures to your user.signingkey ${k || '(unset)'}: set it to a fingerprint or a long key id (16 hex or more), or for ssh a key:: literal or a .pub file`);
  const key = cfg('user.signingkey');
  const binary = (name, configured) => {
    try {
      return checkTool(name, configured ? (isAbsolute(configured) ? configured : which(configured)) : which(name));
    } catch (err) {
      return no(`the signing program cannot run: ${err.message}`);
    }
  };
  if (format === 'openpgp') {
    const program = binary('gpg', prog('gpg.openpgp.program') ?? prog('gpg.program'));
    const sibling = join(dirname(program), 'gpgconf');
    const conf = binary('gpgconf', lstatSync(sibling, { throwIfNoEntry: false }) ? sibling : null);
    const out = spawnSync(conf, ['--list-dirs'], { encoding: 'utf8', env: { PATH, HOME, ...pick(['LANG', 'GNUPGHOME']) } });
    if (out.status !== 0) no(`gpgconf --list-dirs failed: ${(out.stderr || out.error?.message || '').trim()}`);
    const dir = (k) => new RegExp(`^${k}:(.*)$`, 'm').exec(out.stdout)?.[1].replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
    const [home, socket] = [dir('homedir'), dir('agent-socket')];
    if (!isAbsolute(home || '')) no('gpgconf names no gpg home');
    // keyboxd (use-keyboxd, the GnuPG 2.4 default): the public keys live in the keyboxd daemon, which the gpg
    // client reaches through its socket. The daemon runs outside the sandbox; the sandbox gets only its socket.
    const kbx = /^\s*use-keyboxd\b/m.test(existsSync(join(home, 'common.conf')) ? readFileSync(join(home, 'common.conf'), 'utf8') : '') ? dir('keyboxd-socket') ?? '' : null;
    if (kbx !== null && !isSocket(kbx)) no(`your gpg home ${home} keeps its keys in keyboxd (use-keyboxd in common.conf), and the keyboxd socket ${kbx || '(none)'} is not there; start it (gpgconf --launch keyboxd)`);
    if (!isSocket(socket)) no(`the gpg agent socket ${socket || '(none)'} is not there; start gpg-agent (gpgconf --launch gpg-agent)`);
    // The gpg client in the sandbox reads back only the keyrings, trust files and config of its home.
    const keep = ['pubring.kbx', 'pubring.gpg', 'trustdb.gpg', 'gpg.conf', 'gpg-agent.conf', 'tofu.db', 'common.conf'].filter((c) => existsSync(join(realOr(home), c)));
    const sockets = kbx ? [socket, kbx] : [socket];
    const want = ownerKey({ format, key }) ?? noKey(key);
    // --fetch takes only signatures at ultimate trust, so the owner's key must be there now.
    const keys = spawnSync(program, ['--batch', '--with-colons', '--list-keys', want], { encoding: 'utf8', env: { PATH, HOME, GNUPGHOME: home, ...pick(['LANG']) } });
    if (keys.status !== 0 || /^pub:([^:]*)/m.exec(keys.stdout)?.[1] !== 'u') no(`your key ${want} is not at ultimate trust in ${home} (gpg --edit-key ${want} trust), so --fetch would refuse every commit`);
    return { format, key, want, config: { 'gpg.program': program, 'gpg.openpgp.program': program }, env: { GNUPGHOME: home }, socket, sockets, deny: [home], denyRead: [join(realOr(home), 'private-keys-v1.d')], read: [...keep.map((c) => join(realOr(home), c)), ...sockets] };
  }
  if (format === 'ssh') {
    const program = binary('ssh-keygen', prog('gpg.ssh.program'));
    const socket = process.env.SSH_AUTH_SOCK;
    if (!isSocket(socket)) no('SSH_AUTH_SOCK names no ssh agent socket, and ssh signing in the sandbox needs the agent');
    // The socket and the signing key file stay readable, the file only when it resolves to a .pub holding an
    // ssh public key; --fetch verifies with the owner's allowed signers and revocation files.
    const pub = realOr(key?.replace(/^~(?=\/)/, HOME) ?? '');
    let isPub = false;
    try {
      isPub = isAbsolute(pub) && pub.endsWith('.pub') && /^(ssh-|ecdsa-sha2-|sk-)/.test(readFileSync(pub, 'utf8'));
    } catch {}
    const verify = Object.fromEntries(['allowedSignersFile', 'revocationFile'].map((k) => [`gpg.ssh.${k}`, prog(`gpg.ssh.${k}`)]).filter(([, v]) => v));
    const want = ownerKey({ format, key }) ?? noKey(key);
    if (!verify['gpg.ssh.allowedSignersFile']) no('your git config sets no gpg.ssh.allowedSignersFile (system or global), so --fetch could not verify ssh signatures; set it');
    return { format, key, want, config: { 'gpg.ssh.program': program }, verify, env: { SSH_AUTH_SOCK: socket }, socket, deny: [], read: [socket, ...(isPub ? [pub] : [])] };
  }
  return no(`gpg.format ${format} is not supported for workers (openpgp and ssh are)`);
}

// The owner's signing key as --fetch compares it: openpgp, a long key id (16 hex) or fingerprint in upper-case
// hex (a signature's %GF, %GK or %GP must end with it); ssh, the SHA256 fingerprint of the key:: literal or
// .pub file.
function ownerKey(sign) {
  const k = (sign.key ?? '').replace(/\s|!$/g, '');
  if (sign.format === 'openpgp') return /^(0x)?[0-9a-f]{16,40}$/i.test(k) ? k.replace(/^0x/i, '').toUpperCase() : null;
  let pub = sign.key?.startsWith('key::') ? sign.key.slice(5) : '';
  try {
    pub ||= readFileSync(sign.key.replace(/^~(?=\/)/, HOME), 'utf8');
  } catch {}
  const blob = pub.trim().split(/\s+/)[1];
  return blob ? `SHA256:${createHash('sha256').update(Buffer.from(blob, 'base64')).digest('base64').replace(/=+$/, '')}` : null;
}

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
  return { repo, registered: registeredRepos().includes(repo) };
}

// Project skills, agents and commands may load in a worker even under --setting-sources user, and a hooks:
// key in their frontmatter would run outside the sandbox. Spike F/G is not run yet, so this is the assumed
// worst case, checked on the exact commit the worker will get: a repo whose tree at that commit has such a
// file, a link or gitlink in any .claude folder, or frontmatter this check cannot be sure about, is refused.
// Without a YAML parser the frontmatter is checked against an allowlist that follows YAML's structure:
// the first non-blank line is an unindented key, every unindented line is a key of that kind's set (plain
// [A-Za-z0-9_-], so no quoted, escaped, ? or : key), a space-indented line belongs to the key above it, and
// a comment is a whole # line. Every YAML line break (lone CR and NEL too) splits lines. hooks, mcpServers
// and permissionMode are in no set. A tool grant (allowed-tools, tools) may not name worker.mjs or map.mjs,
// nor hold a Bash rule that could match the excluded node commands (*, an empty prefix, a node binary) nor,
// for allowed-tools, bare Bash; escapes, tags and aliases are refused there because they hide the value.
const FM_KEYS = {
  skills: ['name', 'description', 'allowed-tools', 'argument-hint', 'model', 'effort', 'disable-model-invocation', 'user-invocable', 'context', 'agent', 'paths', 'when_to_use', 'license', 'version', 'metadata'],
  commands: ['description', 'argument-hint', 'allowed-tools', 'model', 'disable-model-invocation'],
  agents: ['name', 'description', 'tools', 'disallowedTools', 'model', 'color', 'skills', 'memory', 'maxTurns', 'background', 'isolation', 'effort', 'initialPrompt'],
};
const KIND = { skills: /(^|\/)\.claude\/skills\//iu, commands: /(^|\/)\.claude\/commands\//iu, agents: /(^|\/)\.claude\/agents\//iu };
const kindOf = (path) => Object.keys(KIND).find((k) => folds(KIND[k], path));
// The recorded node as a rule's first word may spell it: its path, its name (node22), its real path, or
// any absolute path that resolves to it.
const nodeNames = () => new Set([rec.node, basename(rec.node), realpathSync.native(rec.node), basename(realpathSync.native(rec.node))]);
const realOr = (p) => {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
};
const isNode = (w) => nodeNames().has(w) || (isAbsolute(w) && nodeNames().has(realOr(w)));
function grantProblem(key, value) {
  if (/worker\.mjs|map\.mjs/iu.test(value)) return 'names worker.mjs or map.mjs';
  if (/[\\!]|(^|[\s[{,])[*&][A-Za-z0-9_-]/.test(value)) return 'uses an escape, a tag or an alias';
  for (const m of value.matchAll(/\bBash\s*\(\s*([^\s:)]*)/giu)) if (!m[1] || m[1].includes('*') || /(^|\/)node$/iu.test(m[1]) || isNode(m[1])) return `grants ${m[0]})`;
  if (key === 'allowed-tools' && /\bBash\b(?!\s*\()/iu.test(value)) return 'grants every Bash command';
  return null;
}
function frontmatterProblem(text, kind) {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/.exec(text);
  if (!fm) return /^\s*---/.test(text) ? 'frontmatter without a closing ---' : null;
  const keys = new Set(FM_KEYS[kind]);
  let open = null;
  for (const [i, line] of fm[1].split(/\r\n|[\r\n\u0085\u2028\u2029]/).entries()) {
    const at = `line ${i + 2} of the file`;
    if (line === '' || /^#/.test(line)) continue;
    const key = /^([A-Za-z0-9_-]+):( .*)?$/.exec(line);
    let value;
    if (key) {
      if (!keys.has(key[1])) return `${at} sets ${JSON.stringify(key[1].slice(0, 40))}, which is not an allowed ${kind} key`;
      [open, value] = [key[1], key[2] ?? ''];
    } else if (open && /^ +\S/.test(line)) value = line;
    else return `${at} is not an allowed key or a line indented under one: ${JSON.stringify(line.slice(0, 40))}`;
    const why = (open === 'allowed-tools' || open === 'tools') && grantProblem(open, value);
    if (why) return `${at}: ${open} ${why}`;
  }
  return null;
}
function unsafeProjectFiles(repo, base) {
  const entries = git(['-C', repo, 'ls-tree', '-r', '-z', '--full-tree', base]).split('\0');
  if (entries.pop() !== '' && entries.length) throw new Error(`could not read the tree of ${base.slice(0, 12)}; refused`);
  const found = [];
  for (const e of entries) {
    const m = /^(\d{6}) (blob|tree|commit) ([0-9a-f]{40,64})\t([\s\S]+)$/.exec(e);
    if (!m) throw new Error(`could not read the tree of ${base.slice(0, 12)}; refused`);
    const [, mode, type, sha, path] = m;
    if (folds(CLAUDE_DIR, path) && /^(120000|160000)$/.test(mode)) found.push(`${path} (a link)`);
    else if (folds(HOOKABLE, path) && type === 'blob') {
      const text = git(['-C', repo, 'cat-file', 'blob', sha]).replace(/^\uFEFF/, '');
      const why = frontmatterProblem(text, kindOf(path));
      if (why) found.push(`${path} (${why})`);
    }
  }
  return found;
}

// The clone goes to <parent>/<repo>-workers/<name>. The parent and the workers folder must be real folders
// (not links) whose real path is exactly that (the workers folder may be absent), and the clone must not exist.
function checkDestination(clone) {
  noGlob([clone]);
  if ([D, ROOT, CFG].some((p) => under(clone, p))) throw new Error(`${clone} would be inside onscope's data, the plugin or the Claude config folder`);
  for (const dir of [dirname(dirname(clone)), dirname(clone)]) {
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
// Files that change how other tools behave: listed for the owner, not refused.
const TOOLING = /(^|\/)(\.vscode|\.husky|\.github\/workflows)\/|(^|\/)(\.npmrc|\.envrc|\.lfsconfig|claude\.md|claude\.local\.md)$/iu;
// Registry config files: listed when the branch adds or changes one that holds a credential-shaped key.
const REGISTRY_RC = /(^|\/)(\.npmrc|\.yarnrc|\.yarnrc\.yml|\.pypirc|pip\.conf|bunfig\.toml)$/iu;
const CREDENTIAL = /_authToken|npmAuthToken|_auth\b|AuthIdent|password|token|\/\/[^/\s]+:[^@\s]+@/i;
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
  if (realpathSync.native(w.worktree) !== w.worktree || w.worktree !== join(workersDir(repo), name)) throw new Error(`${w.worktree} is not the real folder ${join(workersDir(repo), name)}`);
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
    let i = 0;
    for (; raw[i]?.startsWith(':'); ) {
      const meta = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([A-Z])\d*$/.exec(raw[i++]);
      if (!meta) break;
      const [, from, to, status] = meta;
      const paths = /^[RC]$/.test(status) ? [raw[i++], raw[i++]] : [raw[i++]];
      if (paths.some((x) => !x)) break;
      for (const path of paths) changes.push({ from, to, status, path });
    }
    // Everything must be read: a record this loop did not take means the output is not what it expects.
    if (i !== raw.length - 1 || raw[i] !== '') throw new Error(`could not read the diff of onscope/${name} completely; refused`);
    const files = changes.map((c) => c.path);
    const list = (xs) => xs.map((c) => c.path).join(', ');
    const special = files.filter((f) => folds(SPECIAL, f));
    if (special.length) throw new Error(`the owner reviews onscope/${name} by hand: it touches ${special.join(', ')}`);
    const links = changes.filter((c) => c.status !== 'D' && /^(120000|160000)$/.test(c.to));
    if (links.length) throw new Error(`the owner reviews onscope/${name} by hand: it adds a link or gitlink: ${list(links)}`);
    const modes = changes.filter((c) => c.status === 'M' && c.from !== c.to);
    if (modes.length) throw new Error(`the owner reviews onscope/${name} by hand: it changes a file mode: ${list(modes)}`);
    if (!w.owns) throw new Error(`${name} was started without --owns; the owner reviews this branch by hand`);
    const outside = files.filter((f) => !ownsMatcher(w.owns)(f));
    if (outside.length) throw new Error(`onscope/${name} changes files outside --owns (${w.owns}): ${outside.join(', ')}`);
    // When the owner signs, every new commit must carry a good signature (%G? G) by the owner's key (%GF, %GK
    // or %GP, so a subkey passes), ultimately trusted for openpgp (%GT: gpg.minTrustLevel does not change %G?).
    // No x509 verifier ever runs.
    const sign = signingSetup(repo);
    if (sign) {
      const { want } = sign;
      const cfg = Object.entries({ ...sign.config, ...sign.verify, 'gpg.x509.program': '/usr/bin/false', 'gpg.minTrustLevel': 'ultimate' }).flatMap(([k, v]) => ['-c', `${k}=${v}`]);
      const log = spawnSync(rec.git, [...SAFE_GIT, ...cfg, '-C', repo, 'log', '--format=%h%x1f%G?%x1f%GT%x1f%GF%x1f%GK%x1f%GP', `${w.base}..${tip}`], { encoding: 'utf8', env: { ...GIT_ENV, ...sign.env } });
      if (log.status !== 0) throw new Error(`could not check the signatures of onscope/${name}: ${log.stderr.trim()}`);
      const mine = (x) => (sign.format === 'ssh' ? x === want : x.toUpperCase().endsWith(want));
      const bad = log.stdout.split('\n').filter(Boolean).map((l) => l.split('\x1f')).filter(([, g, t, ...ks]) => g !== 'G' || (sign.format === 'openpgp' && t !== 'ultimate') || !ks.some((x) => x && mine(x)));
      if (bad.length) throw new Error(`the owner reviews onscope/${name} by hand: commits not signed by your key ${sign.key}: ${bad.map(([h, g, t]) => `${h} ${g} ${t || '-'}`).join(', ')}`);
    }
    // Read before the branch is taken, so a failed read never leaves it taken without the warning.
    const creds = changes.filter((c) => c.status !== 'D' && folds(REGISTRY_RC, c.path) && CREDENTIAL.test(git(['-C', repo, 'cat-file', 'blob', `${tip}:${c.path}`])));
    git(['-C', repo, 'update-ref', `refs/heads/onscope/${name}`, tip]);
    const exe = changes.filter((c) => c.status === 'A' && c.to === '100755');
    const tooling = files.filter((f) => folds(TOOLING, f));
    return [
      `fetched onscope/${name} at ${tip.slice(0, 12)} into ${repo}: ${files.length} files, all within --owns, built on ${w.base.slice(0, 12)}.`,
      ...(exe.length ? [`new executable files: ${list(exe)}`] : []),
      ...(tooling.length ? [`the owner should review these tool settings before merging: ${tooling.join(', ')}`] : []),
      ...(creds.length ? [`the owner should check these files for registry credentials before merging: ${list(creds)}`] : []),
      `Merge with: git merge --ff-only onscope/${name}`,
    ].join('\n');
  } finally {
    gitTry(['-C', repo, 'update-ref', '-d', incoming]);
  }
}

try {
  if (o['master-settings']) {
    writeJsonAtomic(settingsFile, masterSettings(rec));
    for (const dir of registeredRepos().map(checkWorkersDir)) if (!lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir, { mode: 0o755 });
    const opened = o.open ? openMaster(startLine()) : '';
    process.stdout.write(`wrote ${settingsFile}\n${opened || `start the master in ${CWD} with: ${startLine()}`}\nin the master, run worker.mjs with this exact command (the sandbox exclusion matches only it): ${rec.node} ${SELF} --repo ...\n`);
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

let repo, registered, clone, base, sign;
try {
  ({ repo, registered } = resolveRepo(o.repo));
  // One base, read once: the hooks check and the clone use this exact commit.
  base = git(['-C', repo, 'rev-parse', '--verify', 'HEAD^{commit}']);
  const unsafe = unsafeProjectFiles(repo, base);
  if (unsafe.length) throw new Error(`${repo} has project skills, agents or commands that declare hooks or tool grants onscope refuses, or that this check cannot be sure about (${unsafe.join(', ')}). Such hooks could run outside the worker's sandbox; whether they load under --setting-sources user is unverified, so onscope assumes the worst and refuses this repo`);
  clone = join(checkWorkersDir(repo), o.name);
  checkDestination(clone);
  sign = signingSetup(repo);
  if (sign) noGlob([...(sign.sockets ?? [sign.socket]), ...sign.deny]);
} catch (err) {
  fail(err.message);
}
if (!o['dry-run'] && !registered) fail(`${repo} is not registered for workers. The owner adds it to "repos" in ${join(D, 'broker.json')} from a normal session.`);
const branch = `onscope/${o.name}`;
const fill = { name: o.name, destination: o.destination.trim(), domain: o.domain, thread: o.thread, worktree: clone, branch, owns: o.owns || 'whatever the destination needs in this repo' };
const brief = readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8').replace(/\{\{(\w+)\}\}/g, (_, k) => fill[k]);
const token = randomBytes(16).toString('hex');
// The map writes this worker runs without a prompt: its own thread, and propose and asked, in --domain, only
// when that is the one domain the repo binds to; otherwise none, and each write asks the owner.
const thread = /^thread:([a-z0-9][a-z0-9._-]{0,63})$/i.exec(o.thread)?.[1];
const pin = boundDomains(repo).join('\n') === o.domain ? [...(thread ? [`thread ${o.domain} ${thread}`] : []), `propose ${o.domain}`, `asked ${o.domain}`] : [];
// The MCP flags come first (scripts/lib/master.mjs MCP).
const flags = [...MCP, '--bg', '--name', o.name, '--permission-mode', 'default', '--setting-sources', 'user', '--settings'];
const entry = { name: o.name, session: null, claim: claimHash(token), master: o.master || null, repo: basename(repo), repoPath: repo, base, owns: o.owns?.trim() || null, worktree: clone, thread: o.thread, started: isoLocal(Date.now()) };

if (o['dry-run']) {
  const { claim, base: _, ...shown } = entry;
  process.stdout.write(JSON.stringify({ dryRun: true, registered, command: ['claude', ...flags, '<worker settings>'], cwd: clone, branch, brief, entry: shown }, null, 2) + '\n');
  process.exit(0);
}

// Only this run's entry (its claim hash), never a concurrent start's entry with the same name.
// A failed removal is returned as `error`, for the caller's message: the entry stays registered.
const dropEntry = () => {
  let session;
  try {
    updateRegistry((ws) => ws.filter((w) => (w.name === o.name && w.claim === entry.claim ? ((session = w.session), false) : true)));
    return { session };
  } catch (err) {
    return { session, error: `the registry entry was not removed (${err.message}); fix the registry, then run --end ${o.name}` };
  }
};
let cloned = false;
let reserved = false;
try {
  // The name is reserved inside the lock, before anything is made: the check above runs before it, so a
  // concurrent start may have taken the name meanwhile.
  updateRegistry((ws) => {
    if (ws.some((w) => w.name === o.name)) throw new Error(`a worker named ${o.name} is already registered`);
    return [...ws, entry];
  });
  reserved = true;
  // Make the folders here, then check again: they must still be real folders, so git never follows a link.
  mkdirSync(dirname(clone), { recursive: true, mode: 0o755 });
  checkDestination(clone);
  // --no-local: objects come through the pack protocol, never copied or hard-linked from the repo's .git.
  git(['clone', '-q', '--no-local', '--no-checkout', repo, clone]);
  cloned = true;
  git(['-C', clone, 'checkout', '-q', '-b', branch, base]);
  // The worker's git reads no global config, so the clone gets what its commits need from it: name, email,
  // line endings, and the LFS filters (programs: system or global only) when the repo uses LFS.
  const lfs = gitTry(['-C', repo, 'grep', '-q', '-e', 'filter=lfs', base, '--', ':(glob)**/.gitattributes']).status === 0;
  for (const k of ['user.name', 'user.email', 'core.autocrlf', ...(lfs ? ['filter.lfs.clean', 'filter.lfs.smudge', 'filter.lfs.process', 'filter.lfs.required'] : [])]) {
    const v = userConfig(repo, k, null, k.startsWith('filter.'));
    if (v) git(['-C', clone, 'config', '--local', k, v]);
  }
  if (sign) {
    const config = { 'commit.gpgsign': 'true', 'gpg.format': sign.format, ...(sign.key ? { 'user.signingkey': sign.key } : {}), ...sign.config };
    for (const [k, v] of Object.entries(config)) git(['-C', clone, 'config', '--local', k, v]);
  }
} catch (err) {
  // Only a clone this run made: a folder that appeared meanwhile belongs to another start.
  if (cloned) rmSync(clone, { recursive: true, force: true });
  const dropped = reserved ? dropEntry() : {};
  fail(dropped.error ? `${err.message}; ${dropped.error}` : err.message);
}
let shortId;
const runStart = Date.now();
try {
  const out = claude([...flags, JSON.stringify(workerSettings(rec, clone, token, sign, pin)), brief], { cwd: clone });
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
  const { session, error } = dropEntry();
  // The session is stopped, so its marker goes too. When the registry could not say which session it
  // was, the marker is the one this run's claim wrote: its name starts with the short id claude --bg
  // printed (no short id, no search), it names this worker and is newer than the start. A tombstone
  // (`ended`, written by --end) is never removed: it keeps an ended session fail-closed.
  // Why a marker must stay ('' when it is this run's to remove).
  const keep = (p) => {
    try {
      const m = readJson(p);
      return m?.worker !== o.name ? 'it does not name this worker' : m.ended ? 'it is a tombstone of an ended worker' : '';
    } catch (err) {
      return `unreadable: ${err.message}`;
    }
  };
  let marker = markerPath(session);
  if (!marker && shortId) {
    const dir = join(D, 'sessions');
    for (const n of existsSync(dir) ? readdirSync(dir) : []) {
      const p = n.startsWith(shortId) ? markerPath(n) : null;
      try {
        if (p && statSync(p).mtimeMs >= runStart - 2000 && !keep(p)) marker = p;
      } catch {}
    }
  }
  let markerKept = '';
  try {
    const why = marker && existsSync(marker) ? keep(marker) : '';
    if (why) markerKept = `; session marker kept: ${marker} (${why})`;
    else if (marker) rmSync(marker, { force: true });
  } catch (err) {
    markerKept = `; session marker kept: ${marker} (${err.code ?? err.message})`;
  }
  // A session that started may have written to the clone, which is then worker-controlled, so it stays.
  if (!shortId) rmSync(clone, { recursive: true, force: true });
  fail(`${err.message}; stopped and rolled back (session, ${error ? '' : 'registry entry; '}${shortId ? `clone kept at ${clone}: it is worker-controlled, so never run git or open an IDE in it; bring work in with --fetch, or delete the folder` : 'clone removed'})${error ? `; ${error}` : ''}${markerKept}`);
}
