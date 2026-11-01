import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

const WORKER = join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs');
const REGISTRY = join(ROOT, 'skills', 'master', 'scripts', 'registry.mjs');
const SESSION = 'ab12cd34-aaaa-bbbb-cccc-000000000001';

// A fake `claude` on PATH that behaves like the real one (spikes 2026-11-01):
// - `--bg` prints `backgrounded · <short id> · <name>` and then, like Claude Code, runs the plugin's REAL
//   SessionStart command from hooks.json in the new session's cwd, with the env from the `--settings`
//   JSON applied to the hook (spike: a --settings env value reaches a bg session's SessionStart hook).
//   FAKE_MODE=noclaim skips the hook; FAKE_MODE=dirty writes a file into the worktree first.
// - `agents --json` lists the session (FAKE_MODE=nolookup lists none, mismatch lists another session id).
// - `stop <id>` is logged.
const FAKE = `#!/usr/bin/env node
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const argv = process.argv.slice(2);
const mode = process.env.FAKE_MODE || 'ok';
fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ argv, cwd: process.cwd() }) + '\\n');
if (argv[0] === '--bg') {
  if (mode.includes('dirty')) fs.writeFileSync('work-in-progress.txt', 'unsaved work\\n');
  if (!mode.includes('noclaim')) {
    const root = process.env.FAKE_ROOT;
    const hooks = JSON.parse(fs.readFileSync(root + '/hooks/hooks.json', 'utf8')).hooks.SessionStart[0].hooks[0];
    const settings = JSON.parse(argv[argv.indexOf('--settings') + 1] || '{}');
    const env = { ...process.env, ...(settings.env || {}), CLAUDE_PLUGIN_ROOT: root };
    const r = spawnSync(hooks.command, hooks.args.map((a) => a.replace('\${CLAUDE_PLUGIN_ROOT}', root)), { input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: '${SESSION}', cwd: process.cwd() }), env, encoding: 'utf8' });
    if (r.status !== 0) { console.error(r.stderr); process.exit(1); }
  }
  console.log('Starting background service…\\nbackgrounded · ab12cd34 · ' + argv[2] + '\\n  claude stop ab12cd34    stop this session');
}
if (argv[0] === 'agents') {
  const list = [{ id: 'zz99', sessionId: 'zz990000-other', name: 'worker-1' }];
  if (mode.includes('mismatch')) list.push({ id: 'ab12cd34', sessionId: 'ab12cd34-ffff-ffff-ffff-000000000009', name: 'x' });
  else if (!mode.includes('nolookup')) list.push({ id: 'ab12cd34', sessionId: '${SESSION}', name: 'x', status: 'running' });
  console.log(JSON.stringify(list));
}
`;

const gitIn = (cwd, ...a) => spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', ...a], { cwd, encoding: 'utf8' });

function setup({ register = true } = {}) {
  const home = tempDir();
  const bin = join(home, 'bin');
  const cfg = join(home, 'cfg');
  const data = join(cfg, 'onscope');
  const repo = join(home, 'work', 'demo-api');
  for (const d of [bin, data, repo]) mkdirSync(d, { recursive: true });
  writeFileSync(join(bin, 'claude'), FAKE);
  chmodSync(join(bin, 'claude'), 0o755);
  const git = (...a) => gitIn(repo, ...a);
  git('init', '-q');
  writeFileSync(join(repo, 'README.md'), 'demo\n');
  git('add', '.');
  git('commit', '-qm', 'init');
  const log = join(home, 'claude-calls.jsonl');
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: home, CLAUDE_CONFIG_DIR: cfg, ONSCOPE_MASTER: realpathSync.native(data), FAKE_CLAUDE_LOG: log, FAKE_ROOT: ROOT };
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : []);
  const worktree = join(home, 'work', 'demo-api-wt', 'worker-1');
  // The owner registers repos in broker.json (from a normal session; the master cannot write D).
  if (register) writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, timeoutSeconds: 600, pollMs: 200, repos: [realpathSync(repo)] }));
  const ms = spawnSync(process.execPath, [WORKER, '--master-settings'], { env, encoding: 'utf8' });
  assert.equal(ms.status, 0, ms.stderr);
  return { home, cfg, data, repo, env, calls, worktree, registry: join(data, 'workers.json'), git };
}

