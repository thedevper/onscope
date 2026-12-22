import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, copyFileSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { masterStartLine, modeFlags } from '../scripts/lib/master.mjs';
import { contextOf, ROOT, run, tempDir } from './helpers.mjs';

const WORKER = realpathSync(join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs'));

test('modeFlags keeps only the permission mode from a Claude Code command line', () => {
  assert.deepEqual(modeFlags(['claude', '--settings', '/x.json', '--dangerously-skip-permissions', '--continue']), ['--dangerously-skip-permissions']);
  assert.deepEqual(modeFlags(['claude', '--permission-mode', 'auto', '--name', 'x']), ['--permission-mode', 'auto']);
  assert.deepEqual(modeFlags(['claude', '--permission-mode=plan']), ['--permission-mode=plan']);
  assert.deepEqual(modeFlags(['claude', '--permission-mode', '$(touch x)']), [], 'anything but a plain word is dropped');
  assert.deepEqual(modeFlags(['claude', '--model', 'opus']), []);
});

test('the master start line carries the mode before the other flags', () => {
  assert.match(masterStartLine('/d/master-settings.json', ['--dangerously-skip-permissions']), /^claude --dangerously-skip-permissions --strict-mcp-config .* --name onscope-master$/);
  assert.match(masterStartLine('/d/master-settings.json'), /^claude --strict-mcp-config /);
  // The owner talks to the master directly, so its prompt suggestions stay as the owner set them.
  assert.doesNotMatch(masterStartLine('/d/master-settings.json'), /PROMPT_SUGGESTION/);
});

// The owner's login shell may be fish, which reads \\ and \' as escapes even inside single quotes: the line
// must split into the same words under sh and under fish. (From setup.test.mjs, which printed the line until card D2 step 1.)
const FISH = spawnSync('sh', ['-c', 'command -v fish'], { env: { PATH: `${process.env.PATH}:/opt/homebrew/bin:/usr/local/bin` }, encoding: 'utf8' }).stdout.trim();
const wordsIn = (shell, line) => {
  const res = spawnSync(shell, ['-c', `printf '%s\\n' ${line.slice('claude '.length)}`], { encoding: 'utf8' });
  assert.equal(res.status, 0, `${shell}: ${res.stderr}`);
  return res.stdout.trimEnd().split('\n');
};

test('the master start line survives a settings path with quotes, $ and spaces, in sh and fish', (t) => {
  const file = join(tempDir(), `it's $HOME "cfg"`, 'onscope', 'master-settings.json');
  const line = masterStartLine(file);
  const want = ['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--setting-sources', 'user', '--settings', file, '--name', 'onscope-master'];
  assert.deepEqual(wordsIn('sh', line), want, 'sh');
  if (!FISH) return t.skip('fish is not installed, so the fish half of this test did not run');
  assert.deepEqual(wordsIn(FISH, line), want, 'fish');
});

test('the master start line refuses a settings path with a backslash', () => {
  assert.throws(() => masterStartLine('/cfg\\x/onscope/master-settings.json'), /backslash/);
});

// A home with master settings for the folder `desk`, written by worker.mjs itself.
function setup() {
  const home = realpathSync(tempDir());
  const bin = join(home, 'bin');
  const cfg = join(home, 'cfg');
  const data = join(cfg, 'onscope');
  const desk = join(home, 'work', 'desk');
  for (const d of [bin, data, desk]) mkdirSync(d, { recursive: true });
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(bin, 'claude'), 0o755);
  const env = { HOME: home, CLAUDE_CONFIG_DIR: cfg, PATH: `${bin}:${process.env.PATH}`, TMPDIR: join(home, 'tmp') };
  mkdirSync(env.TMPDIR);
  const ms = spawnSync(process.execPath, [WORKER, '--master-settings'], { env, cwd: desk, encoding: 'utf8' });
  assert.equal(ms.status, 0, ms.stderr);
  const file = join(data, 'master-settings.json');
  return { env, desk, data, file, settings: () => JSON.parse(readFileSync(file, 'utf8')) };
}
// Settings as onscope wrote them before the shims (0.3.27 and earlier): one version's own worker.mjs and map.mjs.
const OLD = '/cache/onscope/0.1.26/skills';
const versioned = (s, fresh) => JSON.stringify(fresh).replaceAll(join(s.data, 'bin', 'worker.mjs'), `${OLD}/master/scripts/worker.mjs`).replaceAll(join(s.data, 'bin', 'map.mjs'), `${OLD}/map/scripts/map.mjs`);
const start = (s, cwd, env = {}) => {
  const res = run('skills/master/scripts/master-start.mjs', { env: { ...s.env, ...env }, cwd, input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'sid', cwd }) });
  assert.equal(res.code, 0, res.stderr);
  return contextOf(res.stdout);
};

