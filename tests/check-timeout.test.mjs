// The role done-checks (dev-app app.mjs, dev-backend backend.mjs, dev-web build.mjs): a step that hit its timeout is
// failed, never passed, even when the runner exits 0 on the timeout's SIGTERM, as a shell wrapper such as flutter can
// (#479). dev-ops ops.mjs already fails a timed-out tool on r.error: tests/dev-ops/ops.test.mjs ("a hung tool ...").
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { run, tempDir } from './helpers.mjs';

// A runner that hangs and exits 0 on SIGTERM; the trap stops its sleep, so no process is left behind. Once its trap is
// set it writes its command line (as the check reports it) to $READY: on a loaded machine the check's 0.6 s timeout can
// kill the shell before it reaches the trap (code null, #495), a run that never put the #479 case to the check.
const HANGS = '#!/bin/sh\ntrap \'kill $! 2>/dev/null; exit 0\' TERM\necho "${0##*/} $*" >> "$READY"\n/bin/sleep 30 & wait\n';
const TRIES = 5;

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

// Runs the check again, at most TRIES times, only while a picked step was killed before its runner set its trap: code
// null and no READY line for its command. Any other run is returned and asserted as it is, so a timed-out step reported
// passed fails on its first run.
const check = (script, cwd, bin, pick = (json) => json.steps) => {
  const home = tempDir('onscope-check-timeout-home-');
  const ready = join(home, 'ready');
  let early;
  for (let i = 0; i < TRIES; i++) {
    writeFileSync(ready, '');
    const r = run(script, { args: ['check', '--timeout', '0.01'], cwd, env: { PATH: `${bin}:${process.env.PATH}`, HOME: home, npm_config_cache: join(home, '.npm'), READY: ready } });
    const json = r.stdout ? JSON.parse(r.stdout) : null;
    const steps = json ? pick(json) : [];
    const set = readFileSync(ready, 'utf8').split('\n');
    early = steps.filter((s) => s.code === null && !set.includes(s.command));
    if (!early.length) return { code: r.code, json, stderr: r.stderr, steps };
  }
  assert.fail(`in ${TRIES} runs the timeout killed a runner before its trap each time, last: ${JSON.stringify(early)}`);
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
  timedOut(r, r.steps);
  assert.ok(r.json.steps.every((s) => s.tests === undefined), 'a timed-out step is no "no tests" step');
});

test('dev-backend check: a go step that times out and exits 0 on SIGTERM is failed, not passed', () => {
  const bin = hanging('go');
  const dir = repo({ 'go.mod': 'module example.test/api\n\ngo 1.24\n' });
  const r = check('plugins/dev-backend/scripts/backend.mjs', dir, bin, (json) => json.steps.filter((s) => s.ecosystem === 'go' && s.command));
  timedOut(r, r.steps);
});

test('dev-web check: a test script that times out and exits 0 on SIGTERM is failed, not passed', () => {
  const bin = hanging('npm');
  const dir = repo({ 'package.json': JSON.stringify({ scripts: { test: 'node --test' } }) });
  const r = check('plugins/dev-web/scripts/build.mjs', dir, bin, (json) => json.steps.filter((s) => s.script));
  timedOut(r, r.steps);
});
