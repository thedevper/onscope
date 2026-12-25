// worker.mjs tests, part of the split of tests/worker.test.mjs (#873); the shared fakes and helpers are in tests/lib/worker-fixture.mjs.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';
import { alive } from '../scripts/lib/sessions.mjs';
import { WORKER, gitIn, setup, BASE, run, start, workers, agentRow, runUnder, listAgents, resumes, stops, setWorktree, refundTree, endWithPs, heredoc, namedPids, realTree, branches, endEditedLater, fakeTrash, scratchTree, inboxRows } from './lib/worker-fixture.mjs';

test('broker.json workerTerminal from 0.3.10 or before is no longer read: the start is a background one and says so', () => {
  const s = setup();
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify({ version: 1, repos: [s.repo], workerTerminal: true }));
  const res = start(s, 'refund');
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(s.calls(), [], 'no cmux workspace');
  assert.equal(workers(s)[0].kind, 'bg');
  assert.match(res.stdout, /broker\.json "workerTerminal" is no longer read/);
});

test('starts a background session by default: claude --bg in a worktree it made, bypass, the worker settings', () => {
  const s = setup();
  const res = start(s, 'refund');
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(s.calls(), [], 'no cmux workspace');
  assert.deepEqual(s.osaCalls(), [], 'no Terminal window');
  const bg = s.claudeCalls().filter((c) => c.argv[0] === '--bg');
  assert.equal(bg.length, 1);
  const [{ argv, cwd, env }] = bg;
  // Owner 2026-11-27: no claude --worktree; worker.mjs makes the worktree on the worker's branch and starts there.
  const tree = join(s.repo, '.claude', 'worktrees', 'refund');
  assert.equal(realpathSync(cwd), realpathSync(tree));
  assert.equal(gitIn(tree, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim(), 'feat/refund');
  assert.equal(gitIn(tree, 'rev-parse', 'HEAD').stdout, gitIn(s.repo, 'rev-parse', 'HEAD').stdout);
  const settings = join(realpathSync(s.data), 'worker-settings', 'refund.json');
  assert.deepEqual(argv.slice(0, -1), ['--bg', '--permission-mode', 'bypassPermissions', '--no-chrome', '--settings', settings, '--name', 'refund', '--model', 'opus']);
  assert.match(argv.at(-1), /^Read your onscope worker brief at .*briefs\/refund\.md and start\.$/);
  // The master's own variables never reach the worker: it must not read as a master.
  assert.deepEqual(env, {});
  const [w] = workers(s);
  assert.equal(w.kind, 'bg');
  assert.equal(w.session, 'ab12cd34-0000-4000-8000-refund');
  assert.equal(w.worktree, join(s.repo, '.claude', 'worktrees', 'refund'));
  assert.match(res.stdout, /started refund in a background session \(job ab12cd34\), session ab12cd34-.*in its own worktree.*claude attach/);
  // Its marker, so the broker queues its permission prompts for the pane.
  assert.ok(existsSync(join(s.data, 'sessions', w.session)));
  const dry = run(s, ['--repo', s.repo, '--name', 'other', ...BASE, '--thread', 'shop-demo/other', '--dry-run']);
  assert.match(JSON.parse(dry.stdout).open.command, /^'?\/[^ ]+claude'? --bg --permission-mode bypassPermissions --no-chrome --settings /);
});

test('a start copies the files .worktreeinclude names; a start again under the name reopens its worktree and branch, any other folder there is refused', () => {
  const s = setup();
  writeFileSync(join(s.repo, '.gitignore'), '.env*\nbuild/\n');
  writeFileSync(join(s.repo, '.worktreeinclude'), '.env*\nnotes.txt\n');
  writeFileSync(join(s.repo, '.env'), 'KEY=demo\n');
  // #714: a package's .env.example under node_modules matches .env* but is never copied (it left a stub node_modules
  // that made --deps refuse its clone); notes.txt is named but not gitignored, so it is no ignored file to copy.
  mkdirSync(join(s.repo, 'node_modules', 'pkg'), { recursive: true });
  writeFileSync(join(s.repo, 'node_modules', 'pkg', '.env.example'), 'X=1\n');
  writeFileSync(join(s.repo, 'notes.txt'), 'mine\n');
  symlinkSync(join(s.repo, 'gone'), join(s.repo, '.env.local')); // dangling: named, never copied, never stops the start
  mkdirSync(join(s.repo, 'build'));
  writeFileSync(join(s.repo, 'build', 'out.js'), '1\n');
  const tree = join(s.repo, '.claude', 'worktrees', 'refund');
  const first = start(s, 'refund');
  assert.equal(first.code, 0, first.stderr);
  assert.match(first.stdout, /Not copied from \.worktreeinclude: \.env\.local\./);
  assert.equal(readFileSync(join(tree, '.env'), 'utf8'), 'KEY=demo\n', 'named: copied');
  assert.ok(!existsSync(join(tree, 'build')), 'ignored but not named: not copied');
  assert.ok(!existsSync(join(tree, 'node_modules')), 'nothing under node_modules (#714)');
  // #714: the owner's checkout does not show the worktree as an untracked .claude/: the clone's own info/exclude says so.
  assert.doesNotMatch(gitIn(s.repo, 'status', '--porcelain').stdout, /\.claude/);
  assert.equal(gitIn(s.repo, 'check-ignore', '-q', '.claude/worktrees/refund').status, 0);
  assert.ok(!existsSync(join(tree, 'notes.txt')), 'named but not gitignored: not copied');
  assert.equal(gitIn(tree, 'config', '--get', 'branch.feat/refund.merge').status, 1, 'its branch tracks nothing (--no-track)');
  rmSync(join(tree, '.env')); // one a start did not copy: a reopen fills it
  // Its work, then the worker ended without its worktree removed, and started again (SKILL.md: a fresh session).
  writeFileSync(join(tree, 'refund.md'), 'a refund\n');
  gitIn(tree, 'add', 'refund.md');
  gitIn(tree, 'commit', '-qm', 'feat: refund');
  const head = gitIn(tree, 'rev-parse', 'HEAD').stdout;
  writeFileSync(s.registry, JSON.stringify({ workers: [] }));
  const again = start(s, 'refund');
  assert.equal(again.code, 0, again.stderr);
  assert.equal(gitIn(tree, 'rev-parse', 'HEAD').stdout, head, 'its commit kept');
  assert.equal(readFileSync(join(tree, '.env'), 'utf8'), 'KEY=demo\n', 'a reopen copies a named file missing');
  writeFileSync(join(tree, '.env'), 'KEY=edited in the worktree\n');
  writeFileSync(s.registry, JSON.stringify({ workers: [] }));
  assert.equal(start(s, 'refund').code, 0);
  assert.equal(readFileSync(join(tree, '.env'), 'utf8'), 'KEY=edited in the worktree\n', 'a reopen never overwrites a file there');
  assert.equal(readFileSync(join(s.repo, '.git', 'info', 'exclude'), 'utf8').split('\n').filter((l) => l === '/.claude/worktrees/').length, 1, 'written once');
  assert.equal(realpathSync(s.claudeCalls().filter((c) => c.argv[0] === '--bg').at(-1).cwd), realpathSync(tree));
  // The branch alone (its worktree removed): checked out again.
  writeFileSync(s.registry, JSON.stringify({ workers: [] }));
  assert.equal(gitIn(s.repo, 'worktree', 'remove', '--force', tree).status, 0);
  const kept = start(s, 'refund');
  assert.equal(kept.code, 0, kept.stderr);
  assert.equal(gitIn(tree, 'rev-parse', 'HEAD').stdout, head);
  assert.match(kept.stdout, /checked out the existing branch feat\/refund again, \S+/);
  // A kept branch whose commits all landed starts again from the default branch.
  writeFileSync(s.registry, JSON.stringify({ workers: [] }));
  const at = gitIn(s.repo, 'rev-parse', 'HEAD').stdout;
  assert.equal(gitIn(s.repo, 'branch', 'feat/paid').status, 0);
  const landed = run(s, ['--repo', s.repo, '--name', 'paid', ...BASE, '--thread', 'shop-demo/paid']);
  assert.equal(landed.code, 0, landed.stderr);
  assert.match(landed.stdout, /Its old branch feat\/paid had all landed, so it starts again from /);
  assert.equal(gitIn(join(s.repo, '.claude', 'worktrees', 'paid'), 'rev-parse', 'HEAD').stdout, at);
  // Another folder at that path, a plain one inside the repo (git there answers as the main clone, here on that
  // branch): nothing started.
  writeFileSync(s.registry, JSON.stringify({ workers: [] }));
  const other = join(s.repo, '.claude', 'worktrees', 'other');
  mkdirSync(other, { recursive: true });
  assert.equal(gitIn(s.repo, 'switch', '-qc', 'feat/other').status, 0);
  const refused = run(s, ['--repo', s.repo, '--name', 'other', ...BASE, '--thread', 'shop-demo/other']);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /already exists and is not this repo's worktree on feat\/other: nothing started/);
  assert.deepEqual(workers(s), []);
});

test('a background start Claude Code refuses (a folder not trusted) leaves no entry and says why', () => {
  const s = setup();
  writeFileSync(join(s.bin, 'mode'), 'untrusted');
  const res = start(s, 'refund');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /claude --bg did not start refund: Workspace not trusted/);
  // #714: the worktree and branch it made stay, and the error says so.
  assert.match(res.stderr, /The worktree \S+\/\.claude\/worktrees\/refund and its branch feat\/refund stay: a start again under the name refund reopens them, or remove them with git -C \S+ worktree remove /);
  assert.deepEqual(workers(s), []);
});

