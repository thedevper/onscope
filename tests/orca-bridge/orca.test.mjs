import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { boxState as onscopeBoxState } from '../../skills/master/scripts/lib/input-box.mjs';
import { boxState, cleanLine, keptFlags, resumeTarget, startLineIn, waitOld } from '../../plugins/orca-bridge/scripts/orca.mjs';
import { ROOT, run, tempDir } from '../helpers.mjs';

const SCRIPT = 'plugins/orca-bridge/scripts/orca.mjs';
const KEEP_PANE = '; ONSCOPE_ORCA_PANE=${ORCA_PANE_KEY-}; export ONSCOPE_ORCA_PANE; unset CLAUDE_CODE_PLUGIN_DIRS ';

// What an Orca terminal had when read with Orca 1.4.273 (names real, values made up).
const ORCA_TAB = {
  ORCA_AGENT_HOOK_PORT: '50123', ORCA_AGENT_HOOK_TOKEN: 'made-up', ORCA_PANE_KEY: 'tab:pane', ORCA_AGENT_PANE: '1',
  ORCA_AGENT_HOOK_ENDPOINT: '/x/endpoint.env', ORCA_CLI_BIN_DIR: '/x/orca-cli', ORCA_WORKTREE_ID: 'w', ORCA_CLAUDE_CONFIG_DIR: '/h/.claude',
  CLAUDE_CODE_PLUGIN_DIRS: '/x/orca-agent-view', CLAUDE_CODE_SESSION_ID: 'asking-session',
};