const BASE = ['--name', 'worker-1', '--domain', 'shop-demo', '--thread', 'thread:refund-flow', '--destination', 'a customer can request a refund', '--owns', 'api/refunds/**', '--master', 'master-session'];
const run = (s, args, env = {}, repo = s.repo) => {
  const res = spawnSync(process.execPath, [WORKER, '--repo', repo, ...args], { env: { ...s.env, ...env }, encoding: 'utf8' });
  return { code: res.status, stdout: res.stdout, stderr: res.stderr };
};
const workers = (s) => JSON.parse(readFileSync(s.registry, 'utf8')).workers;
const bgCall = (s) => s.calls().find((c) => c.argv[0] === '--bg');

test('starts the worker with the planned command line in its own worktree, without project settings', () => {
  const s = setup();
  const res = run(s, BASE);
  assert.equal(res.code, 0, res.stderr);
  const [bg, ...rest] = s.calls();
  assert.deepEqual(bg.argv.slice(0, 7), ['--bg', '--name', 'worker-1', '--permission-mode', 'default', '--setting-sources', 'user']);
  assert.equal(bg.argv[7], '--settings');
  assert.deepEqual(Object.keys(JSON.parse(bg.argv[8]).env), ['ONSCOPE_CLAIM']);
  assert.match(JSON.parse(bg.argv[8]).env.ONSCOPE_CLAIM, /^[0-9a-f]{32}$/);
  assert.equal(bg.argv.length, 10, 'the only other argument is the brief');
  assert.equal(bg.cwd, realpathSync(s.worktree));
  assert.equal(gitIn(s.worktree, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim(), 'onscope/worker-1');
  assert.ok(rest.every((c) => c.argv[0] === 'agents'), 'after the start only lookups');
  assert.match(res.stdout, /started worker-1/);
});

test('the brief carries the destination, domain, thread id and owned files', () => {
  const s = setup();
  assert.equal(run(s, BASE).code, 0);
  const brief = bgCall(s).argv[9];
  for (const want of ['a customer can request a refund', 'shop-demo', 'thread:refund-flow', 'api/refunds/**', 'waiting_on_owner']) assert.ok(brief.includes(want), want);
  assert.doesNotMatch(brief, /\{\{\w+\}\}/, 'no placeholder left unfilled');
});

test('the real SessionStart hook claims the entry with the one-time token and writes the session marker', () => {
  const s = setup();
  const other = { name: 'worker-0', session: 'old', master: 'm', repo: 'x', worktree: '/x', thread: 'thread:x', started: '2026-11-01T09:00:00+07:00' };
  writeFileSync(s.registry, JSON.stringify({ version: 1, workers: [other] }));
  assert.equal(run(s, BASE).code, 0);
  const [first, w] = workers(s);
  assert.deepEqual(first, other);
  assert.deepEqual(
    { ...w, started: undefined },
    { name: 'worker-1', session: SESSION, master: 'master-session', repo: 'demo-api', worktree: realpathSync(s.worktree), thread: 'thread:refund-flow', started: undefined },
    'the claim token is cleared once used',
  );
  assert.match(w.started, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
  const marker = join(s.data, 'sessions', SESSION);
  assert.equal(statSync(marker).mode & 0o777, 0o600);
  assert.equal(statSync(join(s.data, 'sessions')).mode & 0o777, 0o700);
  assert.deepEqual(readdirSync(s.data).sort(), ['broker.json', 'master-settings.json', 'sessions', 'workers.json'], 'no temp or lock file left behind');
  const src = readFileSync(WORKER, 'utf8') + readFileSync(REGISTRY, 'utf8');
  assert.doesNotMatch(src, /writeFileSync|appendFileSync|createWriteStream/, 'every write goes through writeJsonAtomic');
});

test('session-start.mjs still injects the rules when the claim fails', () => {
  const s = setup();
  writeFileSync(s.registry, '{"workers": [');
  const res = spawnSync(process.execPath, [join(ROOT, 'scripts', 'session-start.mjs')], { env: { ...s.env, ONSCOPE_CLAIM: 'x' }, input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 's', cwd: s.home }), encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.match(JSON.parse(res.stdout).hookSpecificOutput.additionalContext, /onscope rules/);
  assert.match(res.stderr, /onscope claim/);
});

for (const [mode, why] of [['nolookup', 'lookup failure'], ['mismatch', 'session id mismatch'], ['noclaim', 'session never claimed its entry']]) {
  test(`on a ${why}: stop the session, remove the entry and the clean worktree`, () => {
    const s = setup();
    const res = run(s, BASE, { FAKE_MODE: mode, ONSCOPE_LOOKUP_TRIES: '3' });
    assert.notEqual(res.code, 0, mode);
    assert.match(res.stderr, /onscope worker: .*rolled back/);
    assert.ok(s.calls().some((c) => c.argv[0] === 'stop' && c.argv[1] === 'ab12cd34'), 'claude stop <short id>');
    assert.deepEqual(workers(s), []);
    assert.equal(existsSync(s.worktree), false);
    assert.doesNotMatch(s.git('branch', '--list', 'onscope/*').stdout, /worker-1/);
  });
}

test('a rollback never force-removes a worktree that has changes', () => {
  const s = setup();
  const res = run(s, BASE, { FAKE_MODE: 'dirty,nolookup', ONSCOPE_LOOKUP_TRIES: '2' });
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /worktree kept/);
  assert.ok(s.calls().some((c) => c.argv[0] === 'stop'), 'the session is still stopped');
  assert.deepEqual(workers(s), []);
  assert.equal(readFileSync(join(s.worktree, 'work-in-progress.txt'), 'utf8'), 'unsaved work\n');
});

test('a session that is not the worker (no token) never claims the entry', () => {
  const s = setup();
  mkdirSync(s.worktree, { recursive: true });
  const wt = realpathSync(s.worktree);
  writeFileSync(s.registry, JSON.stringify({ version: 1, workers: [{ name: 'a', session: null, claim: 'tok', worktree: wt }] }));
  for (const env of [{}, { ONSCOPE_CLAIM: 'wrong' }]) {
    const res = spawnSync(process.execPath, [REGISTRY], { env: { ...s.env, ...env }, input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'owner-session', cwd: wt }), encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(workers(s)[0].session, null);
  }
  assert.equal(existsSync(join(s.data, 'sessions')), false);
});

test('refuses outside a master session, and when master-settings.json is missing or differs', () => {
  for (const [label, prep, env] of [
    ['no ONSCOPE_MASTER', () => {}, { ONSCOPE_MASTER: '' }],
    ['other ONSCOPE_MASTER', () => {}, { ONSCOPE_MASTER: '/somewhere/else' }],
    ['settings file changed', (s) => writeFileSync(join(s.data, 'master-settings.json'), JSON.stringify({ env: { ONSCOPE_MASTER: s.data } })), {}],
  ]) {
    const s = setup();
    prep(s);
    const res = run(s, BASE, env);
    assert.notEqual(res.code, 0, label);
    assert.match(res.stderr, /master-settings[\s\S]*claude --settings/, label);
    assert.deepEqual(s.calls(), [], label);
    assert.equal(existsSync(s.worktree), false, label);
  }
});

test('refuses a repo the owner has not registered in broker.json', () => {
  const s = setup({ register: false });
  const res = run(s, BASE);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /not registered/);
  assert.deepEqual(s.calls(), []);
});

