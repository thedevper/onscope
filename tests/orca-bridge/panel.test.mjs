import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { activateWith, view } from '../../plugins/orca-bridge/panel/worker.mjs';
import { liveAgents, resetAgents } from '../../plugins/orca-bridge/panel/read.mjs';
import { ROOT, tempDir } from '../helpers.mjs';

// The Orca panel's worker (#617) against onscope's own files: it draws what the master pane shows and writes nothing
// (the panel only shows, owner 2026-11-25); every request is answered in the pane.
const SESSION = 'session-worker-1';
const NONCE = 'a'.repeat(32);
const LIVE = () => ({ list: [{ sessionId: SESSION, kind: 'background', name: 'worker-1', status: 'busy' }] });

function setup() {
  const D = join(tempDir(), 'onscope');
  mkdirSync(join(D, 'queue'), { recursive: true, mode: 0o700 });
  writeFileSync(join(D, 'master-settings.json'), '{}');
  writeFileSync(join(D, 'workers.json'), JSON.stringify({ version: 1, workers: [{ name: 'worker-1', kind: 'bg', session: SESSION, master: 'm', repo: 'example-app', worktree: '/w', thread: 'thread:demo', started: '2026-11-01T10:00:00+07:00' }] }));
  return { D, queue: join(D, 'queue') };
}

// A request as the broker writes it (made-up values).
function queueRequest(s, { id = '1764000000000-4242', nonce = NONCE, expires = '2099-01-01T00:00:00+07:00', command = 'npm publish', ...more } = {}) {
  const req = { id, nonce, tool: 'Bash', input: { command }, cwd: '/w', session: SESSION, worker: 'worker-1', created: '2026-11-25T10:00:00+07:00', expires, ...more };
  writeFileSync(join(s.queue, `${id}.json`), JSON.stringify(req));
  return req;
}

const files = (dir) => readdirSync(dir, { recursive: true }).sort().map((f) => [f, statSync(join(dir, f)).mtimeMs]);

test('what the panel gets never holds a nonce or a queue name, and drawing it writes nothing', () => {
  const s = setup();
  const req = queueRequest(s, { command: `echo hi${String.fromCharCode(0x202e)}\nrm -rf /` });
  mkdirSync(join(s.D, 'inbox'));
  writeFileSync(join(s.D, 'inbox', '.master.jsonl'), [{ id: 'm1', at: '2026-11-25T10:00:00Z', from: 'worker-1', text: 'PR opened' }, { read: 'm1', at: '2026-11-25T10:01:00Z' }, { id: 'm2', at: '2026-11-25T10:02:00Z', from: 'worker-1', text: 'done' }].map((o) => JSON.stringify(o)).join('\n'));
  const before = files(s.D);
  const v = JSON.stringify(view({ D: s.D, live: LIVE }));
  assert.equal(v.includes(NONCE), false);
  assert.equal(v.includes(req.id), false);
  assert.deepEqual(files(s.D), before, 'no file written or touched');
  const card = JSON.parse(v).requests[0];
  assert.equal(card.subject, 'echo hi ⏎ rm -rf /', 'control and bidi characters removed, the newline drawn');
  assert.equal(card.hidden, true);
  assert.deepEqual(JSON.parse(v).messages.map((m) => [m.text, m.read]), [['done', false], ['PR opened', true]], 'newest first; read lines only read');
});

test('each request is drawn as the pane lists it: open, expired, deferred, or unreadable', () => {
  const s = setup();
  const now = Date.parse('2026-11-25T10:00:00+07:00');
  queueRequest(s, { id: '1764000000000-1', expires: '2026-11-25T10:05:00+07:00' });
  queueRequest(s, { id: '1764000000000-2', expires: '2026-11-25T09:59:00+07:00', deferred: '1763999999999-9' });
  queueRequest(s, { id: '1764000000000-3', nonce: 'not-a-nonce' });
  writeFileSync(join(s.queue, 'notes.json'), '{}'); // not a request name: never drawn
  symlinkSync(join(s.queue, '1764000000000-1.json'), join(s.queue, '1764000000000-4.json')); // a valid request, linked
  const r = view({ D: s.D, now, live: LIVE }).requests;
  assert.deepEqual(r.map((q) => [q.expired, q.deferred, q.error]), [[false, false, undefined], [true, true, undefined], [undefined, undefined, 'คำขอไม่มี nonce ที่ถูกต้อง'], [undefined, undefined, 'คำขอไม่ใช่ไฟล์ธรรมดา']]);
  assert.deepEqual([r[0].worker, r[0].tool, r[0].subject, r[0].cwd], ['worker-1', 'Bash', 'npm publish', '/w']);
});

