import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

const BROKER = join(ROOT, 'scripts', 'broker.mjs');
const SESSION = 'session-worker-1';

// A temp data dir with a registry holding one worker, plus an optional broker.json.
function setup({ config, workers } = {}) {
  const home = tempDir();
  const data = join(home, 'data');
  mkdirSync(data, { recursive: true });
  const reg = workers ?? { version: 1, workers: [{ name: 'worker-1', session: SESSION, master: 'm', repo: 'demo-api', worktree: '/w', thread: 'thread:demo', started: '2026-11-01T10:00:00+07:00' }] };
  writeFileSync(join(data, 'workers.json'), typeof reg === 'string' ? reg : JSON.stringify(reg));
  if (config !== undefined) writeFileSync(join(data, 'broker.json'), typeof config === 'string' ? config : JSON.stringify(config));
  return { home, data, queue: join(data, 'queue'), env: { PATH: process.env.PATH, HOME: home, CLAUDE_PLUGIN_DATA: data } };
}

const request = (session = SESSION) => JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: session, cwd: '/w', tool_name: 'Bash', tool_input: { command: 'npm publish' } });

// Start the broker as the real hook would, resolving with its exit code and output.
function start(env, input = request()) {
  const child = spawn(process.execPath, [BROKER], { env });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => (stdout += d));
  child.stderr.on('data', (d) => (stderr += d));
  const done = new Promise((resolve) => child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr })));
  child.stdin.end(input);
  return { child, done };
}

async function waitFor(fn, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('timed out waiting');
}

const pending = (queue) => waitFor(() => existsSync(queue) && readdirSync(queue).find((f) => f.endsWith('.json')));
const decisionOf = (out) => JSON.parse(out.stdout).hookSpecificOutput.decision;

