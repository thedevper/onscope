import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';

const rules = readFileSync(join(ROOT, 'rules', 'rules.md'), 'utf8').trim();

function check(res) {
  assert.equal(res.code, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
  const ctx = out.hookSpecificOutput.additionalContext;
  assert.ok(ctx.includes(rules), 'the whole rules page is injected');
  assert.ok(ctx.length < 10000, 'stays under the native 10k SessionStart cap');
}

test('injects the rules page from CLAUDE_PLUGIN_ROOT', () => {
  const home = tempDir();
  const input = JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'test-session' });
  check(run('scripts/session-start.mjs', { env: { HOME: home, CLAUDE_PLUGIN_ROOT: ROOT }, input }));
});

test('finds the rules page without CLAUDE_PLUGIN_ROOT and with empty stdin', () => {
  check(run('scripts/session-start.mjs', { env: { HOME: tempDir() } }));
});

test('bad stdin does not break the hook', () => {
  check(run('scripts/session-start.mjs', { env: { HOME: tempDir() }, input: 'not json' }));
});

const pad = (n) => String(n).padStart(2, '0');
const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

// Two domains, each with a fact expiring soon; only "here" is bound to the folder the session starts in.
function twoDomains() {
  const home = tempDir();
  const cfg = join(home, 'config');
  const repo = join(home, 'work', 'app');
  for (const [d, folders, facts] of [
    ['here', `folders:\n  - ${repo}\n`, [`- [2026-10-28 → ${day(3)}] bound fact b\n`, `- [2026-10-28 → ${day(3)}] bound fact a\n`, `- [2026-10-28 → ${day(2)}] bound fact first\n`]],
    ['elsewhere', '', [`- [2026-10-28 → ${day(3)}] unbound fact\n`]],
  ]) {
    const dir = join(cfg, 'onscope', 'domains', d);
    mkdirSync(join(dir, 'nodes'), { recursive: true });
    writeFileSync(join(dir, 'domain.md'), `---\nname: ${d}\nkind: tech\n${folders}---\n# ${d}\n`);
    writeFileSync(join(dir, 'nodes', 'x.md'), `---\nid: thing:x\ntype: thing\n---\n# x\n\n## Facts\n${facts.join('')}`);
  }
  const start = () => {
    // A loaded full parallel run can pass the 2 s default deadline, and then the memory part is skipped by design.
    const res = run('scripts/session-start.mjs', { env: { HOME: home, CLAUDE_CONFIG_DIR: cfg, CLAUDE_PLUGIN_ROOT: ROOT, ONSCOPE_MEMORY_MS: '60000' }, input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 's1', cwd: repo }) });
    assert.equal(res.code, 0, res.stderr);
    return JSON.parse(res.stdout).hookSpecificOutput.additionalContext;
  };
  return { start };
}

test('expiring facts come only from the domains bound to the folder or the session', () => {
  const ctx = twoDomains().start();
  assert.match(ctx, /\[here\] thing:x: bound fact a/);
  assert.doesNotMatch(ctx, /unbound fact|\[elsewhere\]/);
});

// #1268: which thread a start shows, and to whom the journal and the inbox go.
function threads({ workers = [], worktree = false, git = '' } = {}) {
  const home = realpathSync(tempDir());
  const cfg = join(home, 'config');
  const data = join(cfg, 'onscope');
  const repo = join(home, 'work', 'app');
  const cwd = worktree ? join(repo, '.claude', 'worktrees', 'w1') : repo;
  mkdirSync(cwd, { recursive: true });
  if (worktree) writeFileSync(join(cwd, '.git'), git || `gitdir: ${repo}/.git/worktrees/w1\n`);
  if (typeof workers === 'function') workers = workers({ home, repo });
  const put = (d, name, { status = 'in-progress', owner = '', updated = '2026-12-01T10:00' } = {}) => {
    mkdirSync(join(data, 'domains', d, 'threads'), { recursive: true });
    writeFileSync(join(data, 'domains', d, 'threads', `${name}.md`), `---\nid: thread:${name}\nstatus: ${status}\nowner: ${owner}\nupdated: ${updated}\n---\n# title ${name}\n**Destination:** x\n\n## Next\n- y\n`);
  };
  put('app', 'mine', { owner: 's1' });
  put('app', 'newest', { owner: 'other', updated: '2026-12-20T10:00' });
  writeFileSync(join(data, 'domains', 'app', 'domain.md'), `---\nname: app\nkind: tech\nfolders:\n  - ${repo}\n---\n# app\n`);
  mkdirSync(join(data, 'domains', 'app', 'journal'));
  writeFileSync(join(data, 'domains', 'app', 'journal', '2026-12-20-other.md'), '10:00 prompt  journal line\n');
  writeFileSync(join(data, 'domains', 'app', 'inbox.md'), '- id: 2026-12-20-1\n  asked: 0\n  kind: fact\n  node: a:b\n  text: inbox question\n  asked_by: []\n');
  writeFileSync(join(data, 'workers.json'), typeof workers === 'string' ? workers : JSON.stringify({ version: 1, workers: workers.map((w) => ({ name: 'w1', kind: 'bg', worktree: cwd, ...w })) }));
  const start = (session_id, env = {}) => {
    const res = run('scripts/session-start.mjs', { env: { HOME: home, CLAUDE_CONFIG_DIR: cfg, CLAUDE_PLUGIN_ROOT: ROOT, ONSCOPE_MEMORY_MS: '60000', ...env }, input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id, cwd }) });
    assert.equal(res.code, 0, res.stderr);
    const ctx = JSON.parse(res.stdout).hookSpecificOutput.additionalContext;
    return { ctx, shown: [...ctx.matchAll(/thread "title (\S+)"/g)].map((m) => m[1]), talk: /journal line/.test(ctx) + /inbox question/.test(ctx) };
  };
  const live = (sessionId) => {
    mkdirSync(join(cfg, 'sessions'), { recursive: true });
    writeFileSync(join(cfg, 'sessions', `${process.pid}.json`), JSON.stringify({ sessionId, kind: 'bg', pid: process.pid }));
  };
  return { start, put, cwd, data, live };
}
const seen = ({ shown, talk }) => ({ shown, talk });

