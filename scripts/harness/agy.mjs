#!/usr/bin/env node
// The Antigravity CLI (agy) adapter (#1240), for one mechanical worker type: a docs-only change in a worktree, pushed
// to its own branch. agy runs headless (agy -p, one turn per run, JSON out), with:
//   - the whole run in a macOS sandbox (agy-sandbox.mjs): no write outside the worktree, its own git files and agy's own
//     state, no read of the rest of the home folder, no keychain. No sandbox, no run;
//   - env -i with only HOME PATH USER LOGNAME SHELL TERM LANG TMPDIR: no token in the environment;
//   - session-only --settings deny rules (never saved to ~/.gemini);
//   - onscope's guard as a PreToolUse hook in a folder of its own outside the worktree (--add-dir), through agy-guard.sh
//     and agy-policy.mjs: an allowlist of tools and commands for the docs worker; anything else, and any failure, denies.
//     agy's own hooks fail OPEN on a crash, a non-zero exit or a timeout, so the wrapper turns each into a deny.
// A headless run that was denied still exits 0 with status SUCCESS (measured), so the wrapper appends each deny to a
// log outside the worktree, one per run, and events() reads that log, never the model's words.
// agy has no login to push with: the adapter pushes the branch after a clean run, outside the sandbox (pushBranch).
//
// usage: node agy.mjs run --worktree <dir> --branch <branch> --name <worker> --prompt-file <file> [--model <m>]
//          [--report]   prints one JSON summary; --report also puts it in the master's inbox
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { constants } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { boxOfName, checkAdapter, inboxSendTo } from './adapter.mjs';
import { decide } from './agy-policy.mjs';
import { profile, SANDBOX_EXEC } from './agy-sandbox.mjs';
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
// The run's temp folder (the policy's answers) is <deny log>.tmp.
export const hooksJson = (worktree, branch, denyLog) => ({
  [HOOK_KEY]: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: `/bin/sh ${sh(GUARD_SH)} ${sh(POLICY)} ${sh(worktree)} ${sh(branch)} ${sh(denyLog)} ${sh(`${denyLog}.tmp`)}`, timeout: 60 }] }] },
});

// Writes the run's hook folder, <deny log>.hook/.agents/hooks.json: outside the worktree, read only in the sandbox. agy
// loads it because the folder is given with --add-dir (measured on agy 1.6.1).
export function installHooks(worktree, branch, denyLog) {
  const dir = join(`${denyLog}.hook`, '.agents');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'hooks.json');
  writeFileSync(file, `${JSON.stringify(hooksJson(worktree, branch, denyLog), null, 2)}\n`);
  return file;
}

// The deny log of one run, in onscope's data folder: outside the worktree (compared as real paths), so the worker
// cannot write it; next to it the run's temp folder. Temp and hook folders an earlier run left (its adapter was
// killed) and older than an hour are swept.
export function denyLogFor(worktree, logDir = join(dataDir(), 'harness', 'agy')) {
  mkdirSync(logDir, { recursive: true });
  const rel = relative(realpathSync.native(worktree), realpathSync.native(logDir));
  if (!(rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel))) throw new Error(`the deny log folder ${logDir} is inside the worktree`);
  for (const f of readdirSync(logDir)) {
    const p = join(logDir, f);
    // Another run may remove its own temp folder between the read and the stat: gone is swept.
    const mtime = /\.denies\.(tmp|hook)$/.test(f) ? statSync(p, { throwIfNoEntry: false })?.mtimeMs : undefined;
    if (mtime !== undefined && Date.now() - mtime > 3600000) rmSync(p, { recursive: true, force: true });
  }
  const file = join(logDir, `${randomUUID()}.denies`);
  writeFileSync(file, '');
  mkdirSync(`${file}.tmp`);
  return file;
}

// --no-server: a shared agy server would run the tools in its own process, outside the sandbox.
export const agyArgs = ({ prompt, model, conversation, hookDir, timeout = 1200 }) => [
  '-p', prompt, '--output-format', 'json', '--dangerously-skip-permissions', '--settings', JSON.stringify(SETTINGS),
  '--no-server', '--print-timeout', `${timeout}s`, ...(hookDir ? ['--add-dir', hookDir] : []), ...(model ? ['--model', model] : []), ...(conversation ? ['--conversation', conversation] : []),
];

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'];