// #714: a worktree folder deleted by hand stays registered in git; the start names the prune instead of git's cut-off line.
test('a start whose worktree folder was deleted by hand names git worktree prune', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  writeFileSync(s.registry, JSON.stringify({ workers: [] }));
  rmSync(join(s.repo, '.claude', 'worktrees', 'refund'), { recursive: true, force: true });
  const res = start(s, 'refund');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /its folder was removed by hand but git still lists it: run git -C \S+ worktree prune, then start again: nothing started/);
  assert.doesNotMatch(res.stderr, /stay: a start again/, 'nothing was made, so nothing is said to stay');
});

test('a background job whose session never shows up is stopped and its entry rolled back', () => {
  const s = setup();
  writeFileSync(join(s.bin, 'mode'), 'silent');
  const res = start(s, 'refund');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /started background job ab12cd34, but no session of it showed up .* so it was stopped/);
  assert.deepEqual(s.claudeCalls().map((c) => c.argv[0]).filter((a) => a !== '--bg'), ['stop']);
  assert.deepEqual(s.claudeCalls().at(-1).argv, ['stop', 'ab12cd34']);
  assert.deepEqual(workers(s), []);
});

test('a start with no job line whose session never shows up rolls the entry back and says so', () => {
  const s = setup();
  writeFileSync(join(s.bin, 'mode'), 'noline silent');
  const res = start(s, 'refund');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /started a background session, but no session named refund showed up in \d+s; claude agents lists no job of it either\. Start again/);
  assert.deepEqual(s.claudeCalls().map((c) => c.argv).filter((a) => a[0] === 'stop'), []);
  assert.deepEqual(workers(s), []);
});

test('a late session of a start with no job line is looked up by name in claude agents --json and stopped', () => {
  const s = setup();
  writeFileSync(join(s.bin, 'mode'), 'noline silent');
  writeFileSync(join(s.bin, 'agents.json'), JSON.stringify([
    agentRow({ id: 'c0ffee12' }),
    agentRow({ id: 'a1d0b0b0', startedAt: Date.now() - 3600e3, state: 'done' }),
    // Not done: only the since clause of jobsNamed keeps this job of an earlier start from being stopped (#895).
    agentRow({ id: 'd00dfeed', startedAt: Date.now() - 3600e3 }),
    agentRow({ id: 'beef5678', name: 'other-work' }),
    { pid: 51295, cwd: '/w', kind: 'interactive', startedAt: Date.now() + 1000, sessionId: '10839577-db93-47a4-aa78-2cbfb8d4eb2b', name: 'refund', status: 'idle' },
  ], null, 2));
  const res = start(s, 'refund');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /no session named refund showed up in \d+s; its job c0ffee12 was stopped\. Start again/);
  assert.deepEqual(s.claudeCalls().map((c) => c.argv).filter((a) => a[0] === 'stop' || a[0] === 'agents'), [['agents', '--json'], ['stop', 'c0ffee12']]);
  assert.deepEqual(workers(s), []);
});

test('a late job whose stop fails, or a claude agents that cannot be read, is said, never passed over', () => {
  const s = setup();
  writeFileSync(join(s.bin, 'mode'), 'noline silent stopfails');
  writeFileSync(join(s.bin, 'agents.json'), JSON.stringify([agentRow({ id: 'c0ffee12' })]));
  const stopFails = start(s, 'refund');
  assert.equal(stopFails.code, 1);
  assert.match(stopFails.stderr, /its job c0ffee12 could not be stopped: stop it in claude agents, then start again/);
  writeFileSync(join(s.bin, 'agents.json'), 'Error: not json');
  const unread = start(s, 'refund');
  assert.equal(unread.code, 1);
  assert.match(unread.stderr, /claude agents --json could not be read .*a late session may still run: check claude agents and stop any named refund/);
  assert.deepEqual(workers(s), []);
});

test('a master in bypass leaves crossSessionInbound unset (mode parity); one in another mode accepts', () => {
  const s = setup();
  // A start writes the worker's own settings file (#580).
  const settings = join(realpathSync(s.data), 'worker-settings', 'refund.json');
  for (const mode of [['--permission-mode', 'bypassPermissions'], ['--dangerously-skip-permissions'], []]) {
    const dry = runUnder(s, mode, ['--repo', s.repo, '--name', 'refund', ...BASE, '--dry-run']);
    assert.equal(dry.code, 0, dry.stderr);
    assert.equal(JSON.parse(dry.stdout).settings.crossSessionInbound, undefined, mode.join(' '));
  }
  // A real start writes the same, so Claude Code holds a prompting session's message (its schema; not run here).
  assert.equal(runUnder(s, ['--permission-mode', 'bypassPermissions'], ['--repo', s.repo, '--name', 'refund', ...BASE]).code, 0);
  const written = JSON.parse(readFileSync(settings, 'utf8'));
  assert.deepEqual(Object.keys(written), ['permissions', 'hooks', 'disableClaudeAiConnectors', 'skillOverrides', 'enableArtifact', 'enableWorkflows', 'env']);
  // A master in auto: its messages would be held until they expire, so every peer's is accepted (spike 1h).
  const auto = runUnder(s, ['--permission-mode', 'auto'], ['--repo', s.repo, '--name', 'other', ...BASE, '--thread', 'shop-demo/other']);
  assert.equal(auto.code, 0, auto.stderr);
  const accepted = JSON.parse(readFileSync(settings, 'utf8'));
  assert.equal(accepted.crossSessionInbound, 'accept');
  assert.deepEqual(accepted.hooks, written.hooks);
});

