// dev-app's role file against this onscope (skills/master/scripts/lib/role.mjs), a dry-run worker start with
// --role dev-app, and dev-app without onscope.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from '../helpers.mjs';
import { POINTS, readRole, ROLE_FILE } from '../../skills/master/scripts/lib/role.mjs';

const PLUGIN = join(ROOT, 'plugins', 'dev-app');
const file = JSON.parse(readFileSync(join(PLUGIN, ROLE_FILE), 'utf8'));
const WORKER = join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs');

test('dev-app declares all four points at versions this onscope reads, and they read with no note', () => {
  for (const k of ['brief', 'doneCheck', 'review', 'recommend']) assert.ok(file[k]?.v <= POINTS[k], `${k} v${file[k]?.v}`);
  const r = readRole({ id: 'dev-app@onscope', dir: PLUGIN, version: '0.1.0', file });
  assert.deepEqual(r.notes, []);
  assert.deepEqual(r.brief.skills, ['dev-app:dev-app']);
  assert.equal(r.doneCheck.blocks, true, "the repo's own checks failing means not done");
  // The done-check runs the plugin's own check command, and passes on what that command prints when all passed.
  assert.match(file.doneCheck.run, /^node \{\{plugin\}\}\/scripts\/app\.mjs check$/);
  assert.ok(statSync(join(PLUGIN, 'scripts', 'app.mjs')).isFile());
  assert.match(file.doneCheck.pass, /exits 0 with failed 0/);
  assert.equal(r.review.questions.length, 9);
  for (const topic of [/^Tokens and secrets:/, /^Sign-in:/, /^Permissions:/, /^Screen states:/, /^Accessibility:/, /^API use:/, /^Offline and data:/, /^Release readiness:/, /^Tests at the right seam:/]) {
    assert.ok(r.review.questions.some((q) => topic.test(q)), String(topic));
  }
});

test('dev-app works alone: none of its files reads the role file or imports from outside the plugin', () => {
  const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  const code = walk(PLUGIN).filter((f) => /\.(m?js|ts)$/.test(f));
  assert.ok(code.length >= 1);
  for (const f of code) {
    const text = readFileSync(f, 'utf8');
    assert.doesNotMatch(text, /onscope-role/, relative(ROOT, f));
    for (const [, spec] of text.matchAll(/(?:from|import\()\s*['"](\.[^'"]+)['"]/g)) {
      assert.ok(!relative(PLUGIN, resolve(dirname(f), spec)).startsWith('..'), `${relative(ROOT, f)} imports ${spec}`);
    }
  }
  // Every file the skill and the rules point to is in the plugin.
  const skill = readFileSync(join(PLUGIN, 'skills', 'dev-app', 'SKILL.md'), 'utf8');
  for (const [, p] of skill.matchAll(/\]\(([^)#:]+)(?:#[^)]*)?\)/g)) assert.ok(statSync(join(PLUGIN, 'skills', 'dev-app', p)), p);
});

const plugin = JSON.parse(readFileSync(join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8'));
const entry = JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8')).plugins.find((p) => p.source === './plugins/dev-app');

test('the name is in one place per file: plugin.json and the role file agree', () => {
  assert.equal(plugin.name, 'dev-app');
  assert.equal(file.role, plugin.name);
  assert.ok(file.brief.skills.includes(plugin.name));
});

test('the marketplace entry names the plugin', () => {
  assert.ok(entry, 'marketplace.json has an entry with source ./plugins/dev-app');
  assert.equal(entry.name, plugin.name);
});

// A dry-run start in a throwaway home, as the setup in tests/lib/worker-fixture.mjs does: the brief is rendered and printed, nothing opens.
test('--role dev-app --dry-run: the brief carries its skill and rules, its blocking done-check and its nine review questions', () => {
  const home = tempDir();
  const bin = join(home, 'bin');
  const cfg = join(home, 'cfg');
  const data = join(cfg, 'onscope');
  const repo = join(home, 'work', 'demo-app');
  const cwd = join(home, 'work', 'master-desk');
  for (const d of [bin, data, repo, cwd, join(home, 'tmp'), join(cfg, 'plugins')]) mkdirSync(d, { recursive: true });
  for (const n of ['cmux', 'osascript', 'claude']) {
    writeFileSync(join(bin, n), '#!/bin/sh\nexit 0\n');
    chmodSync(join(bin, n), 0o755);
  }
  const git = (...a) => spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', ...a], { cwd: repo, encoding: 'utf8' });
  git('init', '-q');
  writeFileSync(join(repo, 'README.md'), 'demo\n');
  git('add', '.');
  git('commit', '-qm', 'init');
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: home, CLAUDE_CONFIG_DIR: cfg, TMPDIR: join(home, 'tmp'), __CFBundleIdentifier: 'com.cmuxterm.app', TERM_PROGRAM: 'ghostty', CMUX_SOCKET_PATH: join(home, 'cmux.sock'), ONSCOPE_OSASCRIPT: join(bin, 'osascript') };
  writeFileSync(join(cfg, '.claude.json'), JSON.stringify({ projects: { [realpathSync(repo)]: { hasTrustDialogAccepted: true } } }));
  writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, repos: [realpathSync(repo)] }));
  const ms = spawnSync(process.execPath, [WORKER, '--master-settings'], { env, cwd, encoding: 'utf8' });
  assert.equal(ms.status, 0, ms.stderr);
  Object.assign(env, JSON.parse(readFileSync(join(data, 'master-settings.json'), 'utf8')).env);
  writeFileSync(join(data, 'master-session.json'), JSON.stringify({ sessionId: 'master-sid', at: '2026-11-16T00:00:00.000Z' }));
  writeFileSync(join(cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'dev-app@onscope': [{ scope: 'user', installPath: PLUGIN, version: '0.1.0' }] } }));

  const res = spawnSync(process.execPath, [WORKER, '--repo', realpathSync(repo), '--name', 'build-one', '--domain', 'shop-demo', '--thread', 'shop-demo/booking', '--destination', 'a customer can book a slot', '--owns', 'app/book/**', '--master', 'master-sid', '--role', 'dev-app', '--dry-run'], { env, cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const { brief, entry, role } = JSON.parse(res.stdout);
  // 1: its skill, as plugin:skill, and the rules file as written.
  assert.match(brief, /^\*\*Role: dev-app\*\* \(from the dev-app plugin 0\.1\.0\)\. Use its skills: dev-app:dev-app\.$/m);
  assert.ok(brief.includes(readFileSync(join(PLUGIN, 'onscope-role.md'), 'utf8').trim()), 'the rules file is in the brief as written');
  // 2: the repo's own checks, with the plugin's own path, and blocking.
  const done = brief.split('\n').find((l) => l.startsWith('**Role done-check (dev-app):**'));
  assert.ok(done, brief);
  assert.ok(done.includes(`node '${PLUGIN}'/scripts/app.mjs check`), done);
  assert.match(done, /It is part of done: a failure means not done\./);
  // 3: every question, numbered.
  const review = brief.split('\n').find((l) => l.startsWith('**Role review questions (dev-app):**'));
  assert.ok(review, brief);
  file.review.questions.forEach((q, i) => assert.ok(review.includes(`${i + 1}. ${q}`), `question ${i + 1}`));
  assert.equal(entry.role, 'dev-app');
  assert.deepEqual(role, { name: 'dev-app', plugin: 'dev-app', version: '0.1.0', points: ['brief', 'doneCheck', 'review', 'recommend'], notes: [] });
  assert.doesNotMatch(brief, /\{\{\w+\}\}/);
});