test('a plain session is shown the thread it owns, else the last open one, with the journal and the inbox', () => {
  const { start, data } = threads();
  assert.deepEqual(seen(start('s1')), { shown: ['mine'], talk: 2 });
  assert.deepEqual(seen(start('s2')), { shown: ['newest'], talk: 2 });
  assert.match(start('s2').ctx, /then wait: do not continue/);
  assert.equal(existsSync(join(data, 'scan')), false, 'no code scan is started');
});

test('a session in a git worktree is shown the thread it owns, else none; an unreadable registry changes nothing', () => {
  for (const workers of [[], 'not json', '{"workers": [null, 3, {"kind": "bg"}]}']) {
    const { start } = threads({ worktree: true, workers });
    assert.deepEqual(seen(start('s1')), { shown: ['mine'], talk: 2 });
    assert.deepEqual(seen(start('s2')), { shown: [], talk: 2 });
  }
});

test('a worker is shown the thread its registration names, by session or by worktree, and no journal or inbox', () => {
  for (const session of ['s9', undefined, 'an-older-id']) {
    const { start, put } = threads({ worktree: true, workers: [{ session, thread: 'thread:task' }] });
    assert.deepEqual(seen(start('s9')), { shown: [], talk: 0 }, 'its thread is not written yet');
    put('elsewhere', 'task', { status: 'done' });
    const got = start('s9');
    assert.deepEqual(seen(got), { shown: ['task'], talk: 0 }, 'in any domain, whatever its status');
    assert.match(got.ctx, /go on with your brief/);
    assert.doesNotMatch(got.ctx, /then wait: do not continue/);
  }
});

test('an adopted worker is known by its session only, and a claimed session with no entry is a worker with no thread', () => {
  const { start } = threads({ workers: [{ session: 's9', kind: 'adopted', thread: 'thread:mine' }] });
  assert.deepEqual(seen(start('s9')), { shown: ['mine'], talk: 0 });
  assert.deepEqual(seen(start('s2')), { shown: ['newest'], talk: 2 }, 'another session in the same folder is plain');
  assert.deepEqual(seen(start('s3', { ONSCOPE_CLAIM: 'token' })), { shown: [], talk: 0 });
});

test('of nested worker worktrees the innermost one names the worker, whatever the registry order', () => {
  for (const order of [(a) => a, (a) => a.reverse()]) {
    const { start } = threads({ worktree: true, workers: ({ repo }) => order([{ name: 'outer', worktree: repo, thread: 'thread:newest' }, { name: 'inner', session: null, thread: 'thread:mine' }]) });
    assert.deepEqual(seen(start('s9')), { shown: ['mine'], talk: 0 });
  }
});

test('a session opened in the worktree of a worker whose own session is live is a plain one', () => {
  const { start, live } = threads({ worktree: true, workers: ({ repo }) => [{ name: 'outer', worktree: repo, thread: 'thread:newest' }, { session: 's9', thread: 'thread:mine' }] });
  assert.deepEqual(seen(start('s2')), { shown: ['mine'], talk: 0 }, 'its session is gone: a restart under a new id');
  live('s9');
  const got = start('s2');
  assert.deepEqual(seen(got), { shown: [], talk: 2 }, 'nor is it the outer worker');
  assert.doesNotMatch(got.ctx, /your brief/);
  assert.deepEqual(seen(start('s9')), { shown: ['mine'], talk: 0 }, 'the worker itself');
});

test('a registered worktree at or above home claims no session', () => {
  for (const pick of [() => '/', ({ home }) => home, ({ home }) => dirname(home)]) {
    const { start } = threads({ workers: (at) => [{ worktree: pick(at), thread: 'thread:mine' }] });
    assert.deepEqual(seen(start('s2')), { shown: ['newest'], talk: 2 });
  }
});

test('a .git file that is no worktree (a submodule) leaves the last open thread', () => {
  const { start } = threads({ worktree: true, git: 'gitdir: ../../../.git/modules/w1\n' });
  assert.deepEqual(seen(start('s2')), { shown: ['newest'], talk: 2 });
});

test('the head fits the session: a worker goes on with its brief, an adopted or plain session waits', () => {
  const expiring = (data) => {
    mkdirSync(join(data, 'domains', 'app', 'nodes'));
    writeFileSync(join(data, 'domains', 'app', 'nodes', 'a-b.md'), `---\nid: a:b\n---\n# b\n\n## Facts\n- [2026-10-28 → ${day(3)}] ends soon\n`);
  };
  const head = (kind, thread, env) => {
    const { start, data } = threads({ workers: env ? [] : [{ session: 's9', kind, thread }] });
    expiring(data);
    const { ctx } = start('s9', env);
    return { own: /your own thread/.test(ctx), brief: /go on with your brief/i.test(ctx), wait: /then wait: do not continue/.test(ctx) };
  };
  const go = { own: true, brief: true, wait: false };
  assert.deepEqual(head('bg', 'thread:mine'), go);
  assert.deepEqual(head(undefined, 'thread:mine'), go, 'a terminal worker of an old version');
  assert.deepEqual(head('bg', 'thread:none'), { ...go, own: false }, 'no thread is shown, so none is announced');
  assert.deepEqual(head('', '', { ONSCOPE_CLAIM: 'token' }), { ...go, own: false });
  assert.deepEqual(head('adopted', 'thread:mine'), { own: false, brief: false, wait: true });
});