test('--model starts the worker on that model and keeps it in its entry; a start without it is refused naming the tiers (#1167); a bad one or one outside a start is refused (#659)', () => {
  const s = setup();
  const NO_MODEL = BASE.slice(0, BASE.indexOf('--model'));
  // A plain task, so the tier proposed is sonnet (#1281): the other aliases go with --why.
  const PLAIN = ['--destination', 'the list shows ten rows a page', '--owns', 'src/list/**', '--why', 'a test of the flag'];
  const dry = (more) => run(s, ['--repo', s.repo, '--name', 'refund', ...NO_MODEL, ...PLAIN, '--dry-run', ...more]);
  const on = dry(['--model', 'sonnet']);
  assert.equal(on.code, 0, on.stderr);
  const { open, entry } = JSON.parse(on.stdout);
  assert.match(open.command, / --model sonnet /);
  assert.equal(entry.model, 'sonnet');
  assert.equal(JSON.parse(dry(['--model', 'claude-opus-5-5[1m]']).stdout).entry.model, 'claude-opus-5-5[1m]');
  for (const alias of ['haiku', 'opus', 'fable']) assert.match(JSON.parse(dry(['--model', alias]).stdout).open.command, new RegExp(` --model ${alias} `), alias);
  const none = dry([]);
  assert.equal(none.code, 1);
  assert.match(none.stderr, /--model is required: model proposed: sonnet \(.*\)\. haiku: mechanical.*; sonnet: a normal code change; opus: the riskiest rows.*; fable: the hardest work/);
  assert.equal(none.stdout, '', 'nothing started');
  assert.deepEqual(workers(s), []);
  for (const bad of ['gpt-5', 'sonnet; rm -rf ~', '', '-claude', `${'a'.repeat(115)}claude`]) assert.match(dry([`--model=${bad}`]).stderr, /--model takes a Claude Code model alias/, bad);
  assert.equal(JSON.parse(dry(['--model', `${'a'.repeat(114)}claude`]).stdout).entry.model.length, 120, 'at the cap: taken');
  assert.equal(start(s, 'refund', ['--model', 'opus']).code, 0);
  for (const more of [['--scope', 'refund', '--owns', 'api/**'], ['--adopt', 'some-session', '--name', 'other', '--domain', 'shop-demo']]) {
    assert.match(run(s, [...more, '--model', 'sonnet']).stderr, /--model is read only when a worker starts/, more.join(' '));
  }
});

test('a worker starts from its own settings file: no sandbox block, every push asks, the ask guard as its one hook', () => {
  const s = setup();
  const D = realpathSync(s.data);
  const dry = run(s, ['--repo', s.repo, '--name', 'refund', ...BASE, '--dry-run']);
  assert.equal(dry.code, 0, dry.stderr);
  const { settings, open } = JSON.parse(dry.stdout);
  // No sandbox key at all (the worker sandbox is gone, owner 2026-11-27): the owner's own sandbox settings, if any, apply.
  assert.equal(settings.sandbox, undefined);
  // #561: every git push raises a request, so the broker gets it (it allows one the push switch lets run).
  // #1302: with no approvals switch stored the default judge holds, so git clean asks too: the one call it takes over.
  assert.deepEqual(settings.permissions, { ask: ['Bash(git push *)', 'Bash(git -C * push *)', 'Bash(gh pr merge)', 'Bash(gh pr merge *)','Bash(gh api *pulls/*/merge*)', 'Bash(gh api graphql *mergePullRequest*)', 'Bash(gh api graphql *PullRequestAutoMerge*)', 'Bash(git clean *)', 'Bash(git -C * clean *)'] });
  assert.deepEqual(Object.keys(settings.hooks), ['Stop'], 'the ask guard only: no peer guard, no denial log');
  // #562: the Stop hook runs D's copy of the ask guard, by bare node.
  assert.equal(settings.hooks.Stop[0].hooks[0].command.endsWith(`onscope-ask-guard '${join(D, 'ask-guard.mjs')}'`), true, settings.hooks.Stop[0].hooks[0].command);
  assert.match(open.command, /worker-settings\/refund\.json/);
  const res = start(s, 'refund');
  assert.equal(res.code, 0, res.stderr);
  const [bg] = s.claudeCalls().filter((c) => c.argv[0] === '--bg');
  assert.equal(bg.argv[bg.argv.indexOf('--settings') + 1], join(D, 'worker-settings', 'refund.json'));
  assert.equal(JSON.parse(readFileSync(join(D, 'worker-settings', 'refund.json'), 'utf8')).sandbox, undefined);
  assert.equal(readFileSync(join(D, 'ask-guard.mjs'), 'utf8'), readFileSync(join(ROOT, 'skills', 'master', 'scripts', 'lib', 'ask-guard.mjs'), 'utf8'));
  assert.doesNotMatch(res.stdout, /sandbox/i);
  assert.ok(!existsSync(join(D, 'peer-guard.mjs')) && !existsSync(join(D, 'sandbox-log.mjs')), 'no guard copies written');
});

test('a background start whose job line reads otherwise is still found by name and registered, never left running unseen', () => {
  const s = setup();
  writeFileSync(join(s.bin, 'mode'), 'noline');
  const res = start(s, 'refund');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(workers(s)[0].session, 'ab12cd34-0000-4000-8000-refund');
});

test('a stopped background worker still holds its thread: it is stopped between answers by design', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  // Its session file is gone (stopped), yet a second start on its thread is refused.
  const twin = start(s, 'refund-two');
  assert.equal(twin.code, 1);
  assert.match(twin.stderr, /is held by worker refund \(session ab12cd34-.*a background worker, running or stopped between answers/);
});

test('--who finds a background worker in claude agents --json (kind background)', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  writeFileSync(join(s.bin, 'agents.json'), JSON.stringify([{ id: 'ab12cd34', pid: process.pid, sessionId: workers(s)[0].session, cwd: workers(s)[0].worktree, kind: 'background', name: 'refund', status: 'idle', state: 'done' }]));
  const res = run(s, ['--who', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.stdout, 'refund\n');
});
for (const [how, listed] of [
  ['still listed with its process ended (state blocked, no pid)', (w) => [{ id: 'ab12cd34', sessionId: w.session, kind: 'background', name: 'refund', cwd: w.worktree, state: 'blocked', startedAt: Date.now() - 60_000 }]],
  ['still listed with its process ended (state done, no pid)', (w) => [{ id: 'ab12cd34', sessionId: w.session, kind: 'background', name: 'refund', cwd: w.worktree, state: 'done', startedAt: Date.now() - 60_000 }]],
  ['no longer listed', () => []],
]) {
  test(`--wake wakes a background worker ${how} with the master's message, marked as no approval, and stops nothing`, () => {
    const s = setup();
    assert.equal(start(s, 'refund').code, 0);
    const [w] = workers(s);
    listAgents(s, listed(w));
    const res = run(s, ['--wake', 'refund', 'rebase on main and run npm test again']);
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, new RegExp(`^woke refund \\(session ${w.session}\\) with a nudge to read message m-`));
    assert.deepEqual(stops(s), []);
    const wakes = resumes(s);
    assert.equal(wakes.length, 1);
    assert.deepEqual(wakes[0].slice(0, 3), ['--resume', w.session, '--bg']);
    assert.equal(wakes[0].length, 4, 'the text alone after --bg: any other flag forks a copy');
    assert.match(wakes[0][3], /^Message from your onscope master "onscope-master", sent with worker\.mjs --wake .*never an approval itself.*:\n\nMessage m-\S+ from your onscope master "onscope-master" waits in your inbox\. /s);
    assert.equal(inboxRows(s, 'refund')[0].text, 'rebase on main and run npm test again', '#572: the words wait in the inbox');
  });
}

