import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';

const GIT_ENV = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid', GIT_CONFIG_GLOBAL: '/dev/null' };
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: { PATH: process.env.PATH, ...GIT_ENV }, encoding: 'utf8' }).trim();
const write = (repo, rel, text) => {
  mkdirSync(dirname(join(repo, rel)), { recursive: true });
  writeFileSync(join(repo, rel), text);
};

// A scaffold shop: two TS modules, one migration, one compose service. The domain "shop" is bound to it.
function scaffold() {
  const home = realpathSync(tempDir());
  const repo = join(home, 'work', 'shop');
  mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q');
  write(repo, 'src/api/handler.ts', "import { save } from '../db/store';\nexport const q = 'SELECT * FROM orders';\nsave();\n");
  write(repo, 'src/db/store.ts', 'export const save = () => 1;\n');
  write(repo, 'migrations/001.sql', 'CREATE TABLE orders (id int);\n');
  write(repo, 'docker-compose.yml', 'services:\n  cache:\n    image: redis\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'one');
  const env = { HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), ...GIT_ENV };
  const map = run('skills/map/scripts/map.mjs', { args: ['init', 'shop', '--folder', repo], env });
  assert.equal(map.code, 0, map.stderr);
  return { home, repo, env, nodes: join(home, '.claude', 'onscope', 'domains', 'shop', 'nodes') };
}
const scan = (s, extra = {}) => run('skills/map/scripts/scan.mjs', { env: { ...s.env, ...extra }, cwd: s.repo });
const read1 = (s, name) => readFileSync(join(s.nodes, name), 'utf8');

