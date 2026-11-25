import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

const BROKER = join(ROOT, 'scripts', 'broker.mjs');
const SESSION = 'session-worker-1';

// A temp config dir whose onscope data dir holds a registry with one worker, plus an optional broker.json.
function setup({ config, workers } = {}) {
  const home = tempDir();
  const cfg = join(home, 'cfg');
  const data = join(cfg, 'onscope');
  mkdirSync(data, { recursive: true });
  const reg = workers ?? { version: 1, workers: [{ name: 'worker-1', session: SESSION, master: 'm', repo: 'demo-api', worktree: '/w', thread: 'thread:demo', started: '2026-11-01T10:00:00+07:00' }] };
  writeFileSync(join(data, 'workers.json'), typeof reg === 'string' ? reg : JSON.stringify(reg));
  if (config !== undefined) writeFileSync(join(data, 'broker.json'), typeof config === 'string' ? config : JSON.stringify(config));
  return { home, data, queue: join(data, 'queue'), env: { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: cfg } };
}

const FAST = { version: 1, timeoutSeconds: 30, pollMs: 50 };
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

const pending = async (queue) => {
  const file = await waitFor(() => existsSync(queue) && readdirSync(queue).find((f) => f.endsWith('.json')));
  return JSON.parse(readFileSync(join(queue, file), 'utf8'));
};
const decisionOf = (out) => JSON.parse(out.stdout).hookSpecificOutput.decision;
// The queue after a broker that timed out: its own request stays, deferred (#571), and is left out here.
const left = (queue) => readdirSync(queue).filter((f) => { try { return !JSON.parse(readFileSync(join(queue, f), 'utf8')).deferred; } catch { return true; } }).sort();

test('a worker request is queued with a nonce; `allow <nonce>` allows it; both files are removed', async () => {
  const s = setup({ config: FAST });
  const { done } = start(s.env);
  const req = await pending(s.queue);
  assert.match(req.id, /^\d+-\d+$/);
  assert.match(req.nonce, /^[0-9a-f]{32}$/);
  assert.deepEqual([req.tool, req.input, req.cwd, req.session, req.worker], ['Bash', { command: 'npm publish' }, '/w', SESSION, 'worker-1']);
  assert.match(req.created, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
  assert.equal(Date.parse(req.expires) - Date.parse(req.created), 30000);
  // The request keeps the full tool input for the approver (not redacted), so it is private to the user.
  assert.equal(statSync(join(s.queue, `${req.id}.json`)).mode & 0o777, 0o600);
  assert.equal(statSync(s.queue).mode & 0o777, 0o700);
  writeFileSync(join(s.queue, `${req.id}.decision`), `allow ${req.nonce}\n`);
  const out = await done;
  assert.equal(out.code, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
  assert.deepEqual(readdirSync(s.queue), []);
});

test('deny, a bare allow, a partial or wrong nonce, or any other content denies', async () => {
  for (const make of [() => 'deny\n', () => 'allow\n', (n) => `allow ${n.slice(0, 16)}\n`, (n) => `allow ${n}x\n`, (n) => `ALLOW ${n}\n`, (n) => `allow  ${n}\n`, () => 'yes\n']) {
    const s = setup({ config: FAST });
    const { done } = start(s.env);
    const req = await pending(s.queue);
    const text = make(req.nonce);
    writeFileSync(join(s.queue, `${req.id}.decision`), text);
    const out = await done;
    assert.equal(out.code, 0, out.stderr);
    const d = decisionOf(out);
    assert.equal(d.behavior, 'deny', JSON.stringify(text));
    assert.match(d.message, /denied/i);
    assert.deepEqual(readdirSync(s.queue), []);
  }
});

test('a worker’s AskUserQuestion is turned away, unqueued, toward the thread’s questions', async () => {
  const s = setup({ config: FAST });
  const ask = JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: SESSION, cwd: '/w', tool_name: 'AskUserQuestion', tool_input: { questions: [] } });
  const out = await start(s.env, ask).done;
  assert.equal(out.code, 0, out.stderr);
  const { decision } = JSON.parse(out.stdout).hookSpecificOutput;
  assert.equal(decision.behavior, 'deny');
  assert.match(decision.message, /--waiting/);
  assert.ok(!existsSync(s.queue) || readdirSync(s.queue).length === 0, 'nothing queued');
});

