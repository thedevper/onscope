import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { withLock } from '../scripts/lib/lock.mjs';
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
  writeFileSync(join(data, 'safety.json'), JSON.stringify({ version: 1, switches: { global: { approvals: 'ask' } }, log: [] })); // approvals ask, stored: the default is judge (#1302).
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
const left = (queue) => readdirSync(queue).sort();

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

// Owner 2026-11-27: no deferral (#571 removed). An unanswered request is a plain deny that sends the worker to the
// master, and it leaves the queue.
test('no decision before the timeout denies, tells the worker to ask the master in its thread, and removes the request', async () => {
  const s = setup({ config: { version: 1, timeoutSeconds: 1, pollMs: 50 } });
  const t0 = Date.now();
  const b = start(s.env);
  await pending(s.queue);
  const out = await b.done;
  assert.ok(Date.now() - t0 >= 1000);
  assert.equal(out.code, 0, out.stderr);
  const d = decisionOf(out);
  assert.equal(d.behavior, 'deny');
  assert.match(d.message, /No answer from the owner within 1 s, so this call did not run.*ask the master in your thread \(waiting_on_owner\)/);
  assert.doesNotMatch(d.message, /deferred/);
  assert.deepEqual(readdirSync(s.queue), []);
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

test('the sweep removes orphan decisions, old orphan temp files and requests that cannot be parsed, have no valid expiry or were deferred; live ones stay', async () => {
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
  at('1700000000000-13.json', JSON.stringify({ id: '1700000000000-13', expires: '2286-11-20T17:46:39+00:00', deferred: '2026-11-26T10:00:00Z' })); // deferred before #571 was removed
  at('1700000000000-13.decision', 'allow x\n');
  const res = await start(s.env).done;
  assert.equal(decisionOf(res).behavior, 'deny', 'the request itself times out as usual');
  assert.deepEqual(left(s.queue), [`.1700000000000-9.json.123.456.tmp`, `.${live}.abc123.tmp`, `${live}.decision`, `${live}.json`].sort());
  for (const f of ['1700000000000-7.decision', '.1700000000000-8.k3j2.tmp', '1700000000000-10.json', '1700000000000-10.decision', '1700000000000-11.json', '1700000000000-12.json', '1700000000000-13.json', '1700000000000-13.decision']) {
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
  // #573: the go and --watch read approvals.jsonl and the queue through the master's approve.mjs. A
  // dynamic import runs only inside a function (never at load), and serve's is inside the try that answers deny.
  // #561: a worker's push the push switch lets run reads the line through secret-scan.mjs and the switch through safety.mjs, inside a try that queues it.
  // #572: --watch reads the inboxes through the master's inbox-watch.mjs, imported inside the watch only.
  // --watch reads workers' PRs through pr-watch.mjs, inside the watch only.
  // #766: approvals auto reads the gates through gate.mjs, inside a try that queues the request.
  // #823: a request denied unanswered is written to the missed ledger through missed.mjs, inside serve's try.
  // Change watch: --watch reads default-branch CI and dead workers through change-watch.mjs, inside the watch only.
  // The start queue: --watch looks at it through start-gate.mjs, inside the watch only.
  // #1167: --watch reads workers' context through the master's cost.mjs contextWatch, inside the watch only.
  // #1375: --watch reads the workers that stopped through worker-stall.mjs, inside the watch only.
  // docs/design/any-session.md, PR 3: --watch reads a recorded session's own news through session-notice.mjs, inside the watch only.
  for (const s of dynamics) assert.match(s, /^(\.\/lib\/[a-z-]+\.mjs|\.\/(?:safety|secret-scan|shell-words|delete-match|gate|missed|session-notice)\.mjs|\.\.\/skills\/master\/scripts\/cost\.mjs|\.\.\/skills\/master\/scripts\/lib\/(?:approve|inbox-watch|pr-watch|change-watch|start-gate|worker-stall|waiting)\.mjs)$/, s);
  for (const line of src.split('\n').filter((l) => /\bimport\s*\(/.test(l))) assert.match(line, /^\s+\S/, `a dynamic import at load: ${line}`);
  for (const lib of specs.filter((s) => s.startsWith('./lib/'))) {
    const inner = readFileSync(join(ROOT, 'scripts', lib), 'utf8');
    for (const m of inner.matchAll(/\bfrom\s*['"]([^'"]+)['"]/g)) assert.match(m[1], /^(node:|\.\/[a-z-]+\.mjs$)/, `${lib} -> ${m[1]}`);
  }
});

// Integrator item: a worker's request for the secret-scan ask (a commit or push the PreToolUse scan asks
// about) or for `safety.mjs set` / `preview` always waits for the owner. The broker's one allow of its own is a
// worker's own push in bypassPermissions (tests/broker-reach.test.mjs): stray broker.json keys and the request's permission suggestions change nothing, no decision means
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
    assert.match(d.message, /No answer from the owner/);
  }
  for (const command of commands) {
    const s = setup({ config: { ...config, timeoutSeconds: 30 } });
    const first = start(s.env, input(command));
    const req = await pending(s.queue);
    writeFileSync(join(s.queue, `${req.id}.decision`), `allow ${req.nonce}\n`);
    // #1132: a push to main is a merge, which runs only on the master's go: the owner's allow denies it, saying so.
    if (command === 'git push origin main') {
      const held = decisionOf(await first.done);
      assert.equal(held.behavior, 'deny', command);
      assert.match(held.message, /a merge runs only on the master's recorded go/);
      continue;
    }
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
  // a master's Bash sets CLAUDE_CODE_SESSION_ID (#844: without it the watch prints its stall-off line)
  const child = spawn(process.execPath, [BROKER, '--watch'], { env: { CLAUDE_CODE_SESSION_ID: '2ad12f4c-0000-4000-8000-0000000000aa', ONSCOPE_MASTER: s.data, ...s.env } });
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
  assert.match(step5, /`node "\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/broker\.mjs" --watch --once` with the Bash tool and `run_in_background: true`/, 'step 5 runs --once in the background');
  assert.match(step5, /start it again the same way at once, with no chat text/, 'step 5 re-arms it silently');
  assert.match(step5, /`timeout_ms: 1800000`/, "step 5 names Monitor's timeout_ms at its cap");
  assert.match(step5, /expiry notice/, "step 5 says what to do on Monitor's expiry notice");
});

// #782: a worker's push of its own branch chained with read-only steps (`git push origin fix/x 2>&1 | tail -1; git
// rev-parse --short origin/fix/x`) went to the owner, while the plain push runs. The broker's allow answers the whole
// call, so it lets such a chain run only when every step after the push reads and nothing else: any other step still
// goes to the pane.
const gitT = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, stdio: 'ignore', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
function chainSetup() {
  const wt = tempDir();
  gitT(wt, 'init', '-q', '-b', 'main');
  gitT(wt, 'commit', '-q', '--allow-empty', '-m', 'init');
  gitT(wt, 'switch', '-q', '-c', 'fix/demo');
  gitT(wt, 'update-ref', 'refs/remotes/origin/main', 'main');
  gitT(wt, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  const s = setup({ config: FAST, workers: { version: 1, workers: [{ name: 'worker-1', session: SESSION, master: 'm', repo: 'demo-api', worktree: wt, thread: 'thread:demo', started: '2026-11-01T10:00:00+07:00' }] } });
  return { ...s, wt };
}
const chainInput = (s, command, cwd = s.wt) => JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: SESSION, cwd, permission_mode: 'bypassPermissions', tool_name: 'Bash', tool_input: { command } });
// Owner 2027-01-01: a line of a list below that the broker cannot read or split: refused at once with how to write it, where the
// others wait for the owner (tests/broker-unread.test.mjs).
const TOLD = /^This call did not run, and the owner was not asked\. The guard cannot read it as written/;
const told = new Set();
const now = (c) => (told.add(c), c);
const want = (c) => (told.has(c) ? 'told' : 'queued');
async function chainOutcome(s, command, cwd = s.wt) {
  const b = start(s.env, chainInput(s, command, cwd));
  let ended;
  b.done.then((o) => (ended = o));
  const file = await waitFor(() => ended || (existsSync(s.queue) && readdirSync(s.queue).find((f) => f.endsWith(`-${b.child.pid}.json`))), 120_000); // as broker-reach's STUCK: a loaded runner
  if (typeof file === 'string') {
    b.child.kill('SIGTERM');
    await b.done;
    return 'queued';
  }
  const d = decisionOf(ended);
  return TOLD.test(d.message) ? 'told' : d.behavior;
}
test('#782: a worker\'s own push followed only by read-only steps runs, recorded as the switch\'s', async () => {
  const s = chainSetup();
  const lines = [
    'git push origin fix/demo 2>&1 | tail -1; git rev-parse --short origin/fix/demo',
    'git push origin fix/demo && git log --oneline -1',
    `cd ${s.wt} && git push -u origin fix/demo 2>&1 | tail -3; git status --short; git -C ${s.wt} rev-parse HEAD`,
    'git push -q origin fix/demo; git diff --stat origin/main | tail -n 5; git show -s --format=%h HEAD',
    'git push --force-with-lease origin fix/demo 2>&1 | tail -2 && git log -1 | head -3',
  ];
  for (const c of lines) assert.equal(await chainOutcome(s, c), 'allow', c);
  const recs = readFileSync(join(s.data, 'approvals.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(recs.map((r) => [r.by, r.proof]), lines.map((c, i) => ['switch', i === 4 ? 'own-lease' : 'push-auto']));
});
test('#782: a chained own push with any step that passes no rule of its own still goes to the owner', async () => {
  const s = chainSetup();
  const own = 'git push origin fix/demo';
  for (const c of [
    `${own}; rm -rf tmp`,
    `${own} && curl -s https://example.com`,
    `${own}; git push origin main`,
    `${own}; git rev-parse HEAD && git push origin main`,
    now(`${own} && node scripts/x.mjs`),
    `${own}; git log $(rm -rf tmp)`,
    `${own}; git log -1 \`rm -rf tmp\``,
    now(`${own}; git log -po tmp/x`),
    now(`${own}; git diff --output=tmp/x`),
    now(`${own}; git show --ou=tmp/x HEAD`),
    now(`${own}; git -c core.pager=sh log`),
    now(`${own}; GIT_EXTERNAL_DIFF=sh git diff`),
    now(`${own}; git log -1 | sh`),
    now(`${own}; git status &`),
    now(`${own} || git status`),
    now(`${own}; git log {-1,HEAD}`),
    now(`${own}; git log *`),
    `${own}; git branch -D main`,
    // a quoted -C folder whose name holds a space and a read's name: the joined words read as `-C ./a status`, while
    // git takes the folder whole and runs the next word as its command
    now(`${own}; git -C "./a status" -c "alias.z=!rm -rf tmp" z`),
    `${own}; git -C './a log' push origin main`,
    // a blank other than a space, which the shell keeps inside the word while shellWords splits on it
    ...['\u00a0', '\r', '\f', '\v', '\t', '\u2003', '\u3000', '\ufeff', '\u2028'].map((b) => now(`${own}; git -C a${b}status -c "alias.z=!git push origin main" z`)),
    // shellWords reads a quoted or escaped digit before < or > as a file descriptor, and >&<word> as a dup, where the
    // shell keeps the word and writes the file (master review round 2)
    now(`${own}; git -C "1"</dev/null --work-tree log push origin main`),
    now(`${own}; git -C '1'</dev/null --work-tree log push origin main`),
    now(`${own}; git -C '1'>&2 -C status -c "alias.z=!rm -rf tmp" z`),
    now(`${own}; git -C \\1</dev/null --work-tree log push origin main`),
    now(`${own}; git show -s --format=%h HEAD >&2file`),
    now(`${own}; git show -s --format=%h HEAD 1>&2file`),
    now(`${own}; git log -1 >&-x`),
    now(`${own}; git log -1 >&1/../x`),
    now(`${own}; git show -s HEAD 2>&1file`),
    now(`${own} | git log`),
    now(`${own}; git log $X`),
    now(`${own}; git log <<< x`),
    now(`${own}; (git status)`),
    now(`${own}; "tail -1"`),
    now(`${own}; tail -1`), // no pipe before it: reads the call's own stdin
    now(`${own}; git status & git log`),
    now(`git rev-parse HEAD; ${own}`),
    'git push origin main; git rev-parse HEAD',
    'git push origin fix/other; git rev-parse HEAD',
  ]) assert.equal(await chainOutcome(s, c), want(c), c);
  assert.equal(await chainOutcome(s, `${own}; git log -1 > tmp/x`), 'deny'); // #1201: told to split at once
  assert.equal(existsSync(join(s.data, 'approvals.jsonl')) ? readFileSync(join(s.data, 'approvals.jsonl'), 'utf8').trim() : '', '');
});

// #766: the owner's approvals auto switch: a routine request is allowed at once and recorded, a gate request still
// waits in the pane, and with the stored ask of setup() every request waits.
function approvalsSetup(to) {
  const s = chainSetup();
  // The gate reads a package script from the worktree's package.json.
  writeFileSync(join(s.wt, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
  if (to) {
    const at = '2026-11-01T10:00:00+07:00';
    const log = [{ at, scope: 'global', line: 'approvals', from: 'ask', to, by: 'owner yes', request: '0123456789abc766' }];
    writeFileSync(join(s.data, 'safety.json'), JSON.stringify({ version: 1, switches: { global: { approvals: 'auto' } }, log }));
    writeFileSync(join(s.data, 'safety.confirmed.json'), JSON.stringify({ marks: log.map(({ scope, line, request }) => ({ at, scope, line, to, request, used: true, usedAt: at })) }));
  }
  return s;
}
const records = (s) => (existsSync(join(s.data, 'approvals.jsonl')) ? readFileSync(join(s.data, 'approvals.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
test('#766: approvals auto allows a routine request at once and records it; a gate request still waits', async () => {
  const s = approvalsSetup('auto');
  for (const c of ['npm test 2>&1 | tail -5', 'git commit -m "fix: x"']) assert.equal(await chainOutcome(s, c), 'allow', c);
  for (const c of ['rm -rf build', 'git push origin main', 'npm publish', 'curl -d x=1 https://hooks.example.com/x']) assert.equal(await chainOutcome(s, c), want(c), c);
  const recs = records(s);
  assert.deepEqual(recs.map((r) => [r.worker, r.by, r.proof, r.decision, r.what]), [
    ['worker-1', 'switch', 'approvals-auto', 'allow', 'Bash: npm test 2>&1 | tail -5'],
    ['worker-1', 'switch', 'approvals-auto', 'allow', 'Bash: git commit -m "fix: x"'],
  ]);
  assert.ok(recs.every((r) => r.id), 'each line has its id');
});
test('#766: approvals auto reads a write against the worker\'s worktree, not the folder the request runs in', async () => {
  const s = approvalsSetup('auto');
  // Run from the folder above the worktree, a write there is inside the request's folder but outside the worktree
  // (the broker only decides; nothing runs).
  // (#846 item 10: touch waits as an unknown program anywhere; echo with a redirect is a listed shape, so only the
  // folder can make it wait.)
  assert.equal(await chainOutcome(s, 'echo x > never-written.txt', dirname(s.wt)), 'queued');
  assert.equal(await chainOutcome(s, 'echo x > tmp-written.txt', s.wt), 'allow');
  assert.equal(await chainOutcome(s, 'npm test', s.wt), 'allow');
  // A package folder outside the worktree: routine were the request's folder read as the worktree.
  const other = tempDir();
  writeFileSync(join(other, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
  assert.equal(await chainOutcome(s, 'npm test', other), 'queued');
});
test('#766: a push ownPush refuses is not allowed by approvals auto', async () => {
  const s = approvalsSetup('auto');
  // The branch tracks main and push.default is upstream: git push origin HEAD would update main.
  gitT(s.wt, 'config', 'branch.fix/demo.remote', 'origin');
  gitT(s.wt, 'config', 'branch.fix/demo.merge', 'refs/heads/main');
  gitT(s.wt, 'config', 'push.default', 'upstream');
  assert.equal(await chainOutcome(s, 'git push origin HEAD'), 'queued');
});
test('#766: with approvals ask, an unconfirmed switch, or one whose end has passed, a routine request waits', async () => {
  for (const s of [approvalsSetup(), approvalsSetup('auto until 2020-01-01T00:00')]) assert.equal(await chainOutcome(s, 'npm test'), 'queued');
  const s = approvalsSetup('auto');
  rmSync(join(s.data, 'safety.confirmed.json'));
  assert.equal(await chainOutcome(s, 'npm test'), 'queued', 'a switch the owner did not confirm counts for nothing');
});
test('#766: a worker entry with no worktree gets no approvals auto allow', async () => {
  const s = approvalsSetup('auto');
  const reg = JSON.parse(readFileSync(join(s.data, 'workers.json'), 'utf8'));
  delete reg.workers[0].worktree;
  writeFileSync(join(s.data, 'workers.json'), JSON.stringify(reg));
  // Run from its own folder, which would read as inside were the request's folder taken for the worktree.
  assert.equal(await chainOutcome(s, 'npm test', s.wt), 'queued');
});
test('#766: an error on the approvals auto path queues the request', async () => {
  const s = approvalsSetup('auto');
  // The log cannot be written (a folder in its place): the allow is never sent unrecorded.
  mkdirSync(join(s.data, 'approvals.jsonl'));
  assert.equal(await chainOutcome(s, 'npm test'), 'queued');
});

// #823, PR #982 code-review: the owner's re-offer allow is used by the re-run even when a switch would allow that call
// itself, so the allow is never left unused to show its row again 30 minutes after the call ran.
test('#823: a re-run the approvals switch would allow uses the owner\'s re-offer allow first', async () => {
  const s = approvalsSetup('auto');
  const { callKey, recordMissed } = await import('../scripts/missed.mjs');
  const command = 'npm test 2>&1 | tail -5';
  const key = callKey('Bash', { command }, s.wt);
  recordMissed(s.data, { at: new Date(Date.now() - 60_000).toISOString(), worker: 'worker-1', id: 'miss-1', what: `Bash: ${command}`, why: 'no answer within 600 s', key, tool: 'Bash', input: { command }, cwd: s.wt });
  writeFileSync(join(s.data, 'missed-answers.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), id: 'miss-1', worker: 'worker-1', key, decision: 'allow', by: 'owner', via: 'pane' })}\n`);
  assert.equal(await chainOutcome(s, command), 'allow');
  const answers = readFileSync(join(s.data, 'missed-answers.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(answers.slice(1).map((l) => [l.id, l.used]), [['miss-1', true]]);
  assert.deepEqual(records(s).map((r) => [r.by, r.proof, r.carried]), [['owner', 're-offer', 'miss-1']]);
});

// #1011: three lines a worker sent one night, each waited 600 s for the owner and was denied with no hint. Measured in
// the worker's transcript: each held its own push with other steps (sed, rm, a commit, a check, the --checks node call)
// around it, and only the push asks (the worker's `Bash(git push *)` ask rule; a sed -i or a commit chained with `;`
// raised no request in a headless bypassPermissions probe). Through the broker each line waits, the push alone runs, and
// the deny tells the worker to run the push as its own call and the rest as their own calls.
const INCIDENT_1011 = [
  now('git push --force-with-lease origin fix/demo 2>&1 | tail -2; node /x/bin/worker.mjs --checks'),
  now('git commit -qam "test(a): b\n\nCo-Authored-By: A <a@example.com>"; timeout 280 node scripts/done-check.mjs -- node --test t.mjs 2>&1 | grep -E "done-check"; git push origin fix/demo 2>&1 | tail -1; node /x/bin/worker.mjs --checks'),
  'sed -i.bak \'s/a cap/the cap/\' docs/f.md; rm docs/f.md.bak; git diff --stat; git commit -qam "m"; git push origin fix/demo 2>&1 | tail -1',
];
test('#1011: an own push chained with other steps waits, the push alone runs, and the deny says to split it', async () => {
  const s = chainSetup();
  for (const c of INCIDENT_1011) assert.equal(await chainOutcome(s, c), want(c), c);
  for (const c of ['git push --force-with-lease origin fix/demo 2>&1 | tail -2', 'git push origin fix/demo 2>&1 | tail -1']) assert.equal(await chainOutcome(s, c), 'allow', c);
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify({ version: 1, timeoutSeconds: 1, pollMs: 50 }));
  for (const c of INCIDENT_1011) {
    const d = decisionOf(await start(s.env, chainInput(s, c)).done);
    assert.equal(d.behavior, 'deny', c);
    if (told.has(c)) assert.match(d.message, TOLD, c);
    if (told.has(c)) assert.match(d.message, /Send your own push as its own Bash call, word for word: `git push /, c);
    // With a gate beside it the line still waits, and the answer says to split it.
    const gated = told.has(c) ? decisionOf(await start(s.env, chainInput(s, `${c}; rm -rf build`)).done) : d;
    assert.match(gated.message, /No answer from the owner within 1 s, so this call did not run\./, c);
    assert.ok(gated.message.includes('This line joins your own push with other steps, so as one line it needs the owner; your own push as its own call runs unasked. Run the push alone (`git push <its words> 2>&1 | tail -N`) and each other step (a commit, an edit, a check) as its own call now, with no `;`, `&&` or pipe joining them, instead of waiting or sending this line again. A step that still waits as its own call goes to the master in your thread.'), `${c}: ${d.message}`);
    assert.doesNotMatch(gated.message, /Do not run it again unasked/, c);
  }
  // No hint where splitting would not make it run: no push, another branch's push, a push in a form the step match reads
  // past (git -c), or a push cut from a cd, pushd or GIT_DIR that has it run in another folder or repo (a folder inside
  // the worktree, so only that guard stops it).
  mkdirSync(join(s.wt, 'sub'));
  for (const c of ['npm publish', 'git push origin main; git status --short', 'git push origin fix/demo; git -c a.b=c push origin main', now('cd sub && git push origin fix/demo; npm test'), now('pushd sub && git push origin fix/demo; npm test'), now(`GIT_DIR=${s.wt}/.git git push origin fix/demo; npm test`)]) {
    assert.doesNotMatch(decisionOf(await start(s.env, chainInput(s, c)).done).message, /joins your own push/, c);
  }
  // A line the push switch reads whole (all git steps, pushRunsBySwitch) names the step that waits (#1255), and never sends
  // the worker to the master for it.
  const d = decisionOf(await start(s.env, chainInput(s, 'git push origin fix/demo; git reset main')).done);
  assert.match(d.message, /^the joined line asks: "git reset main" is no part a push line takes unasked .*: send the push as its own call\. No answer/);
  assert.doesNotMatch(d.message, /Once the master has done/);
  assert.doesNotMatch(d.message, /joins your own push/);
});

// The answer to `command` with the owner's allow pressed on it: a merge call is denied all the same (#1132).
async function pressedOutcome(s, command, cwd = s.wt) {
  const b = start(s.env, chainInput(s, command, cwd));
  let ended;
  b.done.then((o) => (ended = o));
  const file = await waitFor(() => ended || (existsSync(s.queue) && readdirSync(s.queue).find((f) => f.endsWith(`-${b.child.pid}.json`))), 120_000);
  if (typeof file === 'string') writeFileSync(join(s.queue, file.replace(/json$/, 'decision')), `allow ${JSON.parse(readFileSync(join(s.queue, file), 'utf8')).nonce}`);
  return decisionOf(await b.done);
}
test('#1491: a push with no branch written out is held as a merge once the line moved to another folder', async () => {
  const s = chainSetup();
  mkdirSync(join(s.wt, 'sub'));
  mkdirSync(join(s.wt, 'nested')); // a repo of its own inside the worktree
  gitT(join(s.wt, 'nested'), 'init', '-q', '-b', 'fix/other');
  for (const c of [
    now('cd ../example-app && git push'), now('cd ../example-app && git push origin HEAD'), now('chdir ../example-app; git push'), now('pushd ../example-app && git push -q'), now('popd; git push'),
    now('GIT_DIR=../example-app/.git git push origin HEAD'), now('GIT_WORK_TREE=../example-app git push'), now('env GIT_DIR=../example-app/.git git push'), now('export GIT_DIR=../example-app/.git; git push'),
    now('eval "cd ../example-app"; git push'), now('source ./go.sh && git push'), now('. ./go.sh && git push'), now('env -C ../example-app git push'), now('env --chdir=../example-app git push'), now('sudo -D ../example-app git push'),
    now('cd sub && cd ../.. && git push'), now('cd .. && git push'), now('cd "$APP" && git push'), now('cd $(cat where) && git push'), now('cd - && git push'), now('cd && git push'), 'cd nested && git push', now('cd sub; eval "x"; git push'),
    // A ( ) that closed between two steps, or that the gap does not tell, never brings the line back (review of #1504).
    now(`cd ../example-app && (cd ${s.wt} && (true)) && (git push)`), now('cd ../example-app # (see a)\ngit push'), now('(cd ../example-app; echo ":) :(" $(true); git push)'), now('(cd ../example-app; cat <<E\n:) (\nE\ngit push)'),
    // Nor is a branch the shell fills in, or @, written out.
    now('cd ../example-app && git push origin "$(git branch --show-current)"'), now('cd ../example-app && git push origin "$B"'), now('cd ../example-app && git push origin "HEAD:$B"'), now('cd ../example-app && git push origin @'),
    now('env -C ../example-app git push cd'), now('sudo -D ../example-app git push -o cd origin HEAD'), now('GIT_DIR=../example-app/.git cd ../example-app; git push'), // a word cd hides no other move
    now('(cd sub && ls) && (cd .. && git push)'), now('(cd ../example-app && git push)'), now('{ cd ../example-app; git push; }'), now('if cd ../example-app; then git push; fi'),
  ]) {
    const d = await pressedOutcome(s, c);
    if (told.has(c)) {
      assert.match(d.message, TOLD, c);
      continue;
    }
    assert.equal(d.behavior, 'deny', c);
    assert.match(d.message, /no branch written out.*git push origin <branch>.* a merge runs only on the master's recorded go/, c);
  }
});
test('#1491: a push with its branch written out, or with no move out of its own worktree, is answered as before', async () => {
  const s = chainSetup();
  mkdirSync(join(s.wt, 'sub'));
  for (const c of [
    now('git push'), 'git push origin HEAD', now('git status && git push'), now(`cd ${s.wt} && git push`), now('GIT_TRACE=0 git push'), now('git push; cd sub'),
    now('(export A=1); (git push)'), now('(cd ../example-app && (true)) && (git push)'), now('git commit -m cd && git push'), now('echo cd && git push'),
    'git push origin @', now('git push origin "$B"'), now('cd ../example-app && git push origin "$B:fix/demo"'),
    now('cd sub && git push origin fix/demo'), now('GIT_DIR=.git git push origin fix/demo'), now('env -C sub git push origin HEAD:fix/demo'),
    now('cd sub && git push'), now('cd ./sub && git push origin HEAD'), now(`cd ${s.wt}/sub && npm test && git push`), now('pushd sub && git push'), now('cd sub && npm test && cd .. && git push'), now(`cd ../example-app && ls; cd ${s.wt} && git push`), now(`cd ../example-app; git -C ${s.wt} push`),
    now('(cd ../example-app && npm test) && git push'), now('(cd sub && npm test) && git push'), now('X=$(cd sub && pwd); git push'), // the move ends with its subshell
  ]) {
    const d = await pressedOutcome(s, c);
    if (told.has(c)) assert.match(d.message, TOLD, c);
    else assert.equal(d.behavior, 'allow', c);
  }
  assert.match((await pressedOutcome(s, `cd ${s.wt} && git push`, join(s.wt, 'sub'))).message, TOLD, 'back to the top of its own worktree: a bare push git would refuse');
  assert.match((await pressedOutcome(s, 'cd sub && git push origin main')).message, /^a push to main is a merge/);
  gitT(s.wt, 'switch', '-q', 'main');
  for (const c of ['git push origin HEAD', 'git push origin @']) assert.match((await pressedOutcome(s, c)).message, /^a push to main is a merge/, c);
});

test('#1488: the watch says a request queue it cannot read, once, and still says its other lines', async () => {
  const s = setup({ config: { ...FAST, inboxPollMs: 50, inboxGraceSeconds: 0, prWatch: false } });
  writeFileSync(s.queue, ''); // a file: ENOTDIR
  mkdirSync(join(s.data, 'inbox'));
  writeFileSync(join(s.data, 'inbox', '.master.jsonl'), `${JSON.stringify({ id: 'm-2', at: '2026-01-01T00:00:00.000Z', from: 'other', text: 'done' })}\n`);
  const child = spawn(process.execPath, [BROKER, '--watch', '--for', '5'], { env: { ONSCOPE_MASTER: s.data, ...s.env } });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  const code = await new Promise((r) => child.on('close', r));
  assert.equal(code, 0);
  assert.equal(out.match(/^READ FAILED: the request queue .*queue could not be read \(ENOTDIR\).*$/gm)?.length, 1, out);
  assert.match(out, /report m-2 from other/);
});
test('#1488: the watch shows the requests beside a request file it cannot read, and names that file', async () => {
  const s = setup({ config: { ...FAST, prWatch: false } });
  const row = (id) => writeFileSync(join(s.queue, `${id}.json`), JSON.stringify({ id, worker: 'worker-1', nonce: 'a'.repeat(32), tool: 'Bash', input: { command: 'npm publish' }, expires: new Date(Date.now() + 600_000).toISOString() }));
  mkdirSync(join(s.queue, '2-2.json'), { recursive: true }); // EISDIR
  row('1-1');
  row('3-3');
  const child = spawn(process.execPath, [BROKER, '--watch', '--for', '3'], { env: { ONSCOPE_MASTER: s.data, ...s.env } });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  await new Promise((r) => child.on('close', r));
  for (const re of [/^worker-1 1-1 request/gm, /^worker-1 3-3 request/gm, /^READ FAILED: the request file .*2-2\.json could not be read \(EISDIR\)/gm]) assert.equal(out.match(re)?.length, 1, `${re}: ${out}`);
});

// A worker "refund" on a pushed branch, for the PR watch; returns an empty folder for a fake gh.
function prWorker(s) {
  const wt = join(s.home, 'wt');
  const git = (...a) => execFileSync('git', ['-C', wt, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { env: s.env });
  mkdirSync(wt);
  git('init', '-q', '-b', 'feat/x');
  git('commit', '-q', '--allow-empty', '-m', 'one');
  git('remote', 'add', 'origin', 'https://github.com/acme/app.git');
  git('update-ref', 'refs/remotes/origin/feat/x', 'HEAD');
  git('branch', '-q', '--set-upstream-to=origin/feat/x');
  writeFileSync(join(s.data, 'workers.json'), JSON.stringify({ version: 1, workers: [{ name: 'refund', kind: 'bg', session: 's1', worktree: wt }] }));
  const bin = join(s.home, 'bin');
  mkdirSync(bin);
  return bin;
}

test('#1362: a --once that ends before its first PR read lands keeps the PR lines it already said', async () => {
  const s = setup({ config: FAST });
  const bin = prWorker(s);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexec sleep 12\n', { mode: 0o755 });
  writeFileSync(join(s.data, 'watch-seen.json'), JSON.stringify(['pr-event:m-1', 'pr-red:refund:abc']));
  mkdirSync(join(s.data, 'inbox'));
  writeFileSync(join(s.data, 'inbox', '.master.jsonl'), `${JSON.stringify({ id: 'm-2', at: '2026-01-01T00:00:00.000Z', from: 'other', text: 'done' })}\n`);
  const child = spawn(process.execPath, [BROKER, '--watch', '--once', '--for', '10'], { env: { ONSCOPE_MASTER: s.data, ...s.env, PATH: `${bin}:${s.env.PATH}` } });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  await new Promise((r) => child.on('close', r));
  assert.match(out, /report m-2 from other/);
  const seen = JSON.parse(readFileSync(join(s.data, 'watch-seen.json'), 'utf8'));
  assert.ok(seen.includes('pr-event:m-1') && seen.includes('pr-red:refund:abc'), JSON.stringify(seen));
});

// prWorker with a fake gh that answers an open PR with a failed check, which the watch wakes the worker for.
function redPr(s) {
  const head = 'a'.repeat(40);
  const checks = [{ __typename: 'CheckRun', name: 'test', conclusion: 'FAILURE', status: 'COMPLETED', detailsUrl: 'https://github.com/acme/app/actions/runs/1/job/1' }];
  const pr = {
    number: 7, url: 'https://github.com/acme/app/pull/7', state: 'OPEN', headRefOid: head, baseRefName: 'main', headRepository: { nameWithOwner: 'acme/app' }, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
    commits: { nodes: [{ commit: { oid: head, statusCheckRollup: { state: 'FAILURE', contexts: { nodes: checks } } } }] }, reviewThreads: { nodes: [] }, comments: { nodes: [] }, reviews: { nodes: [] },
  };
  writeFileSync(join(s.home, 'pr.json'), JSON.stringify({ data: { repository: { pullRequests: { nodes: [pr] } } } }));
  const bin = prWorker(s);
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncase "$*" in *graphql*) cat "${s.home}/pr.json";; *) echo acme;; esac\n`, { mode: 0o755 });
  return bin;
}

test('#1468: the watch wakes a worker through the launcher in the data folder, as its own folder may be an older version', async () => {
  const s = setup({ config: FAST });
  const bin = redPr(s);
  mkdirSync(join(s.data, 'bin'));
  writeFileSync(join(s.data, 'bin', 'worker.mjs'), `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(join(s.home, 'woke'))}, [process.env.ONSCOPE_MASTER, ...process.argv.slice(2)].join(' '));\n`);
  const child = spawn(process.execPath, [BROKER, '--watch', '--once', '--for', '60'], { env: { ONSCOPE_MASTER: s.data, ...s.env, PATH: `${bin}:${s.env.PATH}` } });
  const done = new Promise((r) => child.on('close', r));
  const woke = () => existsSync(join(s.home, 'woke')) && readFileSync(join(s.home, 'woke'), 'utf8');
  while (!woke() && child.exitCode === null) await new Promise((r) => setTimeout(r, 50)); // a failed wake ends the watch
  child.kill();
  await done;
  assert.equal(woke(), `${s.data} --nudge refund`);
});

test('#1468: with no launcher in the data folder the watch wakes a worker with its own worker.mjs', async () => {
  const s = setup({ config: FAST });
  const r = spawnSync(process.execPath, [BROKER, '--watch', '--once', '--for', '60'], { env: { ONSCOPE_MASTER: s.data, ...s.env, PATH: `${redPr(s)}:${s.env.PATH}` }, encoding: 'utf8' });
  assert.match(r.stdout, /\(onscope worker: /); // its own worker.mjs ran, and refused: which refusal depends on the temp folder being a link
});

test('#1362: a --once whose PR read landed drops the saved key of a PR line that is no more', async () => {
  const s = setup({ config: FAST });
  writeFileSync(join(s.data, 'watch-seen.json'), JSON.stringify(['pr-event:gone']));
  const child = spawn(process.execPath, [BROKER, '--watch', '--once', '--for', '3'], { env: { ONSCOPE_MASTER: s.data, ...s.env } });
  await new Promise((r) => child.on('close', r));
  const seen = JSON.parse(readFileSync(join(s.data, 'watch-seen.json'), 'utf8'));
  assert.ok(!seen.includes('pr-event:gone'), JSON.stringify(seen));
});

// The start queue (start-gate.mjs) on the watch's pass. No room: a floor of 100 percent, so the runner starts nothing.
const queued = (s, more = {}, runner = null) => {
  writeFileSync(join(s.data, 'heavy-slots.json'), JSON.stringify({ floor: 100 }));
  const at = new Date(Date.now() - (more.minutes ?? 0) * 60_000).toISOString();
  writeFileSync(join(s.data, 'start-queue.json'), JSON.stringify({ version: 1, runner, entries: [{ id: 'q1', name: 'refund', priority: 'normal', argv: [], cwd: s.home, script: '/nowhere.mjs', mode: 'bypass', at, why: 'free memory is 9%' }] }));
};
const queueOf = (s) => JSON.parse(readFileSync(join(s.data, 'start-queue.json'), 'utf8'));
const watchOnce = (s, secs, env = {}) => spawnSync(process.execPath, [BROKER, '--watch', '--once', '--for', String(secs)], { env: { CLAUDE_CODE_SESSION_ID: '2ad12f4c-0000-4000-8000-0000000000aa', ONSCOPE_MASTER: s.data, ...s.env, ONSCOPE_START_LOAD: '0', ONSCOPE_START_POLL_MS: '100', ...env }, encoding: 'utf8', timeout: 30_000 });
const drain = async (s) => {
  const pid = queueOf(s).runner?.pid;
  const file = join(s.data, 'start-queue.json');
  withLock(file, () => writeFileSync(file, JSON.stringify({ version: 1, entries: [] }))); // a live runner writes it too
  for (let i = 0; i < 200 && pid && spawnSync('/bin/kill', ['-0', String(pid)]).status === 0; i++) await new Promise((r) => setTimeout(r, 50));
};

test('the watch starts the start queue\'s runner again when none runs, with no worker registered and no line', async () => {
  const s = setup({ config: FAST, workers: { version: 1, workers: [] } });
  queued(s);
  const { stdout } = watchOnce(s, 2);
  const { runner } = queueOf(s);
  try {
    assert.match(stdout, /^onscope broker: watch stopped after 2 s/);
    assert.ok(runner?.pid);
    assert.equal(spawnSync('/bin/kill', ['-0', String(runner.pid)]).status, 0);
  } finally {
    await drain(s);
  }
});

test('the watch names a start that has waited 30 minutes, once, and wakes the master for it', async () => {
  const s = setup({ config: FAST, workers: { version: 1, workers: [] } });
  queued(s, { minutes: 31 });
  try {
    const first = watchOnce(s, 20);
    assert.match(first.stdout, /^refund has waited in the start queue since .*: free memory is .*--now starts it at once/m);
    assert.doesNotMatch(first.stdout, /watch stopped/);
    assert.doesNotMatch(watchOnce(s, 2).stdout, /refund has waited/);
  } finally {
    await drain(s);
  }
});

test('the watch says when the start queue cannot be used, and when its runner does not stay up', () => {
  const s = setup({ config: { ...FAST, inboxPollMs: 50 }, workers: { version: 1, workers: [] } });
  mkdirSync(join(s.data, 'start-queue.json'));
  assert.match(watchOnce(s, 20).stdout, /^the start queue could not be used \(.*\): queued starts may wait for good/m);
  const b = setup({ config: { ...FAST, inboxPollMs: 50 }, workers: { version: 1, workers: [] } });
  queued(b);
  // A runner that ends at once: node itself refuses this option, in the runner alone.
  const code = "import cp from 'node:child_process'; import { syncBuiltinESMExports } from 'node:module'; const was = cp.spawn; cp.spawn = (c, a, o) => (a?.[1] === 'run' ? was('/usr/bin/true', [], o) : was(c, a, o)); syncBuiltinESMExports();";
  assert.match(watchOnce(b, 25, { NODE_OPTIONS: `--import data:text/javascript,${encodeURIComponent(code)}` }).stdout, /^the start queue's runner does not stay up/m);
});
