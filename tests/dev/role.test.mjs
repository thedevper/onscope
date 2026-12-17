// dev's role file against this onscope (skills/master/scripts/lib/role.mjs), a dry-run worker start with --role dev,
// dev without onscope, and check.mjs's pick of the surface script.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from '../helpers.mjs';
import { POINTS, readRole, ROLE_FILE } from '../../skills/master/scripts/lib/role.mjs';
import { pickSurfaces } from '../../plugins/dev/scripts/check.mjs';

const PLUGIN = join(ROOT, 'plugins', 'dev');
const SKILL = join(PLUGIN, 'skills', 'dev');
const file = JSON.parse(readFileSync(join(PLUGIN, ROLE_FILE), 'utf8'));
const WORKER = join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs');

test('dev declares all four points at versions this onscope reads, and they read with no note', () => {
  for (const k of ['brief', 'doneCheck', 'review', 'recommend']) assert.ok(file[k]?.v <= POINTS[k], `${k} v${file[k]?.v}`);
  const r = readRole({ id: 'dev@onscope', dir: PLUGIN, version: '0.2.0', file });
  assert.deepEqual(r.notes, []);
  assert.deepEqual(r.brief.skills, ['dev:dev']);
  assert.equal(r.doneCheck.blocks, true, "the repo's own checks failing means not done");
  assert.match(file.doneCheck.run, /^node \{\{plugin\}\}\/scripts\/check\.mjs$/);
  assert.match(file.doneCheck.pass, /exits 0 with failed 0/);
  // Ten questions, onscope's cap; each surface's own topics are there.
  assert.equal(r.review.questions.length, 10);
  for (const topic of [/^Authorization \(backend\):/, /^Input at the boundary:/, /^Queries and migrations \(backend\):/, /^Contract and breaking changes:/, /^Secrets and logs:/, /^Running twice and webhooks \(backend\):/, /^Screen and page states:/, /^Accessibility:/, /^Web pages:/, /^App release and sign-in:/]) {
    assert.ok(r.review.questions.some((q) => topic.test(q)), String(topic));
  }
});

// A page behind login is never crawled: the SEO question asked of one made a worker add metadata and a sitemap entry to
// signed-in screens (two role workers in one web repo, 2026-11-17).
test('the SEO question applies only to pages served without sign-in', () => {
  const seo = file.review.questions.find((q) => /^Web pages:/.test(q));
  assert.match(seo, /^Web pages: for pages served without sign-in,/);
});