// Rule 14: a restarted master was told to go on by one text and to wait by another. It goes on from its own thread or
// handoff; an ordinary session still waits, one that only carries the desktop entrypoint included.
test('the master goes on from its own thread or handoff, an ordinary session waits', () => {
  const { start, data, cwd } = threads();
  const waits = /then wait: do not continue/;
  const goes = /Go on from your own thread or the handoff you are given, without waiting for a word\. Other pending work, such as a thread marked "not your own" that the handoff does not name: say in one line where it stopped \(user's language\), and leave it until the user says so/;
  const own = start('s1', { ONSCOPE_MASTER: data });
  assert.deepEqual(own.shown, ['mine']);
  assert.match(own.ctx, goes);
  assert.doesNotMatch(own.ctx, waits);
  assert.doesNotMatch(own.ctx, /, not your own\)/);
  // Review of PR #1421: a new master was told to go on above a thread of another session, with no mark whose it was.
  const other = start('s2', { ONSCOPE_MASTER: data });
  assert.match(other.ctx, goes);
  assert.match(other.ctx, /thread "title newest" \(in-progress, updated 2026-12-20T10:00, not your own\)/);
  assert.doesNotMatch(start('s2').ctx, /, not your own\)/, 'an ordinary session waits for either');
  const desktop = { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' };
  assert.match(start('desktop-1', desktop).ctx, waits, 'no record');
  writeFileSync(join(data, 'master-session.json'), JSON.stringify({ desktop: true, sessionId: 'desktop-1', cwd }));
  assert.match(start('desktop-1', desktop).ctx, goes);
  for (const [id, env] of [['desktop-2', desktop], ['desktop-1', {}]]) {
    const { ctx } = start(id, env);
    assert.match(ctx, waits, id);
    assert.doesNotMatch(ctx, goes, id);
  }
  // Each field of the record counts: one that is no desktop master's, and a desktop session in another folder.
  for (const [what, rec] of [['not desktop', { sessionId: 'desktop-1', cwd }], ['another folder', { desktop: true, sessionId: 'desktop-1', cwd: data }]]) {
    writeFileSync(join(data, 'master-session.json'), JSON.stringify(rec));
    assert.match(start('desktop-1', desktop).ctx, waits, what);
  }
  assert.match(rules, /Work pending at start: say where it stopped, then wait\. A worker goes on with its brief, the master from its own thread or handoff, without waiting for a word\./);
});

test('two starts with the same memory print the same block, facts in a fixed order', () => {
  const { start } = twoDomains();
  start(); // the first start ever also tells of the judge default, once (#1302)
  const first = start();
  assert.equal(start(), first);
  const order = ['bound fact first', 'bound fact a', 'bound fact b'].map((t) => first.indexOf(t));
  assert.ok(order.every((i, n) => i > 0 && (n === 0 || i > order[n - 1])), `order: ${order}`);
});

test('--subagent prints only the six-line subagent block: no rules page, no memory', () => {
  const res = run('scripts/session-start.mjs', { args: ['--subagent'], env: { HOME: tempDir() }, input: JSON.stringify({ hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'Explore' }) });
  assert.equal(res.code, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.deepEqual(Object.keys(out), ['hookSpecificOutput']);
  assert.equal(out.hookSpecificOutput.hookEventName, 'SubagentStart');
  const lines = out.hookSpecificOutput.additionalContext.split('\n');
  assert.equal(lines.length, 6);
  assert.equal(lines[0], 'You are a subagent; you report to the session that started you, not to the user.');
  assert.match(lines[1], /^- Report truthfully: .*\(rule 3\)$/);
  assert.match(lines[2], /^- Don't touch others' work: .*`add -A`.*\(rule 4\)$/);
  assert.match(lines[3], /^- Least code, with its floor: .*\(rule 6a\)$/);
  assert.match(lines[4], /^- Green from a changed test .*fails: .*leave the test and report the conflict\.$/);
  assert.equal(lines[5], '- Your last message is your result.');
});

// A real-shape install: <config>/plugins/cache/<marketplace>/<plugin>/<version> holding the rules page and plugin.json
// (the hook itself runs from this repo), and known_marketplaces.json naming the marketplace's remote: here a local git
// repo by a file:// git url, so `git ls-remote --tags` runs for real with no network.
// The user's own git config stays out (a signed-tag setting would turn every `git tag` into a signed one).
const gitEnv = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...a) => assert.equal(spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, stdio: 'ignore', env: gitEnv }).status, 0, a.join(' '));
function installed({ version = '0.3.5', tags = [], annotated = [], remote = true, entry, source = './' } = {}) {
  const home = tempDir();
  const cfg = join(home, 'config');
  const root = join(cfg, 'plugins', 'cache', 'mk', 'onscope', version);
  mkdirSync(join(root, '.claude-plugin'), { recursive: true });
  mkdirSync(join(root, 'rules'));
  writeFileSync(join(root, 'rules', 'rules.md'), rules);
  writeFileSync(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'onscope', version }));
  const repo = join(home, 'remote');
  if (remote) {
    mkdirSync(repo);
    git(repo, 'init', '-q');
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'x');
    for (const t of tags) git(repo, 'tag', t);
    for (const t of annotated) git(repo, 'tag', '-a', t, '-m', t);
  }
  // The local clone Claude Code keeps: only its marketplace.json is read, to see that onscope is the repo itself.
  const loc = join(cfg, 'plugins', 'marketplaces', 'mk');
  mkdirSync(join(loc, '.claude-plugin'), { recursive: true });
  writeFileSync(join(loc, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'mk', plugins: [{ name: 'rodu', source: { source: 'github', repo: 'o/rodu' } }, { name: 'onscope', source }] }));
  writeFileSync(join(cfg, 'plugins', 'known_marketplaces.json'), entry ?? JSON.stringify({ mk: { source: { source: 'git', url: `file://${repo}` }, installLocation: loc } }));
  // The context; with stderr: true, { context, stderr }. An env value undefined leaves that variable unset.
  const start = (source = 'startup', { pluginRoot = root, env = {}, stderr = false } = {}) => {
    const res = run('scripts/session-start.mjs', { env: { HOME: home, CLAUDE_CONFIG_DIR: cfg, CLAUDE_PLUGIN_ROOT: pluginRoot, ONSCOPE_VERSION_CHECK_MS: '60000', ...env }, input: JSON.stringify({ hook_event_name: 'SessionStart', source, session_id: 's1' }) });
    check(res);
    const context = JSON.parse(res.stdout).hookSpecificOutput.additionalContext;
    return stderr ? { context, stderr: res.stderr } : context;
  };
  return { start, repo, cache: join(cfg, 'onscope', 'version-check.json') };
}
const warn = /onscope (\S+) is installed; its marketplace has (\S+) \((\d+) releases? behind\)\..*claude plugin marketplace update mk && claude plugin update onscope@mk/;
const RELEASES = ['v0.3.4', 'v0.3.5', 'v0.3.6', 'v0.3.7', 'v0.3.8', 'v0.3.9', 'v0.3.10', 'v0.3.11', 'v0.3.12'];