// worker.mjs --adopt registers the owner's own open session with no marker (docs/formats.md): while registered its
// requests still come to the pane, and its AskUserQuestion is turned away like any worker's.
test('an adopted session (kind adopted, no marker) has its request queued and its AskUserQuestion turned away', async () => {
  const s = setup({ config: FAST, workers: { version: 1, workers: [{ name: 'worker-1', session: SESSION, master: 'm', repo: 'demo-api', worktree: '/w', thread: 'thread:demo', kind: 'adopted' }] } });
  assert.equal(existsSync(join(s.data, 'sessions', SESSION)), false);
  const { done } = start(s.env);
  const req = await pending(s.queue);
  assert.deepEqual([req.session, req.worker], [SESSION, 'worker-1']);
  writeFileSync(join(s.queue, `${req.id}.decision`), `allow ${req.nonce}\n`);
  assert.equal(decisionOf(await done).behavior, 'allow');
  const ask = JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: SESSION, cwd: '/w', tool_name: 'AskUserQuestion', tool_input: { questions: [] } });
  assert.match(decisionOf(await start(s.env, ask).done).message, /--waiting/);
});

test('an empty decision file is a write in progress: the broker keeps waiting for the real one', async () => {
  const s = setup({ config: FAST });
  const { done } = start(s.env);
  const req = await pending(s.queue);
  writeFileSync(join(s.queue, `${req.id}.decision`), '');
  await new Promise((r) => setTimeout(r, 300));
  writeFileSync(join(s.queue, `${req.id}.decision`), `allow ${req.nonce}`);
  assert.equal(decisionOf(await done).behavior, 'allow');
});

// #571: an unanswered request died at the hook's limit, so the owner's later yes had nothing to apply to.
test('no decision before the timeout denies, and the request stays queued as deferred for a day with its nonce', async () => {
  const s = setup({ config: { version: 1, timeoutSeconds: 1, pollMs: 50 } });
  const t0 = Date.now();
  const b = start(s.env);
  const asked = await pending(s.queue);
  const out = await b.done;
  assert.ok(Date.now() - t0 >= 1000);
  assert.equal(out.code, 0, out.stderr);
  const d = decisionOf(out);
  assert.equal(d.behavior, 'deny');
  assert.match(d.message, new RegExp(`waiting for approval: deferred ${asked.id}`));
  assert.deepEqual(readdirSync(s.queue), [`${asked.id}.json`]);
  const kept = JSON.parse(readFileSync(join(s.queue, `${asked.id}.json`), 'utf8'));
  assert.equal(kept.nonce, asked.nonce);
  assert.ok(Number.isFinite(Date.parse(kept.deferred)));
  assert.ok(Date.parse(kept.expires) - Date.now() > 23 * 3_600_000, 'open for a day');
});

const deferred = async (s, input) => {
  const b = start(s.env, input);
  const r = await pending(s.queue);
  await b.done;
  return r;
};
const answered = async (s, input) => {
  const before = new Set(readdirSync(s.queue));
  const b = start(s.env, input);
  const first = await Promise.race([b.done.then((o) => ({ o })), waitFor(() => readdirSync(s.queue).some((f) => f.endsWith('.json') && !before.has(f))).then(() => ({}))]);
  if (first.o) return decisionOf(first.o).behavior;
  b.child.kill('SIGTERM');
  await b.done;
  return 'queued';
};
const call = (command, { cwd = '/w', session = SESSION, description } = {}) => JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: session, cwd, tool_name: 'Bash', tool_input: { command, ...(description ? { description } : {}) } });

