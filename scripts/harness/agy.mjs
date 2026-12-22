#!/usr/bin/env node
// The Antigravity CLI (agy) adapter (#1240), for one mechanical worker type: a docs-only change in a worktree, pushed
// to its own branch. agy runs headless (agy -p, one turn per run, JSON out), with:
//   - env -i with only HOME PATH USER LOGNAME SHELL TERM LANG TMPDIR: no token in the environment (the owner's saved
//     logins in the keychain, ~/.ssh and gh's keyring are still there: docs/harness-adapter.md "Limits");
//   - session-only --settings deny rules (never saved to ~/.gemini);
//   - onscope's guard as a workspace PreToolUse hook in <worktree>/.agents/hooks.json, through agy-guard.sh and
//     agy-policy.mjs: an allowlist of tools and commands for the docs worker; anything else, and any failure, denies.
//     agy's own hooks fail OPEN on a crash, a non-zero exit or a timeout, so the wrapper turns each into a deny.
// A headless run that was denied still exits 0 with status SUCCESS (measured), so the wrapper appends each deny to a
// log outside the worktree, one per run, and events() reads that log, never the model's words.
//
// usage: node agy.mjs run --worktree <dir> --branch <branch> --name <worker> --prompt-file <file> [--model <m>]
//          [--report]   prints one JSON summary; --report also puts it in the master's inbox
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { constants } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { checkAdapter, inboxSendTo, MASTER_BOX } from './adapter.mjs';
import { dataDir } from '../lib/paths.mjs';

export const ENV_KEEP = ['HOME', 'PATH', 'USER', 'LOGNAME', 'SHELL', 'TERM', 'LANG', 'TMPDIR'];
export const agyEnv = (env) => Object.fromEntries(ENV_KEEP.filter((k) => env[k] != null).map((k) => [k, env[k]]));
const HERE = fileURLToPath(new URL('.', import.meta.url));
export const GUARD_SH = join(HERE, 'agy-guard.sh');
export const POLICY = join(HERE, 'agy-policy.mjs');
// A second layer under the hook: agy's own deny rules, which hold under --dangerously-skip-permissions too. A
// command(...) rule matches a word prefix: command(rm) denies rm -rf x; command(rm *) is read literally and denies
// nothing (measured on agy 1.6.1, docs/harness-adapter.md). The hook's allowlist is the real fence; these catch the
// plainest spellings if the hook is not loaded.
export const SETTINGS = { permissions: { deny: ['command(rm)', 'command(git push --force)', 'command(git push -f)', 'command(git push origin main)', 'command(git push origin master)', 'command(gh)'] } };
const sh = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const HOOK_KEY = 'onscope-guard';

// The hooks.json the adapter writes: every tool through the fail-closed wrapper, 60 s (the wrapper ends at 50 s).
// The run's temp folder (the wrapper's input and output files, which hold write_file contents) is <deny log>.tmp.
export const hooksJson = (worktree, branch, denyLog) => ({
  [HOOK_KEY]: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: `/bin/sh ${sh(GUARD_SH)} ${sh(POLICY)} ${sh(worktree)} ${sh(branch)} ${sh(denyLog)} ${sh(`${denyLog}.tmp`)}`, timeout: 60 }] }] },
});

// A path that is a symlink is refused: a write through it lands wherever it points.
function noLink(p) {
  let st;
  try {
    st = lstatSync(p);
  } catch {
    return;
  }
  if (st.isSymbolicLink()) throw new Error(`${p} is a symlink: not written through`);
}

// Writes <worktree>/.agents/hooks.json and keeps .agents/ out of git (info/exclude). It replaces only a hooks.json
// that holds onscope's own hook (an earlier run's deny log); a repo's own hooks are never replaced.
export function installHooks(worktree, branch, denyLog) {
  const dir = join(worktree, '.agents');
  const file = join(dir, 'hooks.json');
  noLink(dir);
  noLink(file);
  if (existsSync(file)) {
    let old;
    try {
      old = JSON.parse(readFileSync(file, 'utf8'));
    } catch {}
    if (!old || typeof old !== 'object' || Object.keys(old).join() !== HOOK_KEY) throw new Error(`${file} exists with other hooks: not replaced`);
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, `${JSON.stringify(hooksJson(worktree, branch, denyLog), null, 2)}\n`);
  const r = spawnSync('git', ['-C', worktree, 'rev-parse', '--git-path', 'info/exclude'], { encoding: 'utf8' });
  if (r.error || r.status !== 0) throw new Error(`git rev-parse in ${worktree} failed: ${String(r.stderr || r.error?.message || '').trim()}`);
  const exclude = resolve(worktree, r.stdout.trim());
  if (!(existsSync(exclude) ? readFileSync(exclude, 'utf8') : '').split('\n').includes('/.agents/')) appendFileSync(exclude, '\n/.agents/\n');
  return file;
}