test('the clean line, run in an Orca tab, takes out every Orca name, Orca\'s plugin and Orca\'s and cmux\'s PATH folders, and keeps the rest', () => {
  const tab = {
    ...ORCA_TAB, HOME: '/h', ANTHROPIC_BASE_URL: 'https://proxy.example', LANG: "it's $HOME", NOTE: 'a\nORCA_LOOKALIKE=1', ORCA_LOOKALIKE: 'kept? no',
    CMUX_SURFACE_ID: 'made-up-surface', CMUX_SOCKET_PATH: '/x/cmux.sock', CLAUDE_CONFIG_DIR: '/tab/cfg',
    PATH: '/x/orca-cli:/Applications/Orca.app/Contents/Resources/bin:/h/.cmuxterm/cmux-cli-shims/W1:/opt/*:/usr/bin:/bin',
  };
  const envIn = (cfg) => {
    const r = spawnSync('/bin/sh', ['-c', cleanLine('/usr/bin/env -0', cfg)], { env: tab, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return Object.fromEntries(r.stdout.split('\0').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  };
  const got = envIn();
  assert.deepEqual(Object.keys(got).filter((n) => n.startsWith('ORCA_') || n.startsWith('CMUX_') || n === 'CLAUDE_CODE_PLUGIN_DIRS'), []);
  assert.equal(got.CLAUDE_CONFIG_DIR, '/tab/cfg', 'with no config folder of its own to pass, the tab keeps its own');
  assert.equal(envIn("/a b/it's $HOME").CLAUDE_CONFIG_DIR, "/a b/it's $HOME", 'the asking session\'s config folder wins, as text');
  assert.equal(got.PATH, '/opt/*:/usr/bin:/bin');
  assert.equal(got.ANTHROPIC_BASE_URL, 'https://proxy.example', 'the owner\'s exports stay');
  assert.equal(got.CLAUDE_CODE_SESSION_ID, 'asking-session', 'only Orca\'s additions go');
  assert.equal(got.LANG, "it's $HOME", 'a value is passed as text');
  assert.equal(got.NOTE, 'a\nORCA_LOOKALIKE=1');
  // ORCA_CLI_BIN_DIR and a PATH folder match with their trailing slashes taken off, on either side; / stays.
  for (const [dir, path] of [['/o/cli/', '/o/cli:/usr/bin:/'], ['/o/cli', '/o/cli//:/usr/bin:/'], ['/o/cli//', '/o/cli/:/usr/bin:/']]) {
    const r = spawnSync('/bin/sh', ['-c', cleanLine('/usr/bin/printenv PATH')], { env: { ...tab, ORCA_CLI_BIN_DIR: dir, PATH: path }, encoding: 'utf8' });
    assert.equal(r.stdout.trim(), '/usr/bin:/', `${dir} in ${path}`);
  }
  const r = spawnSync('/bin/sh', ['-c', cleanLine('/usr/bin/printenv PATH')], { env: { ...tab, ORCA_CLI_BIN_DIR: '/', PATH: '/o/cli:/' }, encoding: 'utf8' });
  assert.equal(r.stdout.trim(), '/o/cli', 'an ORCA_CLI_BIN_DIR of / takes out / only');
});

// A home with master settings for the folder `desk`, a fake copy of onscope's worker.mjs that prints a start line
// as --master-settings does (and logs its folder), and a fake orca that logs each call's arguments
// and answers from `answers` (a command's first two words → its JSON result; none: ok false), or answers(desk).
function setup(answers) {
  const home = realpathSync(tempDir());
  const bin = join(home, 'bin');
  const cfg = join(home, 'cfg');
  const desk = join(home, 'desk');
  for (const d of [bin, join(cfg, 'onscope'), desk]) mkdirSync(d, { recursive: true });
  mkdirSync(join(cfg, 'onscope', 'bin'));
  const settings = join(cfg, 'onscope', 'master-settings.json');
  writeFileSync(join(cfg, 'onscope', 'bin', 'worker.mjs'), `process.getBuiltinModule('node:fs').writeFileSync(${JSON.stringify(join(home, 'shim-cwd'))}, process.cwd());\nconsole.log('wrote ${settings}\\nstart the master in ' + process.cwd() + " with: claude --strict-mcp-config --mcp-config '{}' --setting-sources user --settings '${settings}' --name onscope-master\\nin the master, run worker.mjs");\n`);
  writeFileSync(settings, JSON.stringify({ env: { ONSCOPE_MASTER: join(cfg, 'onscope'), ONSCOPE_CWD: desk } }));
  const log = join(home, 'orca.log');
  writeFileSync(join(home, 'answers.json'), JSON.stringify(typeof answers === 'function' ? answers(desk) : answers));
  const orca = join(bin, 'orca');
  writeFileSync(orca, `#!${process.execPath}\nconst fs = require('node:fs');\nconst a = process.argv.slice(2);\nfs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ a, env: Object.keys(process.env), path: process.env.PATH }) + '\\n');\nconst all = JSON.parse(fs.readFileSync(${JSON.stringify(join(home, 'answers.json'))}, 'utf8'));\nconst h = a[a.indexOf('--terminal') + 1];\nconst r = h in all && a[1] === 'read' ? all[h] : all[a.filter((w) => !w.startsWith('-')).slice(0, 2).join(' ')];\nprocess.stdout.write(JSON.stringify(r ? { ok: true, result: r } : { ok: false, error: { message: 'made-up failure' } }));\n`);
  chmodSync(orca, 0o755);
  const env = { HOME: home, CLAUDE_CONFIG_DIR: cfg, PATH: `${bin}:${process.env.PATH}`, ONSCOPE_ORCA: orca, ...ORCA_TAB };
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  return { home, cfg, desk, env, calls, open: (extra = {}, args = ['open']) => run(SCRIPT, { args, env: { ...env, ...extra }, cwd: desk }) };
}
const READY = { status: { runtime: { state: 'ready', reachable: true } } };
const TERMINAL = { 'terminal create': { terminal: { handle: 'term_1' } } };

test('open adds the master folder to Orca as a folder project when it has none, then opens the tab with the clean line', () => {
  const s = setup({ ...READY, 'repo list': { repos: [{ path: '/elsewhere' }] }, 'repo add': { repo: { displayName: 'desk' } }, ...TERMINAL });
  const r = s.open();
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /opened the master in Orca: tab "onscope master" in project desk \(added it to Orca as a folder project\), terminal term_1/);
  const calls = s.calls();
  assert.deepEqual(calls.map((c) => c.a.slice(0, 2).join(' ')), ['status --json', 'repo list', 'repo add', 'terminal create']);
  assert.deepEqual(calls[2].a, ['repo', 'add', '--path', s.desk, '--kind', 'folder', '--json']);
  for (const c of calls) assert.deepEqual(c.env.filter((n) => !['__CF_USER_TEXT_ENCODING', 'PWD', 'SHLVL', '_'].includes(n)).sort(), ['HOME', 'PATH', 'USER'], 'the Orca CLI itself runs with a clean env');
  assert.ok(calls.every((c) => c.path === '/usr/bin:/bin'));
  const t = calls[3].a;
  assert.equal(t[t.indexOf('--worktree') + 1], `path:${s.desk}`);
  assert.equal(t[t.indexOf('--title') + 1], 'onscope master');
  assert.ok(t.includes('--focus'));
  const line = t[t.indexOf('--command') + 1];
  // The config folder is sh's $1, quoted once at the top level (a quote nested in the script breaks fish, #636).
  assert.ok(line.includes('; CLAUDE_CONFIG_DIR=$1; export CLAUDE_CONFIG_DIR; exec claude '), line);
  assert.match(line, /^\/bin\/sh -c 'set -f; .*; exec claude --strict-mcp-config .*--settings '\\''[^']+master-settings\.json'\\'' --name onscope-master' sh '[^']+'$/);
  assert.ok(line.endsWith(` sh '${s.cfg}'`), line);
  assert.equal(readFileSync(join(s.home, 'shim-cwd'), 'utf8'), s.desk, 'the start line is onscope\'s own, for the master folder');
  // The tab's line, run as its shell runs it: the master's claude gets the tab's pane key (#1345).
  writeFileSync(join(s.home, 'bin', 'claude'), '#!/bin/sh\nprintf %s "$ONSCOPE_ORCA_PANE"\n', { mode: 0o755 });
  const tab = spawnSync('/bin/sh', ['-c', line], { env: { PATH: `${join(s.home, 'bin')}:/usr/bin:/bin`, ORCA_PANE_KEY: 'tab:own' }, encoding: 'utf8' });
  assert.equal(tab.stdout, 'tab:own', tab.stderr);
});

test('open uses the Orca project the master folder already has', () => {
  const s = setup((desk) => ({ ...READY, 'repo list': { repos: [{ path: `${desk}/`, displayName: 'Master', hiddenAt: 1 }] }, ...TERMINAL }));
  const r = s.open();
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /in project Master \(the project is hidden in Orca's sidebar: show it there\), terminal term_1/);
  assert.ok(!s.calls().some((c) => c.a[1] === 'add'));
});

test('open finds the master settings through a config folder reached by a symlink', () => {
  const s = setup({ ...READY, 'repo list': { repos: [{ path: '/elsewhere' }] }, 'repo add': { repo: { displayName: 'desk' } }, ...TERMINAL });
  const link = join(s.home, 'link');
  symlinkSync(s.cfg, link);
  const r = s.open({ CLAUDE_CONFIG_DIR: link });
  assert.equal(r.code, 0, r.stderr);
});

test('open refuses, opening nothing, when Orca is not ready, a master runs, this is the master, or there are no master settings', () => {
  const notReady = setup({ status: { runtime: { state: 'starting', reachable: false } } });
  let r = notReady.open();
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Orca is not ready \(runtime starting\)/);
  assert.deepEqual(notReady.calls().map((c) => c.a[0]), ['status']);
  for (const runtime of [{ state: 'ready', reachable: false }, { state: 'starting', reachable: true }]) assert.match(setup({ status: { runtime } }).open().stderr, /Orca is not ready/);

  const s = setup({});
  for (const c of ['cfg', './cfg', '/']) assert.match(s.open({ CLAUDE_CONFIG_DIR: c }).stderr, /CLAUDE_CONFIG_DIR must be an absolute path, not the filesystem root/, c);
  r = s.open({ ONSCOPE_MASTER: join(s.cfg, 'onscope') });
  assert.match(r.stderr, /this is the master/);
  mkdirSync(join(s.cfg, 'sessions'));
  writeFileSync(join(s.cfg, 'sessions', 'm.json'), JSON.stringify({ sessionId: 'live-master', kind: 'interactive', pid: process.pid }));
  writeFileSync(join(s.cfg, 'onscope', 'master-session.json'), JSON.stringify({ sessionId: 'live-master' }));
  r = s.open();
  assert.match(r.stderr, /the master already runs \(session live-master\)/);
  // A pid another user owns (launchd's 1: kill(1, 0) is EPERM) still runs; pid 0 is no process (kill(0) would signal
  // our own group), so that master is not running and open goes on to ask Orca.
  writeFileSync(join(s.cfg, 'sessions', 'm.json'), JSON.stringify({ sessionId: 'live-master', kind: 'bg', pid: 1 }));
  assert.match(s.open().stderr, /the master already runs/);
  // Claude Code writes procStart as ps prints it in UTC (here with one space, ps pads a day < 10): the same start runs.
  const procStart = spawnSync('/bin/ps', ['-o', 'lstart=', '-p', String(process.pid)], { env: { TZ: 'UTC0', LC_ALL: 'C' }, encoding: 'utf8' }).stdout.trim().split(/\s+/).join(' ');
  writeFileSync(join(s.cfg, 'sessions', 'm.json'), JSON.stringify({ sessionId: 'live-master', kind: 'interactive', pid: process.pid, procStart }));
  assert.match(s.open({ TZ: 'Asia/Bangkok' }).stderr, /the master already runs/, procStart);
  // Not running: pid 0; a file of no session kind; our own pid with another start time (the pid given out again).
  for (const m of [{ kind: 'interactive', pid: 0 }, { kind: 'print', pid: process.pid }, { kind: 'interactive', pid: process.pid, procStart: 'Mon Jan  1 00:00:00 2001' }]) {
    writeFileSync(join(s.cfg, 'sessions', 'm.json'), JSON.stringify({ sessionId: 'live-master', ...m }));
    assert.match(s.open().stderr, /orca status failed: made-up failure/, JSON.stringify(m));
  }
  for (const env of [{}, { ONSCOPE_MASTER: '/another/data', ONSCOPE_CWD: s.desk }, { ONSCOPE_MASTER: join(s.cfg, 'onscope'), ONSCOPE_CWD: join(s.home, 'gone') }]) {
    writeFileSync(join(s.cfg, 'onscope', 'master-settings.json'), JSON.stringify({ env }));
    assert.match(s.open().stderr, /run onscope's worker\.mjs --master-settings in the master folder first/, JSON.stringify(env));
  }
  assert.deepEqual(s.calls().map((c) => c.a[0]), ['status', 'status', 'status'], 'only the cases with no master running reached Orca');
});

test('a failing Orca call is said with Orca\'s message, and --dry-run calls nothing', () => {
  const s = setup({ ...READY, 'repo list': { repos: [] } });
  let r = s.open();
  assert.equal(r.code, 1);
  assert.match(r.stderr, /orca repo add failed: made-up failure/);
  const d = setup({});
  r = d.open({}, ['open', '--dry-run']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^would open the master in Orca, in .*desk, with: \/bin\/sh -c /);
  assert.deepEqual(d.calls(), []);
  assert.equal(d.open({}, ['open', '--now']).code, 1);
});

test('open refuses when onscope gives no start line', () => {
  const s = setup({});
  writeFileSync(join(s.cfg, 'onscope', 'bin', 'worker.mjs'), "console.error('made-up refusal'); process.exit(1);\n");
  assert.match(s.open().stderr, /worker\.mjs --master-settings gave no start line \(exit 1\): made-up refusal/);
  writeFileSync(join(s.cfg, 'onscope', 'bin', 'worker.mjs'), "console.log('wrote x');\n");
  assert.match(s.open().stderr, /gave no start line \(exit 0\)/);
  // A start line from a run that failed is not used.
  writeFileSync(join(s.cfg, 'onscope', 'bin', 'worker.mjs'), "console.log(\"start the master in /d with: claude --settings 's' --name onscope-master\"); process.exit(3);\n");
  assert.match(s.open().stderr, /gave no start line \(exit 3\)/);
  unlinkSync(join(s.cfg, 'onscope', 'bin', 'worker.mjs'));
  assert.match(s.open().stderr, /bin\/worker\.mjs is missing/);
  assert.deepEqual(s.calls(), []);
});

test("onscope's own worker.mjs --master-settings prints a start line this plugin reads", () => {
  const home = realpathSync(tempDir());
  const desk = join(home, 'desk');
  mkdirSync(desk);
  const env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'cfg') };
  delete env.ONSCOPE_MASTER;
  const r = spawnSync(process.execPath, [join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs'), '--master-settings'], { cwd: desk, env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const start = startLineIn(r.stdout);
  assert.ok(start?.startsWith('claude '), r.stdout);
  assert.ok(start.includes(join(home, 'cfg', 'onscope', 'master-settings.json')), start);
});

// onscope #644: the master restarts itself in Orca on the same conversation.
const SID = '0a1b2c3d-0000-4000-8000-00000000abcd';
const lstart = (pid) => spawnSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { env: { TZ: 'UTC0', LC_ALL: 'C' }, encoding: 'utf8' }).stdout.trim().split(/\s+/).join(' ');
// This test process stands in for the master's claude: orca.mjs, run by it, finds it as its nearest ancestor with a
// running session record. The fake orca never runs the tab's line, so nothing signals it.
function asMaster(s, record = {}) {
  mkdirSync(join(s.cfg, 'sessions'), { recursive: true });
  writeFileSync(join(s.cfg, 'sessions', `${process.pid}.json`), JSON.stringify({ sessionId: SID, kind: 'interactive', pid: process.pid, procStart: lstart(process.pid), ...record }));
  return { ONSCOPE_MASTER: join(s.cfg, 'onscope'), TERM_PROGRAM: 'Orca', CLAUDE_CODE_SESSION_ID: 'stale-after-a-clear' };
}

// The master's tab as Orca 1.4.316 lists and reads it (#1239), an older master tab left at its shell, and another
// folder's claude. Orca cuts a draft out of the screen and gives it as `draft`.
const BOX = (row) => ['─'.repeat(24) + ' onscope-master ─', row, '─'.repeat(40), '  auto mode on'];
const tabs = (desk, screen, more = []) => ({
  'terminal list': { terminals: [{ handle: 't-old', connected: true, worktreePath: desk }, { handle: 't-gone', connected: false, agentIdentity: 'claude', worktreePath: desk }, { handle: 't-other', connected: true, agentIdentity: 'claude', worktreePath: '/elsewhere' }, { handle: 't-1', connected: true, agentIdentity: 'claude', worktreePath: desk }, ...more] },
  'terminal read': { terminal: { source: 'screen', tail: BOX('❯'), ...screen } },
});

test('onscope and orca-bridge read the input box by the same function (#1239)', () => {
  assert.equal(boxState.toString(), onscopeBoxState.toString());
});

test('restart opens nothing while the input box holds a draft, and with one it cannot read only when the owner asked (#1239)', () => {
  const at = (screen, args = [], change = (x) => x) => {
    const s = setup((desk) => change({ ...READY, 'repo list': { repos: [{ path: desk }] }, ...TERMINAL, ...tabs(desk, screen) }));
    const r = s.open(asMaster(s), ['restart', ...args]);
    const calls = s.calls().map((c) => c.a);
    return { ...r, opened: calls.some((a) => a[1] === 'create'), read: calls.filter((a) => a[1] === 'read').map((a) => a[a.indexOf('--terminal') + 1]), shim: existsSync(join(s.home, 'shim-cwd')) };
  };
  for (const args of [[], ['--owner-asked']]) {
    for (const screen of [{ draft: 'mock draft' }, { tail: BOX('! ls mock') }]) {
      const r = at(screen, args);
      assert.equal(r.code, 1);
      assert.match(r.stderr, /the input box holds an unsent draft.*nothing was opened/);
      assert.ok(!r.stderr.includes('mock'), 'the draft is never printed');
      assert.ok(!r.opened && !r.shim, 'nothing opened, no settings written');
      assert.deepEqual(r.read, ['t-1'], 'only the tab of this folder that runs a claude is read');
    }
  }
  const unread = [[{ source: 'screen-unavailable' }], [{ tail: ['a dialog'] }], [{}, (x) => ({ ...x, 'terminal list': { terminals: [] } })], [{}, (x) => ({ ...x, 'terminal read': undefined })]];
  for (const [screen, change] of unread) {
    const r = at(screen, [], change);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /the input box could not be read.*--owner-asked/);
    assert.ok(!r.opened);
    assert.ok(at(screen, ['--owner-asked'], change).opened, 'the owner asked');
  }
  // Of two live tabs, one that cannot be read never hides a draft in the other, nor passes for empty beside an empty one.
  const two = (first, second) => {
    const s = setup((desk) => ({ ...READY, 'repo list': { repos: [{ path: desk }] }, ...TERMINAL, ...tabs(desk, {}, [{ handle: 't-2', connected: true, agentIdentity: 'claude', worktreePath: desk }]), 't-1': first, 't-2': second }));
    return (args) => s.open(asMaster(s), ['restart', ...args]);
  };
  const EMPTY = { terminal: { source: 'screen', tail: BOX('❯') } };
  assert.match(two(null, { terminal: { source: 'screen', tail: BOX('❯'), draft: 'mock' } })(['--owner-asked']).stderr, /holds an unsent draft/);
  assert.match(two(EMPTY, null)([]).stderr, /could not be read/);
  assert.equal(two(EMPTY, EMPTY)([]).code, 0);
  // A draft that appears while onscope's start line is made: nothing opened, the settings file as before.
  const late = setup((desk) => ({ ...READY, 'repo list': { repos: [{ path: desk }] }, ...TERMINAL, ...tabs(desk) }));
  const settings = join(late.cfg, 'onscope', 'master-settings.json');
  const before = readFileSync(settings, 'utf8');
  const shim = join(late.cfg, 'onscope', 'bin', 'worker.mjs');
  const answers = JSON.stringify({ ...READY, ...TERMINAL, ...tabs(late.desk, { draft: 'mock' }) });
  writeFileSync(shim, `${readFileSync(shim, 'utf8')}{ const fs = process.getBuiltinModule('node:fs'); fs.writeFileSync(${JSON.stringify(settings)}, ${JSON.stringify(before + '\n')}); fs.writeFileSync(${JSON.stringify(join(late.home, 'answers.json'))}, ${JSON.stringify(answers)}); }\n`);
  assert.match(late.open(asMaster(late), ['restart']).stderr, /holds an unsent draft/);
  assert.ok(existsSync(join(late.home, 'shim-cwd')) && !late.calls().some((c) => c.a[1] === 'create'));
  assert.equal(readFileSync(settings, 'utf8'), before);
  // A settings file that cannot be written, or a folder that cannot: the draft is still what is said.
  if (process.getuid() !== 0) {
    const again = (path, mode) => {
      writeFileSync(join(late.home, 'answers.json'), JSON.stringify({ ...READY, 'repo list': { repos: [{ path: late.desk }] }, ...TERMINAL, ...tabs(late.desk) }));
      writeFileSync(shim, `${readFileSync(shim, 'utf8')}process.getBuiltinModule('node:fs').chmodSync(${JSON.stringify(path)}, ${mode});\n`);
      const r = late.open(asMaster(late), ['restart']);
      chmodSync(path, 0o700);
      return r.stderr;
    };
    assert.match(again(settings, 0o400), /holds an unsent draft/);
    assert.equal(readFileSync(settings, 'utf8'), before);
    assert.match(again(join(late.cfg, 'onscope'), 0o500), /holds an unsent draft.*master-settings\.json could not be put back as it was: EACCES/s);
  }
  assert.ok(at({}).opened, 'an empty box');
  assert.ok(at({ tail: BOX('❯ Try "mock hint"') }).opened, 'a hint, which Orca leaves in the screen, holds nothing back');
});

test("restart opens a tab that resumes this conversation as the master, with Orca's variables cleaned", () => {
  const s = setup((desk) => ({ ...READY, 'repo list': { repos: [{ path: '/elsewhere' }] }, 'repo add': { repo: { displayName: 'desk' } }, ...TERMINAL, ...tabs(desk) }));
  const r = s.open(asMaster(s), ['restart']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`^restarting the master in Orca: tab "onscope master" in project desk .*terminal term_1\\. In about 2 s it ends this master \\(pid ${process.pid}\\) and starts it there again with --resume ${SID}`));
  const t = s.calls().at(-1).a;
  assert.deepEqual(t.slice(0, 2), ['terminal', 'create']);
  assert.equal(t[t.indexOf('--worktree') + 1], `path:${s.desk}`);
  const line = t[t.indexOf('--command') + 1];
  assert.ok(line.startsWith(`/bin/sh -c 'o() { set -- $(LC_ALL=C TZ=UTC0 /bin/ps -o lstart= -p ${process.pid} 2>/dev/null);`), line);
  assert.ok(line.includes('; set -f; p=; IFS=:;'), "Orca's variables are cleaned");
  // Never run here: it would end this process. After the wait, the new master's tab keeps its pane key (#1345).
  assert.ok(line.slice(line.indexOf('; while o; do')).includes(KEEP_PANE), line);
  assert.ok(line.includes('exec claude --strict-mcp-config '), line);
  assert.ok(line.endsWith(`--settings '\\''${join(s.cfg, 'onscope', 'master-settings.json')}'\\'' --resume ${SID} --name onscope-master' sh '${s.cfg}'`), line);
  assert.equal(readFileSync(join(s.home, 'shim-cwd'), 'utf8'), s.desk);
});

// onscope #1345: the restart ends only the master, so a draft in another tab of its folder is not lost by it.
test("restart reads only the master's own tab when its pane can be told, and else names each tab that holds a draft (#1345)", () => {
  const EMPTY = { terminal: { source: 'screen', tail: BOX('❯') } };
  const DRAFT = { terminal: { source: 'screen', tail: BOX('❯'), draft: 'mock' } };
  const at = (own, other, env = {}, args = []) => {
    const s = setup((desk) => {
      const tab = (handle, leafId, title) => ({ handle, tabId: 'tab', leafId, title, connected: true, agentIdentity: 'claude', worktreePath: desk });
      return { ...READY, 'repo list': { repos: [{ path: desk }] }, ...TERMINAL, 'terminal list': { terminals: [tab('t-1', 'own', 'onscope master'), tab('t-2', 'two', 'nightly\u001b[31m run')] }, 't-1': own, 't-2': other };
    });
    const r = s.open({ ...asMaster(s), ...env }, ['restart', ...args]);
    const calls = s.calls().map((c) => c.a);
    return { ...r, opened: calls.some((a) => a[1] === 'create'), read: [...new Set(calls.filter((a) => a[1] === 'read').map((a) => a[a.indexOf('--terminal') + 1]))] };
  };
  // The pane key of the tab the master runs in: Orca's own name, or the copy the clean line keeps.
  for (const env of [{ ORCA_PANE_KEY: 'tab:own' }, { ORCA_PANE_KEY: '', ONSCOPE_ORCA_PANE: 'tab:own' }]) {
    const r = at(EMPTY, DRAFT, env);
    assert.equal(r.code, 0, r.stderr);
    assert.ok(r.opened);
    assert.deepEqual(r.read, ['t-1'], 'another tab is not read');
    const mine = at(DRAFT, EMPTY, env, ['--owner-asked']);
    assert.match(mine.stderr, /holds an unsent draft.*tab "onscope master".*nothing was opened/);
    assert.ok(!mine.opened);
    const unread = at(null, EMPTY, env);
    assert.match(unread.stderr, /could not be read/);
    assert.ok(!unread.opened);
  }
  // Not told: no pane key, one that names no listed tab, or a multiplexer, whose server may hand on another tab's key.
  for (const env of [{ ORCA_PANE_KEY: '' }, { ORCA_PANE_KEY: 'gone:pane' }, { ORCA_PANE_KEY: 'tab:own', TMUX: '/x' }, { ORCA_PANE_KEY: 'tab:own', STY: '1.x' }, { ORCA_PANE_KEY: 'tab:own', ZELLIJ: '0' }]) {
    const r = at(EMPTY, DRAFT, env, ['--owner-asked']);
    assert.match(r.stderr, /holds an unsent draft.*tab "nightly \[31m run", and.*nothing was opened/, JSON.stringify(env));
    assert.ok(!r.stderr.includes('mock') && !r.stderr.includes('\u001b') && !r.stderr.includes('tab "onscope master"'), r.stderr);
    assert.ok(!r.opened);
  }
});

test("the clean line keeps the tab's pane key under a name of its own, and none from an earlier tab (#1345)", () => {
  const got = (env) => spawnSync('/bin/sh', ['-c', cleanLine('/usr/bin/printenv ONSCOPE_ORCA_PANE')], { env: { PATH: '/usr/bin:/bin', ...env }, encoding: 'utf8' }).stdout.trim();
  assert.equal(got({ ORCA_PANE_KEY: 'tab:pane' }), 'tab:pane');
  assert.equal(got({ ONSCOPE_ORCA_PANE: 'old:pane' }), '', 'a tab with no pane key keeps no earlier one');
});

// onscope #1278: the same restart as a new session.
test('restart --fresh opens the same tab without --resume, and stops for a draft as before', () => {
  const at = (answers, args = [], opened = {}) => {
    const s = setup((desk) => ({ ...READY, 'repo list': { repos: [{ path: desk, displayName: 'desk' }] }, ...opened, ...tabs(desk, answers) }));
    const r = s.open(asMaster(s), ['restart', '--fresh', ...args]);
    const create = s.calls().map((c) => c.a).find((a) => a[1] === 'create');
    return { ...r, s, line: create?.[create.indexOf('--command') + 1] };
  };
  const r = at({}, [], TERMINAL);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`it ends this master \\(pid ${process.pid}\\) and starts it there again as a fresh session; this turn ends here`));
  assert.ok(!r.line.includes('--resume') && r.line.includes(waitOld(process.pid, lstart(process.pid)).slice(0, 40)), r.line);
  assert.ok(r.line.slice(r.line.indexOf('; while o; do')).includes(KEEP_PANE), r.line);
  assert.ok(r.line.endsWith(`--settings '\\''${join(r.s.cfg, 'onscope', 'master-settings.json')}'\\'' --name onscope-master' sh '${r.s.cfg}'`), r.line);
  for (const args of [[], ['--owner-asked']]) {
    const d = at({ draft: 'mock' }, args, TERMINAL);
    assert.equal(d.code, 1);
    assert.match(d.stderr, /holds an unsent draft.*nothing was opened/);
    assert.equal(d.line, undefined);
  }
  // Orca refuses the tab: exit 1. Anything but a clear refusal: exit 2, since the tab may still open.
  const refused = at({});
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /orca terminal create failed: made-up failure\n$/);
  const silent = (args, does = 'process.exit(9);') => {
    const s = setup((desk) => ({ ...READY, 'repo list': { repos: [{ path: desk }] }, ...tabs(desk) }));
    writeFileSync(s.env.ONSCOPE_ORCA, readFileSync(s.env.ONSCOPE_ORCA, 'utf8').replace("const a = process.argv.slice(2);", `const a = process.argv.slice(2);\nif (a[1] === 'create') { ${does} }`));
    return s.open(asMaster(s), ['restart', ...args]);
  };
  assert.equal(silent(['--fresh']).code, 2);
  assert.match(silent(['--fresh']).stderr, /failed \(exit 9\): no output\. Orca did not say whether the tab opened/);
  assert.equal(silent([]).code, 1, 'without --fresh as before');
  for (const answer of ['{"ok":true}', '{"ok":true,"result":null}', 'null', '{}']) {
    const does = `process.stdout.write('${answer}'); process.exit(0);`;
    const x = silent(['--fresh'], does);
    assert.equal(x.code, 2, `${answer}: ${x.stderr}`);
    assert.match(x.stderr, /orca terminal create (?:answered ok with no result|failed: .*)\. Orca did not say whether the tab opened/);
    assert.equal(silent([], does).code, 1, 'without --fresh as before');
  }
  // A call spawnSync itself cuts off, as its 30 s timeout does; here by more output than it holds, which takes no wait.
  const cut = silent(['--fresh'], "process.stdout.write('x'.repeat(3 << 20)); return;");
  assert.equal(cut.code, 2, cut.stderr);
  assert.match(cut.stderr, /orca terminal create did not run: .*ENOBUFS\. Orca did not say whether the tab opened/);
  assert.match(setup({}).open({}, ['open', '--fresh']).stderr, /^usage: /, '--fresh is for restart only');
});

