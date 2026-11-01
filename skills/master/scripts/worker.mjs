// Start one onscope worker from a master session:
//   node worker.mjs --repo <path> --name <n> --domain <d> --thread <thread:id> --destination <text>
//                   [--owns <files>] [--master <session id>] [--dry-run]
//   node worker.mjs --end <name>        remove a finished worker from the registry
//   node worker.mjs --master-settings   write D/master-settings.json and print how to start a master
// A start: own git worktree -> registry entry (session pending) -> `claude --bg --name <n>
// --permission-mode default "<brief>"` -> the worker's SessionStart claims the entry -> the session id
// is checked against `claude agents --json`. Any failure after the worktree exists stops the session
// and removes the entry, the worktree and its branch. --dry-run prints the plan and changes nothing.
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { writeJsonAtomic } from '../../../scripts/lib/io.mjs';
import { dataDir, pluginRoot } from '../../../scripts/lib/paths.mjs';
import { readRegistry, updateRegistry } from './registry.mjs';

const fail = (msg) => {
  process.stderr.write(`onscope worker: ${msg}\n`);
  process.exit(1);
};
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const D = dataDir();
const SELF = fileURLToPath(import.meta.url);

function isoLocal(ms) {
  const off = -new Date(ms).getTimezoneOffset();
  const pad = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  return `${new Date(ms + off * 60000).toISOString().slice(0, 19)}${off < 0 ? '-' : '+'}${pad(off / 60)}:${pad(off % 60)}`;
}

function sh(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (res.status !== 0) throw new Error(`${cmd} ${args[0]} failed: ${(res.stderr || res.error?.message || '').trim()}`);
  return res.stdout.trim();
}

// The master session's settings (passed with --settings, so only that session gets them). The Bash
// sandbox keeps the master's shell from writing the queue, the registry, the broker config, this
// file or the plugin; Edit/Write deny rules cover the file tools. Only this script runs outside the
// sandbox, through one exact excludedCommands entry; a compound call stays sandboxed (spike 2026-11-01).
function masterSettings() {
  const root = pluginRoot();
  const dirs = [join(D, 'queue'), root];
  const files = ['workers.json', 'broker.json', 'master-settings.json'].map((f) => join(D, f));
  return {
    env: { ONSCOPE_MASTER: D },
    sandbox: { enabled: true, allowUnsandboxedCommands: false, failIfUnavailable: true, excludedCommands: [`node ${SELF} *`], filesystem: { denyWrite: [...dirs, ...files] } },
    permissions: {
      allow: [`Bash(node ${SELF} *)`],
      deny: ['Edit', 'Write'].flatMap((t) => [...dirs.map((d) => `${t}(/${d}/**)`), ...files.map((f) => `${t}(/${f})`)]),
    },
  };
}

const { values: o } = parseArgs({
  options: Object.fromEntries(
    ['repo', 'name', 'domain', 'thread', 'destination', 'owns', 'master', 'end'].map((k) => [k, { type: 'string' }])
      .concat([['dry-run', { type: 'boolean' }], ['master-settings', { type: 'boolean' }]]),
  ),
});
const settingsFile = join(D, 'master-settings.json');
const startLine = `claude --settings "${settingsFile}"`;

try {
  if (o['master-settings']) {
    writeJsonAtomic(settingsFile, masterSettings());
    process.stdout.write(`wrote ${settingsFile}\nstart the master with: ${startLine}\n`);
    process.exit(0);
  }
  if (o.end) {
    updateRegistry((ws) => ws.filter((w) => w.name !== o.end));
    process.stdout.write(`removed ${o.end} from the worker registry\n`);
    process.exit(0);
  }
  for (const k of ['repo', 'name', 'domain', 'thread', 'destination']) if (!o[k]?.trim()) fail(`--${k} is required`);
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/i.test(o.name)) fail('--name must be letters, digits and dashes, at most 40');
  if (!o['dry-run'] && process.env.ONSCOPE_MASTER !== D) {
    fail(`this is not an onscope master session, so the master sandbox is off. Run node ${SELF} --master-settings once, then start the master with: ${startLine}`);
  }
  if (readRegistry().workers?.some((w) => w.name === o.name)) fail(`a worker named ${o.name} is already registered`);
} catch (err) {
  fail(err.message);
}

let repo;
try {
  repo = sh('git', ['-C', o.repo, 'rev-parse', '--show-toplevel']);
} catch (err) {
  fail(err.message);
}
const worktree = join(dirname(repo), `${basename(repo)}-wt`, o.name);
const branch = `onscope/${o.name}`;
const fill = { name: o.name, destination: o.destination.trim(), domain: o.domain, thread: o.thread, worktree, branch, owns: o.owns || 'whatever the destination needs in this repo' };
const brief = readFileSync(join(pluginRoot(), 'skills', 'master', 'brief.md'), 'utf8').replace(/\{\{(\w+)\}\}/g, (_, k) => fill[k]);
const flags = ['--bg', '--name', o.name, '--permission-mode', 'default'];
const entry = { name: o.name, session: null, master: o.master || null, repo: basename(repo), worktree, thread: o.thread, started: isoLocal(Date.now()) };

if (o['dry-run']) {
  process.stdout.write(JSON.stringify({ dryRun: true, command: ['claude', ...flags], cwd: worktree, branch, brief, entry }, null, 2) + '\n');
  process.exit(0);
}

try {
  sh('git', ['-C', repo, 'worktree', 'add', '-q', '-b', branch, worktree]);
} catch (err) {
  fail(err.message);
}
let shortId;
try {
  entry.worktree = realpathSync(worktree);
  updateRegistry((ws) => [...ws, entry]);
  const out = sh('claude', [...flags, brief], { cwd: worktree });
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
  try {
    updateRegistry((ws) => ws.filter((w) => w.name !== o.name));
  } catch {}
  spawnSync('git', ['-C', repo, 'worktree', 'remove', '--force', worktree], { encoding: 'utf8' });
  spawnSync('git', ['-C', repo, 'branch', '-D', branch], { encoding: 'utf8' });
  fail(`${err.message}; stopped and rolled back (session, registry entry, worktree, branch)`);
}