test('a plain session in the master folder is told to open the master with --open; elsewhere nothing is said', () => {
  const s = setup();
  const ctx = start(s, s.desk);
  assert.ok(ctx.includes(`node ${WORKER} --master-settings --open`), ctx.slice(-600));
  assert.match(ctx, /never start a plain session/);
  assert.doesNotMatch(start(s, s.env.HOME), /master's folder/);
});

test('in the master, settings naming another onscope version are rewritten for this one', () => {
  const s = setup();
  const fresh = s.settings();
  const old = JSON.parse(versioned(s, fresh));
  assert.notDeepEqual(old, fresh);
  writeFileSync(s.file, JSON.stringify(old));
  // Run as the installed plugin: Claude Code passes a root under CFG/plugins (here a link to this repo).
  const installed = join(s.env.CLAUDE_CONFIG_DIR, 'plugins', 'cache', 'onscope', 'onscope', '9.9.9');
  mkdirSync(join(installed, '..'), { recursive: true });
  symlinkSync(ROOT, installed);
  const ctx = start(s, s.desk, { ...fresh.env, CLAUDE_PLUGIN_ROOT: installed });
  assert.match(ctx, /master settings were rewritten to run the installed onscope through its shims/);
  // A bare node, found on PATH (the allow rules name it so), never a recorded path; the shim, never a version's copy.
  assert.ok(ctx.includes(`Run worker.mjs only as: node ${join(s.data, 'bin', 'worker.mjs')} `), ctx.slice(-400));
  assert.deepEqual(s.settings(), fresh);
  assert.doesNotMatch(start(s, s.desk, { ...fresh.env, CLAUDE_PLUGIN_ROOT: installed }), /rewritten/, 'up to date: nothing said');
});

// Settings from before 0.3.1 record full tool paths, which onscope no longer reads.
test('in the master, settings that still record tool paths are rewritten without them, and it is said', () => {
  const s = setup();
  const fresh = s.settings();
  const node = '/opt/homebrew/Cellar/node/1.0.0/bin/node';
  const old = { ...fresh, env: { ...fresh.env, ONSCOPE_GIT: '/usr/bin/git', ONSCOPE_CLAUDE: '/gone/claude', ONSCOPE_NODE: node }, permissions: { ...fresh.permissions, allow: fresh.permissions.allow.map((r) => r.replace('Bash(node ', `Bash(${node} `)) } };
  writeFileSync(s.file, JSON.stringify(old));
  const installed = join(s.env.CLAUDE_CONFIG_DIR, 'plugins', 'cache', 'onscope', 'onscope', '9.9.9');
  mkdirSync(join(installed, '..'), { recursive: true });
  symlinkSync(ROOT, installed);
  const ctx = start(s, s.desk, { ...old.env, CLAUDE_PLUGIN_ROOT: installed });
  assert.match(ctx, /still record ONSCOPE_GIT, ONSCOPE_CLAUDE, ONSCOPE_NODE, full tool paths onscope no longer reads .*; they were ignored\. The master settings were rewritten without them\. Run worker\.mjs only as: node /);
  assert.deepEqual(s.settings(), fresh);
  // A dev copy leaves the file as it is, and still says the keys were ignored.
  writeFileSync(s.file, JSON.stringify(old));
  assert.match(start(s, s.desk, { ...old.env, CLAUDE_PLUGIN_ROOT: ROOT }), /they were ignored\. This session runs onscope from .*, not the installed plugin/);
  assert.deepEqual(s.settings(), old);
});

// Incident 2026-11-04: a repo copy loaded with --plugin-dir under a master's env rewrote the real master
// settings to point at the copy's scripts.
test('in the master, a dev copy of onscope (not under the config dir plugins folder) leaves the master settings alone', () => {
  const s = setup();
  const fresh = s.settings();
  const old = versioned(s, fresh);
  writeFileSync(s.file, old);
  const ctx = start(s, s.desk, { ...fresh.env });
  assert.match(ctx, /not the installed plugin, so the master settings were left as they are/);
  assert.equal(readFileSync(s.file, 'utf8'), old);
});

test('a master restored with an older settings copy is told so, though the settings file is current', () => {
  const s = setup();
  const fresh = s.settings();
  const copy = join(s.data, 'restored-copy.json');
  writeFileSync(copy, versioned(s, fresh));
  // The hook runs under a process whose program is named claude and was given the old copy, as cmux restores one.
  const claude = join(s.env.HOME, 'bin', 'claude');
  rmSync(claude);
  symlinkSync(process.execPath, claude);
  const hook = join(ROOT, 'skills', 'master', 'scripts', 'master-start.mjs');
  const parent = `require('child_process').spawnSync(process.execPath,[process.env.HOOK],{stdio:'inherit'})`;
  const under = (settings) => {
    const res = spawnSync(claude, ['-e', parent, '--', '--settings', settings], {
      env: { ...s.env, ...fresh.env, HOOK: hook },
      cwd: s.desk,
      encoding: 'utf8',
      input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'resume', session_id: 'sid', cwd: s.desk }),
    });
    assert.equal(res.status, 0, res.stderr);
    return contextOf(res.stdout);
  };
  const ctx = under(copy);
  assert.match(ctx, /started with settings from an older onscope/);
  assert.ok(ctx.includes(`Run worker.mjs only as: node ${join(s.data, 'bin', 'worker.mjs')} `), ctx.slice(-400));
  assert.doesNotMatch(under(s.file), /older onscope/, 'started with the current settings: nothing said');
});

// The master's env inside tmux, with a fake tmux that names this run's restart.mjs as the pane's process
// and runs `respawn` for respawn-pane.
function fakeTmux(s, masterEnv, respawn) {
  const tmux = join(s.env.HOME, 'bin', 'tmux');
  writeFileSync(tmux, `#!/bin/sh\n[ "$1" = capture-pane ] && { printf '────────────\\n❯\\n────────────\\n'; exit 0; }\n[ "$1" = show-environment ] && exit 0\n[ "$1" = display-message ] && { echo "$PPID"; exit 0; }\n${respawn}\n`);
  chmodSync(tmux, 0o755);
  return { ...s.env, ...masterEnv, TMUX: '/tmp/tmux-501/default,7,0', TMUX_PANE: '%4', CLAUDE_CODE_SESSION_ID: '6f1c2d3e-0000-4000-8000-00000000abcd', ONSCOPE_TMUX: tmux };
}

