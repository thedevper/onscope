import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { contextOf, ROOT, tempDir } from './helpers.mjs';

// #614: a long-lived process the master's Bash started (a daemon of another app) kept the master's environment, and a
// plain session it opened later in another repo had ONSCOPE_MASTER and got the master page. A session that carries the
// master's variables loses them when two signals agree: master-session.json names another id, and it runs outside the
// master folder. Either alone can fail for the real master, so it keeps its status on one. Its start drops them from
// its Bash through CLAUDE_ENV_FILE. Claude Code gives a session's hooks and Bash its own session id, messaging socket
// and token (read with a claude -p started under fake inherited ones, 2.1.331), so those three are dropped only when the
// hook still sees another session's id.
const MASTER = '6f1c2d3e-0000-4000-8000-0000000000aa';
const OTHER = '6f1c2d3e-0000-4000-8000-0000000000bb';
// The hook runs under a fake claude, so its read of the claude it runs in stops there: run from the master's own Bash,
// it would read the master's `--name onscope-master` and record this id. `name` is that fake claude's --name.
const RELAY = `const r = require('node:child_process').spawnSync(process.execPath, [process.argv.at(-1)], { stdio: 'inherit' }); process.exit(r.status ?? 1);`;
function run(script, { env, cwd, input, name = 'example-app' }) {
  const res = spawnSync(process.execPath, ['-e', RELAY, '--', '--name', name, join(ROOT, script)], { argv0: '/opt/fake/bin/claude', env: { PATH: process.env.PATH, ...env }, cwd, input, encoding: 'utf8' });
  return { code: res.status, stdout: res.stdout, stderr: res.stderr };
}

function setup({ record = MASTER, settingsCwd = true } = {}) {
  const home = tempDir();
  const cfg = join(home, 'config');
  const data = join(cfg, 'onscope');
  const m = join(home, 'm');
  const app = join(home, 'example-app');
  for (const d of [data, m, app]) mkdirSync(d, { recursive: true });
  writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, repos: ['/work/shop-api'] }));
  if (settingsCwd) writeFileSync(join(data, 'master-settings.json'), JSON.stringify({ env: { ONSCOPE_MASTER: data, ONSCOPE_CWD: realpathSync(m) } }));
  if (record) writeFileSync(join(data, 'master-session.json'), JSON.stringify({ sessionId: record, at: new Date().toISOString() }));
  const envFile = join(home, 'session-env.sh');
  const recorded = () => JSON.parse(readFileSync(join(data, 'master-session.json'), 'utf8')).sessionId;
  // `unset` leaves those variables out of the hook's environment; `stdin` replaces the hook's input.
  const start = ({ sid, cwd = m, env = {}, unset = [], name, source = 'startup', stdin }) => {
    writeFileSync(envFile, '');
    const all = { HOME: home, CLAUDE_CONFIG_DIR: cfg, CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_ENV_FILE: envFile, ONSCOPE_MASTER: data, ONSCOPE_CWD: realpathSync(m), CLAUDE_CODE_SESSION_ID: sid, ...env };
    for (const n of unset) delete all[n];
    const res = run('skills/master/scripts/master-start.mjs', { env: all, cwd, name, input: stdin ?? JSON.stringify({ hook_event_name: 'SessionStart', source, session_id: sid, cwd }) });
    assert.equal(res.code, 0, res.stderr);
    return { ctx: contextOf(res.stdout), envFile: readFileSync(envFile, 'utf8'), stderr: res.stderr };
  };
  return { home, data, m, app, start, recorded };
}

const unsetNames = (text) => text.split('\n').filter((l) => l.startsWith('unset ')).flatMap((l) => l.slice(6).trim().split(/\s+/));
const PAGE = /# You are the onscope master/;
const kept = (r, what) => {
  assert.match(r.ctx, PAGE, what);
  assert.equal(r.envFile, '', what);
};
const dropped = (r, what) => {
  assert.doesNotMatch(r.ctx, PAGE, what);
  assert.deepEqual(unsetNames(r.envFile).sort(), ['ONSCOPE_CWD', 'ONSCOPE_MASTER'], what);
};

test('the recorded master in the master folder gets the page, and its variables stay', () => {
  const s = setup();
  const r = s.start({ sid: MASTER });
  kept(r);
  assert.match(r.ctx, /- \/work\/shop-api/);
});

test('the real master on a new id (a fresh start, /clear, a compaction) records it first and keeps the page', () => {
  for (const source of ['startup', 'clear', 'compact']) {
    for (const cwd of [undefined, 'app']) {
      const s = setup({ record: OTHER }); // the last master's id
      const r = s.start({ sid: MASTER, name: 'onscope-master', source, cwd: cwd && s.app });
      assert.equal(s.recorded(), MASTER, source);
      kept(r, `${source} ${cwd ?? 'm'}`);
    }
  }
});

test('a master whose record failed (an old id left) keeps the page in its folder, a folder below it or a symlink to it', () => {
  // The fake claude is not named onscope-master, as when ps fails: the old id stays.
  const s = setup({ record: OTHER });
  const sub = join(s.m, '.claude', 'worktrees', 'fix-x');
  mkdirSync(sub, { recursive: true });
  const link = join(s.home, 'm-link');
  symlinkSync(s.m, link);
  for (const cwd of [s.m, sub, link]) kept(s.start({ sid: MASTER, cwd }), cwd);
  assert.equal(s.recorded(), OTHER);
  // The master folder given as a symlink, the hook in the real folder.
  kept(s.start({ sid: MASTER, env: { ONSCOPE_CWD: link } }), 'ONSCOPE_CWD a symlink');
});