test('a fresh tab that finds no claude leaves the old master running and starts nothing; with one it ends it, then starts', async () => {
  const s = setup((desk) => ({ ...READY, 'repo list': { repos: [{ path: desk }] }, ...TERMINAL, ...tabs(desk) }));
  const old = spawn('/bin/sleep', ['60'], { stdio: 'ignore' });
  try {
    assert.equal(s.open(asMaster(s), ['restart', '--fresh']).code, 0);
    const t = s.calls().at(-1).a;
    // The tab's line, with the stand-in for the old master in place of this test process.
    const line = t[t.indexOf('--command') + 1].replaceAll(String(process.pid), String(old.pid)).replaceAll(lstart(process.pid), lstart(old.pid));
    // Orca's own folder holds a claude, which the cleaned PATH does not have.
    const orcaBin = join(s.home, 'orca-cli');
    mkdirSync(orcaBin);
    writeFileSync(join(orcaBin, 'claude'), '#!/bin/sh\necho started\n', { mode: 0o755 });
    // Run without blocking this process, which must reap the stand-in once it ends (as runWait), and never past 20 s.
    const tab = (path) => new Promise((res) => {
      const c = spawn('/bin/sh', ['-c', line], { env: { PATH: path, ORCA_CLI_BIN_DIR: orcaBin }, timeout: 20000, killSignal: 'SIGKILL' });
      let stdout = '';
      c.stdout.on('data', (b) => (stdout += b));
      c.on('close', (status, signal) => res({ status, signal, stdout }));
    });
    const none = await tab(`${orcaBin}:/usr/bin:/bin`);
    assert.equal(none.signal, null, 'the tab ended by itself, not by the 20 s timeout');
    assert.equal(none.status, 1);
    assert.match(none.stdout, /claude is not on this tab's PATH, so the old master was left running/);
    assert.equal(lstart(old.pid) !== '' && old.exitCode === null && old.signalCode === null, true);
    const own = join(s.home, 'own');
    mkdirSync(own);
    writeFileSync(join(own, 'claude'), '#!/bin/sh\necho started\n', { mode: 0o755 });
    const some = await tab(`${orcaBin}:${own}:/usr/bin:/bin`);
    assert.deepEqual(some, { status: 0, signal: null, stdout: 'started\n' });
    assert.equal(old.signalCode, 'SIGTERM');
  } finally {
    old.kill('SIGKILL');
  }
});

test('restart keeps the permission and model flags claude was started with, and only plain words of them', () => {
  assert.deepEqual(keptFlags("claude --permission-mode auto --model opus[1m] --settings '/x y/s.json' --name onscope-master"), ['--permission-mode', 'auto', '--model', "'opus[1m]'"]);
  assert.deepEqual(keptFlags('/usr/local/bin/claude --dangerously-skip-permissions --permission-mode=plan --model=claude-opus-5-5'), ['--dangerously-skip-permissions', '--permission-mode=plan', "'--model=claude-opus-5-5'"]);
  assert.deepEqual(keptFlags("claude --permission-mode 'a;b' --model $(x) --resume id"), []);
  assert.deepEqual(keptFlags('claude'), []);
});

test('restart refuses, opening nothing, outside the master or Orca, without its own record or id, or beside another master', () => {
  const s = setup({});
  const env = asMaster(s);
  assert.match(s.open({ ...env, ONSCOPE_MASTER: '' }, ['restart']).stderr, /this is not the master/);
  assert.match(s.open({ ...env, TERM_PROGRAM: 'tmux' }, ['restart']).stderr, /does not run in an Orca tab; restart it with onscope's restart\.mjs --self/);
  assert.match(s.open({ ...env, ONSCOPE_MASTER: '/another/data' }, ['restart']).stderr, /this master's data folder \/another\/data is not /);
  const other = '0a1b2c3d-0000-4000-8000-0000000000ff';
  writeFileSync(join(s.cfg, 'sessions', 'other.json'), JSON.stringify({ sessionId: other, kind: 'bg', pid: 1 }));
  writeFileSync(join(s.cfg, 'onscope', 'master-session.json'), JSON.stringify({ sessionId: other }));
  assert.match(s.open(env, ['restart']).stderr, new RegExp(`another master runs \\(session ${other}\\)`));
  writeFileSync(join(s.cfg, 'onscope', 'master-session.json'), JSON.stringify({ sessionId: SID }));
  asMaster(s, { sessionId: 'not-an-id' });
  assert.match(s.open(env, ['restart']).stderr, /names no session id, so it cannot be resumed/);
  // A record that is not this process's (another start time): no record of its own, so nothing is ended.
  asMaster(s, { procStart: 'Mon Jan 1 00:00:00 2001' });
  assert.match(s.open(env, ['restart']).stderr, /no running session record .* names this master's claude process/);
  assert.deepEqual(s.calls(), []);
  const d = setup({});
  const r = d.open(asMaster(d), ['restart', '--dry-run']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`^would restart the master in Orca, in .*desk, on session ${SID}, with: /bin/sh -c `));
  assert.deepEqual(d.calls(), []);
});

// Run a waitOld line, then `echo started`, without blocking this process: it must reap the old process for ps to stop
// seeing it (a zombie keeps its start time).
const runWait = (line) => new Promise((res) => {
  const c = spawn('/bin/sh', ['-c', `${line}; /usr/bin/perl -MTime::HiRes=time -e 'printf "started %d", time*1000'`]);
  let out = '';
  c.stdout.on('data', (b) => (out += b));
  c.on('exit', (code) => res({ code, out }));
});
const exited = (c) => new Promise((res) => c.on('exit', (code, sig) => res({ at: Date.now(), sig })));

test('the restart tab starts the new master only once the old one has ended, and never signals a pid given out again', async () => {
  const old = spawn('/bin/sleep', ['60'], { stdio: 'ignore' });
  const ended = exited(old);
  const t0 = Date.now();
  const r = await runWait(waitOld(old.pid, lstart(old.pid)));
  assert.equal(r.code, 0);
  const { at, sig } = await ended;
  assert.equal(sig, 'SIGTERM');
  assert.ok(at - t0 >= 1900, 'the old master has 2 s to finish its turn');
  // `at` is when this process heard of the exit, which can trail the reap a little under load.
  assert.ok(Number(r.out.split(' ')[1]) >= at - 1000, `the new one starts after the old one ended (${r.out} vs ${at})`);
  // A master that does not end on TERM is killed 10 s later, and only then does the new one start.
  const deaf = spawn('/bin/sh', ['-c', 'trap "" TERM; i=0; while [ $((i += 1)) -le 1500 ]; do /bin/sleep 0.2; done'], { stdio: 'ignore' });
  const killed = exited(deaf);
  await new Promise((res) => setTimeout(res, 300));
  const k = await runWait(waitOld(deaf.pid, lstart(deaf.pid)));
  assert.match(k.out, /^started /);
  assert.equal((await killed).sig, 'SIGKILL');
  // Our own pid with another start time: not the old master, so it is left alone and the new one starts.
  const s = await runWait(waitOld(process.pid, 'Mon Jan 1 00:00:00 2001'));
  assert.match(s.out, /^started /);
});

// onscope #1107: open --resume opens the master in Orca on an earlier conversation.
// A transcript of the master folder as Claude Code writes it: <config>/projects/<folder as dashes>/<id>.jsonl.
function transcript(s, id, { title = 'onscope-master', modes = [], age = 0 } = {}) {
  const dir = join(s.cfg, 'projects', s.desk.replace(/[^A-Za-z0-9]/g, '-'));
  mkdirSync(dir, { recursive: true });
  const f = join(dir, `${id}.jsonl`);
  writeFileSync(f, [`{"type":"custom-title","customTitle":"${title}","sessionId":"${id}"}`, ...modes.map((m) => `{"type":"permission-mode","permissionMode":"${m}","sessionId":"${id}"}`)].join('\n') + '\n');
  const t = new Date(Date.now() - age * 1000);
  utimesSync(f, t, t);
}
const SID2 = '0a1b2c3d-0000-4000-8000-00000000beef';
const startOf = (s) => s.calls().at(-1).a;
const cmdOf = (s) => { const t = startOf(s); return t[t.indexOf('--command') + 1]; };

test('open --resume with no id resumes the conversation master-session.json recorded, with the permission mode it last ran with', () => {
  const s = setup({ ...READY, 'repo list': { repos: [{ path: '/elsewhere' }] }, 'repo add': { repo: { displayName: 'desk' } }, ...TERMINAL });
  transcript(s, SID, { modes: ['default', 'bypassPermissions'] });
  transcript(s, SID2, { modes: ['plan'] });
  writeFileSync(join(s.cfg, 'onscope', 'master-session.json'), JSON.stringify({ sessionId: SID }));
  const r = s.open({}, ['open', '--resume']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`^opened the master on session ${SID} \\(--permission-mode bypassPermissions\\) in Orca: tab "onscope master" in project desk`));
  const line = cmdOf(s);
  assert.ok(line.includes("exec claude --permission-mode bypassPermissions --strict-mcp-config "), line);
  assert.ok(line.endsWith(`--resume ${SID} --name onscope-master' sh '${s.cfg}'`), line);
  assert.ok(line.includes("set -f; p=; IFS=:;"), "Orca's variables are cleaned");
});

test('open --resume with no recorded conversation takes the newest one titled onscope-master; one id is the one asked for', () => {
  const s = setup({ ...READY, 'repo list': { repos: [{ path: '/elsewhere' }] }, 'repo add': { repo: { displayName: 'desk' } }, ...TERMINAL });
  const OTHER = '0a1b2c3d-0000-4000-8000-00000000cafe';
  transcript(s, SID, { age: 100 });
  transcript(s, SID2, { age: 10, modes: ['acceptEdits'] });
  transcript(s, OTHER, { age: 1, title: 'a worker' });
  let r = s.open({}, ['open', '--resume']);
  assert.equal(r.code, 0, r.stderr);
  assert.ok(cmdOf(s).includes(`--resume ${SID2} --name`), cmdOf(s));
  assert.ok(cmdOf(s).includes('exec claude --permission-mode acceptEdits '));
  r = s.open({}, ['open', '--resume', SID]);
  assert.equal(r.code, 0, r.stderr);
  assert.ok(cmdOf(s).includes(`--resume ${SID} --name`) && !cmdOf(s).includes('--permission-mode'), 'no mode recorded: none passed');
});

// #1122: the ids read are session ids, the last title counts, a broken entry does not stop the scan, and a transcript is
// read from its end (a live master's reaches hundreds of MB).
test('resumeTarget reads only session ids, takes the last title and mode, and skips a dangling transcript link', () => {
  const s = setup({});
  const dir = join(s.cfg, 'projects', s.desk.replace(/[^A-Za-z0-9]/g, '-'));
  transcript(s, SID, { age: 100, modes: ['a;b'] });
  // a recorded id that is no session id is never read: it names a file outside the folder
  writeFileSync(join(s.cfg, 'projects', 'evil.jsonl'), '{"type":"custom-title","customTitle":"onscope-master"}\n');
  assert.deepEqual(resumeTarget(s.cfg, s.desk, '../evil'), { sid: SID, flags: [] }, 'a mode that is not a plain word gives no flag');
  // newest first: a dangling link, a name that is no id, a conversation renamed away from onscope-master
  symlinkSync(join(dir, 'gone.jsonl'), join(dir, '0a1b2c3d-0000-4000-8000-00000000dead.jsonl'));
  writeFileSync(join(dir, 'notes.jsonl'), '{"type":"custom-title","customTitle":"onscope-master"}\n');
  transcript(s, SID2, { age: 1 });
  appendFileSync(join(dir, `${SID2}.jsonl`), `{"type":"custom-title","customTitle":"a worker","sessionId":"${SID2}"}\n`);
  assert.equal(resumeTarget(s.cfg, s.desk).sid, SID);
  // the last title and mode are found past a long tail (more than one read chunk)
  const big = join(dir, `${SID2}.jsonl`);
  appendFileSync(big, `{"type":"custom-title","customTitle":"onscope-master","sessionId":"${SID2}"}\n{"type":"permission-mode","permissionMode":"plan","sessionId":"${SID2}"}\n${`{"type":"user","text":"${'x'.repeat(1000)}"}\n`.repeat(3000)}`);
  assert.deepEqual(resumeTarget(s.cfg, s.desk), { sid: SID2, flags: ['--permission-mode', 'plan'] });
  assert.throws(() => resumeTarget(s.cfg, s.desk, undefined, '../evil'), /is not a session id/);
});

test('resumeTarget passes over a recorded id with no transcript and a title that only holds onscope-master, and reads a title across a chunk edge (#1122 round 2)', () => {
  const s = setup({});
  const dir = join(s.cfg, 'projects', s.desk.replace(/[^A-Za-z0-9]/g, '-'));
  transcript(s, SID, { age: 100 });
  // a recorded session id whose transcript is gone falls to the scan
  assert.equal(resumeTarget(s.cfg, s.desk, '0a1b2c3d-0000-4000-8000-0000000000aa').sid, SID);
  // newer conversations titled onscope-master-old or old onscope-master are no master
  transcript(s, '0a1b2c3d-0000-4000-8000-0000000000b1', { age: 10, title: 'onscope-master-old' });
  transcript(s, '0a1b2c3d-0000-4000-8000-0000000000b2', { age: 5, title: 'old onscope-master' });
  assert.equal(resumeTarget(s.cfg, s.desk).sid, SID);
  // the newest one's title starts 5 bytes before the edge of the last 1 MB read: only the chunks' overlap finds it
  const edge = '0a1b2c3d-0000-4000-8000-0000000000b3';
  const head = `{"type":"custom-title","customTitle":"onscope-master","sessionId":"${edge}"}\n`;
  const after = head.length - head.indexOf('"customTitle":"') - 5;
  writeFileSync(join(dir, `${edge}.jsonl`), `${head}${'x'.repeat((1 << 20) - after - 1)}\n`);
  assert.equal(resumeTarget(s.cfg, s.desk).sid, edge);
});

test('open --resume --dry-run prints the plan and calls Orca for nothing; a bad id, an unknown one, a running one or none to resume refuse', () => {
  const s = setup({});
  transcript(s, SID, { modes: ['plan'] });
  let r = s.open({}, ['open', '--resume', SID, '--dry-run']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`^would open the master on session ${SID} \\(--permission-mode plan\\) in Orca, in .*desk, with: /bin/sh -c .*--resume ${SID} --name onscope-master`));
  assert.deepEqual(s.calls(), []);
  assert.match(s.open({}, ['open', '--resume', 'x; rm -rf /']).stderr, /is not a session id/);
  assert.match(s.open({}, ['open', '--resume', SID2]).stderr, new RegExp(`no conversation ${SID2}`));
  mkdirSync(join(s.cfg, 'sessions'), { recursive: true });
  writeFileSync(join(s.cfg, 'sessions', 'run.json'), JSON.stringify({ sessionId: SID, kind: 'bg', pid: process.pid }));
  assert.match(s.open({}, ['open', '--resume', SID]).stderr, /already runs/);
  const none = setup({});
  assert.match(none.open({}, ['open', '--resume']).stderr, /no earlier master conversation/);
  assert.equal(none.open({}, ['open', SID]).code, 1, 'an id needs --resume');
  assert.equal(none.open({}, ['restart', '--resume']).code, 1);
  assert.match(none.open({}, ['open', '--owner-asked']).stderr, /^usage: /);
  assert.deepEqual(s.calls().concat(none.calls()), []);
});