// restart.mjs run as the master's Bash tool runs it: under a process whose command line is claude (a /bin/sh given
// argv[0] claude: the kind of fake restart.test.mjs's underClaude is), so masterProcess finds this fake and never the
// claude that may run `npm test`, and none is needed above it. A signal that ends restart.mjs ends the fake the same
// way, so `code` is null when tmux ended it; a run that hangs past the timeout throws, never reads as that.
function restartSelf(args, env) {
  if (!env.HOME) throw new Error('tests must pass a temp HOME');
  const body = '"$@"; s=$?; [ $s -gt 128 ] && kill -$((s - 128)) $$; exit $s';
  const r = spawnSync('/bin/sh', ['-c', body, 'sh', process.execPath, join(ROOT, 'skills/master/scripts/restart.mjs'), ...args], { argv0: 'claude', env: { PATH: process.env.PATH, ...env }, encoding: 'utf8', timeout: 20000 });
  if (r.error) throw r.error;
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

// 2026-11-06: each onscope update took two master restarts: the first one's session start rewrote the settings
// only after the master had loaded the old file. restart.mjs --self now writes them before the respawn.
test('one master restart after an update: --self writes the installed version\'s settings first, and the session start then finds nothing to rewrite', () => {
  const s = setup();
  const fresh = s.settings();
  const old = versioned(s, fresh);
  writeFileSync(s.file, old);
  const installed = join(s.env.CLAUDE_CONFIG_DIR, 'plugins', 'cache', 'onscope', 'onscope', '9.9.9');
  mkdirSync(join(installed, '..'), { recursive: true });
  symlinkSync(ROOT, installed);
  writeFileSync(join(s.env.CLAUDE_CONFIG_DIR, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'onscope@onscope': [{ scope: 'user', installPath: installed, version: '9.9.9' }] } }));
  // respawn-pane ends restart.mjs, as -k ends the master; run as the installed plugin.
  const env = { ...fakeTmux(s, fresh.env, 'kill $PPID'), CLAUDE_PLUGIN_ROOT: installed };
  const dry = restartSelf(['--self', '--resume-same', '--dry-run'], env);
  assert.match(dry.stdout, /note: would write the master settings first: node .*9\.9\.9\/skills\/master\/scripts\/worker\.mjs --master-settings/);
  assert.equal(readFileSync(s.file, 'utf8'), old, 'a dry run writes nothing');
  const r = restartSelf(['--self', '--resume-same'], env);
  assert.equal(r.code, null, `ended by tmux: ${r.stdout}${r.stderr}`);
  assert.doesNotMatch(r.stdout, /note: (no installed onscope|the master settings could not|this runs onscope)/, 'no note about the settings write');
  assert.deepEqual(s.settings(), fresh, 'written before the respawn');
  // tmux refuses: the running master keeps the file its own worker.mjs checks against.
  writeFileSync(s.file, old);
  fakeTmux(s, fresh.env, 'exit 1');
  const refused = restartSelf(['--self', '--resume-same'], env);
  assert.match(refused.stdout, /failed: tmux refused/);
  assert.deepEqual(s.settings(), JSON.parse(old), 'put back');
  // A draft that appears while the settings are written (#1239): the second look refuses, and the files are as before.
  writeFileSync(s.file, old);
  const rule = '─'.repeat(20);
  const looks = join(s.env.HOME, 'looks');
  writeFileSync(join(s.env.HOME, 'bin', 'tmux'), `#!/bin/sh\n[ "$1" = capture-pane ] && { echo x >> '${looks}'; echo '${rule}'; [ $(wc -l < '${looks}') -gt 1 ] && echo '❯ mock draft' || echo '❯'; echo '${rule}'; exit 0; }\n[ "$1" = display-message ] && { echo "$PPID"; exit 0; }\n[ "$1" = respawn-pane ] && echo ran > '${looks}.respawn'\nexit 0\n`);
  const late = restartSelf(['--self', '--resume-same', '--owner-asked'], env);
  assert.equal(late.code, 1);
  assert.match(late.stdout, /^onscope-master: skipped: the input box holds an unsent draft/);
  assert.equal(readFileSync(looks, 'utf8'), 'x\nx\n');
  assert.deepEqual(s.settings(), JSON.parse(old), 'put back');
  assert.ok(!existsSync(`${looks}.respawn`) && !existsSync(join(s.data, 'master-handoff.json')), 'nothing ended, no handoff left');
  // A newer write while tmux ran (session start, another --master-settings) is kept, never put back over.
  writeFileSync(s.file, old);
  const newer = JSON.stringify({ ...fresh, newer: true });
  fakeTmux(s, fresh.env, `printf '%s' '${newer}' > '${s.file}'; exit 1`);
  const raced = restartSelf(['--self', '--resume-same'], env);
  assert.match(raced.stdout, /note: the master settings were not put back \(.*changed while it was being written/);
  assert.equal(readFileSync(s.file, 'utf8'), newer);
  writeFileSync(s.file, old);
  fakeTmux(s, fresh.env, 'exit 1');
  // A dev copy (not under the config dir's plugins folder) leaves the settings alone, as session start does.
  const dev = restartSelf(['--self', '--resume-same'], { ...env, CLAUDE_PLUGIN_ROOT: ROOT });
  assert.match(dev.stdout, /note: this runs onscope from .*, not the installed plugin, so the master settings were left as they are/);
  assert.equal(readFileSync(s.file, 'utf8'), old);
  fakeTmux(s, fresh.env, 'kill $PPID');
  assert.equal(restartSelf(['--self', '--resume-same'], env).code, null);
  assert.deepEqual(s.settings(), fresh);
  // The respawned master: the installed plugin, started with the settings file just written.
  const claude = join(s.env.HOME, 'bin', 'claude');
  rmSync(claude);
  symlinkSync(process.execPath, claude);
  const parent = `require('child_process').spawnSync(process.execPath,[process.env.HOOK],{stdio:'inherit'})`;
  const res = spawnSync(claude, ['-e', parent, '--', '--settings', s.file], {
    env: { ...s.env, ...fresh.env, HOOK: join(installed, 'skills', 'master', 'scripts', 'master-start.mjs'), CLAUDE_PLUGIN_ROOT: installed },
    cwd: s.desk,
    encoding: 'utf8',
    input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'resume', session_id: 'sid', cwd: s.desk }),
  });
  assert.equal(res.status, 0, res.stderr);
  const ctx = contextOf(res.stdout);
  assert.doesNotMatch(ctx, /rewritten|older onscope|out of date|master can be restarted/);
  assert.deepEqual(s.settings(), fresh);
});