test('a newer tag on the remote adds one line with the releases behind and what to say, once per session', () => {
  const { start } = installed({ tags: [...RELEASES, 'not-a-release'], annotated: ['v0.3.13'] });
  const ctx = start();
  const m = warn.exec(ctx);
  assert.ok(m, ctx);
  assert.deepEqual(m.slice(1), ['0.3.5', '0.3.13', '8']);
  const lines = ctx.split('\n').filter((l) => l.includes('is installed;'));
  assert.equal(lines.length, 1);
  assert.match(lines[0], warn, 'the whole warning is one line');
  // #507: /restart needs a Pro, Max or Ultra plan; /reload-plugins works on every plan.
  assert.match(lines[0], /then the user types \/reload-plugins .*the user says "restart" and Claude restarts this session/, '#511: a session restarts itself on any plan');
  assert.match(start('clear'), warn);
  for (const s of ['resume', 'compact']) assert.doesNotMatch(start(s), warn, s);
  assert.doesNotMatch(start('startup', { env: { ONSCOPE_CLAIM: 'w1' } }), warn, 'a worker leaves it to its master');
  const master = start('startup', { env: { ONSCOPE_MASTER: '/x' } });
  assert.match(master, /asks Claude to restart the master/, 'the master is never told to /exit and claude --continue');
  assert.doesNotMatch(master, /restarts this session/, 'the master restarts with --self');
  // #614: a session the master's environment leaked into is told the normal restart: a background one, or one where the
  // record names another id and it runs outside the master folder (the hook runs in this process's folder, as s1).
  const D = join(tempDir(), 'onscope');
  mkdirSync(D);
  const record = (sessionId) => writeFileSync(join(D, 'master-session.json'), JSON.stringify({ sessionId }));
  const here = process.cwd();
  const plain = /the user says "restart" and Claude restarts this session/;
  const asMaster = /asks Claude to restart the master/;
  record('the-master-id');
  const look = join(dirname(here), basename(here).slice(0, -1)); // a sibling-like prefix of this folder, outside it
  for (const env of [{ ONSCOPE_MASTER: D, ONSCOPE_CWD: tempDir() }, { ONSCOPE_MASTER: D, ONSCOPE_CWD: look }, { ONSCOPE_MASTER: '/x', CLAUDE_JOB_DIR: '/x/jobs/1' }]) {
    assert.match(start('startup', { env }), plain, JSON.stringify(env));
  }
  // One signal alone keeps the master: inside its folder or below it (a fresh start before master-start rewrote the
  // record), or its own id recorded at any folder.
  for (const home of [here, dirname(here)]) assert.match(start('startup', { env: { ONSCOPE_MASTER: D, ONSCOPE_CWD: home } }), asMaster, home);
  // No ONSCOPE_CWD: the folder comes from the master settings, as master-start.mjs reads it.
  writeFileSync(join(D, 'master-settings.json'), JSON.stringify({ env: { ONSCOPE_CWD: tempDir() } }));
  assert.match(start('startup', { env: { ONSCOPE_MASTER: D } }), plain, 'folder from the master settings');
  record('s1');
  assert.match(start('startup', { env: { ONSCOPE_MASTER: D, ONSCOPE_CWD: tempDir() } }), asMaster, 'the recorded id outside its folder');
  assert.doesNotMatch(start('startup', { pluginRoot: ROOT }), /is installed;/, 'a dev copy outside the plugin cache');
});

test('the remote is asked at most once a day: the cached tags answer until the day is over, a failure is cached too', () => {
  const { start, repo, cache } = installed({ tags: ['v0.3.6'] });
  assert.match(start(), warn);
  const first = JSON.parse(readFileSync(cache, 'utf8'));
  assert.deepEqual(first.tags, ['v0.3.6']);
  rmSync(repo, { recursive: true, force: true });
  assert.match(start(), warn, 'answered from the cache, no second call');
  writeFileSync(cache, JSON.stringify({ ...first, at: Date.now() - 2 * 864e5 }));
  assert.doesNotMatch(start(), /is installed;/, 'a day later the remote is asked again; gone, it says nothing');
  const failed = JSON.parse(readFileSync(cache, 'utf8'));
  assert.equal(failed.tags, null);
  assert.ok(Date.now() - failed.at < 60e3, 'the failure is cached with its time');
});

