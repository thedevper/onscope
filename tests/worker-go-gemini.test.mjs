// gemini-proof (owner 2026-11-30): worker.mjs --go refuses a merge go for a head Gemini was never tried on, when the
// gemini-review plugin is installed and on for the worker's repo and the head's diff is depth 1 or 2; any attempt in
// gemini-runs.jsonl counts, a failed one too. Plugin absent, off, or depth 0: the go passes as before.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { tempDir } from './helpers.mjs';

const WORKER = resolve('skills/master/scripts/worker.mjs');
const PLUGIN = resolve('plugins/gemini-review');

function gitIn(dir, ...a) {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgSign=false', ...a], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${a.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

// A master's data folder with one worker whose worktree is a repo: main, then a branch whose head changes `file`.
function setup({ file = 'src/app.js', body = 'console.log(1);\n', installed = true } = {}) {
  const home = tempDir();
  const cfg = join(home, 'cfg');
  const data = join(cfg, 'onscope');
  const tree = join(home, 'work', 'example-app');
  const cwd = join(home, 'work', 'master-desk');
  for (const d of [data, tree, cwd]) mkdirSync(d, { recursive: true });
  gitIn(tree, 'init', '-q', '-b', 'main');
  writeFileSync(join(tree, 'README.md'), 'demo\n');
  gitIn(tree, 'add', '.');
  gitIn(tree, 'commit', '-qm', 'init');
  gitIn(tree, 'switch', '-qc', 'feat/x');
  mkdirSync(join(tree, file, '..'), { recursive: true });
  writeFileSync(join(tree, file), body);
  gitIn(tree, 'add', '.');
  gitIn(tree, 'commit', '-qm', 'change');
  const head = gitIn(tree, 'rev-parse', 'HEAD');
  if (installed) {
    // As Claude Code installs it: a folder in <cfg>/plugins/cache, recorded in installed_plugins.json.
    const at = join(cfg, 'plugins', 'cache', 'onscope', 'gemini-review', '0.3.0');
    mkdirSync(join(at, '..'), { recursive: true });
    symlinkSync(PLUGIN, at);
    writeFileSync(join(cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'gemini-review@onscope': [{ scope: 'user', installPath: at, version: '0.3.0' }] } }));
  }
  writeFileSync(join(data, 'workers.json'), JSON.stringify({ workers: [{ name: 'refund', worktree: realpathSync(tree), branch: 'feat/x' }] }));
  const env = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: cfg, TMPDIR: join(home) };
  const ms = spawnSync(process.execPath, [WORKER, '--master-settings'], { env, cwd, encoding: 'utf8' });
  assert.equal(ms.status, 0, ms.stderr);
  Object.assign(env, JSON.parse(readFileSync(join(data, 'master-settings.json'), 'utf8')).env);
  writeFileSync(join(data, 'master-session.json'), JSON.stringify({ sessionId: 'master-sid', at: '2026-11-08T00:00:00.000Z' }));
  const go = () => spawnSync(process.execPath, [WORKER, '--go', 'refund', head], { env, cwd, encoding: 'utf8' });
  const gos = () => (existsSync(join(data, 'approvals.jsonl')) ? readFileSync(join(data, 'approvals.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).filter((r) => r.kind === 'go') : []);
  const ran = (h = head, ok = false) => appendFileSync(join(data, 'gemini-runs.jsonl'), `${JSON.stringify({ date: new Date().toISOString(), repo: 'example-app', base: null, head: h, ok, why: ok ? null : 'agy exited 3: print timeout', secs: 600.2, model: 'gemini-4-neon-high' })}\n`);
  return { cfg, tree, head, go, gos, ran };
}

test('--go refuses a depth 1-2 head Gemini was never tried on, naming the run; a failed run there lets it through', () => {
  const s = setup();
  const no = s.go();
  assert.equal(no.status, 1);
  assert.match(no.stderr, new RegExp(`no go: Gemini was never tried on ${s.head.slice(0, 12)} \\(depth 1 or 2, gemini-review on in .*example-app\\)\\. Run node '\\S+gemini-review\\.mjs' run main ${s.head} in `));
  assert.match(no.stderr, /a failed or timed-out run counts/);
  assert.equal(s.gos().length, 0, 'no go recorded');
  // Another head's run is not this one's.
  s.ran('0'.repeat(40), true);
  assert.equal(s.go().status, 1);
  // A timed-out run is an attempt: rule 11, Gemini failing never blocks.
  s.ran();
  const yes = s.go();
  assert.equal(yes.status, 0, yes.stderr);
  assert.match(yes.stdout, /^go recorded for refund/);
  assert.equal(s.gos()[0].head, s.head);
});

test('--go passes as before when the plugin is absent, off for the repo, or the head is depth 0', () => {
  const absent = setup({ installed: false });
  const a = absent.go();
  assert.equal(a.status, 0, a.stderr);
  // Turned off in the user's settings: its skill does not load, so the review never ran it.
  const disabled = setup();
  writeFileSync(join(disabled.cfg, 'settings.json'), JSON.stringify({ enabledPlugins: { 'gemini-review@onscope': false } }));
  const x = disabled.go();
  assert.equal(x.status, 0, x.stderr);
  const off = setup();
  gitIn(off.tree, 'config', '--local', 'onscope.geminiReview', 'false');
  const r = off.go();
  assert.equal(r.status, 0, r.stderr);
  const doc = setup({ file: 'docs/guide.md', body: '# Guide\n' });
  const d = doc.go();
  assert.equal(d.status, 0, d.stderr);
});

test('--go refuses, never passes, when the depth cannot be read', () => {
  const s = setup();
  gitIn(s.tree, 'branch', '-qm', 'main', 'trunk'); // no origin/HEAD, main or master left to read the depth against
  const r = s.go();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no go: no default branch found in .* to read .*'s review depth against/);
});

test('--go refuses with an update line when the installed gemini-review keeps no run log (before 0.3.0), past depth 0', () => {
  const oldCopy = (s) => {
    const old = join(s.cfg, 'plugins', 'cache', 'onscope', 'gemini-review', '0.2.0');
    mkdirSync(join(old, 'scripts'), { recursive: true });
    writeFileSync(join(old, 'scripts', 'gemini-review.mjs'), 'console.log(JSON.stringify({ on: true }));\n'); // 0.2.0's status
    writeFileSync(join(s.cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'gemini-review@onscope': [{ scope: 'user', installPath: old, version: '0.2.0' }] } }));
  };
  const s = setup();
  oldCopy(s);
  s.ran(); // a line no run of this copy could have written: still no go until it is updated
  const r = s.go();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no go: the installed gemini-review \(.*\) keeps no run log; update the gemini-review plugin to 0\.3\.0 or later/);
  const doc = setup({ file: 'docs/guide.md', body: '# Guide\n' });
  oldCopy(doc);
  const d = doc.go();
  assert.equal(d.status, 0, d.stderr);
});
