import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';

// Every session start writes the shims (<D>/bin/worker.mjs, map.mjs, terminal.mjs; docs/formats.md The shims) through
// the master's own SessionStart entry, so `node <D>/bin/map.mjs` works before any master has opened (until now only
// `worker.mjs --master-settings` wrote them). Never an older or dev copy's shim over the installed version's.
const SHIM = readFileSync(join(ROOT, 'skills', 'master', 'scripts', 'shim.mjs'), 'utf8');
const NAMES = ['worker.mjs', 'map.mjs', 'terminal.mjs'];

function world() {
  const home = tempDir();
  const cfg = join(home, 'config');
  const bin = join(cfg, 'onscope', 'bin');
  const cache = join(cfg, 'plugins', 'cache', 'onscope', 'onscope');
  mkdirSync(cache, { recursive: true });
  const record = (installPath) => writeFileSync(join(cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'onscope@onscope': [{ scope: 'user', installPath }] } }));
  // This checkout as a cached version, by a link (the shim and the hook are this repo's own files).
  const asVersion = (v) => {
    const dir = join(cache, v);
    symlinkSync(ROOT, dir);
    return dir;
  };
  const start = (root) => run('skills/master/scripts/master-start.mjs', { env: { HOME: home, CLAUDE_CONFIG_DIR: cfg, CLAUDE_PLUGIN_ROOT: root }, input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 's1', cwd: home }) });
  const shim = (n) => readFileSync(join(bin, n), 'utf8');
  return { home, cfg, bin, cache, record, asVersion, start, shim };
}

test('a session start of the installed version writes every missing shim, and one an older version left', () => {
  const w = world();
  const installed = w.asVersion('9.9.9');
  w.record(installed);
  const r = w.start(installed);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stderr, '');
  for (const n of NAMES) assert.equal(w.shim(n), SHIM, `${n} written`);
  assert.deepEqual(readdirSync(w.bin).filter((f) => f.endsWith('.tmp')), [], 'no temp file left');
  writeFileSync(join(w.bin, 'map.mjs'), '// an older onscope shim\n');
  assert.equal(w.start(installed).code, 0);
  assert.equal(w.shim('map.mjs'), SHIM, 'the older shim is replaced');
});

test('an older version still in the cache, or a dev copy, fills a missing shim but never writes over the installed one', () => {
  const w = world();
  // The installed version: a different (newer) shim.mjs than this checkout's.
  const newer = join(w.cache, '9.9.9');
  mkdirSync(join(newer, 'skills', 'master', 'scripts'), { recursive: true });
  writeFileSync(join(newer, 'skills', 'master', 'scripts', 'worker.mjs'), '');
  writeFileSync(join(newer, 'skills', 'master', 'scripts', 'shim.mjs'), '// newer shim\n');
  w.record(newer);
  mkdirSync(w.bin, { recursive: true });
  writeFileSync(join(w.bin, 'worker.mjs'), '// newer shim\n');
  writeFileSync(join(w.bin, 'map.mjs'), '// newer shim\n');
  for (const root of [w.asVersion('0.0.1'), ROOT]) {
    const r = w.start(root);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(w.shim('worker.mjs'), '// newer shim\n', `left by ${root}`);
    assert.equal(w.shim('map.mjs'), '// newer shim\n', `left by ${root}`);
  }
  assert.equal(w.shim('terminal.mjs'), SHIM, 'the missing one is filled');
});

// A shim with no installed onscope behind it only fails ("onscope is not installed"), and the skills would prefer it
// over the plugin root's working map.mjs (code-review, 2026-11-12).
test('with no onscope installed (a --plugin-dir checkout, an eval) a session start writes no shim', () => {
  for (const record of [undefined, '{ not json', JSON.stringify({ version: 2, plugins: {} })]) {
    const w = world();
    if (record) writeFileSync(join(w.cfg, 'plugins', 'installed_plugins.json'), record);
    const r = w.start(ROOT);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(existsSync(w.bin), false, `no bin folder (record: ${record})`);
  }
});

test('an installed shim that is there but unreadable is not taken for a gap by an older copy', { skip: process.getuid?.() === 0 && 'root ignores file modes' }, () => {
  const w = world();
  const newer = join(w.cache, '9.9.9');
  mkdirSync(join(newer, 'skills', 'master', 'scripts'), { recursive: true });
  writeFileSync(join(newer, 'skills', 'master', 'scripts', 'worker.mjs'), '');
  w.record(newer);
  mkdirSync(w.bin, { recursive: true });
  writeFileSync(join(w.bin, 'map.mjs'), '// newer shim\n', { mode: 0o000 });
  try {
    const r = w.start(w.asVersion('0.0.1'));
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stderr, /^onscope shims: EACCES/);
  } finally {
    chmodSync(join(w.bin, 'map.mjs'), 0o644);
  }
  assert.equal(w.shim('map.mjs'), '// newer shim\n', 'not overwritten');
});

test('a read-only shim folder never fails the session start: skipped with one stderr line', { skip: process.getuid?.() === 0 && 'root ignores file modes' }, () => {
  const w = world();
  const installed = w.asVersion('9.9.9');
  w.record(installed);
  mkdirSync(w.bin, { recursive: true });
  chmodSync(w.bin, 0o555);
  try {
    const r = w.start(installed);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stderr, /^onscope shims: EACCES.*\n$/);
    assert.deepEqual(readdirSync(w.bin), [], 'nothing written, no temp file');
  } finally {
    chmodSync(w.bin, 0o755);
  }
});

test('the session start names the map shim in its asked command when it exists, else the plugin root', () => {
  const w = world();
  const repo = join(w.home, 'work', 'r');
  const dom = join(w.cfg, 'onscope', 'domains', 'd');
  mkdirSync(join(dom, 'threads'), { recursive: true });
  writeFileSync(join(dom, 'domain.md'), `---\nname: d\nkind: tech\nfolders:\n  - ${repo}\n---\n# d\n`);
  writeFileSync(join(dom, 'inbox.md'), '- id: 2026-11-12-1\n  asked: 1\n  kind: fact\n  node: x:y\n  text: t\n  source: x\n  asked_by: [nosession]\n');
  const asked = () => {
    const r = run('scripts/session-start.mjs', { env: { HOME: w.home, CLAUDE_CONFIG_DIR: w.cfg, CLAUDE_PLUGIN_ROOT: ROOT, ONSCOPE_MEMORY_MS: '60000' }, input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 's1', cwd: repo }) });
    assert.equal(r.code, 0, r.stderr);
    return /record that you asked: node "([^"]+)" asked </.exec(JSON.parse(r.stdout).hookSpecificOutput.additionalContext)?.[1];
  };
  assert.equal(asked(), join(ROOT, 'skills', 'map', 'scripts', 'map.mjs'));
  mkdirSync(w.bin, { recursive: true });
  writeFileSync(join(w.bin, 'map.mjs'), SHIM);
  assert.equal(asked(), join(w.bin, 'map.mjs'));
});