test('the rerun of a deferred request the owner allowed since passes at once, once, and is recorded', async () => {
  const s = setup({ config: { version: 1, timeoutSeconds: 1, pollMs: 50 } });
  const r = await deferred(s, call('npm publish', { description: 'Publish' }));
  writeFileSync(join(s.queue, `${r.id}.decision`), `allow ${r.nonce}`);
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify(FAST));
  assert.equal(await answered(s, call('npm publish', { description: 'Publish the package again' })), 'allow');
  assert.deepEqual(readdirSync(s.queue), [], 'spent: both files gone');
  const rec = JSON.parse(readFileSync(join(s.data, 'approvals.jsonl'), 'utf8').trim());
  assert.deepEqual([rec.kind, rec.decision, rec.by, rec.via, rec.proof, rec.carried, rec.worker, rec.what, rec.session], ['request', 'allow', 'owner', 'broker', 'deferred', r.id, 'worker-1', 'Bash: npm publish', SESSION]);
  assert.equal(await answered(s, call('npm publish')), 'queued', 'once');
});

test('a deferred request denied since denies its rerun; one still unanswered gives way to the rerun\'s own request', async () => {
  const s = setup({ config: { version: 1, timeoutSeconds: 1, pollMs: 50 } });
  const r = await deferred(s, call('npm publish'));
  writeFileSync(join(s.queue, `${r.id}.decision`), 'deny\n');
  assert.equal(await answered(s, call('npm publish')), 'deny');
  assert.deepEqual(readdirSync(s.queue), []);
  const open = await deferred(s, call('npm publish'));
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify(FAST));
  assert.equal(await answered(s, call('npm publish')), 'queued');
  assert.equal(existsSync(join(s.queue, `${open.id}.json`)), false, 'the old one is gone; the new one is the open ask');
});

test('an allowed deferred request passes no other call: another command, folder or worker still asks, and it stays', async () => {
  const two = { version: 1, workers: [
    { name: 'worker-1', session: SESSION, master: 'm', repo: 'demo-api', worktree: '/w', thread: 'thread:demo', started: '2026-11-01T10:00:00+07:00' },
    { name: 'worker-2', session: 'session-worker-2', master: 'm', repo: 'demo-api', worktree: '/w', thread: 'thread:demo-2', started: '2026-11-01T10:00:00+07:00' },
  ] };
  const s = setup({ config: { version: 1, timeoutSeconds: 1, pollMs: 50 }, workers: two });
  const r = await deferred(s, call('npm publish'));
  writeFileSync(join(s.queue, `${r.id}.decision`), `allow ${r.nonce}`);
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify(FAST));
  for (const [why, input] of [
    ['another command', call('npm publish --tag next')],
    ['a chained command', call('npm publish && npm publish')],
    ['another folder', call('npm publish', { cwd: '/w/sub' })],
    ['another worker', call('npm publish', { session: 'session-worker-2' })],
  ]) {
    assert.equal(await answered(s, input), 'queued', why);
    for (const f of readdirSync(s.queue)) if (!f.startsWith(r.id)) rmSync(join(s.queue, f));
  }
  assert.deepEqual(readdirSync(s.queue).sort(), [`${r.id}.decision`, `${r.id}.json`]);
  // A request file with no nonce is never carried, even beside a decision that reads `allow undefined`.
  const file = join(s.queue, `${r.id}.json`);
  const { nonce, ...bare } = JSON.parse(readFileSync(file, 'utf8'));
  assert.ok(nonce);
  writeFileSync(file, JSON.stringify(bare));
  writeFileSync(join(s.queue, `${r.id}.decision`), 'allow undefined');
  assert.equal(await answered(s, call('npm publish')), 'queued', 'no nonce');
  for (const f of readdirSync(s.queue)) if (!f.startsWith(r.id)) rmSync(join(s.queue, f));
  writeFileSync(file, JSON.stringify({ ...bare, nonce }));
  // A decision that is not this request's nonce passes nothing.
  writeFileSync(join(s.queue, `${r.id}.decision`), `allow ${'0'.repeat(32)}`);
  assert.equal(await answered(s, call('npm publish')), 'deny');
});