test('the recorded id outside the master folder keeps the page: one signal is not enough', () => {
  for (const settingsCwd of [true, false]) {
    const s = setup({ settingsCwd });
    kept(s.start({ sid: MASTER, cwd: s.app }), `settingsCwd ${settingsCwd}`);
  }
});

test('a session the master environment leaked into, another id outside the master folder, drops ONSCOPE_MASTER', () => {
  const s = setup();
  dropped(s.start({ sid: OTHER, cwd: s.app }), 'another repo');
  // Siblings whose names only start like the master folder are outside it, and so is a symlink to another folder.
  for (const look of [`${s.m}-other`, `${s.m}2`]) {
    mkdirSync(look);
    dropped(s.start({ sid: OTHER, cwd: look }), look);
  }
  const away = join(s.home, 'app-link');
  symlinkSync(s.app, away);
  dropped(s.start({ sid: OTHER, cwd: away }), 'a symlink outside');
  // The folder is read from the master settings when the leaked environment has no ONSCOPE_CWD.
  dropped(s.start({ sid: OTHER, cwd: s.app, env: { ONSCOPE_CWD: '' } }), 'folder from the master settings');
});

test('known limit: a leaked session inside the master folder keeps the page, as before #614', () => {
  const s = setup();
  kept(s.start({ sid: OTHER }));
});

test('no known master folder, or no record, leaves the master variables alone', () => {
  const s = setup({ settingsCwd: false });
  kept(s.start({ sid: OTHER, cwd: s.app, env: { ONSCOPE_CWD: '' } }), 'no master folder');
  const n = setup({ record: null });
  kept(n.start({ sid: OTHER, cwd: n.app }), 'no record');
});

test('a background session (CLAUDE_JOB_DIR) is never the master, even with its id recorded in its folder', () => {
  const s = setup();
  const r = s.start({ sid: MASTER, env: { CLAUDE_JOB_DIR: join(s.home, 'jobs', '1') } });
  dropped(r);
  assert.doesNotMatch(r.stderr, /onscope master env/, 'decided, not failed');
});

test('a plain session with no master variable writes nothing to its env file', () => {
  const s = setup();
  const r = s.start({ sid: OTHER, cwd: s.app, unset: ['ONSCOPE_MASTER', 'ONSCOPE_CWD'] });
  assert.equal(r.envFile, '');
  assert.doesNotMatch(r.ctx, PAGE);
  assert.doesNotMatch(r.stderr, /onscope master env/, 'nothing to decide, no error');
});

test('a hook that fails while deciding leaves the session as it was: nothing in its env file', () => {
  const s = setup();
  const r = s.start({ sid: MASTER, stdin: 'null' });
  assert.equal(r.envFile, '');
  assert.match(r.stderr, /onscope master env/);
  assert.match(r.ctx, PAGE, 'ONSCOPE_MASTER kept');
});

test("a hook that still sees the master's session id drops its messaging socket and token too; a session's own stay", () => {
  const s = setup();
  const inherited = { CLAUDE_CODE_SESSION_ID: MASTER, CLAUDE_CODE_MESSAGING_SOCKET: '/tmp/cc-socks/1.sock', CLAUDE_CODE_MESSAGING_TOKEN: 'x'.repeat(16) };
  const r = s.start({ sid: OTHER, cwd: s.app, env: inherited });
  assert.doesNotMatch(r.ctx, PAGE);
  assert.deepEqual(unsetNames(r.envFile).sort(), ['CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_SESSION_ID', 'ONSCOPE_CWD', 'ONSCOPE_MASTER']);
  assert.ok(!r.envFile.includes('x'.repeat(16)), 'the token value is never written');
  dropped(s.start({ sid: OTHER, cwd: s.app, env: { ...inherited, CLAUDE_CODE_SESSION_ID: OTHER } }), 'its own id');
  // A session's own stale id (not the master's recorded one, as after a /clear) keeps its socket and token.
  const stale = '6f1c2d3e-0000-4000-8000-0000000000cc';
  dropped(s.start({ sid: OTHER, cwd: s.app, env: { ...inherited, CLAUDE_CODE_SESSION_ID: stale } }), 'a stale own id');
  dropped(s.start({ sid: OTHER, env: { ...inherited, CLAUDE_CODE_SESSION_ID: stale, CLAUDE_JOB_DIR: join(s.home, 'jobs', '2') } }), 'a background one');
});

test('with no cwd in the hook input, the folder the hook runs in decides', () => {
  const s = setup({ record: OTHER });
  const input = JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: MASTER });
  kept(s.start({ sid: MASTER, stdin: input }), 'in the master folder');
  dropped(s.start({ sid: MASTER, cwd: s.app, stdin: input }), 'in another repo');
});

test('a leaked session with no CLAUDE_ENV_FILE still gets no page, and the hook does not fail', () => {
  const s = setup();
  const res = run('skills/master/scripts/master-start.mjs', {
    env: { HOME: s.home, CLAUDE_CONFIG_DIR: join(s.home, 'config'), CLAUDE_PLUGIN_ROOT: ROOT, ONSCOPE_MASTER: s.data },
    input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: OTHER, cwd: s.app }),
  });
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.stdout, '');
  assert.ok(!existsSync(join(s.home, 'session-env.sh')));
});
