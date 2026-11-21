// The role done-checks (dev-app app.mjs, dev-backend backend.mjs, dev-web build.mjs): a step that hit its timeout is
// failed, never passed, even when the runner exits 0 on the timeout's SIGTERM, as a shell wrapper such as flutter can
// (#479). dev-ops ops.mjs already fails a timed-out tool on r.error: tests/dev-ops/ops.test.mjs ("a hung tool ...").
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { run, tempDir } from './helpers.mjs';

// A runner that hangs and exits 0 on SIGTERM; the trap stops its sleep, so no process is left behind.
const HANGS = '#!/bin/sh\ntrap \'kill $! 2>/dev/null; exit 0\' TERM\n/bin/sleep 30 & wait\n';

const hanging = (...names) => {
  const bin = tempDir('onscope-check-timeout-bin-');
  for (const n of names) {
    writeFileSync(join(bin, n), HANGS);
    chmodSync(join(bin, n), 0o755);
  }
  return bin;
};

const repo = (files) => {
  const dir = tempDir('onscope-check-timeout-repo-');
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), body);
  }
  return dir;
};

const check = (script, cwd, bin) => {
  const home = tempDir('onscope-check-timeout-home-');
  const r = run(script, { args: ['check', '--timeout', '0.01'], cwd, env: { PATH: `${bin}:${process.env.PATH}`, HOME: home, npm_config_cache: join(home, '.npm') } });
  return { code: r.code, json: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr };
};

const timedOut = (r, steps) => {
  assert.equal(r.code, 1, JSON.stringify(r.json) + r.stderr);
  assert.equal(r.json.ok, false);
  assert.ok(steps.length > 0);
  for (const s of steps) {
    assert.equal(s.status, 'failed', JSON.stringify(s));
    assert.equal(s.code, 0, 'the runner exited 0 on SIGTERM: the case #479 is about, not a kill before its trap was set');
    assert.match(s.why, /timed out after 0\.01 min/);
  }
};

test('dev-app check: a flutter step that times out and exits 0 on SIGTERM is failed, not passed', () => {
  const bin = hanging('flutter', 'dart');
  const dir = repo({ 'pubspec.yaml': 'name: tasks\ndependencies:\n  flutter:\n    sdk: flutter\n', 'lib/main.dart': 'void main() {}\n', 'test/a_test.dart': 'void main() {}\n' });
  const r = check('plugins/dev-app/scripts/app.mjs', dir, bin);
  timedOut(r, r.json.steps);
  assert.ok(r.json.steps.every((s) => s.tests === undefined), 'a timed-out step is no "no tests" step');
});

test('dev-backend check: a go step that times out and exits 0 on SIGTERM is failed, not passed', () => {
  const bin = hanging('go');
  const dir = repo({ 'go.mod': 'module example.test/api\n\ngo 1.24\n' });
  const r = check('plugins/dev-backend/scripts/backend.mjs', dir, bin);
  timedOut(r, r.json.steps.filter((s) => s.ecosystem === 'go' && s.command));
});

test('dev-web check: a test script that times out and exits 0 on SIGTERM is failed, not passed', () => {
  const bin = hanging('npm');
  const dir = repo({ 'package.json': JSON.stringify({ scripts: { test: 'node --test' } }) });
  const r = check('plugins/dev-web/scripts/build.mjs', dir, bin);
  timedOut(r, r.json.steps.filter((s) => s.script));
});