test("each surface's reference keeps its full list of review questions", () => {
  for (const [surface, n] of [['web', 5], ['backend', 10], ['app', 9]]) {
    const text = readFileSync(join(SKILL, 'references', `${surface}.md`), 'utf8');
    const section = text.split(/^## /m).find((s) => /^Review questions/i.test(s));
    assert.ok(section, `${surface}.md has a Review questions section`);
    assert.equal([...section.matchAll(/^\d+\. /gm)].length, n, surface);
  }
});

test('dev works alone: none of its files reads the role file or imports from outside the plugin', () => {
  const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  const code = walk(PLUGIN).filter((f) => /\.(m?js|ts)$/.test(f));
  assert.ok(code.length >= 4);
  for (const f of code) {
    const text = readFileSync(f, 'utf8');
    assert.doesNotMatch(text, /onscope-role/, relative(ROOT, f));
    for (const [, spec] of text.matchAll(/(?:from|import\()\s*['"](\.[^'"]+)['"]/g)) {
      assert.ok(!relative(PLUGIN, resolve(dirname(f), spec)).startsWith('..'), `${relative(ROOT, f)} imports ${spec}`);
    }
  }
  // Every file the skill and its references point to is in the plugin.
  for (const md of ['SKILL.md', ...readdirSync(join(SKILL, 'references')).map((n) => join('references', n))]) {
    const text = readFileSync(join(SKILL, md), 'utf8');
    for (const [, p] of text.matchAll(/\]\(([^)#:]+)(?:#[^)]*)?\)/g)) assert.ok(statSync(join(SKILL, dirname(md), p)), `${md} -> ${p}`);
  }
});

test('the skill loads one surface file at a time: SKILL.md names each, and each holds its own steps', () => {
  const skill = readFileSync(join(SKILL, 'SKILL.md'), 'utf8');
  for (const s of ['web', 'backend', 'app']) assert.match(skill, new RegExp(`\\]\\(references/${s}\\.md\\)`), s);
  assert.ok(Buffer.byteLength(skill) < 8000, `SKILL.md is ${Buffer.byteLength(skill)} bytes: surface detail belongs in its reference`);
});

const plugin = JSON.parse(readFileSync(join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8'));
const market = JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8'));

test('the name is in one place per file: plugin.json, the marketplace, the role file and the folder agree', () => {
  const entry = market.plugins.find((p) => p.source === './plugins/dev');
  assert.equal(plugin.name, 'dev');
  assert.equal(entry?.name, plugin.name);
  assert.equal(file.role, plugin.name);
  assert.ok(file.brief.skills.includes(plugin.name));
  for (const old of ['dev-web', 'dev-backend', 'dev-app']) {
    assert.ok(!market.plugins.some((p) => p.name === old), `the marketplace no longer lists ${old}`);
  }
});

const write = (dir, files) => {
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), body);
  }
  return dir;
};

test('check.mjs picks every surface script that fits: app and backend, else web, a server package makes it backend', () => {
  const pick = (files) => pickSurfaces(write(tempDir('onscope-dev-pick-'), files)).map((p) => p.surface).join('+');
  const pkg = (deps) => JSON.stringify({ dependencies: deps });
  assert.equal(pick({ 'pubspec.yaml': 'name: demo_app\n' }), 'app');
  assert.equal(pick({ 'package.json': pkg({ expo: '54.0.0', 'react-native': '0.81.0' }) }), 'app');
  assert.equal(pick({ 'go.mod': 'module example.test/api\n' }), 'backend');
  assert.equal(pick({ 'package.json': pkg({ express: '5.1.0' }) }), 'backend');
  assert.equal(pick({ 'package.json': pkg({ next: '16.0.0', 'react-dom': '19.2.0' }), 'go.mod': 'module example.test/api\n' }), 'backend');
  assert.equal(pick({ 'package.json': pkg({ next: '16.0.0', 'react-dom': '19.2.0' }) }), 'web');
  assert.equal(pick({}), 'backend', 'nothing found: backend.mjs says what it looked for');
  assert.equal(pick({ 'package.json': '{ "dependencies": { "next": "16.0.0", ' }), 'web', 'a broken web package.json is not an app');
  assert.equal(pick({ 'package.json': '{ "dependencies": { "expo": "54.0.0", ' }), 'app', 'a broken one naming expo is');
  assert.equal(pick({ 'package.json': pkg({ expo: '54.0.0' }), 'go.mod': 'module example.test/api\n' }), 'app+backend', 'an app beside a server runs both');
  assert.equal(pick({ 'package.json': pkg({ husky: '9.0.0' }), 'services/api/go.mod': 'module example.test/api\n' }), 'backend', 'a Go module in a subfolder is a server');
  assert.equal(pick({ 'settings.gradle.kts': 'include(":app")\n', 'app/build.gradle.kts': 'plugins { id("com.android.application") }\n' }), 'app', 'an Android Gradle build is an app');
  assert.equal(pick({ 'settings.gradle.kts': 'include(":app")\n', 'app/build.gradle.kts': 'plugins { alias(libs.plugins.android.application) }\n', 'gradle/libs.versions.toml': '[plugins]\nandroid-application = { id = "com.android.application", version.ref = "agp" }\n' }), 'app', "Android Studio's version-catalog template is an app");
  assert.equal(pick({ 'app/build.gradle.kts': 'plugins { alias(libs.plugins.android.application) }\n' }), 'app', 'the alias alone names it');
  assert.equal(pick({ 'build.gradle.kts': 'plugins { id("org.springframework.boot") }\n' }), 'backend', 'a JVM server is not');
});

test('check.mjs runs the picked script and passes its exit code on; --surface overrides the pick, a wrong one exits 64', () => {
  const CHECK = join(PLUGIN, 'scripts', 'check.mjs');
  const repo = write(tempDir('onscope-dev-check-'), { 'README.md': 'x\n' });
  const run = (...a) => spawnSync(process.execPath, [CHECK, ...a], { cwd: repo, encoding: 'utf8' });
  const none = run();
  assert.match(none.stderr, /^dev check: backend surface \(no project file found\): backend\.mjs check$/m);
  assert.equal(none.status, 2, none.stdout);
  const web = run('--surface', 'web');
  assert.match(web.stderr, /^dev check: web surface \(--surface\): build\.mjs check$/m);
  assert.equal(web.status, 2, 'build.mjs with no package.json exits 2');
  const bad = run('--surface', 'ios');
  assert.equal(bad.status, 64);
  assert.match(bad.stderr, /--surface takes web, backend or app, once, not ios/);
  assert.equal(run('--surface', 'toString').status, 64, 'an Object.prototype name is no surface');
  assert.equal(run('--surface').status, 64, '--surface with no value');
  assert.match(run('--surface', 'web', '--surface=app').stderr, /--surface takes web, backend or app, once, not several/);
  const inline = run('--surface=web', '--root', repo);
  assert.match(inline.stderr, /^dev check: web surface \(--surface\): build\.mjs check$/m, '--surface=web reads as --surface web');
  assert.equal(inline.status, 2);
  const elsewhere = write(tempDir('onscope-dev-root-'), { 'package.json': JSON.stringify({ dependencies: { next: '16.0.0' } }) });
  assert.match(run(`--root=${elsewhere}`).stderr, /^dev check: web surface \(package\.json with no server or app package\)/m, '--root=<dir> picks from that dir');
});

// A dry-run start in a throwaway home, as the setup in tests/lib/worker-fixture.mjs does: the brief is rendered and printed, nothing opens.
test('--role dev --dry-run: the brief carries its skill and rules, its blocking done-check and its ten review questions', () => {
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
  writeFileSync(join(cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'dev@onscope': [{ scope: 'user', installPath: PLUGIN, version: '0.2.0' }] } }));

  const res = spawnSync(process.execPath, [WORKER, '--repo', realpathSync(repo), '--name', 'build-one', '--domain', 'shop-demo', '--thread', 'shop-demo/booking', '--destination', 'a customer can book a slot', '--owns', 'app/book/**', '--master', 'master-sid', '--model', 'sonnet', '--role', 'dev', '--dry-run'], { env, cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const { brief, entry, role } = JSON.parse(res.stdout);
  // 1: its skill, as plugin:skill, and the rules file as written.
  assert.match(brief, /^\*\*Role: dev\*\* \(from the dev plugin 0\.2\.0\)\. Use its skills: dev:dev\.$/m);
  assert.ok(brief.includes(readFileSync(join(PLUGIN, 'onscope-role.md'), 'utf8').trim()), 'the rules file is in the brief as written');
  // 2: the repo's own checks, with the plugin's own path, and blocking.
  const done = brief.split('\n').find((l) => l.startsWith('**Role done-check (dev):**'));
  assert.ok(done, brief);
  assert.ok(done.includes(`node '${PLUGIN}'/scripts/check.mjs`), done);
  assert.match(done, /It is part of done: a failure means not done\./);
  // 3: every question, numbered.
  const review = brief.split('\n').find((l) => l.startsWith('**Role review questions (dev):**'));
  assert.ok(review, brief);
  file.review.questions.forEach((q, i) => assert.ok(review.includes(`${i + 1}. ${q}`), `question ${i + 1}`));
  assert.equal(entry.role, 'dev');
  assert.deepEqual(role, { name: 'dev', plugin: 'dev', version: '0.2.0', points: ['brief', 'doneCheck', 'review', 'recommend'], notes: [] });
  assert.doesNotMatch(brief, /\{\{\w+\}\}/);
});