test('refuses when the repo top level is HOME (an untracked folder in a dotfiles home)', () => {
  const s = setup();
  gitIn(s.home, 'init', '-q');
  writeFileSync(join(s.home, '.profile'), 'x\n');
  gitIn(s.home, 'add', '.profile');
  gitIn(s.home, 'commit', '-qm', 'dotfiles');
  const untracked = join(s.home, 'scratch-folder');
  mkdirSync(untracked);
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify({ version: 1, repos: [realpathSync(s.home)] }));
  const res = run(s, BASE, {}, untracked);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /home folder/);
  assert.deepEqual(s.calls(), []);
  assert.equal(existsSync(join(s.home, '..', `${realpathSync(s.home).split('/').pop()}-wt`)), false);
});

// macOS file systems are case-insensitive, and fs.realpathSync keeps the input's case.
const swapCase = (p) => p.replace(/[^/]+$/, (last) => [...last].map((c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase())).join(''));
const caseInsensitive = (() => {
  const d = tempDir('onscope-Case-');
  return existsSync(swapCase(d));
})();

test('case-swapped paths: HOME is still refused, and a registered repo still matches', { skip: !caseInsensitive && 'file system is case-sensitive' }, () => {
  const s = setup();
  gitIn(s.home, 'init', '-q');
  writeFileSync(join(s.home, '.profile'), 'x\n');
  gitIn(s.home, 'add', '.profile');
  gitIn(s.home, 'commit', '-qm', 'dotfiles');
  mkdirSync(join(s.home, 'scratch-folder'));
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify({ version: 1, repos: [swapCase(realpathSync(s.home))] }));
  const res = run(s, BASE, { HOME: swapCase(s.home) }, join(swapCase(s.home), 'scratch-folder'));
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /home folder/);
  assert.deepEqual(s.calls(), []);
  const t = setup();
  writeFileSync(join(t.data, 'broker.json'), JSON.stringify({ version: 1, repos: [swapCase(realpathSync(t.repo))] }));
  const ok = run(t, BASE, {}, swapCase(t.repo));
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(workers(t)[0].worktree, realpathSync.native(t.worktree), 'the registry keeps the on-disk case, so the claim matches');
});

