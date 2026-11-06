import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
  const old = JSON.parse(JSON.stringify(fresh).replaceAll(WORKER, '/cache/onscope/0.1.26/skills/master/scripts/worker.mjs'));
  writeFileSync(s.file, JSON.stringify(old));
  // Run as the installed plugin: Claude Code passes a root under CFG/plugins (here a link to this repo).
  const installed = join(s.env.CLAUDE_CONFIG_DIR, 'plugins', 'cache', 'onscope', 'onscope', '9.9.9');
  mkdirSync(join(installed, '..'), { recursive: true });
  symlinkSync(ROOT, installed);
  const ctx = start(s, s.desk, { ...fresh.env, CLAUDE_PLUGIN_ROOT: installed });
  assert.match(ctx, /master settings were rewritten for this version/);
  // A bare node, found on PATH (the allow rules name it so), never a recorded path.
  assert.ok(ctx.includes(`Run worker.mjs only as: node ${WORKER}`), ctx.slice(-400));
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
  const old = JSON.stringify(fresh).replaceAll(WORKER, '/cache/onscope/0.1.26/skills/master/scripts/worker.mjs');
  writeFileSync(s.file, old);
  const ctx = start(s, s.desk, { ...fresh.env });
  assert.match(ctx, /not the installed plugin, so the master settings were left as they are/);
  assert.equal(readFileSync(s.file, 'utf8'), old);
});

test('a master restored with an older settings copy is told so, though the settings file is current', () => {
  const s = setup();
  const fresh = s.settings();
  const copy = join(s.data, 'restored-copy.json');
  writeFileSync(copy, JSON.stringify(fresh).replaceAll(WORKER, '/cache/onscope/0.1.26/skills/master/scripts/worker.mjs'));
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
  assert.match(ctx, /started with settings from another onscope version/);
  assert.ok(ctx.includes(`Run worker.mjs only as: node ${WORKER}`), ctx.slice(-400));
  assert.doesNotMatch(under(s.file), /another onscope version/, 'started with the current settings: nothing said');
});

// The master's env inside tmux, with a fake tmux that names this run's restart.mjs as the pane's process
// and runs `respawn` for respawn-pane.
function fakeTmux(s, masterEnv, respawn) {
  const tmux = join(s.env.HOME, 'bin', 'tmux');
  writeFileSync(tmux, `#!/bin/sh\n[ "$1" = show-environment ] && exit 0\n[ "$1" = display-message ] && { echo "$PPID"; exit 0; }\n${respawn}\n`);
  chmodSync(tmux, 0o755);
  return { ...s.env, ...masterEnv, TMUX: '/tmp/tmux-501/default,7,0', TMUX_PANE: '%4', CLAUDE_CODE_SESSION_ID: '6f1c2d3e-0000-4000-8000-00000000abcd', ONSCOPE_TMUX: tmux };
}

