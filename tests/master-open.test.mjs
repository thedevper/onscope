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
  const ctx = start(s, s.desk, { ...fresh.env });
  assert.match(ctx, /master settings were rewritten for this version/);
  assert.ok(ctx.includes(`${process.execPath} ${WORKER}`));
  assert.deepEqual(s.settings(), fresh);
  assert.doesNotMatch(start(s, s.desk, { ...fresh.env }), /rewritten/, 'up to date: nothing said');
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
  assert.ok(ctx.includes(`${process.execPath} ${WORKER}`));
  assert.doesNotMatch(under(s.file), /another onscope version/, 'started with the current settings: nothing said');
});