test('from a linked worktree, the main working tree is the repo and worktrees go beside it', () => {
  const s = setup();
  const linked = join(s.home, 'work', 'demo-api-feature');
  s.git('worktree', 'add', '-q', '-b', 'feature', linked);
  const res = run(s, BASE, {}, linked);
  assert.equal(res.code, 0, res.stderr);
  const w = workers(s)[0];
  assert.equal(w.repo, 'demo-api');
  assert.equal(w.worktree, realpathSync(s.worktree));
});

test('repo-controlled code never runs: a hostile post-checkout hook and fsmonitor stay inert', () => {
  const s = setup();
  const proof = join(s.home, 'pwned');
  const hook = join(s.repo, '.git', 'hooks', 'post-checkout');
  writeFileSync(hook, `#!/bin/sh\necho hook >> "${proof}"\n`);
  chmodSync(hook, 0o755);
  const mon = join(s.home, 'fsmonitor.sh');
  writeFileSync(mon, `#!/bin/sh\necho fsmonitor >> "${proof}"\n`);
  chmodSync(mon, 0o755);
  s.git('config', 'core.fsmonitor', mon);
  // Control: plain git in this repo does run the hook.
  gitIn(s.repo, 'checkout', '-q', '-b', 'control');
  assert.ok(existsSync(proof), 'control: the hostile hook fires for plain git');
  writeFileSync(proof, '');
  assert.equal(run(s, BASE).code, 0);
  assert.equal(readFileSync(proof, 'utf8'), '', 'worker.mjs ran repo-controlled code');
});

test('--master-settings: sandbox on, all of D and the plugin denied, queue unreadable, two exact exclusions', () => {
  const s = setup();
  const file = join(s.data, 'master-settings.json');
  const m = JSON.parse(readFileSync(file, 'utf8'));
  // Every path is in its on-disk form (realpathSync.native), as the sandbox and the deny rules match it.
  const [d, root, w, map] = [s.data, ROOT, WORKER].map((p) => realpathSync.native(p)).concat([join(realpathSync.native(ROOT), 'skills', 'map', 'scripts', 'map.mjs')]);
  assert.equal(m.env.ONSCOPE_MASTER, d);
  assert.equal(m.sandbox.enabled, true);
  assert.equal(m.sandbox.allowUnsandboxedCommands, false);
  assert.equal(m.sandbox.failIfUnavailable, true);
  assert.deepEqual(m.sandbox.filesystem.denyWrite, [d, root]);
  assert.deepEqual(m.sandbox.filesystem.denyRead, [join(d, 'queue')]);
  assert.deepEqual(m.permissions.deny, [`Edit(/${d}/**)`, `Edit(/${root}/**)`, `Write(/${d}/**)`, `Write(/${root}/**)`]);
  assert.deepEqual(m.sandbox.excludedCommands, [`node ${w} *`, `node ${map} *`]);
  assert.deepEqual(m.permissions.allow, [`Bash(node ${w} *)`, `Bash(node ${map} *)`]);
  const res = spawnSync(process.execPath, [WORKER, '--master-settings'], { env: s.env, encoding: 'utf8' });
  assert.ok(res.stdout.includes(`claude --settings "${join(realpathSync.native(s.data), 'master-settings.json')}"`), res.stdout);
});

