// product's role file against this onscope (skills/master/scripts/lib/role.mjs), its done-check, a dry-run worker
// start with --role product, and product without onscope.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from '../helpers.mjs';
import { POINTS, readRole, ROLE_FILE } from '../../skills/master/scripts/lib/role.mjs';

const PLUGIN = join(ROOT, 'plugins', 'product');
const file = JSON.parse(readFileSync(join(PLUGIN, ROLE_FILE), 'utf8'));
const WORKER = join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs');

test('product declares all its points at versions this onscope reads, and they read with no note', () => {
  for (const k of ['brief', 'doneCheck', 'review', 'recommend']) assert.ok(file[k]?.v <= POINTS[k], `${k} v${file[k]?.v}`);
  const r = readRole({ id: 'product@onscope', dir: PLUGIN, version: '0.1.0', file });
  assert.deepEqual(r.notes, []);
  assert.deepEqual(r.brief.skills, ['product:product']);
  assert.equal(r.doneCheck.blocks, true, 'a requirements file qa cannot read, a criterion no test can check, or a broken design contract means not done');
  assert.equal(r.review.questions.length, 10);
  for (const topic of [/^Problem first:/, /^Testable criteria:/, /^Scope:/, /^Who may do what:/, /^Prioritisation:/, /^Success metrics:/, /^Experiments:/, /^Direction:/, /^Design contract:/, /^Design checks:/]) {
    assert.ok(r.review.questions.some((q) => topic.test(q)), String(topic));
  }
});

test("product's done-check runs check.mjs: pm.mjs check always, contract.mjs check only where design/ or docs/design/ holds a contract", () => {
  assert.equal(file.doneCheck.run, 'node {{plugin}}/scripts/check.mjs');
  assert.match(readFileSync(join(PLUGIN, 'scripts', 'pm.mjs'), 'utf8'), /positionals\[0\] === 'check'/);
  assert.match(readFileSync(join(PLUGIN, 'scripts', 'contract.mjs'), 'utf8'), /cmd === 'check'/);
  const repo = tempDir();
  const git = (...a) => spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', ...a], { cwd: repo, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'init');
  const check = () => spawnSync(process.execPath, [join(PLUGIN, 'scripts', 'check.mjs')], { cwd: repo, encoding: 'utf8', env: { ...process.env, HOME: repo } });
  let r = check();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /"failed": 0/);
  assert.match(r.stdout, /changed nothing under design\/ or docs\/design\/ and no contract is there: contract check skipped/);
  // A design/ of other things (exports, mockups) already on the default branch is no contract: a branch that touches
  // only qa/requirements.md passes.
  mkdirSync(join(repo, 'design'));
  writeFileSync(join(repo, 'design', 'mockup.png'), '');
  git('add', '.');
  git('commit', '-qm', 'mockups');
  git('switch', '-q', '-c', 'feat/stories');
  mkdirSync(join(repo, 'qa'));
  const good = '---\nqa-web: 1\napp: A booking app\n---\n\n# Requirements\n\n## R1 Book an appointment\n\n- AC1.1 A signed-out visitor sees the open slots of the next 7 days on /book.\n';
  writeFileSync(join(repo, 'qa', 'requirements.md'), good);
  git('add', '.');
  git('commit', '-qm', 'stories');
  r = check();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /contract check skipped/);
  // A branch that writes anything under design/ or docs/design/ (#841) is a design task: no contract, or part of
  // one, fails. Untracked counts as changed, as in pm.mjs.
  for (const [d, f] of [['design', 'README.md'], [join('docs', 'design'), 'README.md'], [join('docs', 'design'), 'DESIGN.md']]) {
    mkdirSync(join(repo, d), { recursive: true });
    writeFileSync(join(repo, d, f), '# x\n');
    r = check();
    assert.equal(r.status, 1, `${d}/${f} alone fails the contract check: ${r.stdout}`);
    assert.match(r.stdout, /design\.tokens\.json is missing/);
    rmSync(join(repo, d, f));
  }
  // A contract file on the default branch is checked even when this branch did not touch it.
  git('switch', '-q', 'main');
  writeFileSync(join(repo, 'design', 'DESIGN.md'), '# Design\n');
  git('add', '.');
  git('commit', '-qm', 'half contract');
  git('switch', '-q', 'feat/stories');
  git('rebase', '-q', 'main');
  r = check();
  assert.equal(r.status, 1, 'a contract that exists is checked on every product task');
  // A branch that moves a whole contract from design/ to docs/design/ checks it where it now is, not the gone design/.
  git('switch', '-q', 'main');
  git('rm', '-q', '-r', 'design');
  cpSync(join(PLUGIN, 'skills', 'product', 'templates', 'design'), join(repo, 'design'), { recursive: true });
  git('add', '.');
  git('commit', '-qm', 'full contract');
  git('switch', '-q', '-c', 'feat/move');
  rmSync(join(repo, 'docs'), { recursive: true, force: true }); // empty folders left by the cases above
  mkdirSync(join(repo, 'docs'));
  git('mv', 'design', join('docs', 'design'));
  git('commit', '-qm', 'move the contract');
  r = check();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /docs\/design/);
  // A branch that deletes the contract lists design/'s paths as changed; a folder that is gone is not checked.
  git('switch', '-q', '-c', 'feat/drop', 'main');
  git('rm', '-q', '-r', 'design');
  git('commit', '-qm', 'drop the contract');
  r = check();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /contract check skipped/);
  // A failing requirements file fails the run with the contract check skipped.
  git('switch', '-q', 'main');
  git('rm', '-q', '-r', 'design');
  git('commit', '-qm', 'drop the contract');
  git('switch', '-q', '-c', 'feat/x');
  mkdirSync(join(repo, 'qa'), { recursive: true });
  writeFileSync(join(repo, 'qa', 'requirements.md'), '# no front matter\n');
  git('add', '.');
  git('commit', '-qm', 'stories');
  r = check();
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /contract check skipped/);
});