// 2026-11-06: each onscope update took two master restarts: the first one's session start rewrote the settings
// only after the master had loaded the old file. restart.mjs --self now writes them before the respawn.
test('one master restart after an update: --self writes the installed version\'s settings first, and the session start then finds nothing to rewrite', () => {
  const s = setup();
  const fresh = s.settings();
  const old = JSON.stringify(fresh).replaceAll(WORKER, '/cache/onscope/0.1.26/skills/master/scripts/worker.mjs');
  writeFileSync(s.file, old);
  const installed = join(s.env.CLAUDE_CONFIG_DIR, 'plugins', 'cache', 'onscope', 'onscope', '9.9.9');
  mkdirSync(join(installed, '..'), { recursive: true });
  symlinkSync(ROOT, installed);
  writeFileSync(join(s.env.CLAUDE_CONFIG_DIR, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'onscope@onscope': [{ scope: 'user', installPath: installed, version: '9.9.9' }] } }));
  // respawn-pane ends restart.mjs, as -k ends the master; run as the installed plugin.
  const env = { ...fakeTmux(s, fresh.env, 'kill $PPID'), CLAUDE_PLUGIN_ROOT: installed };
  const dry = run('skills/master/scripts/restart.mjs', { args: ['--self', '--dry-run'], env });
  assert.match(dry.stdout, /note: would write the master settings first: node .*9\.9\.9\/skills\/master\/scripts\/worker\.mjs --master-settings/);
  assert.equal(readFileSync(s.file, 'utf8'), old, 'a dry run writes nothing');
  const r = run('skills/master/scripts/restart.mjs', { args: ['--self'], env });
  assert.equal(r.code, null, `ended by tmux: ${r.stdout}${r.stderr}`);
  assert.doesNotMatch(r.stdout, /note: (no installed onscope|the master settings could not|this runs onscope)/, 'no note about the settings write');
  assert.deepEqual(s.settings(), fresh, 'written before the respawn');
  // tmux refuses: the running master keeps the file its own worker.mjs checks against.
  writeFileSync(s.file, old);
  fakeTmux(s, fresh.env, 'exit 1');
  const refused = run('skills/master/scripts/restart.mjs', { args: ['--self'], env });
  assert.match(refused.stdout, /failed: tmux refused/);
  assert.deepEqual(s.settings(), JSON.parse(old), 'put back');
  // A newer write while tmux ran (session start, another --master-settings) is kept, never put back over.
  writeFileSync(s.file, old);
  const newer = JSON.stringify({ ...fresh, newer: true });
  fakeTmux(s, fresh.env, `printf '%s' '${newer}' > '${s.file}'; exit 1`);
  const raced = run('skills/master/scripts/restart.mjs', { args: ['--self'], env });
  assert.match(raced.stdout, /note: the master settings were not put back \(.*changed while it was being written/);
  assert.equal(readFileSync(s.file, 'utf8'), newer);
  writeFileSync(s.file, old);
  fakeTmux(s, fresh.env, 'exit 1');
  // A dev copy (not under the config dir's plugins folder) leaves the settings alone, as session start does.
  const dev = run('skills/master/scripts/restart.mjs', { args: ['--self'], env: { ...env, CLAUDE_PLUGIN_ROOT: ROOT } });
  assert.match(dev.stdout, /note: this runs onscope from .*, not the installed plugin, so the master settings were left as they are/);
  assert.equal(readFileSync(s.file, 'utf8'), old);
  fakeTmux(s, fresh.env, 'kill $PPID');
  assert.equal(run('skills/master/scripts/restart.mjs', { args: ['--self'], env }).code, null);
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
  assert.doesNotMatch(ctx, /rewritten|another onscope version|master can be restarted/);
  assert.deepEqual(s.settings(), fresh);
});

test('restart --self without master settings says so in its one line, never a crash', () => {
  const s = setup();
  const env = fakeTmux(s, s.settings().env, 'exit 1');
  writeFileSync(s.file, '');
  const r = run('skills/master/scripts/restart.mjs', { args: ['--self', '--dry-run'], env: { ...env, ONSCOPE_MASTER: join(s.env.HOME, 'no-data') } });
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
  const self = () => run('skills/master/scripts/restart.mjs', { args: ['--self'], env });
  assert.match(self().stdout, /note: no installed onscope was found, so the master settings were left as they are; if they are from another version/);
  const record = join(s.env.CLAUDE_CONFIG_DIR, 'plugins', 'installed_plugins.json');
  mkdirSync(join(record, '..'), { recursive: true });
  writeFileSync(record, '{not json');
  assert.match(self().stdout, /note: no installed onscope was found/);
  // An install whose worker.mjs fails; a project install listed first is passed over for the user one.
  const broken = join(s.env.HOME, 'broken');
  mkdirSync(join(broken, 'skills', 'master', 'scripts'), { recursive: true });
  writeFileSync(join(broken, 'skills', 'master', 'scripts', 'worker.mjs'), "process.stderr.write('onscope worker: boom\\n'); process.exit(1);\n");
  writeFileSync(record, JSON.stringify({ version: 2, plugins: { 'onscope@onscope': [{ scope: 'project', installPath: ROOT }, { scope: 'user', installPath: broken }] } }));
  const r = self();
  assert.match(r.stdout, /note: the master settings could not be written \(onscope worker: boom\); if they are from another version, its session start rewrites them and a second restart loads them/);
  assert.equal(readFileSync(s.file, 'utf8'), before);
});
