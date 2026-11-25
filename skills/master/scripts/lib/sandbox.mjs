// The sandbox block of a worker's settings, used only when the owner turns the sandbox switch on (owner 2026-11-15:
// opt-in; it was every worker, as a trial, from 2026-11-13; docs/spikes/security-pass.md F3, F6). Measured on Claude Code 2.1.323 with a haiku session in a scratch
// worktree of onscope: with these settings a signed commit, git ls-remote, gh, claude agents, npm ci and map writes
// run; writes to the queue, safety.json and safety.confirmed.json are denied, and so is any host not listed.
// - No unsandboxed retry (allowUnsandboxedCommands false): a denial stays a denial.
// - gh and claude run outside it (excludedCommands): gh fails TLS inside (OSStatus -26276) and claude --bg needs
//   api.anthropic.com. They run with no file or network limits; the egress gate (scripts/egress-scan.mjs) is the
//   line for gh. Claude Code matches these on the call's text, so `gh` joined to another command stays sandboxed.
// - Writes: the worktree (Claude Code's default), the temp folders, the npm cache's hash-checked store and logs
//   (_cacache, _logs; never _npx, whose installed trees npx runs again unchecked, also outside the sandbox for the
//   owner's own npx calls and MCP servers), and D/domains for map.mjs. In a
//   linked worktree Claude Code already lets git write the main clone's shared .git (measured), so it is not listed:
//   the file stays the same for every repo. D's other files (the queue, safety.json, the marks) stay unwritable.
// - The SSH agent socket, so ssh-signed commits and ssh remotes work.
// - blockWritesOutsideWorkingDirectories: the Write and Edit tools run outside the sandbox.
// Paths that differ per machine (the npm cache, the agent socket) are found at each start, never hard-coded.
import { spawnSync } from 'node:child_process';
import { dirname, isAbsolute, join } from 'node:path';
import { real } from '../../../../scripts/lib/paths.mjs';

export const SANDBOX_DOMAINS = ['github.com', 'api.github.com', 'registry.npmjs.org'];
export const SANDBOX_EXCLUDED = ['gh', 'gh *', 'claude', 'claude *'];
// Where each denial a worker meets is logged, one JSON line each (D/<this>), so a week of use can be counted.
export const DENIALS_FILE = 'sandbox-denials.jsonl';
export const LOG_SCRIPT = 'sandbox-log.mjs';

// An absolute path on one line, not the root, else undefined: a value from the environment or npm goes into a
// settings file, and the root would open the whole disk.
const path = (p) => {
  const t = typeof p === 'string' ? p.trim() : '';
  return isAbsolute(t) && dirname(t) !== t && !/[\n\r\0]/.test(t) ? t : undefined;
};

const both = (p) => (p ? [...new Set([p, real(p)])] : []);

// The npm cache: npm_config_cache when set, else what `<npm> config get cache` prints (npm: the caller's PATH lookup,
// which refuses one planted in the repo), else ~/.npm (npm's default).
// The agent socket: SSH_AUTH_SOCK. Each as given and by its real path when they differ (the sandbox checks real paths).
export function machinePaths({ env = process.env, home, npm } = {}) {
  let cache = path(env.npm_config_cache) ?? path(env.NPM_CONFIG_CACHE);
  if (!cache && npm) {
    // From home: the master's folder may be a repo whose own .npmrc names another cache.
    const r = spawnSync(npm, ['config', 'get', 'cache'], { encoding: 'utf8', timeout: 5000, env, ...(home ? { cwd: home } : {}) });
    cache = r.status === 0 ? path(r.stdout) : undefined;
  }
  cache ??= home ? join(home, '.npm') : undefined;
  return { npmCache: both(cache), agentSocket: both(path(env.SSH_AUTH_SOCK)) };
}

// What a sandboxed worker may write in D/inbox (#628): its own inbox and the master's, each with the lock files
// scripts/lib/lock.mjs makes beside it (`<file>.lock`, `.lock.guard`, their `.<uuid>.new` and `.break` names), never
// another worker's inbox, so it cannot mark another's message read. A glob in allowWrite is matched as a pattern on
// macOS (Seatbelt): our own probe on Claude Code 2.1.332, claude -p writing x.jsonl and x.jsonl.lock.<n>.new and
// refused another .jsonl; Linux (bubblewrap) is unchecked, and a glob there may match nothing. A path rule cannot tell a message line from a read line, so a worker can still append a read line to
// the master's inbox. Without a worker name, the whole folder, as before.
const inboxWrites = (data, worker) =>
  worker ? [`${worker}.jsonl`, '.master.jsonl'].flatMap((f) => [f, `${f}.lock*`]).flatMap((f) => both(join(data, 'inbox')).map((d) => join(d, f))) : both(join(data, 'inbox'));

// The settings a sandboxed worker gets on top of its hooks. data: the real path of D.
export function workerSandbox({ data, worker, npmCache = [], agentSocket = [] }) {
  return {
    sandbox: {
      enabled: true,
      allowUnsandboxedCommands: false,
      excludedCommands: SANDBOX_EXCLUDED,
      filesystem: { allowWrite: ['/tmp', '/private/tmp', ...npmCache.flatMap((c) => [join(c, '_cacache'), join(c, '_logs')]), ...both(join(data, 'domains')), ...inboxWrites(data, worker)] },
      network: { allowedDomains: SANDBOX_DOMAINS, strictAllowlist: true, ...(agentSocket.length ? { allowUnixSockets: agentSocket } : {}) },
    },
    permissions: { blockWritesOutsideWorkingDirectories: true },
  };
}

// The hooks that log a denial: after each Bash call, failed or not, the copy of sandbox-log.mjs in D, by bare node and
// async, so it never slows or blocks the worker. Hooks run outside the sandbox, so it can write D.
export function denialHooks(data) {
  const hook = { matcher: 'Bash', hooks: [{ type: 'command', command: 'node', args: [join(data, LOG_SCRIPT)], async: true, timeout: 10 }] };
  return { PostToolUse: [hook], PostToolUseFailure: [hook] };
}
