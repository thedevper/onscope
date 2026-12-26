// worker.mjs tests, part of the split of tests/worker.test.mjs (#873); the shared fakes and helpers are in tests/lib/worker-fixture.mjs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { WORKER, gitIn, setup, BASE, run, start, workers, terminalWorker, listAgents, stops, dropStartTree, realTree, branches, fakeTrash, lockTree, startOf, skill, plugins, roles, briefOf, fitLine, withOrca, orcaCalls } from './lib/worker-fixture.mjs';
import { claudeTypes } from './lib/claude-types.mjs';

test('#510: a tmp/ git tracks files in, and nothing else, does not keep a merged worktree', () => {
  const s = setup();
  fakeTrash(s, 'echo "trash must not run" >&2; exit 1');
  assert.equal(start(s, 'refund').code, 0);
  writeFileSync(join(s.repo, '.gitignore'), 'tmp/*\n!tmp/.keep\n');
  mkdirSync(join(s.repo, 'tmp'));
  writeFileSync(join(s.repo, 'tmp', '.keep'), '');
  gitIn(s.repo, 'add', '.gitignore', 'tmp/.keep');
  gitIn(s.repo, 'commit', '-qm', 'keep tmp');
  const tree = realTree(s, { push: true, merged: true });
  s.session(process.pid, { sessionId: workers(s)[0].session, jobId: 'ab12cd34', cwd: tree, kind: 'bg', name: 'refund', status: 'idle' });
  const res = run(s, ['--end', 'refund', '--remove-worktree']);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(existsSync(tree), false);
});

test('--end --remove-worktree refuses a pushed worktree whose work is not merged: nothing ends', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  // Pushed, nothing ahead of its upstream: not enough (#476, only clean and merged).
  const tree = realTree(s, { push: true });
  const res = run(s, ['--end', 'refund', '--remove-worktree']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /its work is not merged: 1 commit hold changes origin\/main lacks\. Nothing ended, refund and its worktree stay/);
  assert.ok(existsSync(tree));
  assert.equal(workers(s).length, 1);
  // Merged, then edited again: the new commit is not in main.
  writeFileSync(join(s.repo, 'refund.md'), 'a refund\n');
  gitIn(s.repo, 'add', 'refund.md');
  gitIn(s.repo, 'commit', '-qm', 'feat: refund (#1)');
  gitIn(s.repo, 'push', '-q', 'origin', 'HEAD');
  writeFileSync(join(tree, 'refund.md'), 'a refund, amended\n');
  gitIn(tree, 'commit', '-qam', 'fix: amend refund');
  assert.match(run(s, ['--end', 'refund', '--remove-worktree']).stderr, /its work is not merged: 2 commits hold changes origin\/main lacks/);
  assert.ok(existsSync(tree));
});