test('product works alone: none of its files reads the role file or imports from outside the plugin', () => {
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
  const skill = readFileSync(join(PLUGIN, 'skills', 'product', 'SKILL.md'), 'utf8');
  for (const [, p] of skill.matchAll(/\]\(([^)#:]+)(?:#[^)]*)?\)/g)) assert.ok(statSync(join(PLUGIN, 'skills', 'product', p)), p);
});

test('the name is in one place per file: plugin.json, the marketplace, the role file and the folder agree', () => {
  const plugin = JSON.parse(readFileSync(join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8'));
  const market = JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8'));
  const entry = market.plugins.find((p) => p.source === './plugins/product');
  assert.equal(plugin.name, 'product');
  assert.equal(entry?.name, plugin.name);
  assert.equal(file.role, plugin.name);
  assert.ok(file.brief.skills.includes(plugin.name));
});

// A dry-run start in a throwaway home, as the setup in tests/lib/worker-fixture.mjs does: the brief is rendered and printed, nothing opens.
test('--role product --dry-run: the brief carries its skill and rules, its blocking done-check and its review questions', () => {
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
  writeFileSync(join(cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'product@onscope': [{ scope: 'user', installPath: PLUGIN, version: '0.1.0' }] } }));

  const res = spawnSync(process.execPath, [WORKER, '--repo', realpathSync(repo), '--name', 'po-one', '--domain', 'shop-demo', '--thread', 'shop-demo/booking', '--destination', 'a customer can book a slot', '--owns', 'app/book/**', '--master', 'master-sid', '--role', 'product', '--dry-run'], { env, cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const { brief, entry, role } = JSON.parse(res.stdout);
  // 1: its skill, as plugin:skill, and the rules file as written.
  assert.match(brief, /^\*\*Role: product\*\* \(from the product plugin 0\.1\.0\)\. Use its skills: product:product\.$/m);
  assert.ok(brief.includes(readFileSync(join(PLUGIN, 'onscope-role.md'), 'utf8').trim()), 'the rules file is in the brief as written');
  // 2: the repo's own checks, with the plugin's own path, and blocking.
  const done = brief.split('\n').find((l) => l.startsWith('**Role done-check (product):**'));
  assert.ok(done, brief);
  assert.ok(done.includes(`node '${PLUGIN}'/scripts/check.mjs`), done);
  assert.match(done, /It is part of done: a failure means not done\./);
  // 3: every question, numbered.
  const review = brief.split('\n').find((l) => l.startsWith('**Role review questions (product):**'));
  assert.ok(review, brief);
  file.review.questions.forEach((q, i) => assert.ok(review.includes(`${i + 1}. ${q}`), `question ${i + 1}`));
  assert.equal(entry.role, 'product');
  assert.deepEqual(role, { name: 'product', plugin: 'product', version: '0.1.0', points: ['brief', 'doneCheck', 'review', 'recommend'], notes: [] });
  assert.doesNotMatch(brief, /\{\{\w+\}\}/);
});
