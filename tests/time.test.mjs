import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';

// isoLocal in a child process, so TZ applies from the start.
const isoIn = (tz, ms) => {
  const code = `import(${JSON.stringify(join(ROOT, 'scripts', 'lib', 'time.mjs'))}).then((m) => process.stdout.write(m.isoLocal(${ms})))`;
  const res = spawnSync(process.execPath, ['-e', code], { env: { PATH: process.env.PATH, TZ: tz }, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  return res.stdout;
};

test('isoLocal gives full ISO time to the second with the local offset', () => {
  assert.equal(isoIn('Asia/Bangkok', Date.parse('2026-11-01T03:15:00.987Z')), '2026-11-01T10:15:00+07:00');
  assert.equal(isoIn('UTC', Date.parse('2026-11-01T03:15:00Z')), '2026-11-01T03:15:00+00:00');
  assert.equal(isoIn('Asia/Kolkata', Date.parse('2026-01-15T00:00:00Z')), '2026-01-15T05:30:00+05:30');
  assert.equal(isoIn('America/St_Johns', Date.parse('2026-01-15T12:00:00Z')), '2026-01-15T08:30:00-03:30');
  assert.equal(isoIn('America/Los_Angeles', Date.parse('2026-01-15T07:59:59Z')), '2026-01-14T23:59:59-08:00');
});

test('the registry, the broker and safety.mjs use the one isoLocal in scripts/lib/time.mjs', () => {
  const src = (p) => readFileSync(join(ROOT, p), 'utf8');
  for (const p of ['scripts/broker.mjs', 'skills/master/scripts/registry.mjs', 'scripts/safety.mjs']) {
    assert.doesNotMatch(src(p), /getTimezoneOffset/, `${p} keeps its own copy`);
  }
  assert.match(src('scripts/broker.mjs'), /from '\.\/lib\/time\.mjs'/);
  // The broker imports only scripts/lib, so no load-time throw elsewhere can skip its deny catch.
  for (const m of src('scripts/broker.mjs').matchAll(/from '([^']+)'/g)) assert.match(m[1], /^(node:|\.\/lib\/)/, m[1]);
});