test('a remote slower than the check\'s timeout says nothing and caches the failure; within it, the line comes', () => {
  // A git whose ls-remote takes 1 s: past a 300 ms timeout, within the fixture's 60 s. The second start shows the fake
  // still reaches the real git, so the first one's silence is the timeout's. The timeout's SIGTERM reaches only the fake's
  // shell, so its trap stops the sleep it started rather than leave it running past the test (#814).
  const bin = tempDir();
  writeFileSync(join(bin, 'git'), '#!/bin/sh\ntrap \'kill $! 2>/dev/null; exit 143\' TERM\n[ "$1" = ls-remote ] && { sleep 1 & wait $!; }\nPATH="${PATH#*:}" exec git "$@"\n');
  chmodSync(join(bin, 'git'), 0o755);
  const PATH = `${bin}:${process.env.PATH}`;
  const slow = installed({ tags: ['v0.3.6'] });
  assert.doesNotMatch(slow.start('startup', { env: { PATH, ONSCOPE_VERSION_CHECK_MS: '300' } }), /is installed;/);
  assert.equal(JSON.parse(readFileSync(slow.cache, 'utf8')).tags, null, 'the timed-out call is cached as a failure');
  assert.match(installed({ tags: ['v0.3.6'] }).start('startup', { env: { PATH } }), warn);
});

test('the version check\'s timeout: unset or empty is the default 3000 ms; a bad value falls back to it and says so once (#814)', () => {
  // A git that answers ls-remote at once, so the default's 3 s is never in question here.
  const bin = tempDir();
  writeFileSync(join(bin, 'git'), '#!/bin/sh\n[ "$1" = ls-remote ] && printf \'0000\\trefs/tags/v0.3.6\\n\' && exit 0\nPATH="${PATH#*:}" exec git "$@"\n');
  chmodSync(join(bin, 'git'), 0o755);
  const PATH = `${bin}:${process.env.PATH}`;
  // No remote repo: the fake answers in its place. A fresh install each time, since the result is cached for a day.
  const hook = (value) => {
    const { context, stderr } = installed({ remote: false }).start('startup', { env: { PATH, ONSCOPE_VERSION_CHECK_MS: value }, stderr: true });
    assert.match(context, warn, `the check still runs with ${JSON.stringify(value)}`);
    return stderr;
  };
  for (const ok of [undefined, '', '1e4', '120000']) assert.doesNotMatch(hook(ok), /ONSCOPE_VERSION_CHECK_MS/, `${JSON.stringify(ok)} is used as it is, silently`);
  for (const bad of ['abc', '-5', '0', '1.5', ' ', '9007199254740993', '0x']) {
    const said = hook(bad).split('\n').filter((l) => l.includes('ONSCOPE_VERSION_CHECK_MS'));
    assert.equal(said.length, 1, `${JSON.stringify(bad)} is said once`);
    assert.match(said[0], /is not a positive whole number of ms; the version check uses the default 3000 ms$/);
  }
});

test('the same tag, an older one, no tags, a missing or bad marketplace say nothing', () => {
  const cases = [{ tags: ['v0.3.5'] }, { tags: ['v0.3.4'] }, {}, { remote: false }, { tags: ['v0.4.0'], entry: '{}' }, { tags: ['v0.4.0'], entry: 'not json' },
    { tags: ['v0.4.0'], entry: JSON.stringify({ mk: { source: { source: 'github', repo: '../x' } } }) }, { tags: ['v0.4.0'], entry: JSON.stringify({ mk: { source: { source: 'git', url: '--upload-pack=touch x' } } }) },
    { tags: ['v0.4.0'], entry: JSON.stringify({ mk: { source: { source: 'git', url: '--upload-pack=true' }, installLocation: '/x' } }) },
    { tags: ['v0.4.0'], entry: JSON.stringify({ mk: { source: { source: 'directory', path: '/x' } } }) },
    // A marketplace of many plugins: its tags are the catalog's, not onscope's.
    { tags: ['v0.4.0'], source: './plugins/onscope' }, { tags: ['v0.4.0'], source: { source: 'github', repo: 'o/onscope' } }];
  for (const opts of cases) assert.doesNotMatch(installed(opts).start(), /is installed;/, JSON.stringify(opts));
});

// Push is auto by default since 2026-11-25: an older /setup default preset left the native push ask rule, which
// the session start removes once, only when /setup's record says onscope added it.
const PUSH_ASK = 'Bash(git push *)';
const CLONE_ASK = 'Bash(git clone -q -- *)';
const COMMIT_ALLOW = 'Creating local git commits in the current repository is allowed: commits are local and reversible.';
// settings: what settings.json holds (default: the old default preset's rules); added: the record's.
// rm: false marks the record as past the #702 rm deny migration, so the push tests see only their own change.
function oldDefault({ ours = true, extraAsk = [], switches, settings, added, rm = false } = {}) {
  const home = tempDir();
  const cfg = join(home, '.claude');
  mkdirSync(join(cfg, 'onscope'), { recursive: true });
  settings ??= { permissions: { defaultMode: 'auto', ask: [PUSH_ASK, CLONE_ASK, ...extraAsk] }, autoMode: { allow: [COMMIT_ALLOW] } };
  writeFileSync(join(cfg, 'settings.json'), JSON.stringify(settings, null, 2));
  added ??= { 'autoMode.allow': [COMMIT_ALLOW], 'permissions.ask': ours ? [PUSH_ASK, CLONE_ASK] : [CLONE_ASK] };
  writeFileSync(join(cfg, 'onscope', 'setup-state.json'), JSON.stringify({ version: 1, preset: 'default', original: 'none', added, ...(rm ? {} : { rmDenyChecked: true }) }, null, 2));
  if (switches) writeFileSync(join(cfg, 'onscope', 'safety.json'), JSON.stringify({ version: 1, switches, log: [] }));
  const read = (...p) => JSON.parse(readFileSync(join(cfg, ...p), 'utf8'));
  const raw = ({ source = 'startup', env = {} } = {}) => run('scripts/session-start.mjs', { env: { HOME: home, CLAUDE_PLUGIN_ROOT: ROOT, ...env }, input: JSON.stringify({ hook_event_name: 'SessionStart', source, session_id: 's' }) });
  const start = (opts) => {
    const res = raw(opts);
    check(res);
    return JSON.parse(res.stdout).hookSpecificOutput.additionalContext;
  };
  return { cfg, raw, start, settings: () => read('settings.json'), record: () => read('onscope', 'setup-state.json') };
}

