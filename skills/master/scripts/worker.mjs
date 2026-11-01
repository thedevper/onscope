// Start one onscope worker: its own git worktree, a brief, `claude --bg --name <n> --permission-mode default`,
// then its entry in workers.json so the broker answers its permission requests.
//   node worker.mjs --repo <path> --name <n> --domain <d> --thread <thread:id> --destination <text>
//                   [--owns <files>] [--master <session id>] [--dry-run]
//   node worker.mjs --end <name>      remove a finished worker from the registry
// --dry-run prints the plan as JSON and starts, creates and writes nothing.
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { readJson, writeJsonAtomic } from '../../../scripts/lib/io.mjs';
import { dataDir, pluginRoot } from '../../../scripts/lib/paths.mjs';

const fail = (msg) => {
  process.stderr.write(`onscope worker: ${msg}\n`);
  process.exit(1);
};
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function isoLocal(ms) {
  const off = -new Date(ms).getTimezoneOffset();
  const pad = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  return `${new Date(ms + off * 60000).toISOString().slice(0, 19)}${off < 0 ? '-' : '+'}${pad(off / 60)}:${pad(off % 60)}`;
}

function sh(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (res.status !== 0) fail(`${cmd} ${args[0]} failed: ${(res.stderr || res.error?.message || '').trim()}`);
  return res.stdout.trim();
}

const registryPath = join(dataDir(), 'workers.json');
const readRegistry = () => {
  try {
    return readJson(registryPath) ?? { version: 1, workers: [] };
  } catch (err) {
    fail(err.message);
  }
};

// Read, change, write atomically; retry when another worker start changed the file meanwhile.
function updateRegistry(change) {
  for (let i = 0; ; i++) {
    let stat = null;
    try {
      stat = statSync(registryPath);
    } catch {}
    const reg = readRegistry();
    reg.workers = change(reg.workers ?? []);
    try {
      return writeJsonAtomic(registryPath, reg, { unchangedSince: stat });
    } catch (err) {
      if (i >= 4 || !/changed while/.test(err.message)) fail(`could not write the registry: ${err.message}`);
      sleep(100);
    }
  }
}

const { values: o } = parseArgs({
  options: Object.fromEntries(
    ['repo', 'name', 'domain', 'thread', 'destination', 'owns', 'master', 'end'].map((k) => [k, { type: 'string' }]).concat([['dry-run', { type: 'boolean' }]]),
  ),
});

if (o.end) {
  updateRegistry((ws) => ws.filter((w) => w.name !== o.end));
  process.stdout.write(`removed ${o.end} from the worker registry\n`);
  process.exit(0);
}

for (const k of ['repo', 'name', 'domain', 'thread', 'destination']) if (!o[k]?.trim()) fail(`--${k} is required`);
if (!/^[a-z0-9][a-z0-9-]{0,39}$/i.test(o.name)) fail('--name must be letters, digits and dashes, at most 40');
if (readRegistry().workers?.some((w) => w.name === o.name)) fail(`a worker named ${o.name} is already registered`);

const repo = sh('git', ['-C', o.repo, 'rev-parse', '--show-toplevel']);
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

sh('git', ['-C', repo, 'worktree', 'add', '-q', '-b', branch, worktree]);
const started = sh('claude', [...flags, brief], { cwd: worktree });
const shortId = /([0-9a-f]{6,})\s*$/i.exec(started)?.[1];

// The hook sees the full session id; --bg prints a short one. Look it up in `claude agents --json`.
for (let i = 0; i < 40 && !entry.session; i++) {
  if (i) sleep(250);
  const res = spawnSync('claude', ['agents', '--json'], { encoding: 'utf8' });
  let list = [];
  try {
    list = JSON.parse(res.stdout || '[]');
  } catch {}
  entry.session = (list.find((a) => shortId && a.id === shortId) ?? list.find((a) => a.name === o.name))?.sessionId ?? null;
}
if (!entry.session) fail(`${o.name} started (${started}) but its session id was not found; its permission requests will not reach the master pane. Stop it with claude stop ${shortId ?? o.name}.`);

entry.worktree = sh('git', ['-C', worktree, 'rev-parse', '--show-toplevel']);
updateRegistry((ws) => [...ws.filter((w) => w.name !== o.name), entry]);
process.stdout.write(`started ${o.name} in ${entry.worktree} (branch ${branch}, session ${entry.session})\n`);
