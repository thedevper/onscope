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
  const go = (...extra) => spawnSync(process.execPath, [WORKER, '--go', 'refund', head, '--deploys', 'no', ...extra], { env, cwd, encoding: 'utf8' });
  const gos = () => (existsSync(join(data, 'approvals.jsonl')) ? readFileSync(join(data, 'approvals.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).filter((r) => r.kind === 'go') : []);
  const ran = (h = head, ok = false) => appendFileSync(join(data, 'gemini-runs.jsonl'), `${JSON.stringify({ date: new Date().toISOString(), repo: 'example-app', base: null, head: h, ok, why: ok ? null : 'agy exited 3: print timeout', secs: 600.2, model: 'gemini-4-hydrogen-high' })}\n`);
  return { cfg, tree, head, go, gos, ran };
}

test('--go refuses a depth 1-2 head Gemini was never tried on, naming the run; a failed run there lets it through', () => {
  const s = setup();
  const no = s.go();
  assert.equal(no.status, 1);
  assert.match(no.stderr, new RegExp(`no go: Gemini was never tried on ${s.head.slice(0, 12)} \\(depth 1 or 2, gemini-review on in .*example-app\\)\\. Run node '\\S+gemini-review\\.mjs' run main ${s.head} in `));
  assert.match(no.stderr, /a failed or timed-out run counts/);
  assert.equal(s.gos().length, 0, 'no go recorded');
  assert.equal(s.go('--send', 'squash').status, 1);
  assert.equal(existsSync(join(s.cfg, 'onscope', 'inbox', 'refund.jsonl')), false, '#1278: a refused go sends no line');
  // Another head's run is not this one's.
  s.ran('0'.repeat(40), true);
  assert.equal(s.go().status, 1);
  // A timed-out run is an attempt: rule 11, Gemini failing never blocks.
  s.ran();
  const yes = s.go();
  assert.equal(yes.status, 0, yes.stderr);
  assert.match(yes.stdout, /^go recorded for refund/);
  // #1128: a ready go line that names the exact push, so a worker cannot read the go as a ban on pushing to main.
  // The line names the rule through a placeholder the master fills, then the final push; no deploy clause when deploys is no.
  assert.match(yes.stdout, /Go line to send \(#1128\), fill in <RULE> first: "This is your go line: you may push to main now, and you run it yourself at once\. Merge by <RULE> .*; its final push is git push origin feat\/x:main, or gh pr merge/);
  assert.doesNotMatch(yes.stdout, /It deploys to live/);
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

// #801, the --go side: a plugin turned off only in the repo's settings.local.json is off (Claude Code reads that file
// first); a go on a head whose only attempt was refused before sending says Gemini never read it; branches no test pinned.
test('--go reads the repo\'s settings.local.json first: off there is off, on there beats the user\'s off', () => {
  const local = setup();
  mkdirSync(join(local.tree, '.claude'), { recursive: true });
  writeFileSync(join(local.tree, '.claude', 'settings.local.json'), JSON.stringify({ enabledPlugins: { 'gemini-review@onscope': false } }));
  const r = local.go();
  assert.equal(r.status, 0, r.stderr);
  const back = setup();
  writeFileSync(join(back.cfg, 'settings.json'), JSON.stringify({ enabledPlugins: { 'gemini-review@onscope': false } }));
  mkdirSync(join(back.tree, '.claude'), { recursive: true });
  writeFileSync(join(back.tree, '.claude', 'settings.local.json'), JSON.stringify({ enabledPlugins: { 'gemini-review@onscope': true } }));
  assert.match(back.go().stderr, /no go: Gemini was never tried on/, 'on in the repo\'s local file: the user\'s off does not count');
});

test('a go whose only Gemini attempt was refused before sending says so', () => {
  const s = setup();
  appendFileSync(join(s.cfg, 'onscope', 'gemini-runs.jsonl'), `${JSON.stringify({ date: new Date().toISOString(), repo: 'example-app', base: null, head: s.head, ok: false, why: 'the diff holds what looks like a GitHub token; nothing was sent', secs: 0.1, model: null })}\n`);
  const r = s.go();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Gemini: refused, nothing sent \(the diff holds what looks like a GitHub token; nothing was sent\): Gemini never read this PR\.\n$/);
  const t = setup();
  t.ran();
  assert.doesNotMatch(t.go().stdout, /nothing sent/, 'a timed-out run sent the diff');
  const u = setup();
  u.ran(u.head, true);
  appendFileSync(join(u.cfg, 'onscope', 'gemini-runs.jsonl'), `${JSON.stringify({ head: u.head, ok: false, why: 'the diff holds what looks like a GitHub token; nothing was sent' })}\n`);
  assert.doesNotMatch(u.go().stdout, /nothing sent/, 'an earlier run read it');
});

test('--go refuses when the plugin\'s status cannot be read, reads the run log its status names, and ignores a copy outside <config>/plugins', () => {
  const fake = (s, body) => {
    const dir = join(s.cfg, 'plugins', 'cache', 'onscope', 'gemini-review', '9.9.9');
    mkdirSync(join(dir, 'scripts'), { recursive: true });
    writeFileSync(join(dir, 'scripts', 'gemini-review.mjs'), body);
    writeFileSync(join(s.cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'gemini-review@onscope': [{ scope: 'user', installPath: dir, version: '9.9.9' }] } }));
    return dir;
  };
  const broken = setup();
  fake(broken, 'process.stderr.write("boom\\n"); process.exit(4);\n');
  const b = broken.go();
  assert.equal(b.status, 1);
  assert.match(b.stderr, /no go: gemini-review's status could not be read in .* \(exit 4: boom\)/);
  const named = setup();
  const log = join(named.cfg, 'elsewhere', 'runs.jsonl');
  fake(named, `console.log(JSON.stringify({ on: true, runs: ${JSON.stringify(log)} }));\n`);
  named.ran(); // the default log: not the one its status names
  assert.equal(named.go().status, 1);
  mkdirSync(join(named.cfg, 'elsewhere'), { recursive: true });
  appendFileSync(log, `${JSON.stringify({ head: named.head, ok: false, why: 'agy exited 3' })}\n`);
  const ok = named.go();
  assert.equal(ok.status, 0, ok.stderr);
  const outside = setup({ installed: false });
  const dir = join(outside.cfg, '..', 'not-plugins', 'gemini-review');
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  writeFileSync(join(dir, 'scripts', 'gemini-review.mjs'), 'console.log(JSON.stringify({ on: true }));\n');
  mkdirSync(join(outside.cfg, 'plugins'), { recursive: true });
  writeFileSync(join(outside.cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'gemini-review@onscope': [{ scope: 'user', installPath: resolve(dir), version: '9.9.9' }] } }));
  const o = outside.go();
  assert.equal(o.status, 0, `a copy outside <config>/plugins is not the installed plugin: ${o.stderr}`);
});

// #801 item 1: a plugin run refused for its own arguments read no diff of the head, so it logs head null and --go still
// refuses; item 5: a depth.mjs that fails refuses the go, never passes it.
test('--go refuses after a gemini-review run that only refused its own --timeout', () => {
  const s = setup();
  const env = { PATH: process.env.PATH, HOME: join(s.cfg, '..'), CLAUDE_CONFIG_DIR: s.cfg, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const r = spawnSync(process.execPath, [join(PLUGIN, 'scripts', 'gemini-review.mjs'), 'run', 'main', s.head, '--timeout', '10m'], { cwd: s.tree, env, encoding: 'utf8' });
  assert.equal(r.status, 2, r.stdout);
  const [line] = readFileSync(join(s.cfg, 'onscope', 'gemini-runs.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(line.head, null);
  const go = s.go();
  assert.equal(go.status, 1);
  assert.match(go.stderr, /no go: Gemini was never tried on /);
  assert.equal(s.gos().length, 0);
});

test('--go refuses, never passes, when depth.mjs fails', () => {
  const s = setup();
  // main moved to a commit with no history in common with the head: depth.mjs's merge-base fails (exit 2)
  gitIn(s.tree, 'branch', '-f', 'main', gitIn(s.tree, 'commit-tree', `${s.head}^{tree}`, '-m', 'unrelated'));
  const r = s.go();
  assert.equal(r.status, 1);
  assert.match(r.stderr, new RegExp(`no go: the review depth of ${s.head.slice(0, 12)} could not be read \\(depth\\.mjs exit 2: `));
  assert.equal(s.gos().length, 0);
});
