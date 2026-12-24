import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { branchWhy, grantId } from '../scripts/lib/push-grant.mjs';

// #737: the owner grants once, in the master chat, that one named worker may plain-push to an exact list of other
// branches until it ends; the broker lets only those pushes through.
const CLI = join(ROOT, 'scripts', 'push-grant.mjs');
const BROKER = join(ROOT, 'scripts', 'broker.mjs');
const STARTED = '2026-11-01T10:00:00+07:00';
const MASTER = 'master-session-1';

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
// The worker's worktree: its own branch checked out, origin/main its clone's default, other people's PR branches, a tag.
function repo() {
  const dir = tempDir();
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'init');
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'main');
  git(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  for (const b of ['feat/a', 'feat/b']) git(dir, 'branch', b);
  git(dir, 'tag', 'v1');
  git(dir, 'switch', '-q', '-c', 'fix/mine');
  return dir;
}
const WT = repo();
const OTHER = repo();

function setup({ grants = [], workers } = {}) {
  const cfg = join(tempDir(), 'cfg');
  const data = join(cfg, 'onscope');
  mkdirSync(join(cfg, 'projects', '-master'), { recursive: true });
  mkdirSync(data, { recursive: true });
  const reg = { version: 1, workers: workers ?? [
    { name: 'worker-1', session: 'session-worker-1', worktree: WT, started: STARTED },
    { name: 'worker-2', session: 'session-worker-2', worktree: WT, started: STARTED },
  ] };
  writeFileSync(join(data, 'workers.json'), JSON.stringify(reg));
  writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, timeoutSeconds: 30, pollMs: 50 }));
  writeFileSync(join(data, 'approvals.jsonl'), '');
  writeFileSync(join(data, 'master-session.json'), JSON.stringify({ sessionId: MASTER }));
  // Push asks, so no push runs by the switch and only a grant can let one through.
  writeFileSync(join(data, 'safety.json'), JSON.stringify({ version: 1, switches: { global: { push: 'ask', approvals: 'ask' } }, log: [] })); // approvals ask, stored: the default is judge (#1302).
  writeFileSync(join(data, 'push-grants.jsonl'), grants.map((r) => `${JSON.stringify(r)}\n`).join(''));
  const env = { PATH: process.env.PATH, HOME: cfg, CLAUDE_CONFIG_DIR: cfg };
  return { data, cfg, queue: join(data, 'queue'), env, transcript: join(cfg, 'projects', '-master', `${MASTER}.jsonl`) };
}
const cli = (s, ...args) => spawnSync(process.execPath, [CLI, ...args], { env: s.env, encoding: 'utf8', cwd: tempDir() });
const lines = (f) => (existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const now = () => new Date().toISOString();
const reply = (text) => ({ type: 'assistant', message: { content: [{ type: 'text', text }] }, timestamp: now() });
const typed = (text) => ({ type: 'user', origin: { kind: 'human' }, promptSource: 'typed', message: { content: text }, timestamp: now() });
const said = (s, ...rows) => writeFileSync(s.transcript, rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
const idOf = (out) => /(a-[0-9a-f]{8})/.exec(out)[1];
const grant = (o = {}) => ({ at: now(), kind: 'grant', id: 'a-0000beef', worker: 'worker-1', started: STARTED, branches: ['feat/a'], by: 'owner', via: 'master', ...o });

test('a branch a grant names is one exact name: no glob, space, ref path, main, master or HEAD', () => {
  for (const b of ['feat/a', 'fix/x-1', 'release-1.0', 'a_b/c.d']) assert.equal(branchWhy(b), '', b);
  for (const b of ['', 'feat/*', 'feat/?', 'feat/[ab]', 'feat/a feat/b', 'feat/a\tx', '+feat/a', 'feat:main', '-f', 'main', 'master', 'HEAD', 'refs/heads/feat/a', 'heads/x', 'tags/v1', 'feat/', 'a..b', 'a//b', 'x.lock', '.hidden', 'x/.y', 'x'.repeat(201)]) {
    assert.notEqual(branchWhy(b), '', JSON.stringify(b));
  }
  assert.equal(grantId('w', STARTED, ['b', 'a']), grantId('w', STARTED, ['a', 'b']), 'the id does not hang on the order');
  assert.notEqual(grantId('w', STARTED, ['a']), grantId('w', '2026-11-02T10:00:00+07:00', ['a']), 'nor carry to a new worker of the name');
});

test('--ask refuses a glob, a space-split list in one word, main or a ref path, and records nothing', () => {
  const s = setup();
  for (const b of ['feat/*', 'feat/a feat/b', 'main', 'refs/heads/feat/a', 'feat/a;main']) {
    const r = cli(s, '--ask', 'worker-1', b);
    assert.equal(r.status, 1, b);
    assert.match(r.stderr, /Nothing was asked/, b);
  }
  assert.equal(cli(s, '--ask', 'worker-9', 'feat/a').status, 1, 'no such worker');
  assert.deepEqual(lines(join(s.data, 'push-grants.jsonl')), []);
});

test('on the owner\'s typed yes after the master showed the id, --grant records exactly the asked names; --list and --revoke', () => {
  const s = setup();
  const a = cli(s, '--ask', 'worker-1', 'feat/b', 'feat/a', 'feat/a', 'fix/737-1');
  assert.equal(a.status, 0, a.stderr);
  const id = idOf(a.stdout);
  const until = a.stdout.match(/Open until (\d\d:\d\d)/)?.[1];
  assert.ok(until, a.stdout);
  assert.match(cli(s, '--ask', 'worker-1', 'feat/a', 'feat/b', 'fix/737-1').stdout, new RegExp(`${id} .*\n.*Open until ${until}`), 'asked again: the first ask\'s end, not a new hour');
  // A branch such as fix/737-1 in the shown line is no other request id, so the plain yes stands.
  said(s, reply(a.stdout.split('\n')[0]), typed('yes'));
  const g = cli(s, '--grant', 'worker-1', id);
  assert.equal(g.status, 0, g.stderr);
  const rec = lines(join(s.data, 'push-grants.jsonl')).at(-1);
  assert.deepEqual([rec.kind, rec.id, rec.worker, rec.started, rec.branches, rec.by, rec.prompt], ['grant', id, 'worker-1', STARTED, ['feat/a', 'feat/b', 'fix/737-1'], 'owner', 'yes']);
  assert.match(cli(s, '--list').stdout, new RegExp(`worker-1 ${id} granted at \\d\\d:\\d\\d: feat/a, feat/b, fix/737-1`));
  assert.equal(cli(s, '--grant', 'worker-1', id).status, 1, 'granted once');
  assert.equal(cli(s, '--revoke', 'worker-1').status, 0);
  assert.equal(cli(s, '--list').stdout, 'no push grant stands\n');
});

test('no grant on a peer\'s or worker\'s message, a non-typed prompt, a yes for another id, or a yes the id was never shown for', () => {
  const s = setup();
  const id = idOf(cli(s, '--ask', 'worker-1', 'feat/a').stdout);
  const other = idOf(cli(s, '--ask', 'worker-2', 'feat/b').stdout);
  const cases = [
    ['a peer\'s message', [reply(`worker-1 ${id} push grant`), { ...typed(`yes ${id}`), origin: { kind: 'peer' } }]],
    ['a worker\'s report', [reply(`worker-1 ${id} push grant`), { ...typed(`yes ${id}`), origin: undefined, promptSource: undefined }]],
    ['an accepted suggestion', [reply(`worker-1 ${id} push grant`), { ...typed(`yes ${id}`), promptSource: 'suggestion_accepted' }]],
    ['a yes naming another id', [reply(`worker-1 ${id}; worker-2 ${other}`), typed(`yes ${other}`)]],
    ['a plain yes after a reply showing two ids', [reply(`worker-1 ${id}; worker-2 ${other}`), typed('yes')]],
    ['a plain yes after a reply showing a worker question too', [reply(`worker-1 ${id} push grant; worker-1 asks a-0badf00d: which port?`), typed('yes')]],
    ['a worker-name yes the id was never shown for', [reply('worker-1 asks to push'), typed('worker-1 อนุมัติ')]],
    ['a yes from before this ask (a revoked earlier round of the same id)', [{ ...reply(`worker-1 ${id}`), timestamp: new Date(Date.now() - 5 * 60_000).toISOString() }, { ...typed(`yes ${id}`), timestamp: new Date(Date.now() - 5 * 60_000).toISOString() }]],
    ['a plain yes whose shown id is from before this ask', [{ ...reply(`worker-1 ${id}`), timestamp: new Date(Date.now() - 5 * 60_000).toISOString() }, typed('yes')]],
    ['an old yes', [reply(`worker-1 ${id}`), { ...typed('yes'), timestamp: new Date(Date.now() - 20 * 60_000).toISOString() }]],
  ];
  for (const [why, rows] of cases) {
    said(s, ...rows);
    const r = cli(s, '--grant', 'worker-1', id);
    assert.equal(r.status, 1, why);
    assert.match(r.stderr, /not granted|Nothing was/, why);
  }
  assert.equal(lines(join(s.data, 'push-grants.jsonl')).filter((r) => r.kind === 'grant').length, 0);
  said(s, reply(`worker-1 ${id}`), typed(`worker-1 อนุมัติ ${id}`));
  assert.equal(cli(s, '--grant', 'worker-1', 'a-ffffffff').status, 1, 'an id never asked');
  assert.equal(cli(s, '--grant', 'worker-1', id).status, 0, 'the named yes');
});

test('an ask made for an earlier worker of the name is no ask for the new one', () => {
  const s = setup();
  const id = idOf(cli(s, '--ask', 'worker-1', 'feat/a').stdout);
  const reg = JSON.parse(readFileSync(join(s.data, 'workers.json'), 'utf8'));
  reg.workers[0].started = '2026-11-02T10:00:00+07:00';
  writeFileSync(join(s.data, 'workers.json'), JSON.stringify(reg));
  said(s, reply(`worker-1 ${id}`), typed('yes'));
  assert.equal(cli(s, '--grant', 'worker-1', id).status, 1);
});

// The broker, as broker-reach.test.mjs drives it: queued (the owner must answer), answered (its behavior), or no
// answer at all ('none': Claude Code's own prompt).
function run(env, input) {
  const child = spawn(process.execPath, [BROKER], { env });
  let stdout = '';
  child.stdout.on('data', (d) => (stdout += d));
  const done = new Promise((resolve) => child.on('close', (code) => resolve({ code, stdout })));
  child.stdin.end(input);
  return { child, done };
}
async function outcome(s, command, { session = 'session-worker-1', mode = 'bypassPermissions', cwd = WT } = {}) {
  const b = run(s.env, JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: session, cwd, permission_mode: mode, tool_name: 'Bash', tool_input: { command } }));
  let answered;
  b.done.then((o) => (answered = o));
  const end = Date.now() + 120_000;
  while (Date.now() < end) {
    const file = existsSync(s.queue) && readdirSync(s.queue).find((f) => f.endsWith(`-${b.child.pid}.json`));
    if (file) {
      const req = JSON.parse(readFileSync(join(s.queue, file), 'utf8'));
      b.child.kill('SIGTERM');
      await b.done;
      return { result: 'queued', req };
    }
    if (answered) return { result: answered.stdout ? JSON.parse(answered.stdout).hookSpecificOutput.decision.behavior : 'none' };
    await new Promise((r) => setTimeout(r, 20));
  }
  b.child.kill('SIGTERM');
  throw new Error('the broker neither queued nor answered');
}
const result = async (s, command, o) => (await outcome(s, command, o)).result;