test('a rerun may pick another Bash timeout, not another background mode; an allowed deferred request past its day passes nothing', async () => {
  const s = setup({ config: { version: 1, timeoutSeconds: 1, pollMs: 50 } });
  const bash = (tool_input) => JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: SESSION, cwd: '/w', tool_name: 'Bash', tool_input });
  const r = await deferred(s, bash({ command: 'npm publish', timeout: 120000 }));
  writeFileSync(join(s.queue, `${r.id}.decision`), `allow ${r.nonce}`);
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify(FAST));
  assert.equal(await answered(s, bash({ command: 'npm publish', run_in_background: true })), 'queued', 'background mode is part of the call');
  for (const f of readdirSync(s.queue)) if (!f.startsWith(r.id)) rmSync(join(s.queue, f));
  assert.equal(await answered(s, bash({ command: 'npm publish', timeout: 600000 })), 'allow');
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify({ version: 1, timeoutSeconds: 1, pollMs: 50 }));
  const old = await deferred(s, call('npm publish'));
  const file = join(s.queue, `${old.id}.json`);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), expires: new Date(Date.now() - 1000).toISOString() }));
  writeFileSync(join(s.queue, `${old.id}.decision`), `allow ${old.nonce}`);
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify(FAST));
  assert.equal(await answered(s, call('npm publish')), 'queued', 'past its day');
});