test('scan writes nodes and links with a scan@ source, silently', () => {
  const s = scaffold();
  const short = git(s.repo, 'rev-parse', '--short', 'HEAD');
  const res = scan(s);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.stdout, '');
  assert.deepEqual(readdirSync(s.nodes).sort(), ['module-api.md', 'module-db.md', 'module-migrations.md', 'repo-shop.md', 'service-cache.md', 'table-orders.md']);
  const api = read1(s, 'module-api.md');
  assert.match(api, new RegExp(`\\{to: module:db, type: imports, source: scan@${short}\\}`));
  assert.match(api, new RegExp(`\\{to: table:orders, type: uses, source: scan@${short}\\}`));
  assert.match(read1(s, 'module-migrations.md'), /\{to: table:orders, type: defines, source: scan@/);
  assert.match(read1(s, 'repo-shop.md'), /\{to: service:cache, type: runs, source: scan@/);
  const show = run('skills/map/scripts/map.mjs', { args: ['search', 'shop', 'table:orders'], env: s.env });
  assert.match(show.stdout, /module:api/);
});

test('links the scan wrote go stale, never away, and hand facts survive', () => {
  const s = scaffold();
  assert.equal(scan(s).code, 0);
  const file = join(s.nodes, 'module-api.md');
  writeFileSync(file, readFileSync(file, 'utf8') + '- [2026-10-20 → ] A hand fact.\n  source: owner\n');
  write(s.repo, 'src/api/handler.ts', 'export const q = 1;\n');
  rmSync(join(s.repo, 'migrations'), { recursive: true });
  git(s.repo, 'add', '-A');
  git(s.repo, 'commit', '-qm', 'two');
  assert.equal(scan(s).code, 0);
  const api = read1(s, 'module-api.md');
  assert.match(api, /\{to: module:db, type: imports, source: scan@[0-9a-f]+, stale: \d{4}-\d{2}-\d{2}\}/);
  assert.match(api, /\{to: table:orders, type: uses, source: scan@[0-9a-f]+, stale: /);
  assert.match(api, /A hand fact\./);
  assert.match(read1(s, 'module-migrations.md'), /^stale: \d{4}-\d{2}-\d{2}$/m);
  assert.match(read1(s, 'table-orders.md'), /^stale: /m);
  assert.doesNotMatch(read1(s, 'module-db.md'), /^stale:/m, 'module db still exists');
  const overview = run('skills/map/scripts/map.mjs', { args: ['overview', 'shop'], env: s.env });
  assert.match(overview.stdout, /module:migrations \[stale\]/);
  // The stale module is proposed to the inbox as a prose fact, not written as one.
  const inbox = run('skills/map/scripts/map.mjs', { args: ['inbox', 'shop'], env: s.env });
  assert.match(inbox.stdout, /module:migrations/);
  // Seen again: the stale mark goes.
  write(s.repo, 'migrations/001.sql', 'CREATE TABLE orders (id int);\n');
  git(s.repo, 'add', '-A');
  git(s.repo, 'commit', '-qm', 'three');
  assert.equal(scan(s).code, 0);
  assert.doesNotMatch(read1(s, 'module-migrations.md'), /^stale:/m);
});

test('a scan at the same commit is skipped', () => {
  const s = scaffold();
  assert.equal(scan(s).code, 0);
  rmSync(join(s.nodes, 'table-orders.md'));
  assert.equal(scan(s).code, 0);
  assert.ok(!existsSync(join(s.nodes, 'table-orders.md')), 'not rewritten at the same commit');
});

test('no domain bound, or a repo at HOME: nothing is scanned', () => {
  const s = scaffold();
  const other = join(s.home, 'work', 'other');
  mkdirSync(other, { recursive: true });
  git(other, 'init', '-q');
  write(other, 'src/a/x.ts', 'export {};\n');
  assert.equal(run('skills/map/scripts/scan.mjs', { env: s.env, cwd: other }).code, 0);
  git(s.home, 'init', '-q');
  write(s.home, 'src/a/x.ts', 'export {};\n');
  assert.equal(run('skills/map/scripts/scan.mjs', { env: s.env, cwd: s.home }).code, 0);
  assert.ok(!existsSync(s.nodes), 'no node written');
});

test('a credential shape in a name never reaches a node file', () => {
  const s = scaffold();
  write(s.repo, 'migrations/002.sql', 'CREATE TABLE ghp_abcdefghijklmnopqrstuvwxyz0123456789 (id int);\n');
  git(s.repo, 'add', '-A');
  git(s.repo, 'commit', '-qm', 'cred');
  assert.equal(scan(s).code, 0);
  for (const n of readdirSync(s.nodes)) assert.doesNotMatch(read1(s, n), /ghp_/);
});

test('Go imports, a Go module and a file over 2 MB', () => {
  const s = scaffold();
  write(s.repo, 'go.mod', 'module example.invalid/shop\n');
  write(s.repo, 'cmd/main.go', 'package main\nimport (\n\t"fmt"\n\t"example.invalid/shop/internal/pay"\n)\n');
  write(s.repo, 'internal/pay/pay.go', 'package pay\n');
  write(s.repo, 'src/big.ts', `import "../zzz/x";\n${'a'.repeat(2_100_000)}`);
  git(s.repo, 'add', '-A');
  git(s.repo, 'commit', '-qm', 'go');
  assert.equal(scan(s).code, 0);
  assert.match(read1(s, 'module-cmd.md'), /\{to: module:internal-pay, type: imports|\{to: module:internal\/pay, type: imports/);
  assert.ok(!existsSync(join(s.nodes, 'module-zzz.md')), 'the big file was skipped');
  assert.match(readFileSync(join(s.home, '.claude', 'onscope', 'scan', 'scan.log'), 'utf8'), /skipped 1/);
});

test('session-start spawns the scan detached and returns while a slow scan runs', () => {
  const s = scaffold();
  const t0 = Date.now();
  const input = JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'sx', cwd: s.repo });
  const res = run('scripts/session-start.mjs', { env: { ...s.env, ONSCOPE_SCAN_DELAY_MS: '3000' }, input });
  const took = Date.now() - t0;
  assert.equal(res.code, 0, res.stderr);
  assert.ok(took < 1000, `session-start took ${took} ms`);
  assert.doesNotThrow(() => JSON.parse(res.stdout), 'hook output is still one JSON document');
  // While the first scan holds the lock, a second one is skipped without waiting.
  const t1 = Date.now();
  const second = scan(s);
  assert.equal(second.code, 0);
  assert.ok(Date.now() - t1 < 1500, 'a running scan is skipped, not waited for');
  const until = Date.now() + 15000;
  while (!existsSync(join(s.nodes, 'table-orders.md')) && Date.now() < until) spawnSync('sleep', ['0.2']);
  assert.ok(existsSync(join(s.nodes, 'table-orders.md')), 'the detached scan finished');
});

test('scan.mjs holds no network or git-write calls', () => {
  const src = readFileSync(join(ROOT, 'skills/map/scripts/scan.mjs'), 'utf8');
  assert.doesNotMatch(src, /node:https?|node:net|fetch\(|'(add|commit|checkout|reset|push|stash|clean)'/);
});
