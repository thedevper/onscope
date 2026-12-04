// qa-app's role file against this onscope (skills/master/scripts/lib/role.mjs), a dry-run worker start with
// --role qa-app, qa-app without onscope, and its research tags.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from '../helpers.mjs';
import { POINTS, readRole, ROLE_FILE } from '../../skills/master/scripts/lib/role.mjs';

const PLUGIN = join(ROOT, 'plugins', 'qa-app');
const file = JSON.parse(readFileSync(join(PLUGIN, ROLE_FILE), 'utf8'));
const WORKER = join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs');
const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));

test('qa-app declares all four points at versions this onscope reads, and they read with no note', () => {
  for (const k of ['brief', 'doneCheck', 'review', 'recommend']) assert.ok(file[k]?.v <= POINTS[k], `${k} v${file[k]?.v}`);
  const r = readRole({ id: 'qa-app@onscope', dir: PLUGIN, version: '0.1.0', file });
  assert.deepEqual(r.notes, []);
  assert.deepEqual(r.brief.skills, ['qa-app:qa-app']);
  assert.equal(r.doneCheck.blocks, false, 'QA reports and never blocks');
  assert.match(file.doneCheck.run, /^node \{\{plugin\}\}\/scripts\/qa\.mjs run --pr <PR>$/);
  assert.ok(statSync(join(PLUGIN, 'scripts', 'qa.mjs')).isFile());
  assert.match(file.doneCheck.pass, /failed 0/);
  assert.match(file.doneCheck.pass, /not run.*no pass/);
  assert.equal(r.review.questions.length, 5);
});