test('restart --self without master settings says so in its one line, never a crash', () => {
  const s = setup();
  const env = fakeTmux(s, s.settings().env, 'exit 1');
  writeFileSync(s.file, '');
  const r = restartSelf(['--self', '--resume-same', '--dry-run'], { ...env, ONSCOPE_MASTER: join(s.env.HOME, 'no-data') });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /^onscope-master: skipped: .*master-settings\.json is missing\n$/);
  assert.equal(r.stderr, '');
});

test('restart --self with no installed onscope, a record that is not JSON, or a worker.mjs that fails leaves the settings alone and says so', () => {
  const s = setup();
  const before = readFileSync(s.file, 'utf8');
  const installed = join(s.env.CLAUDE_CONFIG_DIR, 'plugins', 'cache', 'onscope', 'onscope', '9.9.9');
  mkdirSync(join(installed, '..'), { recursive: true });
  symlinkSync(ROOT, installed);
  const env = { ...fakeTmux(s, s.settings().env, 'exit 1'), CLAUDE_PLUGIN_ROOT: installed };
  const self = () => restartSelf(['--self', '--resume-same'], env);
  assert.match(self().stdout, /note: no installed onscope was found, so the master settings were left as they are; if they are from another version/);
  const record = join(s.env.CLAUDE_CONFIG_DIR, 'plugins', 'installed_plugins.json');
  mkdirSync(join(record, '..'), { recursive: true });
  writeFileSync(record, '{not json');
  assert.match(self().stdout, /note: no installed onscope was found/);
  // An install whose worker.mjs fails; a project install listed first is passed over for the user one.
  const broken = join(s.env.CLAUDE_CONFIG_DIR, 'plugins', 'cache', 'onscope', 'onscope', 'broken');
  mkdirSync(join(broken, 'skills', 'master', 'scripts'), { recursive: true });
  writeFileSync(join(broken, 'skills', 'master', 'scripts', 'worker.mjs'), "process.stderr.write('onscope worker: boom\\n'); process.exit(1);\n");
  writeFileSync(record, JSON.stringify({ version: 2, plugins: { 'onscope@onscope': [{ scope: 'project', installPath: installed }, { scope: 'user', installPath: broken }] } }));
  const r = self();
  assert.match(r.stdout, /note: the master settings could not be written \(onscope worker: boom\); if they are from another version, its session start rewrites them and a second restart loads them/);
  assert.equal(readFileSync(s.file, 'utf8'), before);
});

// The master settings name D/bin/worker.mjs and D/bin/map.mjs, copies of shim.mjs that run the installed onscope's
// script at call time. Before them, the file and the master's commands named plugins/cache/…/<version>/…, which went
// stale on every update: the new version's worker.mjs refused the file, and the old version's copy, still in the
// cache, ran by the old command (probe 2026-11-09).
const SHIM = readFileSync(join(ROOT, 'skills', 'master', 'scripts', 'shim.mjs'), 'utf8');
// A fake onscope version in the cache: its worker.mjs, map.mjs and terminal.mjs print the version, their args and exit 3.
function fakeVersion(s, v) {
  const dir = join(s.env.CLAUDE_CONFIG_DIR, 'plugins', 'cache', 'onscope', 'onscope', v);
  for (const [sub, name] of [['master', 'worker.mjs'], ['map', 'map.mjs'], ['master', 'terminal.mjs']]) {
    mkdirSync(join(dir, 'skills', sub, 'scripts'), { recursive: true });
    writeFileSync(join(dir, 'skills', sub, 'scripts', name), `console.log(${JSON.stringify(`${v} ${name}`)}, process.argv.slice(2).join(' '), process.env.CLAUDE_PLUGIN_ROOT); process.exit(3);\n`);
  }
  return dir;
}
const writeRecord = (s, plugins) => {
  mkdirSync(join(s.env.CLAUDE_CONFIG_DIR, 'plugins'), { recursive: true });
  writeFileSync(join(s.env.CLAUDE_CONFIG_DIR, 'plugins', 'installed_plugins.json'), typeof plugins === 'string' ? plugins : JSON.stringify({ version: 2, plugins }));
};
const viaShim = (s, name, args, env = {}) => spawnSync(process.execPath, [join(s.data, 'bin', name), ...args], { env: { ...s.env, ...env }, cwd: s.desk, encoding: 'utf8' });