test('a session not in the registry, or no session id, gets no output and nothing is queued', () => {
  const s = setup({ config: FAST });
  for (const input of [request('someone-else'), JSON.stringify({ hook_event_name: 'PermissionRequest', tool_name: 'Bash' }), '']) {
    const res = spawnSync(process.execPath, [BROKER], { env: s.env, input, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, '');
    assert.equal(existsSync(s.queue), false);
  }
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
  const s = setup();
  const { child, done } = start({ ...s.env, ONSCOPE_BROKER_TIMEOUT: '1' });
  const req = await pending(s.queue);
  assert.equal(Date.parse(req.expires) - Date.parse(req.created), 600000);
  child.kill('SIGTERM');
  await done;
});

test('the queue folder is private (0700); requests expired by both their time and their mtime are swept', async () => {
  const s = setup({ config: { version: 1, timeoutSeconds: 1, pollMs: 50 } });
  mkdirSync(s.queue, { mode: 0o755 });
  const put = (id, expires, mtime) => {
    writeFileSync(join(s.queue, `${id}.json`), JSON.stringify({ id, expires }));
    if (mtime) utimesSync(join(s.queue, `${id}.json`), mtime, mtime);
  };
  const old = '1700000000000-1';
  put(old, '2023-11-14T22:23:20+00:00', new Date('2023-11-14T22:13:20Z'));
  writeFileSync(join(s.queue, `${old}.decision`), 'deny\n');
  const live = '9999999999999-1';
  put(live, '2286-11-20T17:46:39+00:00');
  // A clock jump: the expiry says past, but the file was written just now. Not swept.
  const jumped = '1700000000001-2';
  put(jumped, '2023-11-14T22:23:20+00:00');
  const { done } = start(s.env);
  await waitFor(() => !existsSync(join(s.queue, `${old}.json`)));
  assert.equal(statSync(s.queue).mode & 0o777, 0o700);
  await done;
  assert.deepEqual(left(s.queue), [`${jumped}.json`, `${live}.json`]);
});

test('the sweep removes orphan decisions, old orphan temp files and requests that cannot be parsed or have no valid expiry; live ones stay', async () => {
  const s = setup({ config: { version: 1, timeoutSeconds: 1, pollMs: 50 } });
  mkdirSync(s.queue, { mode: 0o700 });
  const at = (f, text, mtime) => {
    writeFileSync(join(s.queue, f), text);
    if (mtime) utimesSync(join(s.queue, f), mtime, mtime);
  };
  const longAgo = new Date(Date.now() - 3_600_000);
  const live = '9999999999999-1';
  at(`${live}.json`, JSON.stringify({ id: live, expires: '2286-11-20T17:46:39+00:00' }));
  at(`${live}.decision`, 'deny\n');
  at(`.${live}.abc123.tmp`, 'allow x', longAgo); // the pane's temp file for a live request
  at('1700000000000-7.decision', 'deny\n'); // its request is gone
  at('.1700000000000-8.k3j2.tmp', 'deny', longAgo); // an old temp file with no request
  at('.1700000000000-9.json.123.456.tmp', '{}'); // a fresh temp file: a write may be in progress
  at('1700000000000-10.json', '{"id": "1700000000000-10", "expires":'); // cannot be parsed
  at('1700000000000-10.decision', 'deny\n');
  at('1700000000000-11.json', JSON.stringify({ id: '1700000000000-11', expires: 'soon' })); // expiry is NaN
  at('1700000000000-12.json', JSON.stringify({ id: '1700000000000-12' })); // no expiry
  const res = await start(s.env).done;
  assert.equal(decisionOf(res).behavior, 'deny', 'the request itself times out as usual');
  assert.deepEqual(left(s.queue), [`.1700000000000-9.json.123.456.tmp`, `.${live}.abc123.tmp`, `${live}.decision`, `${live}.json`].sort());
  for (const f of ['1700000000000-7.decision', '.1700000000000-8.k3j2.tmp', '1700000000000-10.json', '1700000000000-10.decision', '1700000000000-11.json', '1700000000000-12.json']) {
    assert.match(res.stderr, new RegExp(`onscope broker: swept ${f.replace(/\./g, '\\.')} \\(`), f);
  }
});

test('a sweep that cannot remove something logs it and still queues the request, which the owner can allow', async () => {
  const s = setup({ config: FAST });
  mkdirSync(join(s.queue, '1700000000000-7.decision'), { recursive: true }); // a folder: rmSync cannot remove it
  const tmp = join(s.queue, '.1700000000000-8.x.tmp');
  mkdirSync(tmp);
  const longAgo = new Date(Date.now() - 3_600_000);
  utimesSync(tmp, longAgo, longAgo);
  const { done } = start(s.env);
  const req = await pending(s.queue);
  writeFileSync(join(s.queue, `${req.id}.decision`), `allow ${req.nonce}`);
  const res = await done;
  assert.equal(decisionOf(res).behavior, 'allow');
  assert.match(res.stderr, /onscope broker: could not sweep 1700000000000-7\.decision \(/);
  assert.match(res.stderr, /onscope broker: could not sweep \.1700000000000-8\.x\.tmp \(/);
});

// Failure handling. S-b2 (2026-11-01): in a bg worker a hook that prints nothing or exits 1 leaves the
// request on a native dialog nobody can answer, and the worker hangs. So:
// - a session onscope started (registry entry, or its D/sessions/<id> marker) gets an explicit deny on
//   any error, never an allow;
// - any other session keeps getting no output (its own native dialog), never exit 2 (a block).
function assertNoOutput(res, label) {
  assert.equal(res.stdout, '', `${label}: must print nothing`);
  assert.notEqual(res.code ?? res.status, 2, `${label}: exit 2 would block`);
}

test('registered worker: broken config or queue answers an explicit deny', () => {
  const cases = {
    'broker.json is not JSON': setup({ config: '{' }),
    'broker.json timeout above 600 s': setup({ config: { version: 1, timeoutSeconds: 700, pollMs: 50 } }),
    'broker.json timeout not a number': setup({ config: { version: 1, timeoutSeconds: 'soon', pollMs: 50 } }),
  };
  const blocked = setup({ config: FAST });
  writeFileSync(blocked.queue, 'a file where the queue folder should be');
  cases['queue folder cannot be created'] = blocked;
  for (const [label, s] of Object.entries(cases)) {
    const res = spawnSync(process.execPath, [BROKER], { env: s.env, input: request(), encoding: 'utf8', timeout: 10000 });
    assert.equal(res.status, 0, `${label}: ${res.stderr}`);
    const d = decisionOf(res);
    assert.equal(d.behavior, 'deny', label);
    assert.match(d.message, /onscope broker/, label);
  }
});

test('session without a marker: broken config gives no output; a corrupt registry exits 1 with no output (native dialog)', () => {
  const bad = setup({ config: '{' });
  const res = spawnSync(process.execPath, [BROKER], { env: bad.env, input: request('someone-else'), encoding: 'utf8' });
  assertNoOutput(res, 'unknown session, bad config');
  assert.equal(res.status, 0);
  const corrupt = setup({ workers: '{"workers": [' });
  const res2 = spawnSync(process.execPath, [BROKER], { env: corrupt.env, input: request(), encoding: 'utf8' });
  assertNoOutput(res2, 'corrupt registry');
  assert.equal(res2.status, 1);
  assert.match(res2.stderr, /onscope broker/);
});

test('session with a marker: a corrupt registry or a missing entry answers deny, never a hang', () => {
  for (const workers of ['{"workers": [', { version: 1, workers: [] }]) {
    const s = setup({ workers, config: FAST });
    mkdirSync(join(s.data, 'sessions'), { recursive: true });
    writeFileSync(join(s.data, 'sessions', SESSION), '{}');
    const res = spawnSync(process.execPath, [BROKER], { env: s.env, input: request(), encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    const d = decisionOf(res);
    assert.equal(d.behavior, 'deny', JSON.stringify(workers));
    assert.match(d.message, /onscope broker/);
  }
  const s = setup({ config: FAST });
  const res = spawnSync(process.execPath, [BROKER], { env: s.env, input: request('../../etc/passwd'), encoding: 'utf8' });
  assert.equal(res.stdout, '', 'an id that is not a plain session id is never used as a path');
});

test('a broker killed while waiting (hook timeout) prints nothing and leaves no request', async () => {
  const s = setup({ config: FAST });
  const { child, done } = start(s.env);
  await pending(s.queue);
  child.kill('SIGTERM');
  const out = await done;
  assertNoOutput(out, 'SIGTERM');
  assert.deepEqual(readdirSync(s.queue), []);
});

test('node missing: the hook command is not found and the hook does not block', () => {
  const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
  const [group] = hooks.PermissionRequest;
  const [h] = group.hooks;
  assert.ok(h.onFailure === undefined || h.onFailure === 'continue', 'a failing broker must not block');
  assert.ok(h.timeout > 600, 'the hook timeout must sit above the broker timeout, so the broker answers first');
  const res = spawnSync(h.command, h.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', ROOT)), { env: { PATH: tempDir(), HOME: tempDir() }, input: request(), encoding: 'utf8' });
  assert.equal(res.error?.code, 'ENOENT');
});

test('the broker loads only node built-ins and scripts/lib at load, and approve.mjs only inside a function, so nothing can throw at load before its deny catch', () => {
  const src = readFileSync(BROKER, 'utf8');
  const statics = [...src.matchAll(/\bimport\s*(?:[^'"()]*?\bfrom\s*)?['"]([^'"]+)['"]/g)].map((m) => m[1]);
  const dynamics = [...src.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  const specs = [...statics, ...dynamics];
  assert.ok(statics.length > 0);
  for (const s of statics) assert.match(s, /^(node:|\.\/lib\/[a-z-]+\.mjs$)/, s);
  assert.doesNotMatch(src, /\bimport\s*\(\s*[^'"\s]/, 'no computed dynamic import');
  // #403: a push's carried yes and --watch read approvals.jsonl and the queue through the master's approve.mjs. A
  // dynamic import runs only inside a function (never at load), and serve's is inside the try that answers deny.
  // #561: a worker's push the push switch lets run reads the line through secret-scan.mjs and the switch through safety.mjs, inside a try that queues it.
  // #572: --watch reads the inboxes through the master's inbox-watch.mjs, imported inside the watch only.
  // PR care: --watch reads workers' PRs and serve reads the watch's state through pr-watch.mjs, inside functions only.
  for (const s of dynamics) assert.match(s, /^(\.\/lib\/[a-z-]+\.mjs|\.\/(?:safety|secret-scan|shell-words)\.mjs|\.\.\/skills\/master\/scripts\/lib\/(?:approve|inbox-watch|pr-watch)\.mjs)$/, s);
  for (const line of src.split('\n').filter((l) => /\bimport\s*\(/.test(l))) assert.match(line, /^\s+\S/, `a dynamic import at load: ${line}`);
  for (const lib of specs.filter((s) => s.startsWith('./lib/'))) {
    const inner = readFileSync(join(ROOT, 'scripts', lib), 'utf8');
    for (const m of inner.matchAll(/\bfrom\s*['"]([^'"]+)['"]/g)) assert.match(m[1], /^(node:|\.\/[a-z-]+\.mjs$)/, `${lib} -> ${m[1]}`);
  }
});

// Integrator item: a worker's request for the secret-scan ask (a commit or push the PreToolUse scan asks
// about) or for `safety.mjs set` / `preview` always waits for the owner. The broker's one allow of its own is a
// plain branch push in bypassPermissions riding on the owner's recorded yes (#403, tests/broker-reach.test.mjs): stray broker.json keys and the request's permission suggestions change nothing, no decision means
// deny, and the owner's allow adds no rule (no updatedPermissions), so the next request waits again.
test('safety.mjs set/preview and secret-scan asks from a worker always go to the owner', async () => {
  const safety = join(ROOT, 'scripts', 'safety.mjs');
  const commands = [`node ${safety} set push auto --yes`, `node ${safety} preview push auto`, 'git commit -m "add the api key"', 'git push origin main'];
  const config = { ...FAST, timeoutSeconds: 1, autoApprove: ['Bash(*)'], allow: ['Bash(*)'], permissions: { allow: ['Bash(*)'] } };
  const input = (command) => JSON.stringify({
    hook_event_name: 'PermissionRequest', session_id: SESSION, cwd: '/w', tool_name: 'Bash', tool_input: { command },
    permission_suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: command }], behavior: 'allow', destination: 'session' }],
  });
  for (const command of commands) {
    const s = setup({ config });
    const { done } = start(s.env, input(command));
    const req = await pending(s.queue);
    assert.equal(req.input.command, command, 'queued for the owner as it is');
    const d = decisionOf(await done);
    assert.equal(d.behavior, 'deny', `${command}: no owner decision is never an allow`);
    assert.match(d.message, /waiting for approval/);
  }
  for (const command of commands) {
    const s = setup({ config: { ...config, timeoutSeconds: 30 } });
    const first = start(s.env, input(command));
    const req = await pending(s.queue);
    writeFileSync(join(s.queue, `${req.id}.decision`), `allow ${req.nonce}\n`);
    assert.deepEqual(decisionOf(await first.done), { behavior: 'allow' }, 'the allow carries no updatedPermissions');
    const again = start(s.env, input(command));
    const next = await pending(s.queue);
    assert.notEqual(next.nonce, req.nonce);
    writeFileSync(join(s.queue, `${next.id}.decision`), 'deny\n');
    assert.equal(decisionOf(await again.done).behavior, 'deny', `${command}: the next request waits for the owner again`);
  }
});

// Same rule as orchestrated() in safety-confirm.mjs: a registry that is not {workers: [objects]} is malformed,
// and a malformed registry is handled like one that cannot be read, never as an exception from a lookup.
test('a registry with non-object entries: deny for a marked session, no output for an unmarked one', () => {
  const entry = { name: 'worker-1', session: SESSION, master: 'm', repo: 'demo-api', worktree: '/w', thread: 'thread:demo', started: '2026-11-01T10:00:00+07:00' };
  for (const workers of [{ version: 1, workers: [null] }, { version: 1, workers: [entry, null] }, { version: 1, workers: ['worker-1'] }, { version: 1, workers: 'worker-1' }, { version: 1, workers: {} }]) {
    const label = JSON.stringify(workers.workers);
    const s = setup({ workers, config: FAST });
    const free = spawnSync(process.execPath, [BROKER], { env: s.env, input: request(), encoding: 'utf8' });
    assert.equal(free.stdout, '', `unmarked, ${label}: native dialog`);
    assert.match(free.stderr, /onscope broker: .*workers\.json is malformed/, label);
    assert.doesNotMatch(free.stderr, /TypeError|is not a function|Cannot read/, label);
    mkdirSync(join(s.data, 'sessions'), { recursive: true });
    writeFileSync(join(s.data, 'sessions', SESSION), '{}');
    const res = spawnSync(process.execPath, [BROKER], { env: s.env, input: request(), encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    const d = decisionOf(res);
    assert.equal(d.behavior, 'deny', label);
    assert.match(d.message, /workers\.json is malformed/, label);
    assert.equal(existsSync(s.queue), false, `${label}: nothing queued`);
  }
});

// #489: Monitor kills a command at its timeout_ms (default 5 minutes, at most 30). The master's watch must name
// timeout_ms, and the broker's default watch must end before that cap, so the broker's own `watch stopped` line ends
// the stream (one wake) rather than racing Monitor's expiry notice.
test("--watch by default stops before Monitor's 30-minute cap, and step 5 runs it with that cap (#489)", async () => {
  const s = setup();
  // #545: the watch prints no start line; the run shows it starts quietly.
  const child = spawn(process.execPath, [BROKER, '--watch'], { env: s.env });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  const closed = new Promise((r) => child.on('close', (code) => r(code)));
  await new Promise((r) => setTimeout(r, 1500));
  child.kill('SIGTERM');
  assert.notEqual(await closed, 2, 'the default --watch is no usage error');
  assert.equal(out, '', 'a watch with an empty queue prints nothing until it stops');
  // Importing broker.mjs would run its hook on this process's stdin, so the constant is read from the source, with
  // the line that makes it the default when no --for is given.
  const src = readFileSync(BROKER, 'utf8');
  const secs = Number(src.match(/\bconst WATCH_SECONDS = ([\d_]+)/)?.[1].replaceAll('_', ''));
  assert.match(src, /rest\.length === 0 \? \(once \? ONCE_SECONDS : WATCH_SECONDS\) :/, 'a --watch with no --for runs WATCH_SECONDS');
  assert.ok(secs < 1800 && secs >= 1700, `default watch ${secs} s, Monitor caps at 1800 s`);
  const step5 = readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8').split('\n').find((l) => l.startsWith('5. **Watch the broker**'));
  // #550: the main form is --once under a background Bash (no 30-minute cap); Monitor is the fallback.
  assert.match(step5, /`node \$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/broker\.mjs --watch --once` with the Bash tool and `run_in_background: true`/, 'step 5 runs --once in the background');
  assert.match(step5, /start it again the same way at once, with no chat text/, 'step 5 re-arms it silently');
  assert.match(step5, /`timeout_ms: 1800000`/, "step 5 names Monitor's timeout_ms at its cap");
  assert.match(step5, /expiry notice/, "step 5 says what to do on Monitor's expiry notice");
});