// #423: the listing says the worker has ended (state done, no pid) while its process is still settling, which its
// session file shows: a wake then started a copy. The wake waits for that process to end, and wakes the same session.
test('--wake waits for a process that still holds a worker the listing calls ended, then wakes that session, no copy', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const [w] = workers(s);
  listAgents(s, [{ id: 'ab12cd34', sessionId: w.session, kind: 'background', name: 'refund', cwd: w.worktree, state: 'done', startedAt: Date.now() - 60_000 }]);
  // A grandchild, so init reaps it when it ends (a child this test cannot reap during spawnSync stays a zombie in ps).
  const settling = { pid: Number(spawnSync('/bin/sh', ['-c', '/bin/sleep 2 >/dev/null 2>&1 & echo $!'], { encoding: 'utf8' }).stdout.trim()) };
  s.session(settling.pid, { sessionId: w.session, kind: 'bg', name: 'refund' });
  const t0 = Date.now();
  const res = run(s, ['--wake', 'refund', 'hello']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, new RegExp(`^woke refund \\(session ${w.session}\\)`));
  assert.ok(Date.now() - t0 >= 1_500, 'woken only after the process ended');
  assert.equal(alive(settling.pid), false);
  assert.deepEqual(resumes(s).map((a) => a[1]), [w.session]);
});

// Issue #401: Claude Code's background service keeps the environment of the `claude --bg` that started it, and every
// background session takes it. A wake that starts the service with the master's variables made every worker after it
// a master at start, so the wake's claude runs without them, as a start's does.
test('--wake runs claude without the master\'s variables', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  listAgents(s, []);
  const res = run(s, ['--wake', 'refund', 'rebase on main and report']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(s.env.ONSCOPE_MASTER ?? '', /./, 'the master runs with ONSCOPE_MASTER');
  const calls = s.claudeCalls().filter((c) => c.argv[0] === '--resume' || c.argv[0] === 'agents');
  assert.ok(calls.some((c) => c.argv[0] === '--resume'));
  for (const c of calls) assert.deepEqual(c.env, {}, c.argv.join(' '));
});

test('--wake whose wake prints no words is sent only when the worker\'s transcript shows the message', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const [w] = workers(s);
  listAgents(s, []);
  // Past 1 MiB, spawnSync's default buffer: the tail must still be read whole.
  writeFileSync(join(s.bin, 'mode'), 'wordless big');
  const res = run(s, ['--wake', 'refund', 'hello']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /^woke refund .*\(listed after the wake, the answer in its transcript\)/);
  // The same words as a cross-session message: no proof of the wake.
  listAgents(s, []);
  writeFileSync(join(s.bin, 'mode'), 'wordless peer');
  const peer = run(s, ['--wake', 'refund', 'hello peer']);
  assert.equal(peer.code, 3, peer.stderr);
  assert.match(peer.stdout, /^refund was woken but its transcript does not show the nudge .*Nudge it with SendMessage/);
  // The same, its transcript not holding the message: it may have reached it, so not sent again.
  listAgents(s, []);
  writeFileSync(join(s.bin, 'mode'), 'wordless lost');
  // The same, its transcript not holding the message: not shown woken, so the nudge line to send (#1115). The nudge only
  // says to read the inbox, which prints each message once, so sending it is safe even if the wake did reach it.
  listAgents(s, []);
  writeFileSync(join(s.bin, 'mode'), 'wordless lost');
  const again = run(s, ['--wake', 'refund', 'hello again'], { ONSCOPE_WAKE_CONFIRM_MS: '1000' });
  assert.equal(again.code, 3, again.stderr);
  assert.doesNotMatch(again.stdout, /^woke /);
  assert.match(again.stdout, /^refund was woken but its transcript does not show the nudge \(listed after the wake, the answer not in its transcript\): not confirmed; message m-\S+ is in its inbox\. Nudge it with SendMessage to "refund", word for word: Message m-\S+ from your onscope master/);
  assert.equal(resumes(s).length, 3);
  assert.equal(w.session, resumes(s)[2][1]);
});

// #1115: Claude Code prints `woke session <job>` before the text is in the session (measured 2026-12-13: 617 ms after
// the wake, the transcript showed it only at ~1.8 s), and a worker so woken was seen idle 40 minutes later with its
// message unread. Those words alone are no proof: woken only once its transcript shows the nudge, else the nudge line.
test('AC5.11 --wake whose wake prints "woke session" is woken only when the worker\'s transcript shows the nudge, else it prints the SendMessage nudge (#1115)', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const [w] = workers(s);
  listAgents(s, []);
  writeFileSync(join(s.bin, 'mode'), 'lost');
  const t0 = Date.now();
  const res = run(s, ['--wake', 'refund', 'rebase on main'], { ONSCOPE_WAKE_CONFIRM_MS: '1000' });
  assert.equal(res.code, 3, res.stderr);
  assert.doesNotMatch(res.stdout, /^woke /);
  assert.match(res.stdout, /^refund was woken but its transcript does not show the nudge \(Claude Code said it woke the session, the text not in its transcript after 1 s\): not confirmed; message m-\S+ is in its inbox\. Nudge it with SendMessage to "refund", word for word: Message m-\S+ from your onscope master "onscope-master" waits in your inbox\./);
  assert.ok(Date.now() - t0 >= 1_000, 'its transcript is read for the whole confirm wait before giving up');
  assert.equal(resumes(s).length, 1, 'never woken a second time');
  // Its transcript shows it: woken.
  listAgents(s, []);
  writeFileSync(join(s.bin, 'mode'), '');
  const ok = run(s, ['--wake', 'refund', 'and run npm test'], { ONSCOPE_WAKE_CONFIRM_MS: '1000' });
  assert.equal(ok.code, 0, ok.stderr);
  assert.match(ok.stdout, new RegExp(`^woke refund \\(session ${w.session}\\) with a nudge to read message m-`));
});