// One agy run: resolves { status, signal, stdout, stderr, ms, timedOut }. agy runs in its own process group; the
// whole group is killed at the deadline (60 s past --print-timeout) and when this process exits or is stopped, so
// agy never outlives its adapter with --dangerously-skip-permissions.
export function runAgy(args, cwd, env = process.env, { deadlineMs = 1260000, bin = 'agy', extraEnv = {} } = {}) {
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
      child = spawn(bin, args, { cwd, env: { ...agyEnv(env), ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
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

// The push of the worker's own branch, by the adapter, after the run and outside the sandbox: agy never has a login. The
// line goes through the same policy and guards as a push agy would ask for. The repo's pre-push hook runs first, in the
// run's sandbox (box): it may read or run files the worker wrote (package.json, .pre-commit-config.yaml), so it never
// gets the owner's logins; a hook that fails there stops the push. The push itself then runs no hook a second time.
// mayPush(sha), when given, returns why that commit must not go out, or ''; asked before the hook and the push.
// { pushed, why }; why is empty when it was pushed.
export function pushBranch(worktree, branch, env, box, extraEnv = {}, mayPush = () => '') {
  const git = (...args) => spawnSync('git', ['-C', worktree, ...args], { encoding: 'utf8', env: { ...env, GIT_TERMINAL_PROMPT: '0' }, timeout: 180000 });
  const ahead = git('rev-list', '--count', `refs/heads/${branch}`, '--not', '--remotes=origin');
  if (ahead.status !== 0) return { pushed: false, why: git('rev-parse', '--verify', '--quiet', `refs/heads/${branch}`).status === 1 ? 'no commit on the branch' : `git rev-list failed: ${String(ahead.stderr || ahead.error?.message).trim().slice(0, 300)}` };
  if (ahead.stdout.trim() === '0') return { pushed: false, why: 'no new commit' };
  const why = decide({ toolCall: { name: 'run_command', args: { CommandLine: `git push origin ${branch}` } }, cwd: worktree }, worktree, branch, (bin, args, opts) => spawnSync(bin, args, { ...opts, env })); // the guards read and log under the caller's env
  if (why) return { pushed: false, why };
  const [hook, url, sha] = [git('rev-parse', '--git-path', 'hooks/pre-push'), git('remote', 'get-url', '--push', 'origin'), git('rev-parse', '--verify', `refs/heads/${branch}`)];
  if ([hook, url, sha].some((r) => r.status !== 0)) return { pushed: false, why: 'git could not name the hook, the remote or the commit' };
  const no = mayPush(sha.stdout.trim());
  if (no) return { pushed: false, why: no };
  const file = resolve(worktree, hook.stdout.trim());
  if (existsSync(file) && statSync(file).mode & 0o111) {
    const old = git('rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`).stdout.trim() || '0'.repeat(sha.stdout.trim().length);
    const h = spawnSync(SANDBOX_EXEC, ['-p', box, file, 'origin', url.stdout.trim()], { cwd: worktree, env: { ...agyEnv(env), ...extraEnv }, encoding: 'utf8', timeout: 600000, input: `refs/heads/${branch} ${sha.stdout.trim()} refs/heads/${branch} ${old}\n` });
    if (h.status !== 0) return { pushed: false, why: `the pre-push hook refused: ${String(h.stderr || h.stdout || h.error?.message || h.signal).trim().slice(0, 300)}` };
  }
  const r = git('-c', 'core.hooksPath=/dev/null', 'push', '--no-recurse-submodules', 'origin', `${sha.stdout.trim()}:refs/heads/${branch}`);
  return r.status === 0 ? { pushed: true, why: '' } : { pushed: false, why: `git push failed: ${String(r.stderr || r.error?.message || r.signal).trim().slice(0, 300)}` };
}

const onPath = (bin, env) => (isAbsolute(bin) ? bin : (env.PATH ?? '').split(':').map((d) => join(d, bin)).find((f) => isAbsolute(f) && existsSync(f)));

// One headless run in the sandbox with the hook installed and a fresh deny log, then the push when the run was clean.
// o: { worktree, branch, prompt, model, env, conversation, logDir, deadlineMs, bin, timeout, mayPush }. Resolves the raw run with
// its denyLog (pass it to events) and push.
async function start(o) {
  if (!existsSync(SANDBOX_EXEC)) throw new Error(`${SANDBOX_EXEC} is missing: agy runs only in the macOS sandbox`);
  const env = o.env ?? process.env;
  const bin = onPath(o.bin ?? 'agy', env);
  if (!bin) throw new Error(`${o.bin ?? 'agy'} is not on PATH`);
  const denyLog = denyLogFor(o.worktree, o.logDir);
  const hookDir = `${denyLog}.hook`;
  const timeout = o.timeout ?? 1200;
  try {
    let box;
    try {
      installHooks(o.worktree, o.branch, denyLog);
      box = profile({ worktree: o.worktree, branch: o.branch, denyLog, hookDir, bin, env: agyEnv(env) });
    } catch (err) {
      rmSync(denyLog, { force: true }); // no run: no deny log left behind
      throw err;
    }
    // Commits in the sandbox are unsigned: a signing key is one of the logins it cannot read.
    const extraEnv = { TMPDIR: `${denyLog}.tmp`, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'false' };
    const args = agyArgs({ prompt: o.prompt, model: o.model, conversation: o.conversation, hookDir, timeout });
    const run = { ...(await runAgy(['-p', box, bin, ...args], o.worktree, env, { deadlineMs: o.deadlineMs ?? (timeout + 60) * 1000, bin: SANDBOX_EXEC, extraEnv })), denyLog };
    const [e] = events(run);
    return { ...run, push: e.ok && !e.denied.length ? pushBranch(o.worktree, o.branch, env, box, extraEnv, o.mayPush) : { pushed: false, why: 'the run was not clean' } };
  } finally {
    rmSync(`${denyLog}.tmp`, { recursive: true, force: true });
    rmSync(hookDir, { recursive: true, force: true });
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

// The CLI's one-line summary: ok only when the run was ok, nothing was denied and a new commit, if any, was pushed.
export function summarize(name, run) {
  const [e] = events(run);
  return { harness: 'agy', name, ok: e.ok && e.denied.length === 0 && (!run.push || run.push.pushed || /^no (new )?commit/.test(run.push.why)), push: run.push ?? null, status: e.status, denied: e.denied, minutes: +(run.ms / 60000).toFixed(2), usage: e.usage ?? null, turns: e.turns ?? null, conversationId: e.conversationId ?? null, response: (e.response ?? e.why ?? '').slice(0, 1500) };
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
    const m = agy.send(dataDir(), boxOfName(dataDir(), o.name), { from: o.name, text: `agy run ${summary.ok ? 'done' : 'failed'} (${summary.status}${summary.denied.length ? `, denied: ${summary.denied.join('; ').slice(0, 200)}` : ''}), ${summary.minutes} min: ${summary.response.slice(0, 400)}` });
    process.stdout.write(`report ${m.id} is in the inbox of the session that started ${o.name} (the master's, or a recorded session's own)\n`);
  }
  process.exit(summary.ok ? 0 : 1);
}