test('the master settings name the shims, with the same four allow rules, and no onscope version', () => {
  const s = setup();
  const m = s.settings();
  const bin = join(realpathSync(s.data), 'bin');
  assert.deepEqual(m.permissions.allow, [`Bash(node ${bin}/worker.mjs *)`, ...['thread', 'propose', 'asked'].map((c) => `Bash(node ${bin}/map.mjs ${c} *)`)]);
  assert.doesNotMatch(readFileSync(s.file, 'utf8'), /plugins|skills\//);
  // terminal.mjs too: the master pane's Terminal window, which a plugin update would leave on the pane's loaded version.
  for (const n of ['worker.mjs', 'map.mjs', 'terminal.mjs']) assert.equal(readFileSync(join(bin, n), 'utf8'), SHIM, `${n} is this version's shim.mjs`);
});

test('a shim runs the installed version current at call time, never an older folder left in the cache', () => {
  const s = setup();
  const v1 = fakeVersion(s, '1.0.0');
  const v2 = fakeVersion(s, '2.0.0');
  const entry = (dir) => ({ 'onscope@onscope': [{ scope: 'user', installPath: dir, version: 'x' }] });
  writeRecord(s, entry(v1));
  const r = viaShim(s, 'worker.mjs', ['--who', 'a b'], { CLAUDE_PLUGIN_ROOT: '/stale/root' });
  assert.equal(r.status, 3, 'its exit status is passed on');
  assert.equal(r.stdout, `1.0.0 worker.mjs --who a b ${v1}\n`, 'args as given; a stale CLAUDE_PLUGIN_ROOT replaced');
  // The update: the record moves on, the old folder stays.
  writeRecord(s, entry(v2));
  assert.equal(viaShim(s, 'worker.mjs', ['--who', 'x']).stdout, `2.0.0 worker.mjs --who x ${v2}\n`);
  assert.equal(viaShim(s, 'map.mjs', ['thread', 'd']).stdout, `2.0.0 map.mjs thread d ${v2}\n`);
  assert.equal(viaShim(s, 'terminal.mjs', ['open', '/w', 'x']).stdout, `2.0.0 terminal.mjs open /w x ${v2}\n`);
  // The real terminal.mjs run through its shim still sees itself run as a script (it opens, exit 0; a refusal, 1).
  copyFileSync(join(ROOT, 'skills', 'master', 'scripts', 'terminal.mjs'), join(v2, 'skills', 'master', 'scripts', 'terminal.mjs'));
  assert.equal(viaShim(s, 'terminal.mjs', ['open', '/w', 'x'], { ONSCOPE_OSASCRIPT: '/usr/bin/true' }).status, 0);
  assert.equal(viaShim(s, 'terminal.mjs', ['open', '/w', 'x'], { ONSCOPE_OSASCRIPT: '/usr/bin/false' }).status, 1);
  // A project install listed first is passed over for the user one.
  writeRecord(s, { 'onscope@onscope': [{ scope: 'project', installPath: v1 }, { scope: 'user', installPath: v2 }] });
  assert.match(viaShim(s, 'worker.mjs', []).stdout, /^2\.0\.0 /);
  // Also across marketplaces: a project install under a key listed first is passed over for a user one under another.
  writeRecord(s, { 'onscope@dev': [{ scope: 'project', installPath: v1 }], 'onscope@onscope': [{ scope: 'user', installPath: v2 }] });
  assert.match(viaShim(s, 'worker.mjs', []).stdout, /^2\.0\.0 /);
  // A target killed by a signal ends the shim the same way: it runs in the shim's own process.
  writeFileSync(join(v2, 'skills', 'map', 'scripts', 'map.mjs'), "process.kill(process.pid, 'SIGTERM');\n");
  const killed = viaShim(s, 'map.mjs', []);
  assert.equal(killed.signal, 'SIGTERM');
});

test('a shim with no installed onscope fails with one clear line and runs nothing', () => {
  const s = setup();
  const v1 = fakeVersion(s, '1.0.0');
  // An install outside CFG/plugins, or one without worker.mjs, does not count.
  const outside = join(s.env.HOME, 'elsewhere');
  mkdirSync(join(outside, 'skills', 'master', 'scripts'), { recursive: true });
  writeFileSync(join(outside, 'skills', 'master', 'scripts', 'worker.mjs'), 'console.log("ran"); process.exit(0);\n');
  const empty = join(s.env.CLAUDE_CONFIG_DIR, 'plugins', 'cache', 'onscope', 'onscope', 'empty');
  mkdirSync(empty, { recursive: true });
  const records = [null, '{not json', { 'other@onscope': [{ scope: 'user', installPath: v1 }] }, { 'onscope@onscope': [{ scope: 'user', installPath: outside }] }, { 'onscope@onscope': [{ scope: 'user', installPath: 'relative/path' }, { scope: 'user', installPath: empty }] }];
  for (const rec of records) {
    if (rec !== null) writeRecord(s, rec);
    const r = viaShim(s, 'worker.mjs', ['--who', 'x']);
    assert.equal(r.status, 1, JSON.stringify(rec));
    assert.equal(r.stdout, '', 'nothing ran');
    assert.match(r.stderr, /^onscope: onscope is not installed in .*cfg \(no onscope@… entry in .*installed_plugins\.json whose folder holds it\)\. Install or enable the onscope plugin, then open the master again\.\n$/);
  }
  // A copy under any other name runs nothing.
  writeRecord(s, { 'onscope@onscope': [{ scope: 'user', installPath: v1 }] });
  writeFileSync(join(s.data, 'bin', 'restart.mjs'), SHIM);
  const r = viaShim(s, 'restart.mjs', []);
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /runs only worker\.mjs, map\.mjs, terminal\.mjs, push-grant\.mjs, kill-grant\.mjs through this file, not restart\.mjs/);
});