test('--wake wakes an ended worker listed under a moved id at that id, not the registry\'s; a message after -- may start with -', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const [w] = workers(s);
  const MOVED = 'ffff0000-0000-4000-8000-moved';
  listAgents(s, [{ id: 'ffff0000', sessionId: MOVED, kind: 'background', name: 'refund', cwd: w.worktree, state: 'blocked', startedAt: Date.now() }]);
  const res = run(s, ['--wake', 'refund', '--', '- rebase first\n- then npm test']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, new RegExp(`^woke refund \\(session ${MOVED}\\)`));
  assert.deepEqual(resumes(s).map((a) => a[1]), [MOVED]);
  assert.equal(inboxRows(s, 'refund')[0].text, '- rebase first\n- then npm test');
  // Without --, such a message reads as an option: one line saying so, nothing sent.
  const bare = run(s, ['--wake', 'refund', '- rebase first']);
  assert.equal(bare.code, 1);
  assert.match(bare.stderr, /^onscope worker: .*; put -- before the message: --wake <name> -- "<message>"\n$/);
  assert.equal(resumes(s).length, 1);
});

// A moved worker stopped since is listed under neither id: the pane wrote its last live id to D/last-live.json
// (docs/formats.md), and --wake wakes that one while the registry still names the same id (cards 2026-11-11, #203).
test('--wake wakes a moved worker that has since stopped at the last live id the pane wrote, not the registry\'s', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const [w] = workers(s);
  const MOVED = 'ffff0000-0000-4000-8000-moved';
  listAgents(s, []);
  const lastLive = (v) => writeFileSync(join(s.data, 'last-live.json'), typeof v === 'string' ? v : JSON.stringify(v));
  lastLive([['refund', [w.session, MOVED]]]);
  const res = run(s, ['--wake', 'refund', 'hello']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, new RegExp(`^woke refund \\(session ${MOVED}\\)`));
  assert.deepEqual(resumes(s).map((a) => a[1]), [MOVED]);
  // Written for an older binding (the registry names another id now), or unreadable: the registry's id.
  for (const v of [[['refund', ['an-older-id', MOVED]]], 'not json', [['refund', [w.session]]], { refund: MOVED }, [['refund', [w.session, 7]]]]) {
    lastLive(v);
    assert.equal(run(s, ['--wake', 'refund', 'hello']).code, 0);
    assert.equal(resumes(s).at(-1)[1], w.session, JSON.stringify(v));
  }
});

test('--wake leaves a running worker to SendMessage: under its registry id, and under a moved id (found by its name)', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const [w] = workers(s);
  for (const [sessionId, state] of [[w.session, 'idle'], ['ffff0000-0000-4000-8000-moved', 'busy']]) {
    listAgents(s, [{ id: sessionId.slice(0, 8), pid: process.pid, sessionId, kind: 'background', name: 'refund', cwd: w.worktree, status: state, state: 'working', startedAt: Date.now() }]);
    const res = run(s, ['--wake', 'refund', 'hello']);
    assert.equal(res.code, 3, res.stderr);
    assert.match(res.stdout, new RegExp(`^refund is running \\(session ${sessionId}, ${state}\\): not woken; message m-\\S+ is in its inbox\\. Nudge it with SendMessage to "refund", word for word: `));
  }
  assert.deepEqual(resumes(s), []);
  assert.deepEqual(stops(s), []);
});

test('--wake runs only in the master, takes one message, and names a worker that is there', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  listAgents(s, []);
  assert.match(run(s, ['--wake', 'refund', 'hello'], { ONSCOPE_MASTER: '' }).stderr, /this is not an onscope master session/);
  // A session the master's process started inherits ONSCOPE_MASTER (a woken worker): its folder is not the master's.
  const inWorker = spawnSync(process.execPath, [WORKER, '--wake', 'refund', 'hello'], { env: s.env, cwd: s.repo, encoding: 'utf8' });
  assert.equal(inWorker.status, 1);
  assert.match(inWorker.stderr, /the master runs in .*, not the folder recorded/);
  assert.match(run(s, ['--wake', 'refund']).stderr, /--wake takes the worker's name and one quoted message/);
  assert.match(run(s, ['--wake', 'refund', 'two', 'words']).stderr, /one quoted message/);
  assert.match(run(s, ['--wake', 'nobody', 'hello']).stderr, /no worker named nobody/);
  assert.match(run(s, ['--who', 'refund', 'stray']).stderr, /unexpected argument "stray"/);
  writeFileSync(join(s.bin, 'agents.json'), 'not json');
  assert.match(run(s, ['--wake', 'refund', 'hello']).stderr, /claude agents --json failed; refund was not woken; message m-\S+ waits in its inbox/);
  assert.deepEqual(resumes(s), []);
});