test('a plain push of a granted branch runs, recorded as the owner\'s grant', async () => {
  const s = setup({ grants: [grant({ branches: ['feat/a', 'feat/b'] })] });
  for (const c of ['git push origin HEAD:feat/a', 'git push origin HEAD:refs/heads/feat/b', `git -C ${WT} push -q origin HEAD:feat/a`, `cd ${WT} && git push origin HEAD:feat/a 2>&1 | tail -3`]) {
    assert.equal(await result(s, c), 'allow', c);
  }
  const rec = lines(join(s.data, 'approvals.jsonl')).at(-1);
  assert.deepEqual([rec.decision, rec.by, rec.via, rec.proof, rec.carried], ['allow', 'owner', 'broker', 'push-grant', 'a-0000beef']);
});

test('a near-miss name, a force, lease, + or delete push, a tag, main, another remote or clone, and a bare push still ask', async () => {
  const s = setup({ grants: [grant({ branches: ['feat/a', 'v1'] })] });
  for (const c of [
    'git push origin HEAD:feat/a2', 'git push origin HEAD:feat/A', 'git push origin HEAD:feat', 'git push origin HEAD:feat/a/x',
    'git push --force origin HEAD:feat/a', 'git push -f origin HEAD:feat/a', 'git push --force-with-lease origin HEAD:feat/a', 'git push origin +HEAD:feat/a',
    'git push origin :feat/a', 'git push origin --delete feat/a', 'git push -u origin HEAD:feat/a', 'git push --tags origin HEAD:feat/a',
    'git push origin HEAD:v1', 'git push origin HEAD:refs/tags/feat/a', 'git push origin HEAD:main', 'git push origin HEAD:refs/heads/main',
    'git push origin v1:feat/a', 'git push origin refs/tags/v1:feat/a', 'git push origin fix/mine:feat/a',
    'git push upstream HEAD:feat/a', 'git push origin HEAD:feat/a HEAD:feat/b', 'git push origin HEAD:feat/a && git push origin HEAD:main',
  ]) {
    assert.equal(await result(s, c), 'queued', c);
  }
  assert.equal(await result(s, 'git push origin HEAD:feat/a', { cwd: OTHER }), 'queued', 'another clone');
  assert.equal(await result(s, `git -C ${OTHER} push origin HEAD:feat/a`), 'queued', 'git -C another clone');
  assert.equal(await result(s, `cd ${WT}; git push origin HEAD:feat/a`, { cwd: OTHER }), 'queued', 'a cd that may fail leaves the push in another clone');
  assert.equal(await result(s, 'git push origin HEAD:feat/a', { mode: 'default' }), 'queued', 'another mode');
  // A repo made inside the worktree is another repo, though its folder is inside.
  const nested = join(WT, 'nested');
  if (!existsSync(nested)) {
    mkdirSync(nested);
    git(nested, 'init', '-q', '-b', 'main');
    git(nested, 'commit', '-q', '--allow-empty', '-m', 'x');
    git(nested, 'update-ref', 'refs/remotes/origin/main', 'main');
  }
  assert.equal(await result(s, `git -C ${nested} push origin HEAD:feat/a`), 'queued', 'a repo nested in the worktree');
  const bare = await outcome(s, 'git push origin feat/a');
  assert.equal(bare.result, 'queued', 'a bare push');
  assert.match(bare.req.pushAsks, /git push origin HEAD:feat\/a/);
});