test('workers show their live state and their thread; questions and decisions are drawn, not answered', () => {
  const s = setup();
  mkdirSync(join(s.D, 'domains', 'example', 'threads'), { recursive: true });
  writeFileSync(join(s.D, 'domains', 'example', 'threads', 'demo.md'), [
    '---', 'id: thread:demo', 'status: waiting', 'waiting_on_owner: [อนุมัติ] Push to main? [yes | no] ;; [รีวิว] Kept the old name [keep (แนะนำ) | rename]', '---', '# demo',
    '**Destination:** a demo', '**Check:** ⏳ tests', '', '## Next', '- write the tests', '',
  ].join('\n'));
  writeFileSync(join(s.D, 'owner-decisions.md'), '# Decisions\n- choose a host\n- pick a name\n');
  const v = view({ D: s.D, live: LIVE });
  assert.deepEqual(v.workers, [{ name: 'worker-1', state: 'busy', check: '⏳ tests', next: 'write the tests', questions: [{ kind: 'approval', text: '[อนุมัติ] Push to main? [yes | no]' }, { kind: 'review', text: '[รีวิว] Kept the old name [keep (แนะนำ) | rename]' }] }]);
  assert.deepEqual([v.decisions, v.more], [['choose a host', 'pick a name'], 0]);
  const failed = view({ D: s.D, live: () => ({ list: undefined, error: 'อ่านสถานะ session ไม่ได้: spawn claude ENOENT' }) });
  assert.equal(failed.workers[0].state, undefined, 'a failed listing is no state, never "not running"');
  assert.match(failed.agentsError, /ENOENT/);
  assert.equal(view({ D: s.D, live: () => ({ list: [] }) }).workers[0].state, 'not running');

  // A thread found by its id when its file has another name (the read of every thread, once per poll).
  const dir = join(s.D, 'domains', 'example', 'threads');
  renameSync(join(dir, 'demo.md'), join(dir, 'renamed.md'));
  assert.equal(view({ D: s.D, live: LIVE }).workers[0].check, '⏳ tests');
  // Matched by id only, as the pane matches: a file under the thread's name with another id, or one under the worker's
  // name, is another thread.
  rmSync(join(dir, 'renamed.md'));
  for (const [f, id] of [['demo.md', 'thread:other'], ['worker-1.md', 'thread:else']]) writeFileSync(join(dir, f), ['---', `id: ${id}`, '---', '**Check:** not mine', ''].join('\n'));
  assert.equal(view({ D: s.D, live: LIVE }).workers[0].check, '');
  // The listing's state field, read as the pane reads it when there is no status.
  assert.equal(view({ D: s.D, live: () => ({ list: [{ sessionId: SESSION, state: 'waiting' }] }) }).workers[0].state, 'waiting');
  // An unreadable decisions file or inbox is said, never drawn as "nothing waits" (formats.md: a problem line).
  rmSync(join(s.D, 'owner-decisions.md'));
  mkdirSync(join(s.D, 'owner-decisions.md'));
  mkdirSync(join(s.D, 'inbox', '.master.jsonl'), { recursive: true });
  const bad = view({ D: s.D, live: LIVE });
  assert.match(bad.decisionsError, /owner-decisions\.md/);
  assert.match(bad.messagesError, /inbox/);
});

