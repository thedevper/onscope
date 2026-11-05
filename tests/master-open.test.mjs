import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { masterStartLine, modeFlags } from '../scripts/lib/master.mjs';
import { ROOT, run, tempDir } from './helpers.mjs';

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
  const res = run('scripts/session-start.mjs', { env: { ...s.env, ...env }, cwd, input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'sid', cwd }) });
  assert.equal(res.code, 0, res.stderr);
  return JSON.parse(res.stdout).hookSpecificOutput.additionalContext;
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
  const hook = join(ROOT, 'scripts', 'session-start.mjs');
  const parent = `require('child_process').spawnSync(process.execPath,[process.env.HOOK],{stdio:'inherit'})`;
  const under = (settings) => {
    const res = spawnSync(claude, ['-e', parent, '--', '--settings', settings], {
      env: { ...s.env, ...fresh.env, HOOK: hook },
      cwd: s.desk,
      encoding: 'utf8',
      input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'resume', session_id: 'sid', cwd: s.desk }),
    });
    assert.equal(res.status, 0, res.stderr);
    return JSON.parse(res.stdout).hookSpecificOutput.additionalContext;
  };
  const ctx = under(copy);
  assert.match(ctx, /started with settings from another onscope version/);
  assert.ok(ctx.includes(`Run worker.mjs only as: node ${WORKER}`), ctx.slice(-400));
  assert.doesNotMatch(under(s.file), /another onscope version/, 'started with the current settings: nothing said');
});
