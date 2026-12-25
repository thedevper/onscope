// The role done-checks (dev's app, backend and web check; dev-ops check --trusted, which builds images; qa's cli run) wait for a
// heavy-check slot like a whole npm test does (#481), through each plugin's scripts/lib/slot.mjs.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test as nodeTest } from 'node:test';
import { readStarts } from '../scripts/lib/sessions.mjs';
import { endChild, ROOT, tempDir } from './helpers.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// A test that never settles fails at its timeout instead of holding the suite (#488). Its first after hook ends the
// processes it started (t.kids), so they are gone before any of its temp dirs is removed.
const test = (name, fn) =>
  nodeTest(name, { timeout: 60_000 }, (t) => {
    t.kids = [];
    t.after(() => Promise.all(t.kids.map(endChild)));
    return fn(t);
  });

async function until(fn, what, ms = 20000) {
  for (const deadline = Date.now() + ms; Date.now() < deadline; await wait(25)) if (fn()) return;
  assert.fail(`timed out waiting for: ${what}`);
}

// Tools that pass at once, so a check that got its slot ends quickly.
const passing = (...names) => {
  const bin = tempDir('onscope-slot-roles-bin-');
  for (const n of names) {
    writeFileSync(join(bin, n), '#!/bin/sh\nexit 0\n');
    chmodSync(join(bin, n), 0o755);
  }
  return bin;
};

const repo = (files) => {
  const dir = tempDir('onscope-slot-roles-repo-');
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), body);
  }
  return dir;
};

const webRepo = () => repo({ 'package.json': JSON.stringify({ scripts: { test: 'node --test' } }) });

// A machine whose one slot (limit 1) is held by a live process of another check.
function fullMachine(t) {
  const home = tempDir('onscope-slot-roles-home-');
  const holder = spawn('/bin/sleep', ['60'], { stdio: 'ignore' });
  t.kids.push(holder);
  const file = join(home, '.claude', 'onscope', 'heavy-slots.json');
  mkdirSync(dirname(file), { recursive: true });
  const start = readStarts([holder.pid]).get(holder.pid);
  assert.ok(start, 'the holder has a start time');
  writeFileSync(file, JSON.stringify({ limit: 1, holders: [{ id: 'h', pid: holder.pid, start, label: 'build', cwd: '/w/app', since: new Date().toISOString() }], waiting: [] }));
  return { home, holder, file };
}