test('an older default preset\'s push ask rule is removed at session start, from settings and the record, once', () => {
  const w = oldDefault();
  const said = w.start();
  assert.match(said, /removed the Bash\(git push \*\) ask rule/);
  assert.match(said, /what changed: plain git push now runs without asking/);
  assert.match(said, /deleting a remote branch still asks\. Undo: the user says "ask me again before push"\./);
  const s = w.settings();
  assert.deepEqual(s.permissions.ask, [CLONE_ASK], 'only the push ask rule goes');
  assert.equal(s.permissions.defaultMode, 'auto');
  assert.deepEqual(s.autoMode.allow, [COMMIT_ALLOW], 'no push allow: Claude Code allows a plain push itself (#1397)');
  assert.deepEqual(w.record().added, { 'autoMode.allow': [COMMIT_ALLOW], 'permissions.ask': [CLONE_ASK] });
  assert.equal(w.record().preset, 'default');
  // A second session changes nothing and says nothing.
  assert.doesNotMatch(w.start(), /git push/);
  assert.deepEqual(w.settings(), s);
});

test('the session start keeps a push ask rule the user had before onscope, or one a global push switch holds', () => {
  const mine = oldDefault({ ours: false });
  assert.doesNotMatch(mine.start(), /removed the/);
  assert.ok(mine.settings().permissions.ask.includes(PUSH_ASK), 'not in the record: the user\'s own');
  assert.equal(mine.settings().autoMode.allow.length, 1);
  const asked = oldDefault({ switches: { global: { push: 'ask' } } });
  assert.doesNotMatch(asked.start(), /removed the/);
  assert.ok(asked.settings().permissions.ask.includes(PUSH_ASK), 'push = ask globally keeps it');
  assert.ok(asked.record().added['permissions.ask'].includes(PUSH_ASK));
});

// Review 2026-11-25: one reader for a stored switch. A wrong global push value, or a global entry that is no
// object, reads as ask: the rule stays, and the session start says why.
test('a global push switch that holds no known value keeps the push ask rule at session start, and says why', () => {
  for (const global of [{ push: 'Ask' }, { push: null }, { push: 'xyz' }, 'ask']) {
    const w = oldDefault({ switches: { global } });
    const said = w.start();
    assert.doesNotMatch(said, /removed the/, JSON.stringify(global));
    assert.match(said, /safety\.json holds .*, so (it|every line there) reads as ask until it is fixed\./, JSON.stringify(global));
    assert.ok(w.settings().permissions.ask.includes(PUSH_ASK), JSON.stringify(global));
  }
});

test('a safety.json that does not parse leaves the push ask rule and the session still starts', () => {
  const w = oldDefault();
  writeFileSync(join(w.cfg, 'onscope', 'safety.json'), '{ not json');
  assert.doesNotMatch(w.start(), /removed the/);
  assert.ok(w.settings().permissions.ask.includes(PUSH_ASK), 'a switch it cannot read may be push = ask');
});

test('the push ask migration waits for a worker or a compacted session to pass: its line would not reach the owner', () => {
  const w = oldDefault();
  const before = w.settings();
  assert.doesNotMatch(w.start({ env: { ONSCOPE_CLAIM: 'demo-worker' } }), /removed the/, 'a worker');
  assert.doesNotMatch(w.start({ source: 'compact' }), /removed the/, 'a compacted session');
  assert.deepEqual(w.settings(), before);
  assert.ok(w.record().added['permissions.ask'].includes(PUSH_ASK));
  assert.match(w.start({ source: 'resume' }), /removed the/, 'the owner\'s next session does it');
});

test('the push ask migration never touches autoMode, whatever it holds', () => {
  for (const autoMode of [undefined, { allow: ['Plain git push of the current branch to its remote is allowed. Force push stays blocked.'] }, { allow: 'not a list' }]) {
    const w = oldDefault({ settings: { permissions: { ask: [PUSH_ASK] }, ...(autoMode && { autoMode }) } });
    assert.match(w.start(), /removed the/);
    assert.deepEqual(w.settings(), { permissions: { ask: [] }, ...(autoMode && { autoMode }) });
    assert.deepEqual(w.record().added, { 'autoMode.allow': [COMMIT_ALLOW], 'permissions.ask': [CLONE_ASK] });
  }
});

test('a record that lists the push ask rule settings no longer hold: the record moves, settings stay, nothing is said', () => {
  const settings = { permissions: { ask: [CLONE_ASK] }, autoMode: { allow: [COMMIT_ALLOW] } };
  const w = oldDefault({ settings });
  assert.doesNotMatch(w.start(), /git push|removed the/);
  assert.deepEqual(w.settings(), settings);
  assert.deepEqual(w.record().added, { 'autoMode.allow': [COMMIT_ALLOW], 'permissions.ask': [CLONE_ASK] });
});

test('the push ask migration leaves a record naming the rule elsewhere', () => {
  const elsewhere = oldDefault({ added: { 'permissions.ask': [CLONE_ASK], 'permissions.allow': [PUSH_ASK] } });
  assert.doesNotMatch(elsewhere.start(), /removed the/, 'only a permissions.ask entry is the old preset\'s');
  assert.ok(elsewhere.settings().permissions.ask.includes(PUSH_ASK));
});