test('--end removes a clean, merged worktree by default, names an unmerged one after the end, and --keep-worktree leaves it', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const tree = realTree(s, { push: true, merged: true });
  s.session(process.pid, { sessionId: workers(s)[0].session, jobId: 'ab12cd34', cwd: tree, kind: 'bg', name: 'refund', status: 'idle' });
  const res = run(s, ['--end', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /stopped refund's background session \(job ab12cd34\) and removed refund from the worker registry\nremoved refund's worktree .*; its branch stays\nno process names refund's worktree in its command\n$/);
  assert.equal(existsSync(tree), false);
  assert.ok(branches(s).includes('feat/refund'));

  // Pushed but not merged: the end happens, the worktree is named and stays.
  const s2 = setup();
  assert.equal(start(s2, 'refund').code, 0);
  const t2 = realTree(s2, { push: true });
  const kept = run(s2, ['--end', 'refund']);
  assert.equal(kept.code, 0, kept.stderr);
  assert.match(kept.stdout, /refund's worktree .* stays: its work is not merged: 1 commit hold changes origin\/main lacks\. Tell the owner in one line\nno process names refund's worktree in its command\n$/);
  assert.ok(existsSync(t2));
  assert.deepEqual(workers(s2), []);

  // --keep-worktree: no check, merged or not.
  const s3 = setup();
  assert.equal(start(s3, 'refund').code, 0);
  const t3 = realTree(s3, { push: true, merged: true });
  const left = run(s3, ['--end', 'refund', '--keep-worktree']);
  assert.equal(left.code, 0, left.stderr);
  assert.doesNotMatch(left.stdout, /worktree .* (stays:|removed)|removed refund's worktree/);
  assert.ok(existsSync(t3));
  assert.match(run(s3, ['--who', 'refund', '--keep-worktree']).stderr, /--keep-worktree goes with --end <name>/);
  assert.match(run(s3, ['--end', 'x', '--keep-worktree', '--remove-worktree']).stderr, /say opposite things/);

  // Another session open in it (the owner looking at the merged work): the end happens, the worktree stays.
  const s4 = setup();
  assert.equal(start(s4, 'refund').code, 0);
  const t4 = realTree(s4, { push: true, merged: true });
  s4.session(process.pid, { sessionId: 'owner-look', name: 'look', cwd: join(t4, 'src') });
  const looked = run(s4, ['--end', 'refund']);
  assert.equal(looked.code, 0, looked.stderr);
  assert.match(looked.stdout, /refund's worktree .* stays: session look \(pid \d+\) works in it\. Tell the owner in one line\nno process names refund's worktree in its command\n$/);
  assert.ok(existsSync(t4));

  // An ignored file only it holds (a .env): git worktree remove would delete it, so it stays.
  const s5 = setup();
  assert.equal(start(s5, 'refund').code, 0);
  writeFileSync(join(s5.repo, 'package.json'), '{}\n'); // node_modules beside it is an install's
  gitIn(s5.repo, 'add', 'package.json');
  gitIn(s5.repo, 'commit', '-qm', 'chore: package.json');
  const t5 = realTree(s5, { push: true, merged: true });
  writeFileSync(join(s5.repo, '.git', 'info', 'exclude'), '.env\nnode_modules/\n');
  writeFileSync(join(t5, '.env'), 'TOKEN=mine\n');
  mkdirSync(join(t5, 'node_modules'));
  writeFileSync(join(t5, 'node_modules', 'x.js'), '1');
  const env = run(s5, ['--end', 'refund']);
  assert.equal(env.code, 0, env.stderr);
  assert.match(env.stdout, /refund's worktree .* stays: it holds 1 ignored file \(\.env\) that no install, build or main-clone copy gives back; removed its build output \(\d+ KB: node_modules\/\)\. Tell the owner in one line\nno process names refund's worktree in its command\n$/);
  assert.equal(readFileSync(join(t5, '.env'), 'utf8'), 'TOKEN=mine\n');
  assert.ok(!existsSync(join(t5, 'node_modules')), '#792: the build output of the worktree that stays goes');

  // Another worktree inside it, under a folder a build makes again: git would delete that one too.
  const s6 = setup();
  assert.equal(start(s6, 'refund').code, 0);
  const t6 = realTree(s6, { push: true, merged: true });
  writeFileSync(join(s6.repo, '.git', 'info', 'exclude'), 'build/\n');
  gitIn(s6.repo, 'worktree', 'add', '-q', '-b', 'fix/inner', join(t6, 'build', 'inner'));
  const nested = run(s6, ['--end', 'refund']);
  assert.equal(nested.code, 0, nested.stderr);
  assert.match(nested.stdout, /refund's worktree .* stays: worktree .*\/build\/inner sits inside it\. Tell the owner in one line\nno process names refund's worktree in its command\n$/);
  assert.ok(existsSync(join(t6, 'build', 'inner')));

  // A session only claude agents --json lists (a job whose session file is not written yet) works in it: it stays.
  const s7 = setup();
  assert.equal(start(s7, 'refund').code, 0);
  const t7 = realTree(s7, { push: true, merged: true });
  listAgents(s7, [{ id: 'feed0001', sessionId: 'feed0001-0000-4000-8000-other', kind: 'background', name: 'other-job', cwd: join(t7, 'src'), state: 'working' }]);
  const job = run(s7, ['--end', 'refund']);
  assert.equal(job.code, 0, job.stderr);
  assert.match(job.stdout, /refund's worktree .* stays: session other-job works in it\. Tell the owner in one line\nno process names refund's worktree in its command\n$/);
  assert.ok(existsSync(t7));
  // The worker's own job in that list, under another name (renamed), is no reason to keep it.
  const s8 = setup();
  assert.equal(start(s8, 'refund').code, 0);
  const t8 = realTree(s8, { push: true, merged: true });
  listAgents(s8, [{ id: 'ab12cd34', sessionId: workers(s8)[0].session, kind: 'background', name: 'refund-renamed', cwd: t8, state: 'working' }]);
  const own = run(s8, ['--end', 'refund']);
  assert.equal(own.code, 0, own.stderr);
  assert.match(own.stdout, /removed refund's worktree .*; its branch stays\nno process names refund's worktree in its command\n$/);
  // Another background job of the worker's name, under another id: names are not unique, so it stays.
  const s10 = setup();
  assert.equal(start(s10, 'refund').code, 0);
  const t10 = realTree(s10, { push: true, merged: true });
  listAgents(s10, [{ id: 'beef0002', sessionId: 'beef0002-0000-4000-8000-twin', kind: 'background', name: 'refund', cwd: t10, state: 'working' }]);
  s10.session(process.pid, { sessionId: 'beef0003-0000-4000-8000-twin', jobId: 'beef0003', kind: 'bg', name: 'refund', cwd: join(t10, 'src'), status: 'busy' });
  const twin = run(s10, ['--end', 'refund']);
  assert.equal(twin.code, 0, twin.stderr);
  assert.match(twin.stdout, /refund's worktree .* stays: session refund (\(pid \d+\) )?works in it\. Tell the owner in one line\nno process names refund's worktree in its command\n$/);
  assert.ok(existsSync(t10));

  // claude agents --json that cannot be read: no session can be shown not to work in it, so it stays.
  const s9 = setup();
  assert.equal(start(s9, 'refund').code, 0);
  const t9 = realTree(s9, { push: true, merged: true });
  writeFileSync(join(s9.bin, 'agents.json'), 'Error: not json');
  const unread = run(s9, ['--end', 'refund']);
  assert.equal(unread.code, 0, unread.stderr);
  assert.match(unread.stdout, /refund's worktree .* stays: claude agents --json could not be read \(.*\), so no session can be shown not to work in it\. Tell the owner in one line\nrefund's session could not be shown as gone \(claude agents --json could not be read\), so no leftover was looked for: none is to be stopped until it is\n$/);
  assert.ok(existsSync(t9));
});

// #792: 20 worktrees of a Flutter app held 23 GB of build output after their work stopped. A worktree --sweep keeps
// for its own unmerged or uncommitted work, with no session, worker or lock on it, loses its build output: ignored
// folders a build makes again beside their marker file; never a .env, another ignored folder or a tracked file.
test('--sweep removes the build output of an idle worktree it keeps, never a .env, another ignored folder or a worker\'s', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const tree = realTree(s, { push: true, merged: true });
  mkdirSync(join(tree, 'node_modules', 'x'), { recursive: true });
  writeFileSync(join(tree, 'node_modules', 'x', 'index.js'), '1\n');
  const wip = join(s.repo, '.claude', 'worktrees', 'wip');
  assert.equal(gitIn(s.repo, 'worktree', 'add', '-q', '-b', 'fix/wip', wip).status, 0);
  writeFileSync(join(wip, '.gitignore'), 'node_modules/\nbuild/\n.dart_tool/\n.env\nnotes/\n');
  writeFileSync(join(wip, 'package.json'), '{}\n');
  mkdirSync(join(wip, 'app'));
  writeFileSync(join(wip, 'app', 'pubspec.yaml'), 'name: app\n');
  gitIn(wip, 'add', '.gitignore', 'package.json', 'app/pubspec.yaml');
  assert.equal(gitIn(wip, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgSign=false', 'commit', '-qm', 'wip').status, 0);
  for (const f of ['node_modules/pkg/index.js', 'build/out.js', 'app/.dart_tool/cache.bin', 'app/build/app.apk', 'notes/mine.md', '.env']) {
    mkdirSync(dirname(join(wip, f)), { recursive: true });
    writeFileSync(join(wip, f), 'x'.repeat(4096));
  }
  const dry = run(s, ['--sweep', '--dry-run']);
  assert.equal(dry.code, 0, dry.stderr);
  assert.match(dry.stdout, /kept .*worktrees\/wip: [^\n]*; would remove its build output \([^:]+: (?=.*node_modules\/)(?=.*build\/)(?=.*app\/\.dart_tool\/)(?=.*app\/build\/)/);
  assert.ok(existsSync(join(wip, 'build', 'out.js')), 'a dry run removes nothing');
  const res = run(s, ['--sweep']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /kept .*worktrees\/wip: .*; removed its build output \(/);
  assert.match(res.stdout, /^0 removed \(0 KB freed\), 2 kept \([^)]*\), build output removed from 1 kept \(\d+ KB\)$/m);
  for (const f of ['node_modules', 'build', 'app/.dart_tool', 'app/build']) assert.ok(!existsSync(join(wip, f)), f);
  for (const f of ['notes/mine.md', '.env', 'package.json', 'app/pubspec.yaml']) assert.ok(existsSync(join(wip, f)), f);
  assert.ok(existsSync(join(tree, 'node_modules', 'x', 'index.js')), 'a registered worker\'s worktree keeps everything');
  // A session working in it keeps its build output too.
  for (const f of ['build/out.js']) { mkdirSync(dirname(join(wip, f)), { recursive: true }); writeFileSync(join(wip, f), '1'); }
  s.session(process.pid, { sessionId: 'beef0009-0000-4000-8000-wip', jobId: 'beef0009', kind: 'bg', name: 'wip', cwd: wip, status: 'busy' });
  assert.doesNotMatch(run(s, ['--sweep']).stdout, /worktrees\/wip: .*removed its build output/);
  assert.ok(existsSync(join(wip, 'build', 'out.js')));
});

test('--sweep removes a clean, merged, idle worktree of a registered repo, keeps a registered worker\'s, and --deps says why it cannot clone', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const tree = realTree(s, { push: true, merged: true });
  const done = join(s.repo, '.claude', 'worktrees', 'done');
  assert.equal(gitIn(s.repo, 'worktree', 'add', '-q', '-b', 'fix/done', done).status, 0);
  const dry = run(s, ['--sweep', '--dry-run']);
  assert.equal(dry.code, 0, dry.stderr);
  assert.match(dry.stdout, /would go .*worktrees\/done \(clean, merged, idle\)/);
  assert.match(dry.stdout, /kept .*worktrees\/refund: worker refund is registered/);
  assert.ok(existsSync(done));
  const res = run(s, ['--sweep']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /removed .*worktrees\/done \(branch fix\/done kept\)/);
  assert.match(res.stdout, /1 removed .*1 kept/);
  assert.equal(existsSync(done), false);
  assert.ok(existsSync(tree));
  assert.ok(branches(s).includes('fix/done'));
  assert.match(run(s, ['--sweep', '--deps']).stderr, /two commands/);
  assert.match(run(s, ['--sweep', '--end', 'refund']).stderr, /--sweep takes only --dry-run: --end goes on a run of its own/);
  assert.match(run(s, ['--deps', '--dry-run']).stderr, /--deps takes nothing else: --dry-run/);
  assert.deepEqual(workers(s).map((w) => w.name), ['refund'], 'nothing ended');
  const deps = spawnSync(process.execPath, [WORKER, '--deps'], { env: s.env, cwd: tree, encoding: 'utf8' });
  assert.equal(deps.status, 0, deps.stderr);
  assert.match(deps.stdout, /^no clone: .*; run the repo's install as usual\n$/);
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify({ version: 1, repos: [] }));
  assert.match(run(s, ['--sweep']).stderr, /no registered repos to sweep/);
});

test('--remove-worktree goes with --end only, and never removes an adopted session\'s worktree', () => {
  const s = setup();
  assert.match(run(s, ['--who', 'refund', '--remove-worktree']).stderr, /--remove-worktree goes with --end <name>/);
  assert.equal(start(s, 'refund').code, 0);
  const tree = realTree(s, { push: true, merged: true });
  const reg = JSON.parse(readFileSync(s.registry, 'utf8'));
  reg.workers[0].kind = 'adopted';
  writeFileSync(s.registry, JSON.stringify(reg));
  const res = run(s, ['--end', 'refund', '--remove-worktree']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /refund is an adopted session, which stays open and may be working in it/);
  assert.ok(existsSync(tree));
  assert.equal(workers(s).length, 1);
});

test('--end --remove-worktree removes only a worktree git lists, under the repo\'s .claude/worktrees/', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const [w] = workers(s);
  // A folder at the recorded place that git does not list: kept.
  dropStartTree(s, w.worktree);
  mkdirSync(w.worktree, { recursive: true });
  writeFileSync(join(w.worktree, 'keep.txt'), 'mine\n');
  const res = run(s, ['--end', 'refund', '--remove-worktree']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /git does not list .* as a worktree of .*\. Nothing ended/);
  assert.ok(existsSync(join(w.worktree, 'keep.txt')));
  // A recorded worktree outside .claude/worktrees/: kept.
  const reg = JSON.parse(readFileSync(s.registry, 'utf8'));
  reg.workers[0].worktree = s.repo;
  writeFileSync(s.registry, JSON.stringify(reg));
  assert.match(run(s, ['--end', 'refund', '--remove-worktree']).stderr, /is not under .*\.claude\/worktrees\/\. Nothing ended/);
  assert.ok(existsSync(join(s.repo, 'README.md')));
  assert.equal(workers(s).length, 1);
});

test("--end --remove-worktree clears a session lock whose process is gone, and keeps a hand-made or live one", () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const tree = realTree(s, { push: true, merged: true });
  // Someone else's lock: nothing ends.
  lockTree(s, tree, 'on a removable disk');
  const kept = run(s, ['--end', 'refund', '--remove-worktree']);
  assert.equal(kept.code, 1);
  assert.match(kept.stderr, /it is locked \(on a removable disk\)\. Nothing ended/);
  assert.equal(workers(s).length, 1);
  // Another session's lock, its process running: that session's, kept.
  gitIn(s.repo, 'worktree', 'unlock', tree);
  lockTree(s, tree, `claude session other (pid ${process.pid} start ${startOf(process.pid)})`);
  assert.match(run(s, ['--end', 'refund', '--remove-worktree']).stderr, new RegExp(`its lock's process ${process.pid} \\(session other\\) still runs\\. Nothing ended`));
  assert.equal(workers(s).length, 1);
  // A session's lock whose process is gone (that pid another program's by now), its own or another's: stale (#476),
  // unlocked and removed.
  for (const name of ['refund', 'other']) {
    const sx = name === 'refund' ? s : setup();
    if (sx !== s) assert.equal(start(sx, 'refund').code, 0);
    const tx = sx === s ? tree : realTree(sx, { push: true, merged: true });
    gitIn(sx.repo, 'worktree', 'unlock', tx);
    lockTree(sx, tx, `claude session ${name} (pid ${process.pid} start Thu Jan  1 00:00:00 2026)`);
    const res = run(sx, ['--end', 'refund', '--remove-worktree']);
    assert.equal(res.code, 0, `${name}: ${res.stderr}`);
    assert.match(res.stdout, /removed refund's worktree .*; its branch stays/);
    assert.equal(existsSync(tx), false, name);
    assert.ok(branches(sx).includes('feat/refund'));
  }
});

test('--end --remove-worktree keeps a worktree whose lock start it cannot read while that pid runs, and a detached HEAD', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const tree = realTree(s, { push: true, merged: true });
  const reason = `claude session refund (pid ${process.pid} start 2026-11-18T10:00:00Z)`;
  lockTree(s, tree, reason);
  const res = run(s, ['--end', 'refund', '--remove-worktree']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /stays: its session's process \d+ still holds its lock/);
  assert.ok(existsSync(tree));
  assert.match(gitIn(s.repo, 'worktree', 'list', '--porcelain').stdout, new RegExp(`locked ${reason.replace(/[()]/g, '\\$&')}`));
  // Detached: refused before anything ends.
  const s2 = setup();
  assert.equal(start(s2, 'refund').code, 0);
  const t2 = realTree(s2, { push: true, merged: true });
  gitIn(t2, 'checkout', '-q', '--detach');
  const det = run(s2, ['--end', 'refund', '--remove-worktree']);
  assert.equal(det.code, 1);
  assert.match(det.stderr, /its HEAD is detached, so no branch would keep its commits\. Nothing ended/);
  assert.equal(workers(s2).length, 1);
});

test('--end --remove-worktree keeps a worktree whose lock a live process of its session still holds, the end done', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const tree = realTree(s, { push: true, merged: true });
  lockTree(s, tree, `claude session refund (pid ${process.pid} start ${startOf(process.pid)})`);
  const res = run(s, ['--end', 'refund', '--remove-worktree']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, new RegExp(`refund's worktree .* stays: its session's process ${process.pid} still holds its lock`));
  assert.ok(existsSync(tree));
  assert.deepEqual(workers(s), []);
});

test('--end on a background worker whose stop does not take keeps it in the registry', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  s.session(process.pid, { sessionId: workers(s)[0].session, jobId: 'ab12cd34', cwd: workers(s)[0].worktree, kind: 'bg', name: 'refund', status: 'idle' });
  writeFileSync(join(s.bin, 'mode'), 'nostop');
  const res = run(s, ['--end', 'refund']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /could not stop refund's background session.*it stays in the registry/);
  assert.equal(workers(s).length, 1);
});

test('--end on a background worker open in the owner\'s terminal stops nothing: the session is the owner\'s', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  s.session(process.pid, { sessionId: workers(s)[0].session, cwd: workers(s)[0].worktree, kind: 'interactive', name: 'refund', status: 'idle' });
  const res = run(s, ['--end', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(s.claudeCalls().map((c) => c.argv).filter((a) => a[0] === 'stop'), []);
  // #732 review: its processes are the open session's own, so none is named to stop.
  assert.match(res.stdout, /refund's session stays open, so the processes in its worktree are its own/);
  assert.doesNotMatch(res.stdout, /no process names|still running with/);
  assert.deepEqual(workers(s), []);
});

// A worker resumed under a new id while workers.json keeps the old one (card 2026-11-12, #209 review): --end, --rebrief
// and --rethread find it as --who and --wake do. Before, --end found nothing to stop under the registry id and took a
// running worker out of the registry, and --rebrief and --rethread said it had no live session.
test('--end, --rebrief and --rethread find a moved worker that runs under its live id, as --who and --wake do', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const [w] = workers(s);
  const MOVED = 'ffff0000-0000-4000-8000-moved';
  const moved = { id: 'ffff0000', pid: process.pid, sessionId: MOVED, kind: 'background', name: 'refund-2', cwd: w.worktree, status: 'idle', state: 'done', startedAt: Date.now() };
  listAgents(s, [moved]);
  s.session(process.pid, { sessionId: MOVED, jobId: 'ffff0000', cwd: w.worktree, kind: 'bg', name: 'refund-2', status: 'idle' });
  // Listed with its process ended: that id runs nothing, whatever a session file says.
  listAgents(s, [{ ...moved, pid: undefined, status: undefined, state: 'done' }]);
  assert.match(run(s, ['--rebrief', 'refund']).stdout, /^refund: brief rewritten; no live session/);
  listAgents(s, [moved]);
  assert.match(run(s, ['--rebrief', 'refund']).stdout, /^refund: brief rewritten\. Send with SendMessage to "refund-2"/);
  const re = run(s, ['--rethread', 'refund', '--thread', 'shop-demo/refund-own']);
  assert.equal(re.code, 0, re.stderr);
  assert.match(re.stdout, /Send with SendMessage to "refund-2"/);
  const res = run(s, ['--end', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(stops(s), [['stop', 'ffff0000']]);
  assert.match(res.stdout, /^stopped refund's background session \(job ffff0000; its worktree stays\) and removed refund/);
  assert.deepEqual(workers(s), []);
});

// Found by its name alone, outside the worker's worktree: maybe another job of that name, so --end stops nothing.
test('--end stops no job that shares only the worker\'s name, outside its worktree; an unread listing is said', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const OTHER = 'eeee0000-0000-4000-8000-other';
  const other = [{ id: 'eeee0000', pid: process.pid, sessionId: OTHER, kind: 'background', name: 'refund', cwd: s.repo, status: 'idle', state: 'done', startedAt: Date.now() }];
  listAgents(s, other);
  s.session(process.pid, { sessionId: OTHER, jobId: 'eeee0000', cwd: s.repo, kind: 'bg', name: 'refund', status: 'idle' });
  assert.match(run(s, ['--rebrief', 'refund']).stdout, /^refund: brief rewritten; no live session, it reads/);
  writeFileSync(join(s.bin, 'agents.json'), 'not json');
  assert.match(run(s, ['--rebrief', 'refund']).stdout, /no live session \(claude agents --json could not be read, so a session it moved to was not looked for\)/);
  assert.match(run(s, ['--rethread', 'refund', '--thread', 'shop-demo/refund-own']).stdout, /It has no live session \(claude agents --json could not be read/);
  listAgents(s, other);
  const res = run(s, ['--end', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(stops(s), []);
  assert.deepEqual(workers(s), []);
});

test('--end on a moved worker whose stop does not take keeps it in the registry', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const [w] = workers(s);
  const MOVED = 'ffff0000-0000-4000-8000-moved';
  listAgents(s, [{ id: 'ffff0000', pid: process.pid, sessionId: MOVED, kind: 'background', name: 'refund', cwd: w.worktree, status: 'busy', state: 'working', startedAt: Date.now() }]);
  s.session(process.pid, { sessionId: MOVED, jobId: 'ffff0000', cwd: w.worktree, kind: 'bg', name: 'refund', status: 'busy' });
  writeFileSync(join(s.bin, 'mode'), 'nostop');
  const res = run(s, ['--end', 'refund']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /could not stop refund's background session.*it stays in the registry/);
  assert.equal(workers(s).length, 1);
  // claude agents --json unreadable: the registry id alone, said so.
  writeFileSync(join(s.bin, 'agents.json'), 'not json');
  writeFileSync(join(s.bin, 'mode'), '');
  const blind = run(s, ['--end', 'refund']);
  assert.equal(blind.code, 0, blind.stderr);
  assert.match(blind.stderr, /claude agents --json could not be read, so a session refund moved to was not looked for: stop any job named refund in claude agents by hand/);
  assert.deepEqual(workers(s), []);
});

test('--type picks the branch prefix of the git standard; anything else is refused', () => {
  const s = setup();
  assert.equal(start(s, 'login-loop', ['--type', 'fix']).code, 0);
  assert.match(readFileSync(join(s.data, 'briefs', 'login-loop.md'), 'utf8'), /branch fix\/login-loop,/);
  const bad = start(s, 'docs-x', ['--type', 'docs']);
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /--type must be feat, fix, hotfix, release or chore/);
  // The branch is held to the git skill's rule (skills/git/branch.mjs): a doubled or trailing dash is refused.
  for (const name of ['x--y', 'x-']) assert.match(start(s, name, ['--type', 'fix']).stderr, new RegExp(`the branch fix/${name}, which the git skill's branch rule refuses`), name);
  const fine = start(s, 'v2-crash', ['--type', 'hotfix', '--thread', 'shop-demo/v2']);
  assert.equal(fine.code, 0, fine.stderr);
});

test('two workers in the same repo each get their own worktree', () => {
  const s = setup();
  assert.equal(start(s, 'one').code, 0);
  assert.equal(start(s, 'two', ['--thread', 'shop-demo/two']).code, 0);
  assert.deepEqual(workers(s).map((w) => w.worktree), ['one', 'two'].map((n) => join(s.repo, '.claude', 'worktrees', n)));
});

test('--check and --out-of-scope reach the brief, survive --rebrief, and each is left out when not given', () => {
  const s = setup();
  // Each on its own thread: a background worker holds its thread until it is closed.
  const start = (s, n, extra) => run(s, ['--repo', s.repo, '--name', n, ...BASE, '--thread', `shop-demo/${n}`, ...extra]);
  assert.equal(start(s, 'both', ['--check', 'npm test', '--out-of-scope', 'api/payments/**']).code, 0);
  const line = (n) => readFileSync(join(s.data, 'briefs', `${n}.md`), 'utf8').split('\n').find((l) => /Done-check|Out of scope/.test(l));
  assert.equal(line('both'), '**Done-check:** npm test. **Out of scope:** api/payments/**.');
  assert.equal(start(s, 'check-only', ['--check', 'npm test']).code, 0);
  assert.equal(line('check-only'), '**Done-check:** npm test.');
  assert.equal(start(s, 'dollar', ['--check', "npm test -- --grep '$$' $& $'"]).code, 0);
  assert.equal(line('dollar'), "**Done-check:** npm test -- --grep '$$' $& $'.");
  assert.equal(start(s, 'scope-only', ['--out-of-scope', 'docs/**']).code, 0);
  assert.equal(line('scope-only'), '**Out of scope:** docs/**.');
  assert.equal(run(s, ['--rebrief', 'all']).code, 0);
  assert.equal(line('both'), '**Done-check:** npm test. **Out of scope:** api/payments/**.');
  assert.equal(line('scope-only'), '**Out of scope:** docs/**.');
});

test('a Go repo: the brief names the installed Go skills and the docs line, never a catalog skill not installed', () => {
  const s = setup();
  writeFileSync(join(s.repo, 'go.mod'), 'module example.test/api\n\ngo 1.23\n');
  skill(s, 'golang-patterns');
  skill(s, 'go-error-handling');
  skill(s, 'react-patterns'); // installed, but nothing in the repo points to it
  plugins(s, { 'context7@context7-marketplace': [] });
  roles(s, 'dev');
  const brief = briefOf(s, 'go-one');
  assert.equal(fitLine(brief), '**Skills that fit this repo:** go-error-handling, golang-patterns. Use each where it fits.');
  assert.match(brief, /^\*\*An API you are unsure of\*\* is read from the library's docs \(context7 if it is connected\) or looked up with the research skill first \(rule 6b\), never guessed\.$/m);
  // A Go module with no main.go or cmd/ is a library: no app for run to launch. One with cmd/ has one.
  mkdirSync(join(s.repo, 'cmd', 'api'), { recursive: true });
  assert.equal(fitLine(briefOf(s, 'go-two')), '**Skills that fit this repo:** go-error-handling, golang-patterns, run. Use each where it fits.');
  // golang-concurrency and golang-testing are in the catalog for go.mod but not installed: not named.
  assert.doesNotMatch(brief, /golang-concurrency|golang-testing|react-patterns/);
});

test('a Go repo without dev loading gets no Go names: its catalog counts only while the role plugin is installed and enabled', () => {
  const s = setup();
  writeFileSync(join(s.repo, 'go.mod'), 'module example.test/api\n');
  skill(s, 'golang-patterns');
  assert.equal(fitLine(briefOf(s, 'go-none')), undefined, 'not installed');
  roles(s, 'dev');
  writeFileSync(join(s.cfg, 'settings.json'), JSON.stringify({ enabledPlugins: { 'dev@onscope': false } }));
  assert.equal(fitLine(briefOf(s, 'go-off')), undefined, 'turned off');
  writeFileSync(join(s.cfg, 'settings.json'), '{}');
  assert.equal(fitLine(briefOf(s, 'go-on')), '**Skills that fit this repo:** golang-patterns. Use each where it fits.');
});

test('a Nuxt repo with Playwright: the installed web skill is named, by nuxt standing for vue', () => {
  const s = setup();
  writeFileSync(join(s.repo, 'package.json'), JSON.stringify({ dependencies: { nuxt: '^3.15.0' }, devDependencies: { '@playwright/test': '^1.49.0' } }));
  writeFileSync(join(s.repo, 'playwright.config.ts'), 'export default {};\n');
  plugins(s, { 'frontend-design@claude-plugins-official': ['frontend-design'] });
  roles(s, 'dev');
  const brief = briefOf(s, 'nuxt-one');
  assert.equal(fitLine(brief), '**Skills that fit this repo:** frontend-design, run. Use each where it fits.');
  // context7 matches package.json but is not installed here: no "(context7)".
  assert.match(brief, /^\*\*An API you are unsure of\*\* is read from the library's docs or looked up with the research skill first/m);
});

test('a repo with nothing matching gets neither line; a matching skill not installed here is never named', () => {
  const s = setup();
  skill(s, 'golang-patterns');
  plugins(s, { 'frontend-design@claude-plugins-official': ['frontend-design'] });
  const plain = briefOf(s, 'plain-one');
  assert.equal(fitLine(plain), undefined);
  assert.doesNotMatch(plain, /An API you are unsure of/);
  assert.doesNotMatch(plain, /\{\{skills\}\}|\n\n\nHow a worker works/);
  // A Next.js repo: frontend-design is installed only for another project; react-patterns is not installed;
  // only run, which ships with Claude Code, is named.
  writeFileSync(join(s.repo, 'package.json'), JSON.stringify({ dependencies: { next: '16.0.0', react: '19.2.0' } }));
  writeFileSync(join(s.cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'frontend-design@claude-plugins-official': [{ scope: 'project', projectPath: join(s.home, 'other'), installPath: join(s.home, 'nowhere') }] } }));
  assert.equal(fitLine(briefOf(s, 'next-one')), '**Skills that fit this repo:** run. Use each where it fits.');
});

test('a monorepo with nothing at its root: the stacks one level down are read and merged', () => {
  const s = setup();
  // The layout of a real monorepo: a Flutter app, a Next.js web app and a Go service, each in its own folder.
  for (const d of ['apps/mobile', 'apps/web', 'services/api', 'server', 'node_modules/next']) mkdirSync(join(s.repo, d), { recursive: true });
  writeFileSync(join(s.repo, 'apps', 'mobile', 'pubspec.yaml'), 'name: mobile\n');
  writeFileSync(join(s.repo, 'apps', 'web', 'package.json'), JSON.stringify({ dependencies: { next: '16.0.0', react: '19.2.0' } }));
  writeFileSync(join(s.repo, 'services', 'api', 'go.mod'), 'module example.test/api\n');
  skill(s, 'react-patterns');
  skill(s, 'golang-patterns');
  skill(s, 'api-design'); // ecc-backend: express in node_modules is never read
  writeFileSync(join(s.repo, 'node_modules', 'next', 'package.json'), JSON.stringify({ dependencies: { express: '5.0.0' } }));
  roles(s, 'dev');
  assert.equal(fitLine(briefOf(s, 'mono-one')), '**Skills that fit this repo:** react-patterns, golang-patterns, run. Use each where it fits.');
  // A first-level folder that holds a manifest counts too, outside apps/, packages/ and services/.
  writeFileSync(join(s.repo, 'server', 'package.json'), JSON.stringify({ dependencies: { express: '5.0.0' } }));
  assert.equal(fitLine(briefOf(s, 'mono-two')), '**Skills that fit this repo:** react-patterns, golang-patterns, api-design, run. Use each where it fits.');
});

test('context7 alone gives the docs line only; a folder named like a package matches nothing; a plugin turned off is not named', () => {
  const s = setup();
  writeFileSync(join(s.repo, 'pyproject.toml'), '[project]\nname = "x"\n');
  plugins(s, { 'context7@context7-marketplace': [] });
  const py = briefOf(s, 'py-one');
  assert.equal(fitLine(py), undefined);
  assert.match(py, /^\*\*An API you are unsure of\*\* is read from the library's docs \(context7 if it is connected\)/m);
  // A root folder named react is no dependency; frontend-design is installed but turned off for the user.
  mkdirSync(join(s.home, 'work', 'demo-api', 'react'), { recursive: true });
  plugins(s, { 'frontend-design@claude-plugins-official': ['frontend-design'] });
  writeFileSync(join(s.cfg, 'settings.json'), JSON.stringify({ enabledPlugins: { 'frontend-design@claude-plugins-official': false } }));
  writeFileSync(join(s.repo, 'package.json'), JSON.stringify({ dependencies: { vue: '3.5.0' } }));
  const vue = briefOf(s, 'vue-one');
  assert.equal(fitLine(vue), '**Skills that fit this repo:** run. Use each where it fits.');
  writeFileSync(join(s.repo, 'package.json'), '{}');
  assert.doesNotMatch(briefOf(s, 'folder-one'), /Skills that fit|An API you are unsure of/);
});

test('each stack name the catalog does not list, and each app sign for run, reaches the line', () => {
  const s = setup();
  skill(s, 'react-patterns');
  skill(s, 'database-migrations');
  roles(s, 'dev');
  const cases = [
    [{ deps: { expo: '52.0.0' } }, 'react-patterns, run'],
    [{ deps: { 'react-native': '0.76.0' } }, 'react-patterns, run'],
    [{ deps: { '@prisma/client': '6.0.0' } }, 'database-migrations'],
    [{ deps: { 'drizzle-kit': '0.30.0' } }, 'database-migrations'],
    [{ deps: { fastify: '5.0.0' } }, 'database-migrations, run'],
    [{ deps: { express: '5.0.0' } }, 'database-migrations, run'],
    [{ dir: 'prisma/migrations' }, 'database-migrations'],
    [{ dir: 'drizzle' }, 'database-migrations'],
    [{ file: 'Dockerfile' }, 'run'],
    [{ file: 'pubspec.yaml' }, 'run'],
    [{ file: 'main.go' }, 'run'],
  ];
  cases.forEach(([c, want], i) => {
    const repo = join(s.home, 'work', `stack-${i}`);
    mkdirSync(repo, { recursive: true });
    gitIn(repo, 'init', '-q', '-b', 'main');
    if (c.deps) writeFileSync(join(repo, 'package.json'), JSON.stringify({ dependencies: c.deps }));
    if (c.dir) mkdirSync(join(repo, c.dir), { recursive: true });
    writeFileSync(join(repo, c.file ?? 'README.md'), 'x\n');
    gitIn(repo, 'add', '.');
    gitIn(repo, 'commit', '-qm', 'init');
    const r = realpathSync(repo);
    writeFileSync(join(s.data, 'broker.json'), JSON.stringify({ version: 1, repos: [r] }));
    writeFileSync(join(s.cfg, '.claude.json'), JSON.stringify({ projects: { [r]: { hasTrustDialogAccepted: true } } }));
    const res = run(s, ['--repo', r, '--name', `stack-${i}`, ...BASE, '--dry-run']);
    assert.equal(res.code, 0, res.stderr);
    assert.equal(fitLine(JSON.parse(res.stdout).brief), `**Skills that fit this repo:** ${want}. Use each where it fits.`, JSON.stringify(c));
  });
});

test('a migrations folder names an installed database-migrations skill; --rebrief keeps the line', () => {
  const s = setup();
  mkdirSync(join(s.repo, 'db', 'migrations'), { recursive: true });
  skill(s, 'database-migrations');
  assert.equal(start(s, 'db-one').code, 0);
  const line = () => fitLine(readFileSync(join(s.data, 'briefs', 'db-one.md'), 'utf8'));
  assert.equal(line(), '**Skills that fit this repo:** database-migrations. Use each where it fits.');
  assert.equal(run(s, ['--rebrief', 'db-one']).code, 0);
  assert.equal(line(), '**Skills that fit this repo:** database-migrations. Use each where it fits.');
});

test('a folder whose trust dialog the owner has not accepted opens only the trust session, never the worker', () => {
  const s = setup({ trust: false });
  const res = start(s, 'refund');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /is not trusted yet.*opened a Claude Code session in .* accepts its trust dialog there, then quits it \(\/exit\)\. Then start the worker again/);
  const calls = s.calls();
  assert.equal(calls.length, 1);
  assert.match(calls[0][calls[0].indexOf('--command') + 1], / --name onscope-trust$/);
  assert.deepEqual(s.osaCalls(), []);
  assert.deepEqual(workers(s), []);
  assert.ok(!existsSync(join(s.cfg, '.claude.json')), 'onscope never accepts it for the owner');
});

// Claude Code stops its trust walk at the git root: a trusted folder above the repo does not cover it, and a
// start that counted one opened a session stuck at the dialog until the 30s timeout.
test('a trusted folder above the repo does not count; a symlinked entry for the repo itself does', () => {
  const s = setup({ trust: false });
  const trustFile = join(s.cfg, '.claude.json');
  const trustOnly = (p) => writeFileSync(trustFile, JSON.stringify({ projects: { [p]: { hasTrustDialogAccepted: true } } }));
  trustOnly(join(s.home, 'work'));
  const res = run(s, ['--repo', s.repo, '--name', 'refund', ...BASE, '--dry-run']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /is not trusted yet/);
  const link = join(s.home, 'link-to-repo');
  symlinkSync(s.repo, link);
  trustOnly(link);
  const ok = run(s, ['--repo', s.repo, '--name', 'refund', ...BASE, '--dry-run']);
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(readFileSync(trustFile, 'utf8'), JSON.stringify({ projects: { [link]: { hasTrustDialogAccepted: true } } }), 'read only, never written');
});

test('--trust opens a plain session in front in a registered repo not trusted yet, and nothing once it is', () => {
  const s = setup({ trust: false });
  const res = run(s, ['--trust', s.repo]);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /accepts its trust dialog there, then quits it/);
  const [argv] = s.calls();
  assert.equal(argv[argv.indexOf('--cwd') + 1], s.repo);
  assert.equal(argv[argv.indexOf('--focus') + 1], 'true', 'the owner sees the dialog');
  const command = argv[argv.indexOf('--command') + 1];
  assert.match(command, /^env CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false '\/[^']+' --name onscope-trust$/);
  assert.deepEqual(workers(s), [], 'it is not a worker');
  assert.ok(!existsSync(join(s.cfg, '.claude.json')), 'onscope never accepts it for the owner');
  writeFileSync(join(s.cfg, '.claude.json'), JSON.stringify({ projects: { [s.repo]: { hasTrustDialogAccepted: true } } }));
  const again = run(s, ['--trust', s.repo]);
  assert.match(again.stdout, /is trusted already/);
  assert.equal(s.calls().length, 1);
});

test('cmux refusing this process opens the trust session in a Terminal window and says why; outside cmux it says nothing of cmux', () => {
  const s = setup({ trust: false });
  writeFileSync(join(s.bin, 'mode'), 'denied');
  const res = run(s, ['--trust', s.repo]);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(s.calls()[0][0], 'new-workspace');
  const [osa] = s.osaCalls();
  assert.equal(osa.at(-2), s.repo);
  assert.match(osa.at(-1), / --name onscope-trust$/);
  assert.match(res.stdout, /cmux refused to open a workspace \(Error: ERROR: Access denied - only processes started inside cmux can connect\)/);
  const plain = setup({ trust: false });
  const t = run(plain, ['--trust', plain.repo], { CMUX_SOCKET_PATH: '' });
  assert.equal(t.code, 0, t.stderr);
  assert.deepEqual(plain.calls(), []);
  assert.equal(plain.osaCalls().length, 1);
  assert.doesNotMatch(t.stdout, /cmux refused/);
});

// An inherited CMUX_SOCKET_PATH outside cmux's own terminal: the master in cmux's local-tmux (its env as read on
// 2026-11-09: cmux's bundle id, TERM_PROGRAM tmux), or another terminal opened from cmux. cmux would refuse it, and
// the refusal read as the local-tmux reason in the other terminal.
test('an inherited CMUX_SOCKET_PATH outside cmux\'s own terminal tries no cmux: a Terminal window, no cmux reason', () => {
  for (const env of [{ TERM_PROGRAM: 'tmux' }, { __CFBundleIdentifier: 'com.apple.Terminal', TERM_PROGRAM: 'Apple_Terminal' }, { __CFBundleIdentifier: '', TERM_PROGRAM: '' }]) {
    const s = setup({ trust: false });
    writeFileSync(join(s.bin, 'mode'), 'denied');
    const res = run(s, ['--trust', s.repo], env);
    assert.equal(res.code, 0, res.stderr);
    assert.deepEqual(s.calls(), [], `${JSON.stringify(env)}: no cmux call`);
    assert.equal(s.osaCalls().length, 1);
    assert.doesNotMatch(res.stdout, /cmux refused/);
    assert.match(res.stdout, new RegExp(`Not in cmux's own terminal \\(TERM_PROGRAM ${env.TERM_PROGRAM || 'unset'}\\), so no cmux workspace`));
  }
});

test('cmux cut off by its timeout opens no Terminal window too: it may still open the trust session', () => {
  const s = setup({ trust: false });
  writeFileSync(join(s.bin, 'mode'), 'hang');
  const res = run(s, ['--trust', s.repo], { ONSCOPE_CMUX_TIMEOUT_MS: '1000' });
  assert.equal(res.code, 0, res.stderr);
  // #917: the run's own note below says cmux was run and cut off. The fake logs its call once node has started it,
  // which a loaded machine can push past the 1 s cut: then the log is empty, never another call.
  const calls = s.calls();
  assert.ok(calls.length === 0 || (calls.length === 1 && calls[0][0] === 'new-workspace'), JSON.stringify(calls));
  assert.deepEqual(s.osaCalls(), [], 'never a second session');
  assert.match(res.stdout, /could not open a terminal \(cmux did not answer within 1 s and may still open "onscope-trust"; no Terminal window was opened, so it is not opened twice\)/);
});

test('in Orca, --trust adds the repo to Orca and opens the trust session in a focused Orca tab there; no cmux, no Terminal', () => {
  const s = setup({ trust: false });
  const res = run(s, ['--trust', s.repo], withOrca(s));
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /opened a Claude Code session in .* in a new Orca tab, "onscope-trust"/);
  const calls = orcaCalls(s);
  assert.deepEqual(calls.map((c) => c.slice(0, 2).join(' ')), ['terminal create', 'repo list', 'repo add', 'repo set', 'terminal create']);
  assert.deepEqual(calls[2], ['repo', 'add', '--path', s.repo, '--kind', 'git', '--json']);
  assert.deepEqual(calls[3], ['repo', 'set', '--repo', `path:${s.repo}`, '--external-worktree-visibility', 'show', '--json']);
  const create = calls[4];
  assert.equal(create[create.indexOf('--worktree') + 1], `path:${s.repo}`);
  assert.equal(create[create.indexOf('--title') + 1], 'onscope-trust');
  assert.ok(create.includes('--focus'));
  const command = create[create.indexOf('--command') + 1];
  assert.match(command, /^\/bin\/sh -c '.*unset CLAUDE_CODE_PLUGIN_DIRS .*CLAUDE_CONFIG_DIR=\$1; export CLAUDE_CONFIG_DIR; exec env CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false .* --name onscope-trust' sh '[^']+'$/, 'the config folder is sh\'s $1, quoted once at the top level (#636)');
  assert.doesNotMatch(command, /; exit$/, 'the tab stays for the owner to answer the dialog');
  assert.deepEqual(s.calls(), [], 'no cmux');
  assert.deepEqual(s.osaCalls(), [], 'no Terminal window');
});

// #829: a session in Orca's own agent pane (Orca's bundled claude runtime) had no TERM_PROGRAM=Orca, so --open went to
// Terminal.app; Orca marks such a session with ORCA_AGENT_PANE.
test('a session in an Orca agent pane with no TERM_PROGRAM=Orca opens the trust session in an Orca tab too', () => {
  const s = setup({ trust: false });
  const { ONSCOPE_ORCA_CLI } = withOrca(s);
  const res = run(s, ['--trust', s.repo], { ONSCOPE_ORCA_CLI, TERM_PROGRAM: '', __CFBundleIdentifier: '', ORCA_AGENT_PANE: '98658c0e-0000-4000-8000-000000000000' });
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /in a new Orca tab, "onscope-trust"/);
  assert.deepEqual(s.osaCalls(), [], 'no Terminal window');
  assert.deepEqual(s.calls(), [], 'no cmux');
});

test('Orca refusing opens the trust session in a Terminal window as before and says Orca refused', () => {
  const s = setup({ trust: false });
  const env = withOrca(s);
  writeFileSync(join(s.bin, 'orca-mode'), 'refuse');
  const res = run(s, ['--trust', s.repo], env);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(s.osaCalls().length, 1);
  assert.match(res.stdout, /in a new Terminal window .*Orca refused to open a tab \(orca terminal create failed: Orca is not running\)\./);
});

test('outside Orca, --trust makes no Orca call: cmux in cmux\'s own terminal, as before', () => {
  const s = setup({ trust: false });
  const { ONSCOPE_ORCA_CLI } = withOrca(s);
  const res = run(s, ['--trust', s.repo], { ONSCOPE_ORCA_CLI });
  assert.equal(res.code, 0, res.stderr);
  assert.equal(s.calls()[0][0], 'new-workspace');
  assert.deepEqual(orcaCalls(s), []);
});

test('a trust session already open in the repo is not opened twice; --trust takes no worker flags', () => {
  const s = setup({ trust: false });
  s.session(process.pid, { sessionId: 'trust-sid', cwd: s.repo, name: 'onscope-trust', status: 'idle' });
  const res = start(s, 'refund');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /is open in .* already \(onscope-trust, pid \d+\)/);
  assert.match(run(s, ['--trust', s.repo]).stdout, /already/);
  assert.deepEqual(s.calls(), []);
  for (const t of [s.repo, '']) {
    const both = run(s, ['--trust', t, '--repo', s.repo]);
    assert.equal(both.code, 1);
    assert.match(both.stderr, /--trust takes only the folder/);
  }
});

test('--trust runs from a normal session too (no master needed)', () => {
  const s = setup({ trust: false });
  const res = run(s, ['--trust', s.repo], { ONSCOPE_MASTER: '' });
  assert.equal(res.code, 0, res.stderr);
  assert.equal(s.calls().length, 1);
});

test('--trust refuses a repo that is neither registered nor bound', () => {
  const s = setup({ trust: false, register: false });
  const res = run(s, ['--trust', s.repo]);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /neither bound to a map domain nor registered/);
  assert.deepEqual(s.calls(), []);
});