test('--end on a background worker stops its session, waits until it is gone, then takes it out', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  s.session(process.pid, { sessionId: workers(s)[0].session, jobId: 'ab12cd34', cwd: workers(s)[0].worktree, kind: 'bg', name: 'refund', status: 'idle' });
  const res = run(s, ['--end', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /stopped refund's background session \(job ab12cd34\) and removed refund/);
  assert.deepEqual(s.claudeCalls().map((c) => c.argv).filter((a) => a[0] === 'stop'), [['stop', 'ab12cd34']]);
  assert.deepEqual(workers(s), []);
});

// #732: --end reads ps itself and names what still holds the worktree path. Claude Code's shared supervisor (claude daemon
// run, whose --spawned-by names the cwd of the first claude --bg it served) is never named: a kill of it stopped a
// running worker. A ps that fails is said, never read as none.
test('--end names the processes left on the worktree path, never claude daemon run, and says when ps fails', () => {
  const s = setup();
  // One environment, three ends: each case starts the worker again and gives ps a new body.
  const endWith = (body) => endWithPs(s, body);
  const lines = (tree) => [
    `  201     1 /home/owner/.local/bin/claude daemon run --origin transient --spawned-by {"label":"claude --bg","cwd":"${tree}","pid":200}`,
    `  207     1 /home/owner/.local/share/claude/versions/2.1.332 daemon run --origin transient --spawned-by {"cwd":"${tree}"}`,
    `  208     1 node /usr/local/lib/node_modules/@anthropic-ai/claude-code/cli.js daemon run --origin transient --spawned-by {"cwd":"${tree}"}`,
    `  202   201 claude bg-pty-host --bg-pty-host /tmp/cc-daemon-501/spare/1.pty.sock 200 50`,
    `  203     1 node ${tree}/node_modules/.bin/vite --port 5173`,
    `  204     1 tail -f ${tree}`,
    `  205     1 node ${tree}-old/server.mjs`,
    `  206     1 vim ${tree}.bak`,
    // ps prints a newline or tab in a command as an octal escape: a multi-line Bash tool command.
    `  210     1 /bin/zsh -c true\\012${tree}/server.sh\\012true`,
    `  211     1 /bin/zsh -c cd\\011${tree} && npm start`,
  ];
  const tree = join(s.repo, '.claude', 'worktrees', 'refund'); // where a start makes it
  const named = endWith(`cat <<'EOF'\n${lines(tree).join('\n')}\nEOF`).split('\n').find((l) => l.startsWith('still running'));
  assert.ok(named);
  assert.deepEqual([...named.matchAll(/pid (\d+) \(ppid 1\) /g)].map((m) => m[1]), ['203', '204', '210', '211']);
  assert.ok(named.includes(`${tree}/node_modules/.bin/vite --port 5173; pid 204`), named);
  assert.match(named, /claude daemon run, Claude Code's shared background supervisor, is never the worker's/);
  assert.match(endWith(`cat <<'EOF'\n${lines(tree).slice(0, 4).join('\n')}\nEOF`), /\nno process names refund's worktree in its command\n/);
  const bad = endWith(`echo 'ps: broken' >&2\nexit 1`);
  assert.match(bad, /ps could not be read \(ps: broken\), so no leftover of refund was looked for/);
  assert.doesNotMatch(bad, /no process names/);
  // A ps that exits 0 with no row read is a failed read too: a real ps lists itself.
  const empty = endWith(`echo 'garbage'\nexit 0`);
  assert.match(empty, /ps could not be read \(it printed no process\), so no leftover of refund was looked for/);
  assert.doesNotMatch(empty, /no process names/);
  // A Claude Code Bash tool's wrapper fills the first 400 characters: the part around the path is shown.
  const wrapped = endWith(`echo '  209     1 /bin/zsh -c source /home/owner/.claude/shell-snapshots/${'x'.repeat(420)}.sh && eval '"'"'npm run dev --prefix ${tree}'"'"''`);
  assert.match(wrapped, new RegExp(`pid 209 \\(ppid 1\\) …[^;]*npm run dev --prefix ${tree.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), wrapped);
});

// #732 review: the real /bin/ps, a worktree path with Thai letters. Under LC_ALL=C macOS ps escapes them, so no leftover
// matched and --end said none.
test('--end names a real leftover whose worktree path is not ASCII, read from the real ps', async () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const tree = join(s.home, 'งาน', 'refund');
  setWorktree(s, tree);
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)', `${tree}/server.mjs`], { stdio: 'ignore' });
  try {
    await new Promise((r) => setTimeout(r, 300));
    const res = run(s, ['--end', 'refund']);
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, new RegExp(`still running with refund's worktree in its command: pid ${child.pid} `), res.stdout);
  } finally {
    child.kill();
  }
});

// #734: the path shapes the matcher names and the look-alikes it must not. macOS ps prints a newline or tab as an octal
// escape and another control character in caret form (^M ^L ^K ^A ^_ ^?), read from the real ps.
test('--end leftover matcher: which commands around the worktree path are named', () => {
  const s = setup();
  const tree = refundTree(s);
  const named = [
    ['plain', `node ${tree}/server.mjs`],
    ['\\012', `/bin/zsh -c true\\012${tree}/run.sh`],
    ['\\011', `/bin/zsh -c cd\\011${tree} && npm start`],
    ['quoted', `vim "${tree}/a b.txt"`],
    ['=joined', `node --prefix=${tree}`],
    ['^M', `node x^M${tree}/a`],
    ['^L', `node x^L${tree}/a`],
    ['^K', `node x^K${tree}/a`],
    ['^A', `node x^A${tree}/a`],
    ['^_', `node x^_${tree}/a`], // 0x1f, the last of @-_
    ['^?', `node x^?${tree}/a`], // DEL, named by its separator ?
    ['^[', `node x^[${tree}/a`], // escape
    // Known limit, errs safe: a folder whose name ends in a caret and a capital reads as a caret form.
    ['^B in a folder name', `ls /data/a^B${tree}/a`],
    // Siblings a real worker name cannot take (names are ASCII kebab), named since the boundary after is \w-only.
    ['space copy', `open ${tree} copy/a`],
    ['~', `vim ${tree}~`],
    ['+x', `ls ${tree}+x`],
    ['@2', `ls ${tree}@2`],
    ['non-ASCII suffix', `ls ${tree}งาน`],
  ];
  const notNamed = [
    ['-old', `node ${tree}-old/server.mjs`],
    ['.bak', `vim ${tree}.bak`],
    ['x suffix', `ls ${tree}x/a`],
    ['/prefix', `ls /private${tree}/a`],
    ['file://', `open file://${tree}/index.html`],
    ['letter before', `ls x${tree}/a`],
    ['dot before', `ls .${tree}/a`],
    ['dash before', `ls x-${tree}/a`],
    // A caret before a lowercase letter or a digit is no caret form.
    ['^a', `ls x^a${tree}/a`],
    ['^1', `ls x^1${tree}/a`],
    // A command holding the daemon's words is taken for it and skipped.
    ['daemon words', `node ${tree}/w.mjs daemon run --spawned-by x`],
  ];
  const rows = (cases, from) => cases.map(([, cmd], i) => `  ${from + i}     1 ${cmd}`);
  // At most 10 named rows a run: the line names 10.
  for (const [cases, from] of [[named.slice(0, 9), 300], [named.slice(9), 400]]) {
    const got = namedPids(endWithPs(s, heredoc(rows(cases, from))));
    assert.deepEqual(got, cases.map((_, i) => String(from + i)), `named: ${cases.map(([n]) => n).join(', ')}`);
  }
  const none = endWithPs(s, heredoc(rows(notNamed, 500)));
  assert.match(none, /\nno process names refund's worktree in its command\n/, none);
});

test('--end names a real leftover whose path follows a caret-form control character, read from the real ps', async () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const tree = join(s.home, 'wt', 'refund');
  setWorktree(s, tree);
  const kids = ['\r', '\f', '\v', '\x01', '\x1f', '\x7f'].map((c) => spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)', `x${c}${tree}/a`], { stdio: 'ignore' }));
  try {
    await new Promise((r) => setTimeout(r, 300));
    const res = run(s, ['--end', 'refund']);
    assert.equal(res.code, 0, res.stderr);
    assert.deepEqual(namedPids(res.stdout).sort(), kids.map((k) => String(k.pid)).sort(), res.stdout);
  } finally {
    for (const k of kids) k.kill();
  }
});

// #734: each branch of the scan that no other --end test fails without, one test each.

test('--end leftover scan leaves out its own process and its parent', () => {
  const s = setup();
  const tree = refundTree(s);
  // worker.mjs (ps's parent) and the one that ran it name the path, as in an --end run from the worktree.
  const out = endWithPs(s, `echo "$PPID 1 node worker.mjs --end refund ${tree}"\necho "${process.pid} 1 node test ${tree}"\necho "  700 1 node ${tree}/server.mjs"`);
  assert.deepEqual(namedPids(out), ['700'], out);
});

test('--end leftover scan names 10 and counts the rest', () => {
  const s = setup();
  const tree = refundTree(s);
  // 11: one past the 10 shown.
  const out = endWithPs(s, heredoc(Array.from({ length: 11 }, (_, i) => `  ${600 + i}     1 node ${tree}/s${i}.mjs`)));
  assert.deepEqual(namedPids(out), Array.from({ length: 10 }, (_, i) => String(600 + i)), out);
  assert.match(out, /pid 609 \(ppid 1\) node [^;]*\/s9\.mjs and 1 more\. None of these was stopped/, out);
});

test('--end leftover scan ends a command cut after the shown part with an ellipsis', () => {
  const s = setup();
  const out = endWithPs(s, `echo "  710 1 node ${refundTree(s)}/s.mjs ${'y'.repeat(500)}"`);
  assert.match(out, /pid 710 \(ppid 1\) node [^…;]*y…\. None of these was stopped/, out);
});

test('--end leftover scan reads whole commands from ps (-ww), not cut at the terminal width', () => {
  const s = setup();
  // This ps cuts at 80 characters unless given ww; the path starts past them.
  const out = endWithPs(s, `line="  720 1 node ${'z'.repeat(80)} ${refundTree(s)}/s.mjs"\ncase "$1" in *ww*) echo "$line" ;; *) echo "$line" | cut -c1-80 ;; esac`);
  assert.deepEqual(namedPids(out), ['720'], out);
});

test('--end leftover scan looks for nothing when the worktree path is no folder path', () => {
  const s = setup();
  const out = endWithPs(s, `echo "  730 1 node wt/refund/s.mjs"`, () => setWorktree(s, 'wt/refund'));
  assert.match(out, /refund's worktree path "wt\/refund" is not a folder path, so no leftover was looked for/, out);
  assert.deepEqual(namedPids(out), [], out);
});

test('--end leftover scan looks for nothing when the worktree path is the root folder', () => {
  const s = setup();
  // "/" would name every command with an absolute path; treeCheck keeps it (not under .claude/worktrees).
  const out = endWithPs(s, `echo "  735 1 node /usr/lib/s.mjs"`, () => setWorktree(s, '/'));
  assert.match(out, /refund's worktree path "\/" is not a folder path, so no leftover was looked for/, out);
  assert.deepEqual(namedPids(out), [], out);
});

// #734: the listing cannot be read, but the stop ran and ended the session: it is gone, so leftovers are looked for.
test('--end looks for leftovers when claude agents --json cannot be read but the stop itself ended the session', () => {
  const s = setup();
  const out = endWithPs(s, `echo "  740 1 node ${refundTree(s)}/server.mjs"`, () => {
    s.session(process.pid, { sessionId: workers(s)[0].session, jobId: 'ab12cd34', cwd: workers(s)[0].worktree, kind: 'bg', name: 'refund', status: 'idle' });
    writeFileSync(join(s.bin, 'agents.json'), 'Error: not json');
  });
  assert.match(out, /stopped refund's background session \(job ab12cd34/, out);
  assert.deepEqual(namedPids(out), ['740'], out);
  assert.doesNotMatch(out, /could not be shown as gone/);
});

// #792: a worktree --end keeps for its own unmerged work loses its build output once its session is stopped.
test('--end removes the build output of a worktree it keeps for its unmerged work', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const tree = realTree(s, { push: true });
  mkdirSync(join(s.repo, '.git', 'info'), { recursive: true });
  writeFileSync(join(s.repo, '.git', 'info', 'exclude'), 'node_modules/\n.env\n');
  writeFileSync(join(tree, 'package.json'), '{}\n');
  gitIn(tree, 'add', 'package.json');
  gitIn(tree, 'commit', '-qm', 'chore: package');
  mkdirSync(join(tree, 'node_modules', 'x'), { recursive: true });
  writeFileSync(join(tree, 'node_modules', 'x', 'index.js'), 'x'.repeat(4096));
  writeFileSync(join(tree, '.env'), 'KEY=demo\n');
  const res = run(s, ['--end', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /refund's worktree .* stays: it holds 1 ignored file \(\.env\) [^\n]*; removed its build output \(\d+ KB: node_modules\/\)\. Tell the owner in one line\n/);
  assert.ok(!existsSync(join(tree, 'node_modules')));
  assert.equal(readFileSync(join(tree, '.env'), 'utf8'), 'KEY=demo\n', 'an ignored file no build makes again stays');
  assert.ok(existsSync(join(tree, 'package.json')));
  // The same with a session working in it (its own resumed in the owner's terminal, or any other): nothing removed.
  const s2 = setup();
  assert.equal(start(s2, 'refund').code, 0);
  const t2 = realTree(s2, { push: true });
  mkdirSync(join(s2.repo, '.git', 'info'), { recursive: true });
  writeFileSync(join(s2.repo, '.git', 'info', 'exclude'), 'node_modules/\n');
  writeFileSync(join(t2, 'package.json'), '{}\n');
  gitIn(t2, 'add', 'package.json');
  gitIn(t2, 'commit', '-qm', 'chore: package');
  mkdirSync(join(t2, 'node_modules', 'x'), { recursive: true });
  writeFileSync(join(t2, 'node_modules', 'x', 'index.js'), '1\n');
  s2.session(process.pid, { sessionId: workers(s2)[0].session, cwd: t2, kind: 'interactive', name: 'refund', status: 'busy' });
  const open = run(s2, ['--end', 'refund']);
  assert.equal(open.code, 0, open.stderr);
  assert.doesNotMatch(open.stdout, /removed its build output/);
  assert.ok(existsSync(join(t2, 'node_modules', 'x', 'index.js')), 'a session working there keeps its build output');
});

test('--end --remove-worktree removes a clean, merged worktree and keeps its branch', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const tree = realTree(s, { push: true, merged: true });
  s.session(process.pid, { sessionId: workers(s)[0].session, jobId: 'ab12cd34', cwd: tree, kind: 'bg', name: 'refund', status: 'idle' });
  const res = run(s, ['--end', 'refund', '--remove-worktree']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /stopped refund's background session \(job ab12cd34\) and removed refund from the worker registry\nremoved refund's worktree .*; its branch stays/);
  assert.equal(existsSync(tree), false);
  assert.ok(branches(s).includes('feat/refund'));
  assert.deepEqual(workers(s), []);
  assert.equal(readFileSync(join(s.repo, 'README.md'), 'utf8'), 'demo\n');
});

test('--end --remove-worktree takes a branch merged into the default branch by squash, its upstream gone', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const tree = realTree(s);
  // The squash merge: the branch's change as one new commit on the default branch, pushed.
  writeFileSync(join(s.repo, 'refund.md'), 'a refund\n');
  gitIn(s.repo, 'add', 'refund.md');
  gitIn(s.repo, 'commit', '-qm', 'feat: refund (#1)');
  gitIn(s.repo, 'push', '-q', 'origin', 'HEAD');
  const res = run(s, ['--end', 'refund', '--remove-worktree']);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(existsSync(tree), false);
  assert.ok(branches(s).includes('feat/refund'));
});
for (const how of ['squash', 'rebase']) {
  test(`--end --remove-worktree takes a ${how}-merged branch whose file the default branch edited again, and keeps one with more`, () => {
    const s = setup();
    const tree = endEditedLater(s, how, false);
    const res = run(s, ['--end', 'refund', '--remove-worktree']);
    assert.equal(res.code, 0, res.stderr);
    assert.equal(existsSync(tree), false);
    assert.ok(branches(s).includes('feat/refund'));
    const s2 = setup();
    const t2 = endEditedLater(s2, how, true);
    const no = run(s2, ['--end', 'refund', '--remove-worktree']);
    assert.equal(no.code, 1);
    assert.match(no.stderr, /its work is not merged: 2 commits hold changes origin\/main lacks\. Nothing ended, refund and its worktree stay/);
    assert.ok(existsSync(t2));
    assert.equal(workers(s2).length, 1);
  });
}

test('--end --remove-worktree refuses a worktree with uncommitted or untracked changes: nothing ends', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const tree = realTree(s, { push: true, merged: true });
  s.session(process.pid, { sessionId: workers(s)[0].session, jobId: 'ab12cd34', cwd: tree, kind: 'bg', name: 'refund', status: 'idle' });
  writeFileSync(join(tree, 'notes.txt'), 'draft\n');
  const res = run(s, ['--end', 'refund', '--remove-worktree']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /it holds 1 uncommitted or untracked change \(\?\? notes\.txt\)\. Nothing ended, refund and its worktree stay/);
  assert.ok(existsSync(join(tree, 'notes.txt')));
  assert.equal(workers(s).length, 1);
  assert.deepEqual(stops(s), []);
  // Plain --end ends the worker and names the worktree that must stay; its files stay.
  const plain = run(s, ['--end', 'refund']);
  assert.equal(plain.code, 0, plain.stderr);
  assert.match(plain.stdout, /\(job ab12cd34; its worktree stays\) and removed refund from the worker registry\nrefund's worktree .* stays: it holds 1 uncommitted or untracked change \(\?\? notes\.txt\)\. Tell the owner in one line\nno process names refund's worktree in its command\n$/);
  assert.ok(existsSync(join(tree, 'notes.txt')));
  assert.deepEqual(workers(s), []);
});
test('#510: --end --remove-worktree takes a merged worktree whose only extra files are under tmp/, which goes to the Trash', () => {
  const s = setup();
  fakeTrash(s);
  const tree = scratchTree(s);
  const res = run(s, ['--end', 'refund', '--remove-worktree']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /removed refund's worktree .* \(its tmp\/ went to the Trash\); its branch stays/);
  assert.equal(existsSync(tree), false);
  assert.equal(readFileSync(join(s.home, '.Trash', 'tmp', 'probe', 'notes.md'), 'utf8'), 'scratch\n');
  // Ignored by the repo's own rules: the same.
  const s2 = setup();
  fakeTrash(s2);
  writeFileSync(join(s2.repo, '.gitignore'), 'tmp/\n');
  gitIn(s2.repo, 'add', '.gitignore');
  gitIn(s2.repo, 'commit', '-qm', 'ignore tmp');
  const t2 = scratchTree(s2);
  const ok = run(s2, ['--end', 'refund', '--remove-worktree']);
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(existsSync(t2), false);
});
test('#510: tmp/ beside another untracked file, a tracked tmp/ file, or a trash that fails keeps the worktree', () => {
  const s = setup();
  fakeTrash(s);
  const tree = scratchTree(s);
  writeFileSync(join(tree, 'notes.txt'), 'draft\n');
  const res = run(s, ['--end', 'refund', '--remove-worktree']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /it holds 1 uncommitted or untracked change \(\?\? notes\.txt\)\. Nothing ended/);
  assert.ok(existsSync(join(tree, 'tmp', 'out.log')));
  // A file in tmp/ git tracks: all of tmp/ is work.
  const s2 = setup();
  fakeTrash(s2);
  const t2 = scratchTree(s2);
  gitIn(t2, 'add', 'tmp/out.log');
  gitIn(t2, 'commit', '-qm', 'keep the log');
  const tracked = run(s2, ['--end', 'refund', '--remove-worktree']);
  assert.equal(tracked.code, 1);
  assert.match(tracked.stderr, /\?\? tmp\/probe\/notes\.md/);
  assert.ok(existsSync(t2));
  // The trash fails: the worker ends, its worktree and tmp/ stay, said.
  const s3 = setup();
  fakeTrash(s3, 'echo "trash: cannot move" >&2; exit 1');
  const t3 = scratchTree(s3);
  const failed = run(s3, ['--end', 'refund']);
  assert.equal(failed.code, 0, failed.stderr);
  assert.match(failed.stdout, /refund's worktree .* stays: its tmp\/ could not go to the Trash \(trash: cannot move\)\. Tell the owner/);
  assert.ok(existsSync(join(t3, 'tmp', 'out.log')));
  // Locked by its own stopped session (a stale lock --end clears), then the trash fails: the lock is back as it was.
  const s6 = setup();
  fakeTrash(s6, 'echo "trash: cannot move" >&2; exit 1');
  const t6 = scratchTree(s6);
  const reason = `claude session refund (pid ${process.pid} start Thu Jan  1 00:00:00 2026)`;
  assert.equal(gitIn(s6.repo, 'worktree', 'lock', '--reason', reason, t6).status, 0);
  const relocked = run(s6, ['--end', 'refund']);
  assert.equal(relocked.code, 0, relocked.stderr);
  assert.match(relocked.stdout, /stays: its tmp\/ could not go to the Trash \(trash: cannot move\)/);
  assert.ok(gitIn(s6.repo, 'worktree', 'list', '--porcelain').stdout.split('\n').includes(`locked ${reason}`));
  // A repo cloned into tmp/ keeps its own uncommitted work: the worktree stays.
  const s4 = setup();
  fakeTrash(s4);
  const t4 = scratchTree(s4);
  gitIn(t4, 'init', '-q', 'tmp/repro');
  const nested = run(s4, ['--end', 'refund', '--remove-worktree']);
  assert.equal(nested.code, 1);
  assert.match(nested.stderr, /\?\? tmp\/.*Nothing ended/);
  assert.ok(existsSync(join(t4, 'tmp', 'out.log')));
  // No trash command on PATH: --remove-worktree refuses before anything ends.
  const s5 = setup();
  const t5 = scratchTree(s5);
  const tools = join(s5.home, 'tools');
  mkdirSync(tools);
  for (const t of ['git', 'node', 'sh', 'find']) symlinkSync(spawnSync('/bin/sh', ['-c', `command -v ${t}`], { encoding: 'utf8' }).stdout.trim(), join(tools, t));
  const none = run(s5, ['--end', 'refund', '--remove-worktree'], { PATH: `${s5.bin}:${tools}` });
  assert.equal(none.code, 1, none.stdout);
  assert.match(none.stderr, /\?\? tmp\/.*Nothing ended/);
  assert.equal(workers(s5).length, 1);
  assert.ok(existsSync(join(t5, 'tmp', 'out.log')));
});

// #864 item 1: --end keeps a worktree's build output while any session works in it (one that starts in it while --end
// runs) and while the worker's own session still runs anywhere: each check alone, so neither can be dropped.
test('--end keeps the build output for another session in the worktree, and for its own session running elsewhere (#864)', () => {
  for (const [why, over] of [
    // Started as the stop ends the worker's own (the fake claude's stopstarts): only the re-read before the prune sees it.
    ['another session starts in the worktree during the end', (s, t) => (writeFileSync(join(s.bin, 'mode'), 'stopstarts'), { sessionId: workers(s)[0].session, cwd: t, kind: 'bg', jobId: workers(s)[0].session.slice(0, 8), name: 'refund', status: 'idle' })],
    ['its own session runs in another folder', (s) => ({ sessionId: workers(s)[0].session, cwd: s.repo, kind: 'interactive', name: 'refund', status: 'busy' })],
  ]) {
    const s = setup();
    assert.equal(start(s, 'refund').code, 0);
    const t = realTree(s, { push: true });
    mkdirSync(join(s.repo, '.git', 'info'), { recursive: true });
    writeFileSync(join(s.repo, '.git', 'info', 'exclude'), 'node_modules/\n');
    writeFileSync(join(t, 'package.json'), '{}\n');
    gitIn(t, 'add', 'package.json');
    gitIn(t, 'commit', '-qm', 'chore: package');
    mkdirSync(join(t, 'node_modules', 'x'), { recursive: true });
    writeFileSync(join(t, 'node_modules', 'x', 'index.js'), '1\n');
    s.session(process.pid, over(s, t));
    const res = run(s, ['--end', 'refund']);
    assert.equal(res.code, 0, `${why}: ${res.stderr}`);
    assert.doesNotMatch(res.stdout, /removed its build output/, why);
    assert.ok(existsSync(join(t, 'node_modules', 'x', 'index.js')), why);
  }
});
