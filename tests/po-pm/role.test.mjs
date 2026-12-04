// po-pm's role file against this onscope (skills/master/scripts/lib/role.mjs), a dry-run worker start with
// --role po-pm, and po-pm without onscope.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from '../helpers.mjs';
import { POINTS, readRole, ROLE_FILE } from '../../skills/master/scripts/lib/role.mjs';

const PO_PM = join(ROOT, 'plugins', 'po-pm');
const file = JSON.parse(readFileSync(join(PO_PM, ROLE_FILE), 'utf8'));
const WORKER = join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs');

test('po-pm declares all three points at versions this onscope reads, and they read with no note', () => {
  for (const k of ['brief', 'doneCheck', 'review', 'recommend']) assert.ok(file[k]?.v <= POINTS[k], `${k} v${file[k]?.v}`);
  const r = readRole({ id: 'po-pm@onscope', dir: PO_PM, version: '0.1.0', file });
  assert.deepEqual(r.notes, []);
  assert.deepEqual(r.brief.skills, ['po-pm:po-pm']);
  assert.equal(r.doneCheck.blocks, true, 'a requirements file qa-web cannot read, or a criterion no test can check, means not done');
  assert.equal(r.review.questions.length, 8);
  for (const topic of [/^Problem first:/, /^Testable criteria:/, /^Scope:/, /^Who may do what:/, /^Prioritisation:/, /^Success metrics:/, /^Experiments:/, /^Direction:/]) {
    assert.ok(r.review.questions.some((q) => topic.test(q)), String(topic));
  }
});

test("po-pm's done-check runs a command its own pm.mjs has, and reads the key it prints", () => {
  const pm = readFileSync(join(PO_PM, 'scripts', 'pm.mjs'), 'utf8');
  const [, cmd] = /pm\.mjs (\w+)/.exec(file.doneCheck.run);
  assert.equal(cmd, 'check');
  assert.match(pm, /positionals\[0\] === 'check'/);
  assert.match(file.doneCheck.pass, /failed 0/);
  assert.match(pm, /ok: failed === 0, failed,/, 'check prints failed');
});

test('po-pm works alone: none of its files reads the role file or imports from outside the plugin', () => {
  const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  const code = walk(PO_PM).filter((f) => /\.(m?js|ts)$/.test(f));
  assert.ok(code.length >= 1);
  for (const f of code) {
    const text = readFileSync(f, 'utf8');
    assert.doesNotMatch(text, /onscope-role/, relative(ROOT, f));
    for (const [, spec] of text.matchAll(/(?:from|import\()\s*['"](\.[^'"]+)['"]/g)) {
      assert.ok(!relative(PO_PM, resolve(dirname(f), spec)).startsWith('..'), `${relative(ROOT, f)} imports ${spec}`);
    }
  }
  // Every file the skill and the rules point to is in the plugin.
  const skill = readFileSync(join(PO_PM, 'skills', 'po-pm', 'SKILL.md'), 'utf8');
  for (const [, p] of skill.matchAll(/\]\(([^)#:]+)(?:#[^)]*)?\)/g)) assert.ok(statSync(join(PO_PM, 'skills', 'po-pm', p)), p);
});

test('the name is in one place per file: plugin.json, the marketplace, the role file and the folder agree', () => {
  const plugin = JSON.parse(readFileSync(join(PO_PM, '.claude-plugin', 'plugin.json'), 'utf8'));
  const market = JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8'));
  const entry = market.plugins.find((p) => p.source === './plugins/po-pm');
  assert.equal(plugin.name, 'po-pm');
  assert.equal(entry?.name, plugin.name);
  assert.equal(file.role, plugin.name);
  assert.ok(file.brief.skills.includes(plugin.name));
});

// A dry-run start in a throwaway home, as the setup in tests/lib/worker-fixture.mjs does: the brief is rendered and printed, nothing opens.
test('--role po-pm --dry-run: the brief carries its skill and rules, its blocking done-check and its seven review questions', () => {
  const home = tempDir();
  const bin = join(home, 'bin');
  const cfg = join(home, 'cfg');
  const data = join(cfg, 'onscope');
  const repo = join(home, 'work', 'demo-product');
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
  writeFileSync(join(cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'po-pm@onscope': [{ scope: 'user', installPath: PO_PM, version: '0.1.0' }] } }));

  const res = spawnSync(process.execPath, [WORKER, '--repo', realpathSync(repo), '--name', 'po-one', '--domain', 'shop-demo', '--thread', 'shop-demo/booking', '--destination', 'a customer can book a slot', '--owns', 'app/book/**', '--master', 'master-sid', '--role', 'po-pm', '--dry-run'], { env, cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const { brief, entry, role } = JSON.parse(res.stdout);
  // 1: its skill, as plugin:skill, and the rules file as written.
  assert.match(brief, /^\*\*Role: po-pm\*\* \(from the po-pm plugin 0\.1\.0\)\. Use its skills: po-pm:po-pm\.$/m);
  assert.ok(brief.includes(readFileSync(join(PO_PM, 'onscope-role.md'), 'utf8').trim()), 'the rules file is in the brief as written');
  // 2: the repo's own checks, with the plugin's own path, and blocking.
  const done = brief.split('\n').find((l) => l.startsWith('**Role done-check (po-pm):**'));
  assert.ok(done, brief);
  assert.ok(done.includes(`node '${PO_PM}'/scripts/pm.mjs check`), done);
  assert.match(done, /It is part of done: a failure means not done\./);
  // 3: every question, numbered.
  const review = brief.split('\n').find((l) => l.startsWith('**Role review questions (po-pm):**'));
  assert.ok(review, brief);
  file.review.questions.forEach((q, i) => assert.ok(review.includes(`${i + 1}. ${q}`), `question ${i + 1}`));
  assert.equal(entry.role, 'po-pm');
  assert.deepEqual(role, { name: 'po-pm', plugin: 'po-pm', version: '0.1.0', points: ['brief', 'doneCheck', 'review', 'recommend'], notes: [] });
  assert.doesNotMatch(brief, /\{\{\w+\}\}/);
});