test('a dry run reports an untrusted folder too', () => {
  const s = setup({ trust: false });
  const res = run(s, ['--repo', s.repo, '--name', 'refund', ...BASE, '--dry-run']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /is not trusted yet.*opens Claude Code in .* once and accepts it/);
  assert.deepEqual(s.calls(), [], 'a dry run opens nothing');
});

test('a folder neither mapped nor registered is refused', () => {
  const s = setup({ register: false });
  const res = start(s, 'refund');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /neither bound to a map domain nor registered/);
  assert.deepEqual(s.calls(), []);
});

test('a repo with no commit yet is refused: its worktree would have nothing to branch from', () => {
  const s = setup();
  const empty = join(s.home, 'work', 'empty-repo');
  mkdirSync(empty, { recursive: true });
  gitIn(empty, 'init', '-q', '-b', 'main');
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify({ version: 1, repos: [realpathSync(empty)] }));
  const res = run(s, ['--repo', empty, '--name', 'refund', ...BASE]);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /has no commit yet/);
  assert.deepEqual(s.calls(), []);
});

test('names are checked and unique', () => {
  const s = setup();
  assert.match(start(s, 'Bad_Name').stderr, /--name must be lowercase/);
  assert.equal(start(s, 'refund').code, 0);
  assert.match(start(s, 'refund').stderr, /already registered/);
});