test('the push ask migration reads the record again under its locks: /setup run meanwhile wins', () => {
  const w = oldDefault();
  const rerun = JSON.stringify({ version: 1, preset: 'default', original: 'none', added: { 'permissions.ask': [CLONE_ASK] } });
  // Reads: the hook's text check, the first look, the look under the locks; it changes after the first look.
  const res = w.raw({ env: { NODE_OPTIONS: `--import=${join(ROOT, 'tests', 'fixtures', 'change-state-after-reads.mjs')}`, CHANGE_STATE_AFTER: '2', CHANGE_STATE_TO: rerun } });
  check(res);
  assert.doesNotMatch(res.stdout, /removed the/);
  assert.ok(w.settings().permissions.ask.includes(PUSH_ASK), 'the rule is /setup\'s now');
});

// #1302: approvals became judge by default: each machine is told once, and only where that default holds.
test('#1302: the judge default is told once, never to a worker, a compacted session or a machine with an approvals switch', () => {
  const machine = (safety) => {
    const home = tempDir();
    const data = join(home, '.claude', 'onscope');
    if (safety) {
      mkdirSync(data, { recursive: true });
      writeFileSync(join(data, 'safety.json'), typeof safety === 'string' ? safety : JSON.stringify({ version: 1, log: [], switches: safety }));
    }
    const say = (env = {}, source = 'startup') => {
      const r = run('scripts/session-start.mjs', { env: { HOME: home, ...env }, input: JSON.stringify({ hook_event_name: 'SessionStart', source, session_id: 'test-session' }) });
      check(r);
      return JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
    };
    return { say, told: () => existsSync(join(data, 'judge-default-told.json')) };
  };
  const told = /approvals switch is now judge by default/;
  for (const safety of [undefined, { global: { push: 'ask' } }]) {
    const m = machine(safety);
    assert.doesNotMatch(m.say({ ONSCOPE_CLAIM: 'demo-worker' }), told, 'a worker');
    assert.doesNotMatch(m.say({}, 'compact'), told, 'a compacted session');
    for (const entry of ['sdk-cli', 'sdk-ts', 'sdk-py']) assert.doesNotMatch(m.say({ CLAUDE_CODE_ENTRYPOINT: entry }), told, entry);
    assert.equal(m.told(), false, 'a headless run does not use up the once-only line');
    const said = m.say({ CLAUDE_CODE_ENTRYPOINT: 'cli' });
    for (const part of [told, /routine request .* runs at once/, /push of its own branch/, /permanent delete that onscope backed up/, /request that itself names production, new real money or sending/, /what a script does is not seen, .* even one that deploys, spends or sends/, /text a worker writes can fool the judge/, /uses their quota/, /"set approvals back to ask"/]) assert.match(said, part);
    assert.doesNotMatch(m.say(), told, 'once');
  }
  for (const safety of [{ global: { approvals: 'ask' } }, { 'repo:/w/demo/.git': { approvals: 'auto' } }, { global: 'ask' }, '{ not json']) {
    const m = machine(safety);
    assert.doesNotMatch(m.say(), told, JSON.stringify(safety));
    assert.equal(m.told(), false, 'nothing recorded: it is told if that switch goes');
  }
});

// #702: the rm-trash mod is gone; an install whose /setup ran before it gets the Bash(rm *) deny rule /setup now writes.
const RM_DENY = 'Bash(rm *)';