test('a worker request is queued and an allow decision file allows it; both files are removed', async () => {
  const s = setup({ config: { version: 1, timeoutSeconds: 30, pollMs: 50 } });
  const { done } = start(s.env);
  const file = await pending(s.queue);
  const req = JSON.parse(readFileSync(join(s.queue, file), 'utf8'));
  assert.match(req.id, /^\d+-\d+$/);
  assert.equal(file, `${req.id}.json`);
  assert.deepEqual([req.tool, req.input, req.cwd, req.session, req.worker], ['Bash', { command: 'npm publish' }, '/w', SESSION, 'worker-1']);
  assert.match(req.created, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
  assert.equal(Date.parse(req.expires) - Date.parse(req.created), 30000);
  writeFileSync(join(s.queue, `${req.id}.decision`), 'allow\n');
  const out = await done;
  assert.equal(out.code, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
  assert.deepEqual(readdirSync(s.queue), []);
});

test('deny, or any other decision content, denies with a message', async () => {
  for (const word of ['deny\n', 'yes\n', 'allow please\n', 'ALLOW\n']) {
    const s = setup({ config: { version: 1, timeoutSeconds: 30, pollMs: 50 } });
    const { done } = start(s.env);
    const file = await pending(s.queue);
    writeFileSync(join(s.queue, file.replace(/\.json$/, '.decision')), word);
    const out = await done;
    assert.equal(out.code, 0, out.stderr);
    const d = decisionOf(out);
    assert.equal(d.behavior, 'deny', word);
    assert.match(d.message, /denied/i);
    assert.deepEqual(readdirSync(s.queue), []);
  }
});

test('no decision before the timeout denies with a waiting-for-approval message', async () => {
  const s = setup({ config: { version: 1, timeoutSeconds: 1, pollMs: 50 } });
  const t0 = Date.now();
  const out = await start(s.env).done;
  assert.ok(Date.now() - t0 >= 1000);
  assert.equal(out.code, 0, out.stderr);
  const d = decisionOf(out);
  assert.equal(d.behavior, 'deny');
  assert.match(d.message, /waiting for approval/);
  assert.deepEqual(readdirSync(s.queue), []);
});

test('a session not in the registry, or no session id, gets no output and nothing is queued', () => {
  const s = setup({ config: { version: 1, timeoutSeconds: 1, pollMs: 50 } });
  for (const input of [request('someone-else'), JSON.stringify({ hook_event_name: 'PermissionRequest', tool_name: 'Bash' }), '']) {
    const res = spawnSync(process.execPath, [BROKER], { env: s.env, input, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, '');
    assert.equal(existsSync(s.queue), false);
  }
  const none = setup({ workers: { version: 1, workers: [] } });
  const res = spawnSync(process.execPath, [BROKER], { env: none.env, input: request(), encoding: 'utf8' });
  assert.equal(res.stdout, '');
  assert.equal(res.status, 0);
});

test('config comes from broker.json, and env never changes it', async () => {
  const s = setup({ config: { version: 1, timeoutSeconds: 1, pollMs: 50 } });
  const env = { ...s.env, ONSCOPE_BROKER_TIMEOUT: '600', ONSCOPE_TIMEOUT_SECONDS: '600', BROKER_TIMEOUT_SECONDS: '600', ONSCOPE_POLL_MS: '99999' };
  const t0 = Date.now();
  const out = await start(env).done;
  assert.ok(Date.now() - t0 < 10000, 'env must not lengthen the timeout');
  assert.equal(decisionOf(out).behavior, 'deny');
});

test('with no broker.json the timeout is 600 s', async () => {
  const s = setup({ workers: undefined });
  const env = { ...s.env, ONSCOPE_BROKER_TIMEOUT: '1' };
  const { child, done } = start(env);
  const file = await pending(s.queue);
  const req = JSON.parse(readFileSync(join(s.queue, file), 'utf8'));
  assert.equal(Date.parse(req.expires) - Date.parse(req.created), 600000);
  child.kill('SIGTERM');
  await done;
});

// Fail-closed review: when the broker breaks, the session falls back to its own native dialog.
// That means: never an allow on stdout, and never exit code 2 (which a PermissionRequest hook
// reads as a deny-with-block). Any other non-zero exit is a non-blocking hook error (hooks.md).
function assertFallsBack(res, label) {
  assert.ok(!res.stdout.includes('"allow"'), `${label}: must not allow`);
  assert.equal(res.stdout, '', `${label}: must print nothing`);
  assert.notEqual(res.code ?? res.status, 2, `${label}: exit 2 would block`);
}

test('fail-closed: broken config, registry or queue gives no output and never exit 2', () => {
  const cases = {
    'broker.json is not JSON': setup({ config: '{' }),
    'broker.json timeout above 600 s': setup({ config: { version: 1, timeoutSeconds: 700, pollMs: 50 } }),
    'broker.json timeout not a number': setup({ config: { version: 1, timeoutSeconds: 'soon', pollMs: 50 } }),
    'workers.json is not JSON': setup({ workers: '{"workers": [' }),
  };
  const blocked = setup({ config: { version: 1, timeoutSeconds: 1, pollMs: 50 } });
  writeFileSync(blocked.queue, 'a file where the queue folder should be');
  cases['queue folder cannot be created'] = blocked;
  for (const [label, s] of Object.entries(cases)) {
    const res = spawnSync(process.execPath, [BROKER], { env: s.env, input: request(), encoding: 'utf8', timeout: 10000 });
    assertFallsBack(res, label);
    assert.equal(res.status, 1, `${label}: ${res.stderr}`);
    assert.match(res.stderr, /onscope broker/);
  }
});

test('fail-closed: a broker killed while waiting (hook timeout) prints nothing and leaves no request', async () => {
  const s = setup({ config: { version: 1, timeoutSeconds: 30, pollMs: 50 } });
  const { child, done } = start(s.env);
  await pending(s.queue);
  child.kill('SIGTERM');
  const out = await done;
  assertFallsBack(out, 'SIGTERM');
  assert.deepEqual(readdirSync(s.queue), []);
});

test('fail-closed: node missing means the hook command is not found and the hook does not block', () => {
  const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
  const [group] = hooks.PermissionRequest;
  const [h] = group.hooks;
  assert.ok(h.onFailure === undefined || h.onFailure === 'continue', 'a failing broker must not block');
  assert.ok(h.timeout > 600, 'the hook timeout must sit above the broker timeout, so the broker answers first');
  const res = spawnSync(h.command, h.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', ROOT)), { env: { PATH: tempDir(), HOME: tempDir() }, input: request(), encoding: 'utf8' });
  assert.equal(res.error?.code, 'ENOENT');
});