function start(t, script, args, cwd, bin, home, extra = {}) {
  const k = spawn(process.execPath, [resolve(ROOT, script), ...args], { cwd, env: { PATH: `${bin}:${process.env.PATH}`, HOME: home, npm_config_cache: join(home, '.npm'), ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  k.out = '';
  k.err = '';
  k.stdout.on('data', (d) => (k.out += d));
  k.stderr.on('data', (d) => (k.err += d));
  k.done = new Promise((r) => k.on('exit', r));
  t.kids.push(k);
  return k;
}

// Waits while the slot is held (says so, prints no result), then runs once the holder is gone and frees its slot.
async function waitsForTheSlot(t, script, args, label, cwd, bin) {
  const m = fullMachine(t);
  const k = start(t, script, args, cwd, bin, m.home);
  await until(() => k.err.includes(`${label} waits`), `${label} says it waits`);
  assert.match(k.err, /heavy-check slots: 1 of 1 in use \(pid \d+ build in \/w\/app, 0 min\); 0 ahead of you/);
  await wait(300);
  assert.equal(k.out, '', 'no step ran while the slot was held');
  m.holder.kill('SIGKILL');
  await k.done;
  assert.match(k.err, new RegExp(`heavy-check slot taken: ${label} runs now`));
  assert.equal(typeof JSON.parse(k.out), 'object', k.out + k.err);
  const st = JSON.parse(readFileSync(m.file, 'utf8'));
  assert.deepEqual([st.holders, st.waiting], [[], []], 'the check freed its slot when it ended');
  return k.out;
}

test('dev-app check waits for a heavy-check slot, then runs', async (t) => {
  const dir = repo({ 'pubspec.yaml': 'name: tasks\ndependencies:\n  flutter:\n    sdk: flutter\n', 'lib/main.dart': 'void main() {}\n', 'test/a_test.dart': 'void main() {}\n' });
  await waitsForTheSlot(t, 'plugins/dev/scripts/app.mjs', ['check'], 'dev-app check', dir, passing('flutter', 'dart'));
});

test('dev-backend check waits for a heavy-check slot, then runs', async (t) => {
  const dir = repo({ 'go.mod': 'module example.test/api\n\ngo 1.24\n' });
  await waitsForTheSlot(t, 'plugins/dev/scripts/backend.mjs', ['check'], 'dev-backend check', dir, passing('go', 'gofmt'));
});

test('dev-web check waits for a heavy-check slot, then runs', async (t) => {
  await waitsForTheSlot(t, 'plugins/dev/scripts/build.mjs', ['check'], 'dev-web check', webRepo(), passing('npm'));
});

test('dev-ops check --trusted (it may build images) waits for a slot; without --trusted it only lints and does not wait', async (t) => {
  const dir = repo({ Dockerfile: 'FROM scratch\n' });
  const bin = passing();
  await waitsForTheSlot(t, 'plugins/dev-ops/scripts/ops.mjs', ['check', '--trusted'], 'dev-ops check', dir, bin);
  const m = fullMachine(t);
  const k = start(t, 'plugins/dev-ops/scripts/ops.mjs', ['check'], dir, bin, m.home);
  await k.done;
  assert.doesNotMatch(k.err, /waits/);
  assert.equal(typeof JSON.parse(k.out), 'object', k.out + k.err);
});

test('qa-cli run waits for a heavy-check slot, then runs', async (t) => {
  const dir = repo({ 'qa/requirements.md': '---\nqa-web: 1\ncli: echo\n---\n\n## R1 Echo\n\n- AC1.1 It runs.\n' });
  const out = await waitsForTheSlot(t, 'plugins/qa/cli/scripts/qa.mjs', ['run'], 'qa-cli run', dir, passing());
  assert.equal(JSON.parse(out).ok, true, out);
});

test('the role plugins with a heavy check carry the same slot.mjs, byte for byte', () => {
  const copy = (p) => readFileSync(join(ROOT, 'plugins', p, 'scripts', 'lib', 'slot.mjs'), 'utf8');
  for (const p of ['dev-ops', 'qa']) assert.equal(copy(p), copy('dev'), `plugins/${p}/scripts/lib/slot.mjs differs from dev's: copy dev's over it`);
});

// An installed role plugin is a folder of its own (plugins/cache/<marketplace>/dev/<version>), outside any clone.
const installed = () => {
  const dir = join(tempDir('onscope-slot-roles-cache-'), 'dev', '0.1.0');
  cpSync(join(ROOT, 'plugins', 'dev'), dir, { recursive: true });
  return join(dir, 'scripts', 'build.mjs');
};

test("an installed role plugin takes its slot through the installed onscope's library", async (t) => {
  const script = installed();
  const m = fullMachine(t);
  // Claude Code's install record, as it has it: plugins -> "<name>@<marketplace>" -> [{ scope, installPath, ... }].
  const plugins = { 'dev@onscope': [{ scope: 'user', installPath: dirname(dirname(script)) }], 'onscope@onscope': [{ scope: 'user', installPath: ROOT }] };
  mkdirSync(join(m.home, '.claude', 'plugins'), { recursive: true });
  writeFileSync(join(m.home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins }));
  const k = start(t, script, ['check'], webRepo(), passing('npm'), m.home);
  await until(() => k.err.includes('dev-web check waits'), 'it waits');
  m.holder.kill('SIGKILL');
  await k.done;
  assert.equal(typeof JSON.parse(k.out), 'object', k.out + k.err);
});

test('a role check under a bad ONSCOPE_HEAVY_SLOTS says so and waits for its slot like one without it (#1353)', async (t) => {
  const m = fullMachine(t);
  const k = start(t, 'plugins/dev/scripts/build.mjs', ['check'], webRepo(), passing('npm'), m.home, { ONSCOPE_HEAVY_SLOTS: 'many' });
  await until(() => k.err.includes('dev-web check waits'), 'it waits');
  assert.ok(k.err.includes(`ONSCOPE_HEAVY_SLOTS must be a whole number from 0 to 64; got "many", so the 1 in ${m.file} is used\n`), k.err);
  assert.equal(k.out, '', 'no step ran while the slot was held');
  m.holder.kill('SIGKILL');
  assert.equal(await k.done, 0, k.err);
  assert.doesNotMatch(k.err, /runs without a heavy-check slot/);
});

test('a slot library that throws costs the check no result: it runs without a slot and says why', async (t) => {
  const script = installed();
  const m = fullMachine(t);
  const broken = tempDir('onscope-slot-roles-broken-');
  mkdirSync(join(broken, 'scripts', 'lib'), { recursive: true });
  writeFileSync(join(broken, 'scripts', 'lib', 'heavy-slot.mjs'), "export async function takeSlot() { throw new Error('broken install'); }\n");
  mkdirSync(join(m.home, '.claude', 'plugins'), { recursive: true });
  writeFileSync(join(m.home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'onscope@onscope': [{ scope: 'user', installPath: broken }] } }));
  const k = start(t, script, ['check'], webRepo(), passing('npm'), m.home);
  assert.equal(await k.done, 0, k.err);
  assert.match(k.err, /^dev-web check: runs without a heavy-check slot \(broken install\)$/m);
  assert.equal(typeof JSON.parse(k.out), 'object', k.out + k.err);
});

test('without onscope installed a role check runs at once and says it has no slot', async (t) => {
  const m = fullMachine(t);
  const k = start(t, installed(), ['check'], webRepo(), passing('npm'), m.home);
  await k.done;
  assert.match(k.err, /^dev-web check: runs without a heavy-check slot \(onscope's slot library is not installed\)$/m);
  assert.equal(typeof JSON.parse(k.out), 'object', k.out + k.err);
});