test('an older /setup install gets the Bash(rm *) deny rule once, recorded, with one line naming it and how to remove it', () => {
  const w = oldDefault({ ours: false, rm: true });
  const said = w.start();
  assert.match(said, /the rm-trash mod that moved a plain rm to the Trash is gone \(#702\); this session added the deny rule Bash\(rm \*\)/);
  assert.match(said, /Undo: the user says "remove the rm deny rule", and Claude deletes "Bash\(rm \*\)" from the permissions\.deny list in .*settings\.json; later session starts do not add it again\./);
  assert.deepEqual(w.settings().permissions.deny, [RM_DENY]);
  assert.deepEqual(w.record().added['permissions.deny'], [RM_DENY]);
  assert.deepEqual(w.settings().permissions.ask, [PUSH_ASK, CLONE_ASK], 'the rest of settings stays');
  assert.doesNotMatch(w.start(), /rm-trash/, 'once');
  assert.deepEqual(w.settings().permissions.deny, [RM_DENY], 'never added twice');
});

test('the Bash(rm *) deny rule the owner removed after the migration is never added again', () => {
  const w = oldDefault({ ours: false, rm: true });
  w.start();
  const s = w.settings();
  s.permissions.deny = [];
  writeFileSync(join(w.cfg, 'settings.json'), JSON.stringify(s));
  assert.doesNotMatch(w.start(), /rm-trash/);
  assert.deepEqual(w.settings().permissions.deny, []);
});

test('a deny rule the user already had is kept as theirs; a worker, a compacted session and a machine with no /setup record are left alone', () => {
  const own = oldDefault({ ours: false, rm: true, settings: { permissions: { deny: [RM_DENY] } } });
  assert.doesNotMatch(own.start(), /rm-trash/);
  assert.equal(own.record().added['permissions.deny'], undefined, 'not recorded as onscope\'s');
  assert.equal(own.record().rmDenyChecked, true);
  const w = oldDefault({ ours: false, rm: true });
  assert.doesNotMatch(w.start({ env: { ONSCOPE_CLAIM: 'demo-worker' } }), /rm-trash/, 'a worker');
  assert.doesNotMatch(w.start({ source: 'compact' }), /rm-trash/, 'a compacted session');
  assert.equal(w.settings().permissions.deny, undefined);
  assert.match(w.start({ source: 'resume' }), /rm-trash/, 'the owner\'s next session does it');
  const none = oldDefault({ ours: false, rm: true });
  rmSync(join(none.cfg, 'onscope', 'setup-state.json'));
  assert.doesNotMatch(none.start(), /rm-trash/);
  assert.equal(none.settings().permissions.deny, undefined);
});

// #867 item 1: a plugin cannot ship a permission rule, so a machine that never ran /setup has no Bash(rm *) deny rule.
// Claude is told so at each start, with the Trash command and its fallback where trash is missing (before macOS 15).
test('a machine with no /setup record is told no rm deny rule holds, and how to move files to the Trash', () => {
  const none = oldDefault({ ours: false });
  rmSync(join(none.cfg, 'onscope', 'setup-state.json'));
  for (const source of ['startup', 'compact']) {
    const said = none.start({ source });
    assert.match(said, /\/setup has not run on this machine, so no Bash\(rm \*\) deny rule holds/, source);
    assert.match(said, /offer \/setup: it adds that rule, shown as a diff first, and never changes the permission mode\./, source);
    assert.match(said, /`trash <path>` \(macOS 15 and later; older macOS `mv <path> ~\/\.Trash\/`, Linux `gio trash <path>`\)/, source);
  }
  assert.equal(none.settings().permissions.deny, undefined, 'nothing written');
  assert.ok(none.start().indexOf('/setup has not run') < none.start().indexOf('# Working rules'), 'ahead of the rules page, out of the memory part');
  assert.doesNotMatch(oldDefault({ ours: false }).start(), /\/setup has not run/, 'a machine with a record');
  // PR #925 review: not in a worker, and not where the user's own settings already hold the rule.
  assert.doesNotMatch(none.start({ env: { ONSCOPE_CLAIM: 'w' } }), /\/setup has not run/, 'a worker');
  for (const rule of ['Bash(rm *)', 'Bash(rm:*)']) {
    const own = oldDefault({ ours: false, settings: { permissions: { deny: [rule] } } });
    rmSync(join(own.cfg, 'onscope', 'setup-state.json'));
    assert.doesNotMatch(own.start(), /\/setup has not run/, rule);
  }
});

// Where the rule holds, a long command ending in an rm of temporary files is refused whole: say so before the first one.
test('where the rm deny rule holds, a session, a worker and a subagent are told once to use trash in its own call', () => {
  const line = /^onscope: a Bash\(rm \*\) deny rule holds, so a Bash call that holds rm is refused whole\. Remove temporary files too with `trash <path>` \(older macOS `mv <path> ~\/\.Trash\/`, Linux `gio trash <path>`\) in a Bash call of its own, or leave them in the session's scratch folder\.$/gm;
  const count = (text) => text.match(line)?.length ?? 0;
  const sub = (cfg, extra = {}) => {
    const res = run('scripts/session-start.mjs', { args: ['--subagent'], env: { HOME: tempDir(), CLAUDE_CONFIG_DIR: cfg }, input: JSON.stringify({ hook_event_name: 'SubagentStart', agent_type: 'Explore', ...extra }) });
    assert.equal(res.code, 0, res.stderr);
    return JSON.parse(res.stdout).hookSpecificOutput.additionalContext;
  };
  for (const rule of ['Bash(rm *)', 'Bash(rm:*)']) {
    const held = oldDefault({ ours: false, settings: { permissions: { deny: [rule] } } });
    for (const source of ['startup', 'compact']) assert.equal(count(held.start({ source })), 1, `${rule} ${source}`);
    assert.equal(count(held.start({ env: { ONSCOPE_CLAIM: 'w' } })), 1, 'a worker');
    assert.equal(count(sub(held.cfg)), 1, 'a subagent');
    assert.equal(count(sub(held.cfg, { agent_type: 'fork' })), 0, 'a fork already has its parent\'s line');
  }
  const none = oldDefault({ ours: false });
  assert.equal(count(none.start()), 0, 'no rule');
  assert.equal(count(sub(none.cfg)), 0, 'no rule, a subagent');
  // The rule in the project's own settings counts for a subagent too: it is read from the hook input's cwd.
  const repo = tempDir();
  mkdirSync(join(repo, '.claude'));
  writeFileSync(join(repo, '.claude', 'settings.json'), JSON.stringify({ permissions: { deny: ['Bash(rm *)'] } }));
  assert.equal(count(sub(none.cfg, { cwd: repo })), 1, 'project settings');
});

test('a session whose record does not hold the push ask rule never loads safety.mjs for it', () => {
  const preload = { NODE_OPTIONS: `--import=${join(ROOT, 'tests', 'fixtures', 'log-safety-load.mjs')}` };
  const none = oldDefault({ ours: false });
  writeFileSync(join(none.cfg, 'onscope', 'judge-default-told.json'), '{}'); // told already (#1302)
  const res = none.raw({ env: preload });
  check(res);
  assert.doesNotMatch(res.stderr, /safety\.mjs loaded/);
  const ours = oldDefault();
  assert.match(ours.raw({ env: preload }).stderr, /safety\.mjs loaded/, 'the probe sees a load');
});

test('a held safety.json lock delays the push ask migration to a later session, never the rules', () => {
  const w = oldDefault();
  const lock = join(w.cfg, 'onscope', 'safety.json.lock');
  writeFileSync(lock, `${process.pid} held-by-the-test`);
  const t0 = Date.now();
  // A long general lock wait: the migration's own short wait must still apply.
  const ctx = w.start({ env: { ONSCOPE_LOCK_WAIT_MS: '60000' } });
  assert.ok(Date.now() - t0 < 20_000, `the hook waited ${Date.now() - t0} ms`);
  assert.doesNotMatch(ctx, /removed the/);
  assert.ok(w.settings().permissions.ask.includes(PUSH_ASK));
  rmSync(lock);
  assert.match(w.start(), /removed the/, 'the next session start does it');
});
