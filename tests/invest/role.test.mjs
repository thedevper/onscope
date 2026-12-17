// invest's role file against this onscope (skills/master/scripts/lib/role.mjs), a dry-run worker start with
// --role invest, and invest without onscope.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from '../helpers.mjs';
import { POINTS, readRole, ROLE_FILE } from '../../skills/master/scripts/lib/role.mjs';

const INVEST = join(ROOT, 'plugins', 'invest');
const file = JSON.parse(readFileSync(join(INVEST, ROLE_FILE), 'utf8'));
const WORKER = join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs');
const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? (n === 'node_modules' ? [] : walk(join(d, n))) : [join(d, n)]));

test('invest declares brief, doneCheck and review at versions this onscope reads, and they read with no note', () => {
  for (const k of ['brief', 'doneCheck', 'review']) assert.ok(file[k]?.v <= POINTS[k], `${k} v${file[k]?.v}`);
  assert.equal(file.recommend, undefined, 'invest recommends nothing');
  const r = readRole({ id: 'invest@onscope', dir: INVEST, version: '0.1.0', file });
  assert.deepEqual(r.notes, []);
  assert.deepEqual(r.brief.skills, ['invest:invest', 'invest:calls']);
  assert.equal(r.doneCheck.blocks, true, 'a call with no kill criteria, a partial result or an order means not done');
  assert.equal(r.review.questions.length, 7);
  for (const topic of [/^Bear case:/, /^Numbers from code:/, /^Facts and views apart:/, /^No orders:/, /^Calls:/, /^Privacy:/, /^Base rates:/]) {
    assert.ok(r.review.questions.some((q) => topic.test(q)), String(topic));
  }
});

test("invest's done-check runs a command its own calls.mjs has, and reads the key it prints", () => {
  const calls = readFileSync(join(INVEST, 'scripts', 'calls.mjs'), 'utf8');
  const [, cmd] = /calls\.mjs (\w+)/.exec(file.doneCheck.run);
  assert.equal(cmd, 'check');
  assert.match(calls, /cmd === 'check'/);
  assert.match(file.doneCheck.pass, /failed 0/);
  assert.match(calls, /ok: all\.length === 0, failed: all\.length/, 'check prints failed');
});

test('invest works alone: none of its files reads the role file or imports from outside the plugin', () => {
  const code = walk(INVEST).filter((f) => /\.(m?js|ts)$/.test(f));
  assert.ok(code.length >= 5);
  for (const f of code) {
    const text = readFileSync(f, 'utf8');
    assert.doesNotMatch(text, /onscope-role/, relative(ROOT, f));
    for (const [, spec] of text.matchAll(/(?:from|import\()\s*['"](\.[^'"]+)['"]/g)) {
      assert.ok(!relative(INVEST, resolve(dirname(f), spec)).startsWith('..'), `${relative(ROOT, f)} imports ${spec}`);
    }
  }
});

test('onscope core never reads invest: no file under skills, scripts, hooks or rules names it', () => {
  for (const dir of ['skills', 'scripts', 'hooks', 'rules']) {
    for (const f of walk(join(ROOT, dir))) assert.doesNotMatch(readFileSync(f, 'utf8'), /plugins\/invest|invest@onscope/, relative(ROOT, f));
  }
});

test('the name is in one place per file: plugin.json, the marketplace, the role file and the folder agree', () => {
  const plugin = JSON.parse(readFileSync(join(INVEST, '.claude-plugin', 'plugin.json'), 'utf8'));
  const market = JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8'));
  const entry = market.plugins.find((p) => p.source === './plugins/invest');
  assert.equal(plugin.name, 'invest');
  assert.equal(entry?.name, plugin.name);
  assert.equal(file.role, plugin.name);
  assert.ok(file.brief.skills.includes(plugin.name));
  assert.match(market.description, /\binvest\b/);
});

// A dry-run start in a throwaway home, as the setup in tests/lib/worker-fixture.mjs does: the brief is rendered and printed, nothing opens.
test('--role invest --dry-run: the brief carries its skills and rules, its blocking done-check and its seven review questions', () => {
  const home = tempDir();
  const bin = join(home, 'bin');
  const cfg = join(home, 'cfg');
  const data = join(cfg, 'onscope');
  const repo = join(home, 'work', 'demo-notes');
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
  writeFileSync(join(cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'invest@onscope': [{ scope: 'user', installPath: INVEST, version: '0.1.0' }] } }));

  const res = spawnSync(process.execPath, [WORKER, '--repo', realpathSync(repo), '--name', 'invest-one', '--domain', 'notes-demo', '--thread', 'notes-demo/acme', '--destination', 'an ACME earnings analysis with a call', '--owns', 'invest/**', '--master', 'master-sid', '--model', 'sonnet', '--role', 'invest', '--dry-run'], { env, cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const { brief, entry, role } = JSON.parse(res.stdout);
  assert.match(brief, /^\*\*Role: invest\*\* \(from the invest plugin 0\.1\.0\)\. Use its skills: invest:invest, invest:calls\.$/m);
  assert.ok(brief.includes(readFileSync(join(INVEST, 'onscope-role.md'), 'utf8').trim()), 'the rules file is in the brief as written');
  const done = brief.split('\n').find((l) => l.startsWith('**Role done-check (invest):**'));
  assert.ok(done, brief);
  assert.ok(done.includes(`node '${INVEST}'/scripts/calls.mjs check`), done);
  assert.match(done, /It is part of done: a failure means not done\./);
  const review = brief.split('\n').find((l) => l.startsWith('**Role review questions (invest):**'));
  assert.ok(review, brief);
  file.review.questions.forEach((q, i) => assert.ok(review.includes(`${i + 1}. ${q}`), `question ${i + 1}`));
  assert.equal(entry.role, 'invest');
  assert.deepEqual(role, { name: 'invest', plugin: 'invest', version: '0.1.0', points: ['brief', 'doneCheck', 'review'], notes: [] });
  assert.doesNotMatch(brief, /\{\{\w+\}\}/);
});