test('another worker, a restarted or ended worker, and a revoked grant get no push', async () => {
  assert.equal(await result(setup({ grants: [grant()] }), 'git push origin HEAD:feat/a', { session: 'session-worker-2' }), 'queued', 'another worker');
  const restarted = setup({ grants: [grant()], workers: [{ name: 'worker-1', session: 'session-worker-1', worktree: WT, started: '2026-11-02T10:00:00+07:00' }] });
  assert.equal(await result(restarted, 'git push origin HEAD:feat/a'), 'queued', 'a new worker of the name');
  const ended = setup({ grants: [grant()], workers: [] });
  assert.equal(await result(ended, 'git push origin HEAD:feat/a'), 'none', 'an ended worker (--end removed it): the broker answers nothing');
  for (const r of [{ kind: 'revoke', worker: 'worker-1' }, { kind: 'revoke', worker: 'worker-1', id: 'a-0000beef' }]) {
    const s = setup({ grants: [grant({ at: new Date(Date.now() - 60_000).toISOString() }), { at: now(), ...r }] });
    assert.equal(await result(s, 'git push origin HEAD:feat/a'), 'queued', JSON.stringify(r));
  }
  const noStart = setup({ grants: [grant({ started: undefined })], workers: [{ name: 'worker-1', session: 'session-worker-1', worktree: WT }] });
  assert.equal(await result(noStart, 'git push origin HEAD:feat/a'), 'queued', 'no started');
});