// The deny log of one run, in onscope's data folder: outside the worktree (compared as real paths), so the worker
// cannot write it; next to it the run's temp folder. Temp folders an earlier run left (its adapter was killed) and
// older than an hour are swept.
export function denyLogFor(worktree, logDir = join(dataDir(), 'harness', 'agy')) {
  mkdirSync(logDir, { recursive: true });
  const rel = relative(realpathSync.native(worktree), realpathSync.native(logDir));
  if (!(rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel))) throw new Error(`the deny log folder ${logDir} is inside the worktree`);
  for (const f of readdirSync(logDir)) {
    const p = join(logDir, f);
    // Another run may remove its own temp folder between the read and the stat: gone is swept.
    const mtime = f.endsWith('.denies.tmp') ? statSync(p, { throwIfNoEntry: false })?.mtimeMs : undefined;
    if (mtime !== undefined && Date.now() - mtime > 3600000) rmSync(p, { recursive: true, force: true });
  }
  const file = join(logDir, `${randomUUID()}.denies`);
  writeFileSync(file, '');
  mkdirSync(`${file}.tmp`);
  return file;
}

export const agyArgs = ({ prompt, model, conversation, timeout = 1200 }) => [
  '-p', prompt, '--output-format', 'json', '--dangerously-skip-permissions', '--settings', JSON.stringify(SETTINGS),
  '--print-timeout', `${timeout}s`, ...(model ? ['--model', model] : []), ...(conversation ? ['--conversation', conversation] : []),
];

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