test('outside a master session a start is refused (a dry run is not)', () => {
  const s = setup();
  const res = run(s, ['--repo', s.repo, '--name', 'refund', ...BASE], { ONSCOPE_MASTER: '' });
  assert.equal(res.code, 1);
  assert.match(res.stderr, /not an onscope master session/);
  const dry = run(s, ['--repo', s.repo, '--name', 'refund', ...BASE, '--dry-run'], { ONSCOPE_MASTER: '' });
  assert.equal(dry.code, 0, dry.stderr);
  const plan = JSON.parse(dry.stdout);
  assert.match(plan.open.command, /bypassPermissions/);
  assert.deepEqual(workers(s), [], 'a dry run registers nothing');
});

test('--end takes an old terminal worker (no kind, from 0.3.10 or before) out and removes its marker; its session stays open', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  terminalWorker(s);
  assert.ok(existsSync(join(s.data, 'sessions', 'ab12cd34-0000-4000-8000-refund')));
  const res = run(s, ['--end', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /its session stays open/);
  assert.doesNotMatch(res.stdout, /no process names|still running with/);
  assert.deepEqual(workers(s), []);
  assert.equal(existsSync(join(s.data, 'sessions', 'ab12cd34-0000-4000-8000-refund')), false);
});

test('--reported stamps the worker and keeps it in the registry', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const res = run(s, ['--reported', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /Once its PR is merged, end it: --end refund \(its worktree goes when clean and merged, else it is named\)/);
  // #732 review: only what the worker started is stopped; the owner's editor or shell is named, not stopped.
  assert.match(res.stdout, /stops the processes it can show are the worker's alone; one it only names is never yours to stop/);
  assert.ok(Date.parse(workers(s)[0].reported));
  assert.ok(existsSync(join(s.data, 'sessions', 'ab12cd34-0000-4000-8000-refund')));
  assert.notEqual(run(s, ['--reported', 'nobody']).code, 0);
});

test('owns must name files: prose is refused, none means the whole clone, --scope changes it', () => {
  const s = setup();
  const prose = start(s, 'refund', ['--owns', 'blog repo']);
  assert.notEqual(prose.code, 0);
  assert.match(prose.stderr, /names no files/);
  assert.deepEqual(workers(s), []);
  const bare = run(s, ['--repo', s.repo, '--name', 'refund', ...BASE.filter((_, i, a) => a[i] !== '--owns' && a[i - 1] !== '--owns')]);
  assert.equal(bare.code, 0, bare.stderr);
  assert.equal(workers(s)[0].owns, '**');
  assert.equal(workers(s)[0].thread, 'thread:shop-demo/refund-flow');
  assert.match(run(s, ['--scope', 'refund', '--owns', 'the api']).stderr, /names no files/);
  const set = run(s, ['--scope', 'refund', '--owns', 'api/refunds/** (refunds only)', '--replace']);
  assert.equal(set.code, 0, set.stderr);
  assert.equal(workers(s)[0].owns, 'api/refunds/** (refunds only)');
  assert.notEqual(run(s, ['--scope', 'nobody', '--owns', 'api/**']).code, 0);
});

// #768: the master skill says widen with --scope --owns, but --owns replaced the list and dropped what the worker owned.
test('--scope --owns adds to the files a worker owns and names the full list; --replace sets a new list', () => {
  const s = setup();
  assert.equal(start(s, 'refund', ['--owns', 'api/refunds/**, docs/refunds.md']).code, 0);
  const widened = run(s, ['--scope', 'refund', '--owns', 'tests/refunds/** api/refunds/**']);
  assert.equal(widened.code, 0, widened.stderr);
  assert.equal(workers(s)[0].owns, 'api/refunds/**, docs/refunds.md tests/refunds/**', 'kept, with only the new glob added');
  assert.match(widened.stdout, /^refund now owns api\/refunds\/\*\*, docs\/refunds\.md tests\/refunds\/\*\* \(added tests\/refunds\/\*\*\)\./);
  const same = run(s, ['--scope', 'refund', '--owns', 'docs/refunds.md']);
  assert.equal(same.code, 0, same.stderr);
  assert.match(same.stdout, /^refund already owns docs\/refunds\.md: owns stays api\/refunds\/\*\*, docs\/refunds\.md tests\/refunds\/\*\*\. To set a new list instead, add --replace\./);
  const replaced = run(s, ['--scope', 'refund', '--owns', 'api/orders/**', '--replace']);
  assert.equal(replaced.code, 0, replaced.stderr);
  assert.equal(workers(s)[0].owns, 'api/orders/**');
  assert.match(replaced.stdout, /^refund now owns api\/orders\/\*\* \(replaced api\/refunds\/\*\*, docs\/refunds\.md tests\/refunds\/\*\*\)\./);
  // Adding the whole clone makes it the whole clone; once there, adding keeps it and narrowing takes --replace.
  assert.match(run(s, ['--scope', 'refund', '--owns', '**']).stdout, /^refund now owns the whole clone \(added \*\*\)\./);
  assert.equal(workers(s)[0].owns, '**');
  assert.match(run(s, ['--scope', 'refund', '--owns', 'api/**']).stdout, /^refund already owns api\/\*\*: owns stays the whole clone\. To set a new list instead, add --replace\./);
  assert.equal(workers(s)[0].owns, '**');
  // An entry with no owns at all is the whole clone too: adding never narrows it, and nothing is logged.
  const reg = JSON.parse(readFileSync(s.registry, 'utf8'));
  delete reg.workers[0].owns;
  writeFileSync(s.registry, JSON.stringify(reg));
  const log = join(s.data, 'scope-events.jsonl');
  const logged = () => readFileSync(log, 'utf8').trim().split('\n').length;
  const before = logged();
  assert.match(run(s, ['--scope', 'refund', '--owns', 'api/**']).stdout, /^refund already owns api\/\*\*: owns stays the whole clone\./);
  assert.equal(workers(s)[0].owns, undefined);
  assert.equal(logged(), before, 'an unchanged scope logs nothing');
  // An old entry whose owns is prose only names no files, so it is the whole clone as well (scopeGlobs reads it so).
  reg.workers[0].owns = 'the refund work';
  writeFileSync(s.registry, JSON.stringify(reg));
  assert.match(run(s, ['--scope', 'refund', '--owns', 'api/**']).stdout, /^refund already owns api\/\*\*: owns stays the whole clone\./);
  assert.equal(workers(s)[0].owns, 'the refund work');
  // A token in owns: --rebrief's advice must take it out, and adding alone cannot, so it names --replace.
  const token = `ghp_${'Zx9'.repeat(12)}`;
  const leaky = JSON.parse(readFileSync(s.registry, 'utf8'));
  leaky.workers[0].owns = `api/** ${token}`;
  writeFileSync(s.registry, JSON.stringify(leaky));
  const refused = run(s, ['--rebrief', 'refund']);
  assert.equal(refused.code, 1, refused.stdout);
  assert.match(refused.stderr, /set the list again without it, with --scope refund --owns "<globs>" --replace/);
  // No --scope run prints the token's value, only its shape: add, kept (a stored token) and --replace. A given token
  // is refused (#800), never stored.
  const given = run(s, ['--scope', 'refund', '--owns', `api/** ${token}`]);
  assert.equal(given.code, 1);
  assert.match(given.stderr, /--owns holds a GitHub token/);
  const said = [
    run(s, ['--scope', 'refund', '--owns', 'lib/**']),
    run(s, ['--scope', 'refund', '--owns', 'api/**']),
    run(s, ['--scope', 'refund', '--owns', 'api/**', '--replace']),
  ];
  for (const r of [given, ...said]) assert.ok(!r.stdout.includes(token) && !r.stderr.includes(token), r.stdout + r.stderr);
  for (const r of said) {
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /a text holding a GitHub token/);
  }
  assert.match(said[2].stdout, /^refund now owns api\/\*\* \(replaced a text holding /);
  assert.equal(run(s, ['--rebrief', 'refund']).code, 0, 'the advice taken, the brief is written');
  assert.match(run(s, ['--scope', 'refund', '--replace']).stderr, /--replace goes with --scope <name> --owns/);
  assert.match(run(s, ['--rebrief', 'refund', '--replace']).stderr, /--replace goes with --scope <name> --owns/);
});

// #800: --scope's refusals echoed a credential-shaped text, a two-word `Bearer <value>` was split past the mask and
// stored, and an empty --owns widened the worker to the whole clone.
test('--scope refuses a credential-shaped text or an empty --owns, stores nothing and echoes no value', () => {
  const s = setup();
  assert.equal(start(s, 'refund', ['--owns', 'api/refunds/**']).code, 0);
  const value = 'abc123def456ghi789jkl012';
  const log = join(s.data, 'scope-events.jsonl');
  const tries = [
    ['--scope', 'nobody', '--owns', `Bearer ${value}`],
    ['--scope', 'refund', '--owns', `Bearer ${value}`],
    ['--scope', 'refund', '--owns', `api/** Bearer ${value}`],
    ['--scope', 'refund', '--shares', `Bearer ${value}`],
    ['--scope', 'refund', '--owns', `Authorization: Bearer ${value}`, '--replace'],
  ];
  for (const args of tries) {
    const r = run(s, args);
    assert.equal(r.code, 1, args.join(' '));
    assert.ok(!(r.stdout + r.stderr).includes(value), `${args.join(' ')}: ${r.stderr}`);
    assert.match(r.stderr, /holds .*a scope names files, never a credential/);
  }
  assert.equal(workers(s)[0].owns, 'api/refunds/**');
  // #864: a credential-shaped worker name is refused and not echoed either.
  const named = run(s, ['--scope', `Bearer ${value}`, '--owns', 'api/**']);
  assert.equal(named.code, 1);
  assert.match(named.stderr, /--scope holds .*: give a worker's name\. Nothing was changed/);
  assert.ok(!(named.stdout + named.stderr).includes(value), named.stderr);
  assert.ok(!existsSync(log) || !readFileSync(log, 'utf8').includes(value));
  // A start's refusal of prose masks it too.
  const prose = start(s, 'other', ['--owns', `Bearer ${value}`]);
  assert.notEqual(prose.code, 0);
  assert.ok(!prose.stderr.includes(value), prose.stderr);
  for (const empty of ['', '  ']) {
    const r = run(s, ['--scope', 'refund', '--owns', empty]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /--owns "" names no files/);
  }
  assert.equal(workers(s)[0].owns, 'api/refunds/**', 'an empty --owns never widens to the whole clone');
});

test('--scope logs each change of a worker\'s owns or shares after the start, for the review lens (#659)', () => {
  const s = setup();
  assert.equal(start(s, 'refund', ['--owns', 'api/refunds/**']).code, 0);
  const events = () => (existsSync(join(s.data, 'scope-events.jsonl')) ? readFileSync(join(s.data, 'scope-events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse) : []);
  assert.deepEqual(events(), [], 'a start is no change');
  assert.equal(run(s, ['--scope', 'refund', '--owns', 'api/refunds/**,api/orders/**']).code, 0);
  assert.equal(run(s, ['--scope', 'refund', '--owns', 'api/refunds/**,api/orders/**']).code, 0, 'the same scope again');
  assert.equal(run(s, ['--scope', 'refund', '--shares', 'docs/api.md']).code, 0);
  const [widen, share, ...rest] = events();
  assert.deepEqual(rest, [], 'an unchanged scope logs nothing');
  assert.equal(widen.worker, 'refund');
  assert.equal(widen.started, workers(s)[0].started, 'the start it belongs to, so a reused name reads apart');
  assert.ok(Date.parse(widen.at));
  assert.deepEqual(widen.before, { owns: 'api/refunds/**', shares: null });
  assert.deepEqual(widen.after, { owns: 'api/refunds/** api/orders/**', shares: null });
  assert.deepEqual(share.after, { owns: 'api/refunds/** api/orders/**', shares: 'docs/api.md' });
  assert.equal(statSync(join(s.data, 'scope-events.jsonl')).mode & 0o777, 0o600);
});

test('--bind ties a worker left with session null to the live session of its name in its folder', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const reg = JSON.parse(readFileSync(s.registry, 'utf8'));
  reg.workers[0].session = null;
  writeFileSync(s.registry, JSON.stringify(reg));
  assert.match(run(s, ['--bind', 'refund']).stderr, /no live session named refund/);
  const wt = join(s.repo, '.claude', 'worktrees', 'refund');
  mkdirSync(wt, { recursive: true });
  s.session(process.pid, { sessionId: 'live-refund', cwd: wt, name: 'refund', status: 'idle' });
  const res = run(s, ['--bind', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(workers(s)[0].session, 'live-refund');
  assert.ok(existsSync(join(s.data, 'sessions', 'live-refund')), 'the broker marker');
});

test('#1386: --end removes a merged worktree that holds what Claude Code wrote, and keeps one with a tsconfig.json of its own', () => {
  for (const own of [false, true]) {
    const s = setup();
    assert.equal(start(s, 'refund').code, 0);
    const tree = realTree(s, { push: true, merged: true });
    claudeTypes(tree);
    if (own) writeFileSync(join(tree, 'tsconfig.json'), '{}\n');
    listAgents(s, []);
    const res = run(s, ['--end', 'refund']);
    assert.equal(res.code, 0, res.stderr);
    assert.equal(existsSync(tree), own, res.stdout);
    if (own) assert.match(res.stdout, /stays: it holds 1 uncommitted or untracked change \(\?\? tsconfig\.json\)/);
  }
});