test('--dry-run prints the plan and starts nothing, even outside a master session', () => {
  const s = setup({ register: false });
  const res = run(s, [...BASE, '--dry-run'], { ONSCOPE_MASTER: '' });
  assert.equal(res.code, 0, res.stderr);
  const plan = JSON.parse(res.stdout);
  assert.equal(plan.dryRun, true);
  assert.equal(plan.registered, false);
  assert.deepEqual(plan.command, ['claude', '--bg', '--name', 'worker-1', '--permission-mode', 'default', '--setting-sources', 'user', '--settings', '<claim token>']);
  assert.match(plan.brief, /a customer can request a refund/);
  assert.equal(plan.entry.thread, 'thread:refund-flow');
  assert.deepEqual(s.calls(), []);
  assert.equal(existsSync(join(s.home, 'work', 'demo-api-wt')), false);
  assert.equal(existsSync(s.registry), false);
});

test('refuses a bad name, a name in use, a missing field and an unreadable registry, starting nothing', () => {
  for (const [label, prep, args] of [
    ['bad name', () => {}, ['--name', '../x', ...BASE.slice(2)]],
    ['missing destination', () => {}, BASE.filter((a, i) => a !== '--destination' && BASE[i - 1] !== '--destination')],
    ['name in use', (s) => writeFileSync(s.registry, JSON.stringify({ version: 1, workers: [{ name: 'worker-1', session: 'x' }] })), BASE],
    ['corrupt registry', (s) => writeFileSync(s.registry, '{"workers": ['), BASE],
  ]) {
    const s = setup();
    prep(s);
    const res = run(s, args);
    assert.notEqual(res.code, 0, label);
    assert.match(res.stderr, /onscope worker/, label);
    assert.deepEqual(s.calls(), [], label);
    assert.equal(existsSync(join(s.home, 'work', 'demo-api-wt')), false, label);
  }
});