test('qa-app works alone: none of its files reads the role file or imports from outside the plugin', () => {
  const code = walk(PLUGIN).filter((f) => /\.(m?js|ts)$/.test(f));
  assert.ok(code.length >= 2);
  for (const f of code) {
    const text = readFileSync(f, 'utf8');
    assert.doesNotMatch(text, /onscope-role/, relative(ROOT, f));
    for (const [, spec] of text.matchAll(/(?:from|import\()\s*['"](\.[^'"]+)['"]/g)) {
      assert.ok(!relative(PLUGIN, resolve(dirname(f), spec)).startsWith('..'), `${relative(ROOT, f)} imports ${spec}`);
    }
  }
  // Every file the skill and the README point to is in the plugin.
  for (const [base, name] of [[join(PLUGIN, 'skills', 'qa-app'), 'SKILL.md'], [PLUGIN, 'README.md']]) {
    const text = readFileSync(join(base, name), 'utf8');
    for (const [, p] of text.matchAll(/\]\(([^)#:]+)(?:#[^)]*)?\)/g)) assert.ok(statSync(join(base, p)), `${name}: ${p}`);
  }
});

test('every [R-…] tag the skill, the agents and the heuristics name is defined in research.md, with a URL', () => {
  const refs = join(PLUGIN, 'skills', 'qa-app', 'references');
  const research = readFileSync(join(refs, 'research.md'), 'utf8');
  const lines = research.split('\n').filter((l) => /^- \*\*\[R-/.test(l));
  const defined = new Set(lines.map((l) => /\[(R-[\w-]+)\]/.exec(l)[1]));
  assert.equal(defined.size, lines.length, 'a tag is defined twice');
  const readers = [join(refs, 'heuristics.md'), join(PLUGIN, 'skills', 'qa-app', 'SKILL.md'), ...walk(join(PLUGIN, 'agents'))];
  const used = new Set(readers.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/\[(R-[\w-]+)\]/g)].map((m) => m[1])));
  assert.ok(used.size > 5);
  assert.deepEqual([...used].filter((t) => !defined.has(t)), []);
  // Each definition carries its source: a URL on the line or the lines that continue it.
  for (const tag of defined) assert.match(research.split(`**[${tag}]**`)[1].split('\n- ')[0], /https:\/\//, tag);
  assert.match(research, /read 20\d{2}-\d{2}-\d{2}/);
});

const plugin = JSON.parse(readFileSync(join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8'));
const entry = JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8')).plugins.find((p) => p.source === './plugins/qa-app');

test('the name agrees across plugin.json, the role file and the marketplace entry', () => {
  assert.equal(plugin.name, 'qa-app');
  assert.equal(file.role, plugin.name);
  assert.ok(file.brief.skills.includes(plugin.name));
  assert.ok(entry, 'marketplace.json has an entry with source ./plugins/qa-app');
  assert.equal(entry.name, plugin.name);
});

// A dry-run start in a throwaway home, as the setup in tests/lib/worker-fixture.mjs does: the brief is rendered and printed, nothing opens.
test('--role qa-app --dry-run: the brief carries its skill and rules, its report-only done-check and its review questions', () => {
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
  writeFileSync(join(repo, 'pubspec.yaml'), 'name: demo\ndependencies:\n  flutter:\n    sdk: flutter\n');
  git('add', '.');
  git('commit', '-qm', 'init');
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: home, CLAUDE_CONFIG_DIR: cfg, TMPDIR: join(home, 'tmp'), __CFBundleIdentifier: 'com.cmuxterm.app', TERM_PROGRAM: 'ghostty', CMUX_SOCKET_PATH: join(home, 'cmux.sock'), ONSCOPE_OSASCRIPT: join(bin, 'osascript') };
  writeFileSync(join(cfg, '.claude.json'), JSON.stringify({ projects: { [realpathSync(repo)]: { hasTrustDialogAccepted: true } } }));
  writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, repos: [realpathSync(repo)] }));
  const ms = spawnSync(process.execPath, [WORKER, '--master-settings'], { env, cwd, encoding: 'utf8' });
  assert.equal(ms.status, 0, ms.stderr);
  Object.assign(env, JSON.parse(readFileSync(join(data, 'master-settings.json'), 'utf8')).env);
  writeFileSync(join(data, 'master-session.json'), JSON.stringify({ sessionId: 'master-sid', at: '2026-11-16T00:00:00.000Z' }));
  writeFileSync(join(cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'qa-app@onscope': [{ scope: 'user', installPath: PLUGIN, version: '0.1.0' }] } }));

  const res = spawnSync(process.execPath, [WORKER, '--repo', realpathSync(repo), '--name', 'qa-one', '--domain', 'shop-demo', '--thread', 'shop-demo/booking', '--destination', 'the booking screen is QAed', '--owns', 'qa/**', '--master', 'master-sid', '--role', 'qa-app', '--dry-run'], { env, cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const { brief, entry: started, role } = JSON.parse(res.stdout);
  assert.match(brief, /^\*\*Role: qa-app\*\* \(from the qa-app plugin 0\.1\.0\)\. Use its skills: qa-app:qa-app\.$/m);
  assert.ok(brief.includes(readFileSync(join(PLUGIN, 'onscope-role.md'), 'utf8').trim()), 'the rules file is in the brief as written');
  // a pubspec naming flutter matches dep:flutter in appliesWhen, so the check applies, with the plugin's own path, and reports only.
  const done = brief.split('\n').find((l) => l.startsWith('**Role done-check (qa-app):**'));
  assert.ok(done, brief);
  assert.ok(done.includes(`node '${PLUGIN}'/scripts/qa.mjs run --pr <PR>`), done);
  assert.match(done, /It is report-only/);
  assert.doesNotMatch(done, /not applicable/);
  const review = brief.split('\n').find((l) => l.startsWith('**Role review questions (qa-app):**'));
  assert.ok(review, brief);
  file.review.questions.forEach((q, i) => assert.ok(review.includes(`${i + 1}. ${q}`), `question ${i + 1}`));
  assert.equal(started.role, 'qa-app');
  assert.deepEqual(role, { name: 'qa-app', plugin: 'qa-app', version: '0.1.0', points: ['brief', 'doneCheck', 'review', 'recommend'], notes: [] });
  assert.doesNotMatch(brief, /\{\{\w+\}\}/);
});
