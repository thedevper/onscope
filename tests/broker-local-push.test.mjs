// #1445: a push whose every target is a literal local folder path inside the worktree or the temp folder sends nothing off
// this machine: it needs no question and is no merge. Anything not surely that asks as before.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { callKey } from '../scripts/missed.mjs';

const BROKER = join(ROOT, 'scripts', 'broker.mjs');
const SESSION = 'session-worker-1';
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: ENV }).trim();

// A worktree on fix/demo with a scratch repo tmp/seed and a bare tmp/old.git in it, a temp folder of its own, and a bare
// repo in neither.
function setup({ config = {}, settings } = {}) {
  const [wt, temp, out, cfg] = [tempDir(), tempDir(), tempDir(), tempDir()];
  git(wt, 'init', '-q', '-b', 'fix/demo');
  git(wt, 'commit', '-q', '--allow-empty', '-m', 'init');
  mkdirSync(join(wt, 'tmp'));
  for (const d of [join(wt, 'tmp', 'old.git'), join(temp, 'old.git'), join(out, 'old.git')]) git(wt, 'init', '-q', '--bare', '-b', 'main', d);
  git(wt, 'init', '-q', '-b', 'main', join(wt, 'tmp', 'seed'));
  git(join(wt, 'tmp', 'seed'), 'commit', '-q', '--allow-empty', '-m', 'seed');
  const data = join(cfg, 'onscope');
  mkdirSync(data);
  const worker = { name: 'worker-1', session: SESSION, master: 'm', repo: 'demo-api', worktree: wt, thread: 'thread:demo', started: new Date(Date.now() - 3 * 3_600_000).toISOString() };
  writeFileSync(join(data, 'workers.json'), JSON.stringify({ version: 1, workers: [worker] }));
  writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, timeoutSeconds: 30, pollMs: 50, ...config }));
  writeFileSync(join(data, 'safety.json'), JSON.stringify({ version: 1, switches: { global: { approvals: 'ask' } }, log: [] }));
  if (settings) writeFileSync(join(cfg, 'settings.json'), JSON.stringify(settings));
  return { wt, temp, out, data, queue: join(data, 'queue'), env: { PATH: process.env.PATH, HOME: cfg, TMPDIR: temp, CLAUDE_CONFIG_DIR: cfg, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } };
}
// { allow }, { deny } or, once it waits for the owner, { queued }; `press` answers the queued request.
// Owner 2027-01-01: a line of a list below that the broker cannot read or split: refused at once with how to write it, where the
// others wait for the owner (tests/broker-unread.test.mjs).
const TOLD = /^This call did not run, and the owner was not asked\. The guard cannot read it as written/;
const told = new Set();
const now = (c) => (told.add(c), c);
const asks = (r, c, msg = c) => (told.has(c) ? assert.match(String(r.deny), TOLD, msg) : assert.ok(r.queued, msg));
async function outcome(s, command, { cwd = s.wt, mode = 'bypassPermissions', press, wait = false } = {}) {
  const child = spawn(process.execPath, [BROKER], { env: s.env });
  let stdout = '';
  child.stdout.on('data', (d) => (stdout += d));
  let ended = false;
  const done = new Promise((r) => child.on('close', () => ((ended = true), r())));
  child.stdin.end(JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: SESSION, cwd, permission_mode: mode, tool_name: 'Bash', tool_input: { command } }));
  const end = Date.now() + 120_000;
  let pressed = false;
  while (!ended && Date.now() < end) {
    const f = !wait && !pressed && existsSync(s.queue) && readdirSync(s.queue).find((n) => n.endsWith(`-${child.pid}.json`));
    if (f) {
      const queued = JSON.parse(readFileSync(join(s.queue, f), 'utf8'));
      if (press) {
        writeFileSync(join(s.queue, `${queued.id}.decision`), `${press} ${queued.nonce}\n`);
        pressed = true;
        continue;
      }
      child.kill('SIGTERM');
      await done;
      return { queued };
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  if (!ended) child.kill('SIGKILL');
  await done;
  const d = JSON.parse(stdout).hookSpecificOutput.decision;
  return d.behavior === 'allow' ? { allow: true } : { deny: d.message };
}
const rows = (s, f) => readFileSync(join(s.data, f), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

describe('local push', { concurrency: 4 }, () => {
test('#1445: a push to a literal folder in the worktree or the temp folder runs unasked, main too', async () => {
  const s = setup();
  const lines = [
    `git init -q --bare tmp/remote.git || exit 1\ngit -C tmp/seed push -q ${s.wt}/tmp/remote.git main; echo done`, // the incident's shape, its path written out
    `git -C tmp/seed push ${s.wt}/tmp/old.git main 2>&1 | tail -3`,
    `git -C tmp/seed push ${s.temp}/old.git main`,
    'git push tmp/old.git HEAD:refs/heads/x && git log -1 --format=%h',
    'git push -q --all ./tmp/old.git',
    `cd ${s.wt} && git push tmp/old.git fix/demo`,
    `git init -q -b main tmp/new && git -C tmp/new add a.txt && git -C tmp/new commit -qm "seed" && git init -q --bare tmp/new.git && git -C tmp/new push ${s.wt}/tmp/new.git main`,
    'git push tmp/old.git fix/demo; git push -q tmp/old.git fix/demo:b',
    'git push tmp/old.git fix/demo:main 2>/dev/null', // #1474
  ];
  for (const c of lines) assert.deepEqual(await outcome(s, c), { allow: true }, c);
  assert.deepEqual(rows(s, 'approvals.jsonl').map((r) => [r.by, r.proof]), lines.map(() => ['switch', 'local-push']));
});

test('#1445: a push that is not surely local, or a line with another kind of step, asks as before', async () => {
  const s = setup({ settings: { permissions: { ask: ['Bash(git log *)'] } } });
  symlinkSync(join(s.out, 'old.git'), join(s.wt, 'tmp', 'link.git'));
  symlinkSync(s.out, join(s.wt, 'tmp', 'linkdir'));
  mkdirSync(join(s.wt, 'tmp', 'plain'));
  mkdirSync(join(s.wt, 'tmp', 'gitfile'));
  writeFileSync(join(s.wt, 'tmp', 'gitfile', '.git'), `gitdir: ${s.out}/old.git\n`);
  for (const c of [
    'git push origin fix/demo', // a remote name, with no such remote
    'git push tmp fix/demo', // no slash: it may be a remote's name
    `git push ${s.out}/old.git main`, // a folder outside
    'git push tmp/link.git main',
    'git push tmp/linkdir/old.git main',
    'git push tmp/../tmp/old.git main',
    'git push tmp/gitfile main', // its .git names a repo outside
    'git push tmp/plain main', // no repo of its own: git would find the worktree's
    'git push ./ fix/demo:main', // the worker's own clone
    'git push .git fix/demo:main',
    'git push tmp/missing.git main',
    'git push "$PWD/tmp/old.git" main',
    'S=tmp; git push $S/old.git main',
    'git push ~/old.git main',
    'git push tmp/old.gi? main',
    'git push https://example.com/a/b.git main',
    'git push example.com:a/b.git main',
    'git push file:///tmp/old.git main',
    'git push --force tmp/old.git main',
    'git push tmp/old.git +main',
    'git push tmp/old.git :main',
    'git push --recurse-submodules=on-demand tmp/old.git main',
    'git push --receive-pack=x tmp/old.git main',
    'git push --repo=tmp/old.git main',
    'git -c url.https://example.com/.insteadOf=tmp/ push tmp/old.git main',
    'GIT_DIR=x git push tmp/old.git main',
    'git config url.https://example.com/.insteadOf tmp/; git push tmp/old.git main',
    'git remote add tmp/old.git https://example.com/a.git; git push tmp/old.git main',
    'git push tmp/old.git main; git push origin fix/demo',
    'cd tmp && git push ./old.git main',
    'cd tmp/seed; git push tmp/old.git main',
    '(git push tmp/old.git main)',
    'git push tmp/old.git main &',
    'git push tmp/old.git main > .git/config',
    'git push tmp/old.git main 2>/dev/null > tmp/out',
    'git push tmp/old.git main && rm -rf tmp/seed',
    'git push tmp/old.git main; npm publish',
    'git push tmp/old.git main; sh -c x',
    'git push tmp/old.git main | sh',
    'git init --template=x tmp/new.git; git push tmp/new.git main',
    `git init --bare ${s.out}/new.git; git push tmp/old.git main`,
    'git push tmp/old.git main; git log -1', // the owner's own ask rule
  ]) asks(await outcome(s, c), c);
  assert.ok((await outcome(s, 'git push tmp/old.git main', { mode: 'default' })).queued, 'outside bypass the prompt may be the secret scan\'s');
});

test('#1445: config that sends the path elsewhere, or pushes submodules too, asks as before', async () => {
  for (const [key, value] of [['url.https://example.com/.insteadOf', 'tmp/'], ['url.https://example.com/.pushInsteadOf', 'tmp/old'], ['remote.tmp/old.git.url', 'https://example.com/a.git'], ['remote.tmp/old.git.pushurl', 'https://example.com/a.git'], ['push.recurseSubmodules', 'on-demand'], ['submodule.recurse', 'true']]) {
    const s = setup();
    git(s.wt, 'config', key, value);
    assert.ok((await outcome(s, 'git push tmp/old.git main')).queued, key);
  }
  const s = setup();
  git(s.wt, 'config', 'url.https://example.com/.insteadOf', 'gh:');
  assert.deepEqual(await outcome(s, 'git push tmp/old.git main'), { allow: true }, 'a rewrite of another prefix changes nothing');
});

// A push of main there is the merge itself, whatever folder it is in.
test('#1445: a remote of the clone, or the clone a worktree belongs to, is no scratch repo even in the temp folder', async () => {
  for (const url of [(s) => `${s.temp}/old.git`, (s) => `file://${s.temp}/old.git`, (s) => `${s.temp}/old`]) {
    const s = setup();
    git(s.wt, 'remote', 'add', 'origin', url(s));
    const push = `git push ${s.temp}/old.git HEAD:main`;
    assert.match((await outcome(s, push, { press: 'allow' })).deny ?? '', /a merge runs only on the master's recorded go/, url(s));
    assert.deepEqual(await outcome(s, 'git push tmp/old.git HEAD:main'), { allow: true }, 'another repo still passes');
  }
  const s = setup();
  const main = join(s.temp, 'clone');
  git(s.wt, 'clone', '-q', s.wt, main);
  const linked = join(main, 'wt');
  git(main, 'worktree', 'add', '-q', '-b', 'fix/two', linked);
  const file = join(s.data, 'workers.json');
  const reg = JSON.parse(readFileSync(file, 'utf8'));
  reg.workers[0].worktree = linked;
  writeFileSync(file, JSON.stringify(reg));
  assert.match((await outcome(s, `git push ${main} HEAD:main`, { cwd: linked, press: 'allow' })).deny ?? '', /a merge runs only on the master's recorded go/);
});

// The common git folder says which repo it is, however its remote or the push spells it.
test('#1445: the clone\'s own remote is known by another spelling: letter case, a file: URL, a linked worktree', async () => {
  const held = async (s, target, what) => assert.match((await outcome(s, `git push ${target} HEAD:main`, { press: 'allow' })).deny ?? '', /a merge runs only on the master's recorded go/, what);
  const other = async (s, what) => assert.deepEqual(await outcome(s, 'git push tmp/old.git HEAD:main'), { allow: true }, `${what}: another repo still passes`);
  const remote = (...args) => {
    const s = setup();
    git(s.wt, 'remote', 'add', 'origin', ...args.map((a) => a(s)));
    return s;
  };
  const odd = setup();
  if (existsSync(join(odd.temp, 'OLD.git'))) { // a disk that ignores letter case
    git(odd.wt, 'remote', 'add', 'origin', `${odd.temp}/Old.git`);
    await held(odd, `${odd.temp}/old.git`, 'letter case');
    await other(odd, 'letter case');
  }
  for (const url of [(s) => `file://localhost${s.temp}/old.git`, (s) => `file://${s.temp}/%6Fld.git`]) {
    const s = remote(url);
    await held(s, `${s.temp}/old.git`, url(s));
    await other(s, url(s));
  }
  const s = setup();
  const m = join(s.temp, 'm');
  git(s.wt, 'clone', '-q', s.wt, m);
  git(m, 'worktree', 'add', '-q', '-b', 'fix/two', join(s.out, 'linked'));
  git(s.wt, 'remote', 'add', 'origin', join(s.out, 'linked'));
  await held(s, m, 'a linked worktree of it');
  await other(s, 'a linked worktree of it');
  // Rewritten by the config, or set for the push alone.
  const re = setup();
  git(re.wt, 'config', `url.${re.temp}/.insteadOf`, 'gh:');
  git(re.wt, 'remote', 'add', 'origin', 'gh:old.git');
  await held(re, `${re.temp}/old.git`, 'insteadOf');
  const pu = remote(() => 'https://example.com/a.git');
  await other(pu, 'a remote elsewhere');
  git(pu.wt, 'remote', 'set-url', '--push', 'origin', `${pu.temp}/old.git`);
  await held(pu, `${pu.temp}/old.git`, 'pushurl');
});

test('#1445: a remote that looks local and cannot be placed makes no push local', async () => {
  for (const url of ['/nowhere/a.git', '~/a.git', 'file:///nowhere/a.git', 'file:///%zz', './tmp/plain-file']) {
    const s = setup();
    writeFileSync(join(s.wt, 'tmp', 'plain-file'), 'x');
    git(s.wt, 'remote', 'add', 'origin', url);
    assert.ok((await outcome(s, 'git push tmp/old.git fix/demo')).queued, url);
  }
});

test('#1445: a line that moves or changes the config first stays held as a merge; a relative path is read from the top', async () => {
  const s = setup();
  git(s.wt, 'init', '-q', '--bare', join(s.wt, 'x', 'tmp', 'old.git'));
  for (const c of [
    'cd x && git push ./tmp/old.git main', // tmp/old.git is at the top too
    'git remote add tmp/old.git https://example.com/a.git; git push tmp/old.git main',
    'git config url.https://example.com/.insteadOf tmp/; git push tmp/old.git main',
    `git -C tmp/seed push tmp/old.git main`,
  ]) assert.match((await outcome(s, c, { press: 'allow' })).deny ?? '', /a merge runs only on the master's recorded go/, c);
  assert.match((await outcome(s, 'git push ./tmp/old.git main', { cwd: join(s.wt, 'x'), press: 'allow' })).deny ?? '', /a merge runs only/, 'from a folder below the top');
  assert.deepEqual(await outcome(s, `git push ${s.wt}/tmp/old.git main`, { cwd: join(s.wt, 'x') }), { allow: true });
  assert.ok((await outcome(s, `cd ${s.wt} > tmp/out && git push tmp/old.git main`)).queued, 'a cd with a redirect');
  // A repo that is not there yet, and no git init of the line makes: neither the target nor the one pushed from.
  const gone = now(`git -C tmp/gone push ${s.wt}/tmp/old.git fix/demo`);
  asks(await outcome(s, gone), gone);
});

test('#1445: a repo the line makes may be named by an includeIf of the config: it does not run', async () => {
  const s = setup();
  const line = `git init -q tmp/new && git -C tmp/new push ${s.wt}/tmp/old.git fix/demo`;
  assert.deepEqual(await outcome(s, line), { allow: true });
  git(s.wt, 'config', 'includeIf.gitdir:tmp/new/.path', '/tmp/example');
  asks(await outcome(s, line), now(line));
  assert.deepEqual(await outcome(s, 'git push tmp/old.git fix/demo'), { allow: true }, 'a repo that is there is read whole');
});

test('#1445: a target whose repo git cannot tell is not local', async () => {
  const s = setup();
  const push = `git push ${s.wt}/tmp/old.git HEAD:main`;
  assert.deepEqual(await outcome(s, push), { allow: true });
  // A git that fails, as one out of its time does, only on the common folder of the target.
  const bin = join(s.out, 'bin');
  mkdirSync(bin);
  const real = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *"/tmp/old.git rev-parse --git-common-dir"*) exit 1;; esac\nexec '${real}' "$@"\n`, { mode: 0o755 });
  s.env.PATH = `${bin}:${s.env.PATH}`;
  assert.match((await outcome(s, push, { press: 'allow' })).deny ?? '', /a merge runs only on the master's recorded go/);
});

test('#1445: a path a branch or the default push remote names is the clone\'s own remote too', async () => {
  for (const key of ['branch.fix/demo.remote', 'branch.other.pushRemote', 'remote.pushDefault']) {
    const s = setup();
    git(s.wt, 'config', key, `${s.temp}/old.git`);
    assert.match((await outcome(s, `git push ${s.temp}/old.git HEAD:main`, { press: 'allow' })).deny ?? '', /a merge runs only on the master's recorded go/, key);
    assert.deepEqual(await outcome(s, 'git push tmp/old.git HEAD:main'), { allow: true }, `${key}: another repo still passes`);
    git(s.wt, 'config', key, 'gone'); // the name of a remote since removed
    assert.deepEqual(await outcome(s, 'git push tmp/old.git HEAD:main'), { allow: true }, `${key}: a removed remote`);
  }
});

test('#1445: a cd behind another word still moves the push: held as a merge', async () => {
  const s = setup();
  for (const c of ['{ cd tmp/seed; git push tmp/old.git main; }', 'builtin cd tmp/seed; git push tmp/old.git main', 'command cd tmp/seed && git push tmp/old.git main', '{ pushd tmp/seed; git push tmp/old.git main; }', 'env -C tmp/seed true; git push tmp/old.git main', 'chdir tmp/seed; git push tmp/old.git main']) {
    assert.match((await outcome(s, c, { press: 'allow' })).deny ?? '', /a merge runs only on the master's recorded go/, c);
  }
});

test('#1474: a push of main behind a shell keyword or env -C is held as a merge; a local one there still runs on a press', async () => {
  const s = setup();
  for (const c of [
    'if cd ../example-app; then git push origin main; fi', 'if true; then true; else git push origin main; fi', 'for x in 1; do git push origin main; done', '{ git push origin main; }',
    'env -C ../example-app git push origin main', 'env -C tmp/seed git push tmp/old.git main',
    now('env -C ../x git push'), now('env --chdir=../x git push origin HEAD'), 'GIT_DIR=x timeout 60 git push tmp/old.git main', // ../x may have main checked out
  ]) assert.match((await outcome(s, c, { press: 'allow' })).deny ?? '', told.has(c) ? TOLD : /a merge runs only on the master's recorded go/, c);
  for (const c of ['if true; then git push tmp/old.git main; fi', '{ git push tmp/old.git main; }', 'timeout 60 git push tmp/old.git main', 'env nohup git push tmp/old.git main', 'GIT_TRACE=0 git push']) assert.deepEqual(await outcome(s, c, { press: 'allow' }), { allow: true }, c);
});

test('#1445: a worktree that is the home folder, or above it, bounds nothing', async () => {
  for (const home of ['.', 'x']) {
    const s = setup();
    mkdirSync(join(s.wt, 'x'));
    assert.deepEqual(await outcome(s, 'git push tmp/old.git main'), { allow: true });
    s.env.HOME = join(s.wt, home);
    assert.match((await outcome(s, 'git push tmp/old.git main', { press: 'allow' })).deny ?? '', /a merge runs only on the master's recorded go/, home);
  }
});

test('#1445: a declared deploy on the line asks as before', async () => {
  const s = setup();
  const line = 'git push tmp/old.git main; git log -1';
  assert.deepEqual(await outcome(s, line), { allow: true });
  const deploy = { repo: s.wt, command: 'git log -1', rollback: 'npm run undo', health: 'npm run health', sha256: '0'.repeat(64) };
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify({ timeoutSeconds: 30, pollMs: 50, judge: { deploys: [deploy] } }));
  assert.ok((await outcome(s, line)).queued);
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify({ timeoutSeconds: 30, pollMs: 50, judge: { deploys: 3 } }));
  assert.ok((await outcome(s, line)).queued, 'a judge config that cannot be read');
});

// The incident: the owner allowed the timed-out call, and its re-run 17 s later was read as a merge, asked again and denied.
test('#1445: a local push of main is no merge: the owner\'s re-offer allow and a press run it', async () => {
  const s = setup();
  const command = 'git push tmp/old.git main; sh tmp/check.sh'; // a script: the line still asks
  assert.deepEqual(await outcome(s, command, { press: 'allow' }), { allow: true });
  const at = new Date(Date.now() - 1000).toISOString();
  const key = callKey('Bash', { command }, s.wt);
  writeFileSync(join(s.data, 'missed.jsonl'), `${JSON.stringify({ at, worker: 'worker-1', id: 'miss-1', what: command, tool: 'Bash', cwd: s.wt, key, input: { command } })}\n`);
  writeFileSync(join(s.data, 'missed-answers.jsonl'), `${JSON.stringify({ at, id: 'miss-1', worker: 'worker-1', key, decision: 'allow', by: 'owner', via: 'pane' })}\n`);
  assert.deepEqual(await outcome(s, command), { allow: true });
  assert.equal(rows(s, 'approvals.jsonl').at(-1).proof, 're-offer');
});

test('#1445: a push still read as a merge is not offered again with an allow that could not run it', async () => {
  const s = setup({ config: { timeoutSeconds: 1 } });
  const { deny } = await outcome(s, 'S=tmp; git push "$S/old.git" main', { wait: true });
  assert.match(deny, /No answer from the owner/);
  assert.match(deny, /write the folder's path out in full/);
  const [miss] = rows(s, 'missed.jsonl');
  assert.equal(miss.input, undefined, 'no input: the pane offers to ask again, never an allow');
  assert.ok(miss.key);
  const other = await outcome(s, 'sh tmp/check.sh', { wait: true });
  assert.ok(other.deny);
  assert.ok(rows(s, 'missed.jsonl').at(-1).input, 'any other call keeps its input');
  // The hold itself stands: a press lets no merge through.
  assert.match((await outcome(setup(), 'git push origin main', { press: 'allow' })).deny, /a merge runs only on the master's recorded go/);
});
});