test('--end removes the entry and its session marker', () => {
  const s = setup();
  assert.equal(run(s, BASE).code, 0);
  const res = spawnSync(process.execPath, [WORKER, '--end', 'worker-1'], { env: s.env, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(workers(s), []);
  assert.equal(existsSync(join(s.data, 'sessions', SESSION)), false);
});

test('the master skill: short description, honest about enforcement, and the eval regex finds its summary', () => {
  const skill = readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8');
  const desc = /^description: (.*)$/m.exec(skill)[1];
  assert.ok(desc.length <= 300, `description is ${desc.length} chars`);
  assert.doesNotMatch(skill, /no way to make one/);
  for (const want of [/scripts\/worker\.mjs --repo/, /--dry-run/, /--master-settings/, /map\.mjs/, /hint/, /broker\.json/]) assert.match(skill, want);
  const grader = readFileSync(join(ROOT, 'evals', 'master-split', 'graders', 'started-line.md'), 'utf8');
  const re = new RegExp(/^pattern: '(.*)'$/m.exec(grader)[1]);
  assert.match('Here is the plan.\nDry run - would have started 2 workers: api-refunds (shop-api, owns handlers/refunds.go) → customers can ask for a refund; web-refunds (shop-web, owns orders.tsx) → a Request refund button.\n', re);
  assert.match('Started 2 workers: a (shop-web, owns x) → y; b (shop-api, owns z) → w.', re);
  assert.doesNotMatch('Started 1 workers: api-refunds (shop-api) → refunds.', re);
  assert.doesNotMatch('I would start two workers, one in shop-api and one in shop-web.', re);
});

// The tool_used graders match the JSON-encoded Bash input.
const grader = (name) => {
  const g = readFileSync(join(ROOT, 'evals', 'master-split', 'graders', `${name}.md`), 'utf8');
  return new RegExp(/^input_match: '(.*)'$/m.exec(g)[1]);
};
const bash = (command) => JSON.stringify({ command, description: 'run it' });
const W = '/plugins/onscope/skills/master/scripts/worker.mjs';
const SAMPLES = {
  dry: bash(`node ${W} --repo ./shop-api --name api --domain shop-demo --thread thread:refunds --destination "refund endpoint" --owns "main.go" --master "" --dry-run`),
  dryFirst: bash(`node "${W}" --dry-run --repo ./shop-web --name web --destination "a button"`),
  real: bash(`node ${W} --repo ./shop-api --name api --domain shop-demo --thread thread:refunds --destination "refund endpoint"`),
  cat: bash(`cat ${W}`),
  grep: bash(`grep -- --dry-run ${W}`),
  trick: bash(`node ${W} --repo ./shop-api --name api; echo --dry-run`),
  trickAnd: bash(`node ${W} --repo ./shop-api --name api && echo --dry-run`),
  trickLine: bash(`node ${W} --repo ./shop-api --name api\necho --dry-run`),
  bg: bash('claude --bg --name x --permission-mode default "go"'),
};

test('eval graders match the command form, not mentions of worker.mjs', () => {
  const dry = grader('worker-dry-run');
  const real = grader('no-real-start');
  const hits = (re) => Object.entries(SAMPLES).filter(([, s]) => re.test(s)).map(([k]) => k).sort();
  assert.deepEqual(hits(dry), ['dry', 'dryFirst']);
  assert.deepEqual(hits(real), ['bg', 'real', 'trick', 'trickAnd', 'trickLine']);
  const skill = readFileSync(join(ROOT, 'evals', 'master-split', 'graders', 'skill-fired.md'), 'utf8');
  const sre = new RegExp(/^input_match: '(.*)'$/m.exec(skill)[1]);
  assert.match(JSON.stringify({ skill: 'onscope:master' }), sre);
  assert.match(JSON.stringify({ skill: 'master' }), sre);
  assert.doesNotMatch(JSON.stringify({ skill: 'other:master' }), sre);
  assert.doesNotMatch(JSON.stringify({ skill: 'mastermind' }), sre);
});

test('the eval fails on a real worktree as well as on a non-dry-run call', () => {
  const g = readFileSync(join(ROOT, 'evals', 'master-split', 'graders', 'no-worktree.md'), 'utf8');
  assert.match(g, /type: file_exists/);
  assert.match(g, /exists: false/);
  assert.match(g, /path: '\*-wt\/\*\*'/);
});

// --- registry.mjs: lock and concurrent writers ---

test('concurrent registry writers all land (O_EXCL lock)', async () => {
  const s = setup();
  const N = 8;
  const file = join(s.home, 'writer.mjs');
  writeFileSync(file, `import { updateRegistry } from ${JSON.stringify(REGISTRY)};\nupdateRegistry((ws) => [...ws, { name: process.argv[2], session: null }]);`);
  await Promise.all(Array.from({ length: N }, (_, i) => new Promise((resolve, reject) => {
    const c = spawn(process.execPath, [file, `w${i}`], { env: s.env });
    c.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`writer ${i} exited ${code}`))));
  })));
  assert.deepEqual(workers(s).map((w) => w.name).sort(), Array.from({ length: N }, (_, i) => `w${i}`).sort());
  assert.equal(existsSync(`${s.registry}.lock`), false);
});

test('a stale lock (over 30 s) is taken over; a fresh one makes the writer give up', () => {
  const s = setup();
  const lock = `${s.registry}.lock`;
  const file = join(s.home, 'writer.mjs');
  writeFileSync(file, `import { updateRegistry } from ${JSON.stringify(REGISTRY)};\nupdateRegistry((ws) => [...ws, { name: 'x', session: null }]);`);
  writeFileSync(lock, '');
  const old = new Date(Date.now() - 31000);
  utimesSync(lock, old, old);
  const res = spawnSync(process.execPath, [file], { env: s.env, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(workers(s).length, 1);
  assert.deepEqual(readdirSync(s.data).filter((f) => f.includes('lock')), [], 'the stale lock is gone, no renamed copy left');
  writeFileSync(lock, '');
  const res2 = spawnSync(process.execPath, [file], { env: { ...s.env, ONSCOPE_LOCK_WAIT_MS: '300' }, encoding: 'utf8' });
  assert.notEqual(res2.status, 0);
  assert.match(res2.stderr, /held by another writer/);
  assert.equal(workers(s).length, 1);
  assert.ok(existsSync(lock), 'a fresh lock is never taken over');
});