test('in the master, an older onscope folder still in the cache is refused; the shim runs the installed one', () => {
  const s = setup();
  const cache = join(s.env.CLAUDE_CONFIG_DIR, 'plugins', 'cache', 'onscope', 'onscope');
  // The old version: a real copy of this onscope in the cache, as an update leaves it.
  const old = join(cache, '0.0.1');
  mkdirSync(old, { recursive: true });
  for (const d of ['scripts', 'skills', 'rules', 'package.json']) assert.equal(spawnSync('cp', ['-R', join(ROOT, d), old]).status, 0);
  const installed = join(cache, '9.9.9');
  symlinkSync(ROOT, installed);
  writeRecord(s, { 'onscope@onscope': [{ scope: 'user', installPath: installed, version: '9.9.9' }] });
  const env = { ...s.env, ...s.settings().env };
  const args = ['--repo', s.desk, '--name', 'x', '--domain', 'd', '--destination', 'y'];
  const direct = spawnSync(process.execPath, [join(old, 'skills', 'master', 'scripts', 'worker.mjs'), ...args], { env, cwd: s.desk, encoding: 'utf8' });
  assert.equal(direct.status, 1);
  assert.match(direct.stderr, /this is onscope from .*0\.0\.1, not the installed version \(.*9\.9\.9\)\. Run worker\.mjs only as: node .*\/bin\/worker\.mjs/);
  // Through the shim the installed worker.mjs runs and takes the settings as current (it stops later, on the repo).
  const shim = viaShim(s, 'worker.mjs', args, s.settings().env);
  assert.equal(shim.status, 1);
  assert.doesNotMatch(shim.stderr, /not the installed version|differs from what onscope generates|not an onscope master/, shim.stderr);
  assert.match(shim.stderr, /^onscope worker: /);
  // An older version's --master-settings (an older master's session start runs it) refuses, so it never writes its
  // older shims over the installed version's; that session start says so and leaves the file.
  const before = readFileSync(s.file, 'utf8');
  writeFileSync(join(s.data, 'bin', 'map.mjs'), SHIM + '// newer\n');
  const oldMs = spawnSync(process.execPath, [join(old, 'skills', 'master', 'scripts', 'worker.mjs'), '--master-settings'], { env: s.env, cwd: s.desk, encoding: 'utf8' });
  assert.equal(oldMs.status, 1);
  assert.match(oldMs.stderr, /not the installed version/);
  const ctx = start(s, s.desk, { ...s.settings().env, CLAUDE_PLUGIN_ROOT: old });
  assert.match(ctx, /This master runs onscope from .*0\.0\.1, not the installed version \(.*9\.9\.9\), so the master settings were left as they are/);
  assert.equal(readFileSync(s.file, 'utf8'), before);
  assert.equal(readFileSync(join(s.data, 'bin', 'map.mjs'), 'utf8'), SHIM + '// newer\n');
});