// One agy run: resolves { status, signal, stdout, stderr, ms, timedOut }. agy runs in its own process group; the
// whole group is killed at the deadline (60 s past --print-timeout) and when this process exits or is stopped, so
// agy never outlives its adapter with --dangerously-skip-permissions.
export function runAgy(args, cwd, env = process.env, { deadlineMs = 1260000, bin = 'agy' } = {}) {
  return new Promise((done) => {
    const t0 = Date.now();
    let child;
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const kill = () => {
      if (!child?.pid) return;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {}
    };
    const onSignal = (sig) => {
      kill();
      process.exit(128 + (constants.signals[sig] ?? 1));
    };
    const unhook = () => {
      process.off('exit', kill);
      for (const s of SIGNALS) process.off(s, onSignal);
    };
    // Before the spawn (#1251): a signal that lands while spawn() runs is handled once it has returned, with the child
    // known. Installed after it, that signal would end this process and leave agy running.
    process.once('exit', kill);
    for (const s of SIGNALS) process.once(s, onSignal);
    try {
      child = spawn(bin, args, { cwd, env: agyEnv(env), stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    } catch (err) {
      unhook();
      throw err;
    }
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, deadlineMs);
    const finish = (r) => {
      clearTimeout(timer);
      unhook();
      done({ ...r, stdout, stderr, ms: Date.now() - t0, timedOut });
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (err) => {
      stderr += err.message;
      finish({ status: null, signal: null });
    });
    child.on('close', (status, signal) => finish({ status, signal }));
  });
}

const readDenies = (file) => {
  if (!file) return [];
  try {
    return readFileSync(file, 'utf8').split('\n').filter(Boolean);
  } catch {
    return ['the deny log could not be read'];
  }
};

// events: the run's result as one event { type: 'done', ok, status, conversationId, denied, usage, seconds, response }.
// denied: the deny log's lines (the wrapper's own words), [] when nothing was denied. ok needs exit 0, SUCCESS, no
// timeout and the wrapper's marker (<deny log>.hooked): a run where agy never called the guard hook (not loaded, an
// agy version that reads hooks elsewhere, no tool call at all) is not ok. agy -p has no live stream in json mode;
// stream-json would give one per step (a later PR).
export function events(run) {
  const denied = readDenies(run?.denyLog);
  const hooked = Boolean(run?.denyLog) && existsSync(`${run.denyLog}.hooked`);
  let out;
  try {
    out = JSON.parse(String(run?.stdout ?? ''));
  } catch {}
  if (!out || typeof out !== 'object' || Array.isArray(out)) {
    return [{ type: 'done', ok: false, status: 'NO_JSON', denied, why: `agy exited ${run?.status}${run?.timedOut ? ' (deadline)' : ''}: ${String(run?.stderr ?? '').trim().slice(0, 300)}` }];
  }
  return [{ type: 'done', ok: run.status === 0 && !run.timedOut && out.status === 'SUCCESS' && hooked, hooked, status: out.status, conversationId: out.conversation_id, denied, usage: out.usage, seconds: out.duration_seconds ?? run.ms / 1000, turns: out.num_turns, response: String(out.response ?? '') }];
}

// One headless run with the hook installed and a fresh deny log. o: { worktree, branch, prompt, model, env,
// conversation, logDir, deadlineMs, bin, timeout }. Resolves the raw run with its denyLog (pass it to events).
async function start(o) {
  const denyLog = denyLogFor(o.worktree, o.logDir);
  const timeout = o.timeout ?? 1200;
  try {
    try {
      installHooks(o.worktree, o.branch, denyLog);
    } catch (err) {
      rmSync(denyLog, { force: true }); // no run: no deny log left behind
      throw err;
    }
    const run = await runAgy(agyArgs({ prompt: o.prompt, model: o.model, conversation: o.conversation, timeout }), o.worktree, o.env, { deadlineMs: o.deadlineMs ?? (timeout + 60) * 1000, bin: o.bin });
    return { ...run, denyLog };
  } finally {
    rmSync(`${denyLog}.tmp`, { recursive: true, force: true });
  }
}

export const agy = checkAdapter({
  harness: 'agy',
  // spawn: hooks installed, then one headless run in the worktree.
  spawn: (o) => start({ ...o, conversation: undefined }),
  send: inboxSendTo,
  events,
  // respond: a headless agy run asks no one: every action is allowed or denied by the hook and the deny rules, so
  // there is no request to answer. A worker that needs the owner reports and stops; the master starts it again.
  respond: () => ({ supported: false, why: 'agy -p raises no permission request: the hook and deny rules decide' }),
  // resume: the same conversation, one more headless turn.
  resume: (o) => start(o),
});

// The CLI's one-line summary: ok only when the run was ok and nothing was denied.
export function summarize(name, run) {
  const [e] = events(run);
  return { harness: 'agy', name, ok: e.ok && e.denied.length === 0, status: e.status, denied: e.denied, minutes: +(run.ms / 60000).toFixed(2), usage: e.usage ?? null, turns: e.turns ?? null, conversationId: e.conversationId ?? null, response: (e.response ?? e.why ?? '').slice(0, 1500) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values: o, positionals } = parseArgs({ allowPositionals: true, options: { worktree: { type: 'string' }, branch: { type: 'string' }, name: { type: 'string' }, 'prompt-file': { type: 'string' }, model: { type: 'string' }, report: { type: 'boolean' } } });
  if (positionals[0] !== 'run' || !o.worktree || !o.branch || !o.name || !o['prompt-file']) {
    process.stderr.write('usage: node agy.mjs run --worktree <dir> --branch <branch> --name <worker> --prompt-file <file> [--model <m>] [--report]\n');
    process.exit(2);
  }
  const run = await agy.spawn({ worktree: resolve(o.worktree), branch: o.branch, prompt: readFileSync(o['prompt-file'], 'utf8'), model: o.model });
  const summary = summarize(o.name, run);
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  if (o.report) {
    const m = agy.send(dataDir(), MASTER_BOX, { from: o.name, text: `agy run ${summary.ok ? 'done' : 'failed'} (${summary.status}${summary.denied.length ? `, denied: ${summary.denied.join('; ').slice(0, 200)}` : ''}), ${summary.minutes} min: ${summary.response.slice(0, 400)}` });
    process.stdout.write(`report ${m.id} is in the master's inbox\n`);
  }
  process.exit(summary.ok ? 0 : 1);
}
