import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  // The folder is bound but never made: for a folder that exists, the start spawns a detached scan that
  // writes into the temp home while the test's cleanup removes it (ENOTEMPTY under load), as resume.test.mjs avoids too.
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

test('two starts with the same memory print the same block, facts in a fixed order', () => {
  const { start } = twoDomains();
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
  const start = (source = 'startup', { pluginRoot = root, env = {} } = {}) => {
    const res = run('scripts/session-start.mjs', { env: { HOME: home, CLAUDE_CONFIG_DIR: cfg, CLAUDE_PLUGIN_ROOT: pluginRoot, ...env }, input: JSON.stringify({ hook_event_name: 'SessionStart', source, session_id: 's1' }) });
    check(res);
    return JSON.parse(res.stdout).hookSpecificOutput.additionalContext;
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

test('the same tag, an older one, no tags, a missing or bad marketplace say nothing', () => {
  const cases = [{ tags: ['v0.3.5'] }, { tags: ['v0.3.4'] }, {}, { remote: false }, { tags: ['v0.4.0'], entry: '{}' }, { tags: ['v0.4.0'], entry: 'not json' },
    { tags: ['v0.4.0'], entry: JSON.stringify({ mk: { source: { source: 'github', repo: '../x' } } }) }, { tags: ['v0.4.0'], entry: JSON.stringify({ mk: { source: { source: 'git', url: '--upload-pack=touch x' } } }) },
    { tags: ['v0.4.0'], entry: JSON.stringify({ mk: { source: { source: 'git', url: '--upload-pack=true' }, installLocation: '/x' } }) },
    { tags: ['v0.4.0'], entry: JSON.stringify({ mk: { source: { source: 'directory', path: '/x' } } }) },
    // A marketplace of many plugins: its tags are the catalog's, not onscope's.
    { tags: ['v0.4.0'], source: './plugins/onscope' }, { tags: ['v0.4.0'], source: { source: 'github', repo: 'o/onscope' } }];
  for (const opts of cases) assert.doesNotMatch(installed(opts).start(), /is installed;/, JSON.stringify(opts));
});