test('push.followTags true or a grant naming the clone\'s default branch asks', async () => {
  const s = setup({ grants: [grant({ branches: ['feat/a', 'trunk'] })] });
  git(WT, 'config', 'push.followTags', 'true');
  try {
    assert.equal(await result(s, 'git push origin HEAD:feat/a'), 'queued', 'followTags');
  } finally {
    git(WT, 'config', '--unset', 'push.followTags');
  }
  git(WT, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
  try {
    assert.equal(await result(s, 'git push origin HEAD:trunk'), 'queued', 'the default branch');
  } finally {
    git(WT, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  }
  // A HEAD file written by hand to name a tag: HEAD:<branch> would make a tag named <branch> on origin.
  const headFile = join(git(WT, 'rev-parse', '--absolute-git-dir').trim(), 'HEAD');
  const head = readFileSync(headFile, 'utf8');
  writeFileSync(headFile, 'ref: refs/tags/v1\n');
  try {
    assert.equal(await result(s, 'git push origin HEAD:feat/a'), 'queued', 'HEAD names a tag');
  } finally {
    writeFileSync(headFile, head);
  }
  assert.equal(await result(s, 'git push origin HEAD:feat/a'), 'allow');
});

test('end to end: ask, the owner\'s typed yes, grant, and the broker lets the push run', async () => {
  const s = setup();
  const a = cli(s, '--ask', 'worker-1', 'feat/b');
  const id = idOf(a.stdout);
  said(s, reply(a.stdout), typed(`ok ${id}`));
  assert.equal(cli(s, '--grant', 'worker-1', id).status, 0);
  assert.equal(await result(s, 'git push origin HEAD:feat/b'), 'allow');
  assert.equal(await result(s, 'git push origin HEAD:feat/a'), 'queued', 'not in the grant');
});

test('an ask line whose branches do not hash to its id, and a grant with no time, stand for nothing', async () => {
  const s = setup();
  const id = idOf(cli(s, '--ask', 'worker-1', 'feat/a').stdout);
  const file = join(s.data, 'push-grants.jsonl');
  writeFileSync(file, `${readFileSync(file, 'utf8')}${JSON.stringify({ at: now(), kind: 'ask', id, worker: 'worker-1', started: STARTED, branches: ['release'] })}\n`);
  said(s, reply(`worker-1 ${id} push grant`), typed(`yes ${id}`));
  assert.equal(cli(s, '--grant', 'worker-1', id).status, 1, 'the newest ask line for the id names other branches');
  const { at, ...undated } = grant();
  assert.equal(await result(setup({ grants: [undated] }), 'git push origin HEAD:feat/a'), 'queued', 'a grant with no at, which no revoke could end');
});

test('a short granted branch is dropped from the shown line only as a whole name, never out of an id beside it', () => {
  for (const [branch, near] of [['bad', 'a-0badf00d'], ['a', 'a-1234abcd'], ['1', '1763300000000-4242']]) {
    const s = setup();
    const id = idOf(cli(s, '--ask', 'worker-1', branch).stdout);
    said(s, reply(`worker-1 ${id} push grant: ${branch}; worker-2 asks ${near}`), typed('yes'));
    const r = cli(s, '--grant', 'worker-1', id);
    assert.equal(r.status, 1, `${branch} beside ${near}`);
    said(s, reply(`worker-1 ${id} push grant: ${branch}`), typed('yes'));
    assert.equal(cli(s, '--grant', 'worker-1', id).status, 0, `${branch} shown alone`);
  }
  // A branch that is an id's tail never erases that id.
  for (const [branch, near] of [['4242', '1763300000000-4242'], ['0badf00d', 'a-0badf00d']]) {
    const s = setup();
    const id = idOf(cli(s, '--ask', 'worker-1', branch).stdout);
    said(s, reply(`worker-1 ${id} push grant: ${branch}; worker-2 asks ${near}`), typed('yes'));
    assert.equal(cli(s, '--grant', 'worker-1', id).status, 1, `${branch} beside ${near}`);
  }
  // A sentence's period after it, or origin/ or refs/heads/ before it, is no part of the name: still stripped.
  for (const shown of ['push grant: fix/737-1.', 'push grant: origin/fix/737-1', 'push grant: refs/heads/fix/737-1.', 'push to fix/737-1. Then done']) {
    const s = setup();
    const id = idOf(cli(s, '--ask', 'worker-1', 'fix/737-1').stdout);
    said(s, reply(`worker-1 ${id} ${shown}`), typed('yes'));
    const r = cli(s, '--grant', 'worker-1', id);
    assert.equal(r.status, 0, `${shown}: ${r.stderr}`);
  }
});

test('--revoke refuses an unknown worker or an id that names no live grant, and says what it revoked', () => {
  const s = setup({ grants: [grant(), grant({ id: 'a-0000cafe', branches: ['feat/b'] })] });
  const none = cli(s, '--revoke', 'worker-9');
  assert.equal(none.status, 1, 'no such worker');
  const wrong = cli(s, '--revoke', 'worker-1', 'a-ffffffff');
  assert.equal(wrong.status, 1, 'an id of no live grant');
  assert.match(wrong.stderr, /nothing revoked/);
  assert.equal(cli(s, '--revoke', 'worker-2').status, 1, 'a worker with no grant');
  const one = cli(s, '--revoke', 'worker-1', 'a-0000cafe');
  assert.equal(one.status, 0, one.stderr);
  assert.match(one.stdout, /^revoked worker-1 a-0000cafe \(feat\/b\)/);
  assert.match(cli(s, '--list').stdout, /worker-1 a-0000beef .*feat\/a/);
  assert.match(cli(s, '--revoke', 'worker-1').stdout, /^revoked worker-1 a-0000beef \(feat\/a\)/);
  assert.equal(cli(s, '--revoke', 'worker-1').status, 1, 'nothing left to revoke');
  assert.equal(lines(join(s.data, 'push-grants.jsonl')).filter((r) => r.kind === 'revoke').length, 2, 'a refused revoke records nothing');
});

// #763: the owner's yes typed while the master's turn runs is written only as a queued_command attachment.
test('a yes typed mid-turn grants; one typed before the ask, though absorbed after it, does not', () => {
  const s = setup();
  const id = idOf(cli(s, '--ask', 'worker-1', 'feat/a').stdout);
  const midTurn = (text, typedAt) => ({ type: 'attachment', timestamp: now(), attachment: { type: 'queued_command', prompt: text, commandMode: 'prompt', origin: { kind: 'human' }, humanTurn: true, timestamp: typedAt } });
  said(s, reply(`worker-1 ${id} push grant`), midTurn(`yes ${id}`, new Date(Date.now() - 60_000).toISOString()));
  const early = cli(s, '--grant', 'worker-1', id);
  assert.equal(early.status, 1, 'typed a minute before the ask');
  assert.match(early.stderr, /from before this ask/);
  said(s, reply(`worker-1 ${id} push grant`), midTurn('yes', now()));
  const g = cli(s, '--grant', 'worker-1', id);
  assert.equal(g.status, 0, g.stderr);
  assert.equal(lines(join(s.data, 'push-grants.jsonl')).at(-1).prompt, 'yes');
});

// #819: a plain yes typed mid-turn answers the reply the owner saw while typing; a reply that showed the id only after
// the typing (written later in the same turn) is no reply that yes answers.
test('a mid-turn yes by the worker\'s name grants no id that the master showed only after it was typed', () => {
  const s = setup();
  const id = idOf(cli(s, '--ask', 'worker-1', 'feat/a').stdout);
  const later = (ms) => new Date(Date.now() + ms).toISOString();
  const midTurn = (text, typedAt) => ({ type: 'attachment', timestamp: later(3000), attachment: { type: 'queued_command', prompt: text, commandMode: 'prompt', origin: { kind: 'human' }, humanTurn: true, timestamp: typedAt } });
  said(s, { ...reply(`worker-1 ${id} push grant`), timestamp: later(2000) }, midTurn('worker-1 อนุมัติ', later(1000)));
  const r = cli(s, '--grant', 'worker-1', id);
  assert.equal(r.status, 1, 'the reply came after the typing');
  assert.match(r.stderr, /does not name a-[0-9a-f]{8}, nor does your reply just before it show it/);
  said(s, { ...reply(`worker-1 ${id} push grant`), timestamp: later(500) }, midTurn('worker-1 อนุมัติ', later(1000)));
  const ok = cli(s, '--grant', 'worker-1', id);
  assert.equal(ok.status, 0, ok.stderr);
});