test('a data folder linked outside the config folder: the settings name the link, and the shim finds onscope through it', () => {
  const home = realpathSync(tempDir());
  const cfg = join(home, 'cfg');
  const desk = join(home, 'desk');
  for (const d of [join(home, 'bin'), join(home, 'elsewhere', 'onscope'), cfg, desk]) mkdirSync(d, { recursive: true });
  writeFileSync(join(home, 'bin', 'claude'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(home, 'bin', 'claude'), 0o755);
  const data = join(cfg, 'onscope');
  symlinkSync(join(home, 'elsewhere', 'onscope'), data);
  const s = { env: { HOME: home, CLAUDE_CONFIG_DIR: cfg, PATH: `${join(home, 'bin')}:${process.env.PATH}` }, data, desk };
  const ms = spawnSync(process.execPath, [WORKER, '--master-settings'], { env: s.env, cwd: desk, encoding: 'utf8' });
  assert.equal(ms.status, 0, ms.stderr);
  const m = JSON.parse(readFileSync(join(data, 'master-settings.json'), 'utf8'));
  assert.equal(m.permissions.allow[0], `Bash(node ${join(data, 'bin', 'worker.mjs')} *)`, 'the link, not its target');
  const v1 = fakeVersion(s, '1.0.0');
  writeRecord(s, { 'onscope@onscope': [{ scope: 'user', installPath: v1 }] });
  assert.equal(viaShim(s, 'worker.mjs', ['--who', 'x']).stdout, `1.0.0 worker.mjs --who x ${v1}\n`);
});

test('in the master, current settings with an out-of-date shim are rewritten', () => {
  const s = setup();
  const fresh = s.settings();
  writeFileSync(join(s.data, 'bin', 'map.mjs'), '// an older shim\n');
  const installed = join(s.env.CLAUDE_CONFIG_DIR, 'plugins', 'cache', 'onscope', 'onscope', '9.9.9');
  mkdirSync(join(installed, '..'), { recursive: true });
  symlinkSync(ROOT, installed);
  assert.match(start(s, s.desk, { ...fresh.env, CLAUDE_PLUGIN_ROOT: installed }), /master settings were rewritten/);
  assert.equal(readFileSync(join(s.data, 'bin', 'map.mjs'), 'utf8'), SHIM);
  assert.doesNotMatch(start(s, s.desk, { ...fresh.env, CLAUDE_PLUGIN_ROOT: installed }), /rewritten/);
});

// #829: an Orca chat (Orca 1.4.284 runs Claude Code there with CLAUDE_CODE_ENTRYPOINT=orca and ORCA_STRUCTURED_SESSION
// set, which lib/orca.mjs inOrcaSession reads as any non-empty value, and sets TERM_PROGRAM=Orca only in its terminal
// tabs) is in Orca too: --open asks Orca for a tab, never Terminal.app.
// The fake Orca CLI is a /bin/sh script (worker.mjs runs Orca's under env -i); the fake osascript logs a Terminal window.
test('--open from an Orca chat (no TERM_PROGRAM=Orca) opens the master in a new Orca tab, not a Terminal window', () => {
  const s = setup();
  const bin = join(s.env.HOME, 'bin');
  writeFileSync(join(bin, 'orca'), `#!/bin/sh\nprintf '%s ' "$@" >> "$(dirname "$0")/orca-calls.log"\nprintf '{"ok":true,"result":{"terminal":{"handle":"term_1"}}}\\n'\n`);
  writeFileSync(join(bin, 'osascript'), `#!/bin/sh\necho window >> "$(dirname "$0")/osa-calls.log"\nexit 1\n`);
  for (const f of ['orca', 'osascript']) chmodSync(join(bin, f), 0o755);
  const chat = { ...s.env, TERM_PROGRAM: '', __CFBundleIdentifier: 'com.stablyai.orca', CMUX_SOCKET_PATH: '', TMUX: '', ONSCOPE_MASTER: '', ONSCOPE_ORCA_CLI: join(bin, 'orca'), ONSCOPE_OSASCRIPT: join(bin, 'osascript'), ONSCOPE_MASTER_WAIT_MS: '1000' };
  const r = spawnSync(process.execPath, [WORKER, '--master-settings', '--open'], { env: { ...chat, CLAUDE_CODE_ENTRYPOINT: 'orca', ORCA_STRUCTURED_SESSION: '1' }, cwd: s.desk, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /opened the master in a new Orca tab, "onscope master"/);
  assert.match(readFileSync(join(bin, 'orca-calls.log'), 'utf8'), /^terminal create /);
  assert.throws(() => readFileSync(join(bin, 'osa-calls.log')), /ENOENT/, 'no Terminal window');
  // A plain session outside Orca still never asks Orca.
  rmSync(join(bin, 'orca-calls.log'), { force: true });
  const plain = spawnSync(process.execPath, [WORKER, '--master-settings', '--open'], { env: { ...chat, CLAUDE_CODE_ENTRYPOINT: 'cli', __CFBundleIdentifier: 'com.apple.Terminal' }, cwd: s.desk, encoding: 'utf8' });
  assert.equal(plain.status, 0, plain.stderr);
  assert.equal(readFileSync(join(bin, 'osa-calls.log'), 'utf8'), 'window\n', 'a Terminal window was asked for instead');
  assert.throws(() => readFileSync(join(bin, 'orca-calls.log')), /ENOENT/, 'no Orca call outside Orca');
});

// #829's two smaller points: with no claude on PATH (a session in Orca's bundled claude) the refusal says that claude
// is not usable and what to install; run from the marketplace clone with no onscope installed, it says to install it.
test('--master-settings with no claude on PATH says the session\'s own claude is not usable and what to install', () => {
  const s = setup();
  const bare = join(s.env.HOME, 'bare');
  mkdirSync(bare);
  for (const t of ['git', 'node']) symlinkSync(spawnSync('sh', ['-c', `command -v ${t}`], { encoding: 'utf8' }).stdout.trim(), join(bare, t));
  const r = spawnSync(process.execPath, [WORKER, '--master-settings', '--open'], { env: { ...s.env, PATH: bare, ONSCOPE_MASTER: '', CLAUDE_CODE_ENTRYPOINT: 'orca' }, cwd: s.desk, encoding: 'utf8' });
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /ต้องติดตั้ง claude \(https:\/\/code\.claude\.com\/docs\/en\/setup\): onscope starts its workers, and a master it opens in a new tab, with the claude on PATH, and the claude this session runs in \(Orca's bundled one\) is not on PATH, so it cannot be used\. Install Claude Code, or if it is installed in a folder this PATH lacks \(the native installer uses ~\/\.local\/bin\), put that folder on PATH/);
  // #892: Orca's name only for an Orca session; another app's session (the desktop app, a CLI) gets the rest alone.
  for (const entry of ['claude-desktop', 'cli']) {
    const other = spawnSync(process.execPath, [WORKER, '--master-settings', '--open'], { env: { ...s.env, PATH: bare, ONSCOPE_MASTER: '', CLAUDE_CODE_ENTRYPOINT: entry }, cwd: s.desk, encoding: 'utf8' });
    assert.equal(other.status, 1, other.stdout);
    assert.match(other.stderr, /: onscope starts its workers, and a master it opens in a new tab, with the claude on PATH, and the claude this session runs in is not on PATH/, entry);
    assert.doesNotMatch(other.stderr, /Orca/, entry);
  }
  // #892: only the "not on PATH" refusal gets the sentence; which's other refusal (a claude inside the working folder) keeps its own.
  const planted = join(s.desk, 'tools');
  mkdirSync(planted);
  writeFileSync(join(planted, 'claude'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(planted, 'claude'), 0o755);
  const inside = spawnSync(process.execPath, [WORKER, '--master-settings', '--open'], { env: { ...s.env, PATH: `${planted}:${bare}`, ONSCOPE_MASTER: '', CLAUDE_CODE_ENTRYPOINT: 'orca' }, cwd: s.desk, encoding: 'utf8' });
  assert.equal(inside.status, 1, inside.stdout);
  assert.match(inside.stderr, /claude on PATH is \S+, inside the working folder \S+; onscope does not run a tool from there\. Take that folder off PATH\n$/);
  assert.doesNotMatch(inside.stderr, /not on PATH|Orca/);
  // Outside any Claude session there is no session's claude to name.
  const shell = spawnSync(process.execPath, [WORKER, '--master-settings'], { env: { ...s.env, PATH: bare, ONSCOPE_MASTER: '' }, cwd: s.desk, encoding: 'utf8' });
  assert.equal(shell.status, 1, shell.stdout);
  assert.equal(shell.stderr, 'onscope worker: ต้องติดตั้ง claude (https://code.claude.com/docs/en/setup)\n');
});

test('worker.mjs run from the marketplace clone with no onscope installed says to install onscope@onscope first', () => {
  const s = setup();
  const clone = join(s.env.CLAUDE_CONFIG_DIR, 'plugins', 'marketplaces', 'onscope');
  mkdirSync(clone, { recursive: true });
  for (const d of ['scripts', 'skills', 'rules', 'package.json']) assert.equal(spawnSync('cp', ['-R', join(ROOT, d), clone]).status, 0);
  const r = spawnSync(process.execPath, [join(clone, 'skills', 'master', 'scripts', 'worker.mjs'), '--master-settings'], { env: s.env, cwd: s.desk, encoding: 'utf8' });
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /not the installed version\. Install onscope first \(claude plugin install onscope@onscope\)/);
});

// A fake Orca CLI that refuses (Orca not running) and a fake osascript that logs each Terminal window asked for.
function refusingOrca(s) {
  const bin = join(s.env.HOME, 'bin');
  writeFileSync(join(bin, 'orca'), `#!/bin/sh\nprintf '{"ok":false,"error":{"code":"runtime_unavailable","message":"Orca is not running"}}\\n'\nexit 1\n`);
  writeFileSync(join(bin, 'osascript'), `#!/bin/sh\necho window >> "$(dirname "$0")/osa-calls.log"\nexit 0\n`);
  for (const f of ['orca', 'osascript']) chmodSync(join(bin, f), 0o755);
  return bin;
}

// #829 review: from an Orca chat, an Orca that refuses (not running, its CLI missing) opens nothing else: the master
// open says why and prints the start line; never a Terminal window. (--trust keeps its Terminal fallback.)
test('--open from an Orca chat with Orca refusing opens no Terminal window and says Orca refused', () => {
  const s = setup();
  const bin = refusingOrca(s);
  const env = { ...s.env, TERM_PROGRAM: '', CMUX_SOCKET_PATH: '', TMUX: '', ONSCOPE_MASTER: '', CLAUDE_CODE_ENTRYPOINT: 'orca', ORCA_STRUCTURED_SESSION: '1', ONSCOPE_ORCA_CLI: join(bin, 'orca'), ONSCOPE_OSASCRIPT: join(bin, 'osascript'), ONSCOPE_MASTER_WAIT_MS: '1000' };
  const r = spawnSync(process.execPath, [WORKER, '--master-settings', '--open'], { env, cwd: s.desk, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /started no master: Orca refused to open a tab \(orca terminal create failed: Orca is not running\)\.\nstart the master in .* with: claude /);
  assert.doesNotMatch(r.stdout, /Terminal window|Terminal reported/);
  assert.throws(() => readFileSync(join(bin, 'osa-calls.log')), /ENOENT/, 'no Terminal window');
});

// #892 round 2: the master open's orcaOnly covers a real Orca terminal tab (TERM_PROGRAM=Orca) too: a refusal there opens
// no Terminal window either. And a refusal never waits for a late master: one named onscope-master that shows up is no
// sign Terminal ran the line (no Terminal was asked), so the answer still says Orca refused, at once.
test('--open from an Orca tab with Orca refusing opens no Terminal window; a refusal never reads a late master as Terminal\'s', () => {
  const s = setup();
  const bin = refusingOrca(s);
  const env = { ...s.env, TERM_PROGRAM: 'Orca', CLAUDE_CODE_ENTRYPOINT: 'cli', CMUX_SOCKET_PATH: '', TMUX: '', ONSCOPE_MASTER: '', ONSCOPE_ORCA_CLI: join(bin, 'orca'), ONSCOPE_OSASCRIPT: join(bin, 'osascript'), ONSCOPE_MASTER_WAIT_MS: '30000' };
  const tab = spawnSync(process.execPath, [WORKER, '--master-settings', '--open'], { env, cwd: s.desk, encoding: 'utf8', timeout: 25_000 });
  assert.equal(tab.status, 0, tab.stderr);
  assert.match(tab.stdout, /started no master: Orca refused to open a tab \(orca terminal create failed: Orca is not running\)\.\nstart the master in .* with: claude /);
  assert.throws(() => readFileSync(join(bin, 'osa-calls.log')), /ENOENT/, 'no Terminal window from an Orca tab');
  // A live session named onscope-master, started after this open began (this test's own pid keeps it live).
  mkdirSync(join(s.env.CLAUDE_CONFIG_DIR, 'sessions'), { recursive: true });
  writeFileSync(join(s.env.CLAUDE_CONFIG_DIR, 'sessions', 'late.json'), JSON.stringify({ sessionId: 'late-master', pid: process.pid, kind: 'interactive', name: 'onscope-master', startedAt: Date.now() + 60_000 }));
  const began = Date.now();
  const late = spawnSync(process.execPath, [WORKER, '--master-settings', '--open'], { env, cwd: s.desk, encoding: 'utf8', timeout: 25_000 });
  assert.equal(late.status, 0, late.stderr || String(late.error));
  assert.match(late.stdout, /started no master: Orca refused to open a tab/);
  assert.doesNotMatch(late.stdout, /Terminal reported/);
  assert.ok(Date.now() - began < 20_000, 'no wait for a late master after a refusal');
});