// The panel carries copies of the pane's request rules (it imports nothing from onscope). If core changes one, this
// says so, and the copy in read.mjs is brought in step.
test('the request rules are the pane\'s own', () => {
  const core = readFileSync(join(ROOT, 'mods', 'lib', 'requests.ts'), 'utf8');
  const ours = readFileSync(join(ROOT, 'plugins', 'orca-bridge', 'panel', 'read.mjs'), 'utf8');
  for (const name of ['STEM', 'NONCE', 'HIDDEN', 'MAX_SUBJECT']) {
    const value = (src) => new RegExp(`^export const ${name} = (.+?);?(?: //.*)?$`, 'm').exec(src)?.[1];
    assert.ok(value(core), `${name} in mods/lib/requests.ts`);
    assert.equal(value(ours), value(core), name);
  }
});

test('with no onscope master set up, the panel says so and lists nothing', () => {
  const D = join(tempDir(), 'onscope');
  mkdirSync(D);
  const v = view({ D, live: LIVE });
  assert.equal(v.ok, false);
  assert.match(v.why, /master/);
});

test('a failed claude agents read is said as failed, never as no sessions', async () => {
  resetAgents();
  // Wait for the read itself to settle (the stub's callback has run), never a fixed time: a loaded machine runs it late.
  const { promise: read, resolve: settled } = Promise.withResolvers();
  liveAgents(Date.now(), (_cmd, _args, _opts, cb) => setImmediate(() => (cb(new Error('spawn claude ENOENT'), ''), settled())));
  await read;
  const a = liveAgents(Date.now());
  assert.equal(a.list, undefined);
  assert.match(a.error, /ENOENT/);
  resetAgents();
});

test('claude agents runs without the variables no worker may inherit, as the pane runs it', async () => {
  resetAgents();
  const names = ['ONSCOPE_MASTER', 'CMUX_SOCKET', 'ORCA_PANE_KEY', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT', 'CLAUDE_CODE_PLUGIN_DIRS'];
  const saved = Object.fromEntries(names.map((n) => [n, process.env[n]]));
  for (const n of names) process.env[n] = 'x';
  let env;
  const { promise: read, resolve: settled } = Promise.withResolvers();
  try {
    liveAgents(Date.now(), (_cmd, _args, opts, cb) => {
      env = opts.env;
      setImmediate(() => (cb(null, '[]'), settled()));
    });
  } finally {
    for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n];
  }
  await read;
  assert.deepEqual(names.filter((n) => n in env), []);
  assert.equal(env.PATH, process.env.PATH, 'the rest of the environment is kept');
  resetAgents();
});

// Orca's own validator and panel tests, where Orca is installed (a CI runner has none). A clean environment, as every
// Orca CLI run here, and a home of its own, so the worker it starts finds no onscope master and reads nothing real.
const ORCA = '/Applications/Orca.app/Contents/Resources/bin/orca';
test('Orca checks the plugin and runs the panel\'s own tests', { skip: !existsSync(ORCA) && 'Orca is not installed here' }, () => {
  const env = { HOME: tempDir(), USER: process.env.USER ?? 'user', PATH: '/usr/bin:/bin' };
  for (const sub of ['check', 'test']) {
    const r = spawnSync(ORCA, ['plugin', sub, join(ROOT, 'plugins', 'orca-bridge', 'panel')], { env, encoding: 'utf8', timeout: 60_000 });
    assert.equal(r.status, 0, `orca plugin ${sub}: ${r.stdout}${r.stderr}`);
  }
});

test('Orca\'s entry: the state goes only to the asking panel, and refresh is all it answers', () => {
  const handlers = new Map();
  const posts = [];
  const orca = { panels: { handle: (name, fn) => handlers.set(name, fn), post: (event, payload, opts) => posts.push({ event, payload, opts }) } };
  activateWith(orca, { D: join(tempDir(), 'onscope') }); // no master here: nothing is read past that, no claude run
  const ctx = { panel: { id: 'panel-7', surface: 'panel', contributionId: 'onscope-master' } };
  const reply = handlers.get('refresh')(undefined, ctx);
  assert.deepEqual(reply, { ok: true });
  assert.equal(posts.length, 1);
  assert.equal(posts[0].event, 'state');
  assert.deepEqual(posts[0].opts, { panel: 'panel-7' });
  assert.deepEqual([...handlers.keys()], ['refresh'], 'no press handler: the panel cannot answer a request');
});
