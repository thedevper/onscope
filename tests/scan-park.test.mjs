import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { run, tempDir } from './helpers.mjs';

const made = [];
after(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
const temp = () => {
  const d = realpathSync(tempDir());
  made.push(d);
  return d;
};
const gitInit = (dir) => {
  mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: dir, env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null' } });
};
function setup() {
  const home = temp();
  const env = { HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude') };
  const map = (...args) => run('skills/map/scripts/map.mjs', { args, env });
  return { home, env, map };
}

test('park refuses a folder that only holds something named .git', () => {
  const { home, map } = setup();
  const fake = join(home, 'work', 'fake');
  mkdirSync(join(fake, '.git'), { recursive: true });
  assert.notEqual(map('park', 'idea', '--cwd', fake).code, 0, 'no repo and no domain');
  assert.ok(!existsSync(join(fake, '.onscope')), 'nothing written into the fake repo');
  assert.equal(map('init', 'shop').code, 0);
  assert.equal(map('park', 'idea', '--cwd', fake, '--domain', 'shop').code, 0);
  assert.ok(!existsSync(join(fake, '.onscope')), 'the idea went to the domain, not the fake repo');
  assert.match(readFileSync(join(home, '.claude', 'onscope', 'domains', 'shop', 'parked.md'), 'utf8'), /idea/);
});

test('park never appends through a symlinked parked.md', () => {
  const { home, map } = setup();
  const repo = join(home, 'work', 'r');
  gitInit(repo);
  const victim = join(home, 'zshrc');
  writeFileSync(victim, 'export A=1\n');
  mkdirSync(join(repo, '.onscope'));
  symlinkSync(victim, join(repo, '.onscope', 'parked.md'));
  const res = map('park', 'evil idea', '--cwd', repo);
  assert.notEqual(res.code, 0);
  assert.equal(readFileSync(victim, 'utf8'), 'export A=1\n');
});

test('park never creates files through a symlinked .onscope folder', () => {
  const { home, map } = setup();
  const repo = join(home, 'work', 'r');
  gitInit(repo);
  const elsewhere = join(home, 'elsewhere');
  mkdirSync(elsewhere);
  symlinkSync(elsewhere, join(repo, '.onscope'));
  const res = map('park', 'evil idea', '--cwd', repo);
  assert.notEqual(res.code, 0);
  assert.ok(!existsSync(join(elsewhere, 'parked.md')));
});

test('park refuses a --cwd that is missing, outside HOME, or a link out of HOME', () => {
  const { home, map } = setup();
  const outside = temp();
  gitInit(outside);
  assert.equal(map('init', 'shop').code, 0);
  mkdirSync(join(home, 'work'), { recursive: true });
  symlinkSync(outside, join(home, 'work', 'out'));
  for (const cwd of [join(home, 'nope'), outside, join(home, 'work', 'out')]) {
    assert.notEqual(map('park', 'idea', '--cwd', cwd, '--domain', 'shop').code, 0, cwd);
  }
  assert.ok(!existsSync(join(outside, '.onscope')));
  assert.ok(!existsSync(join(home, '.claude', 'onscope', 'domains', 'shop', 'parked.md')), 'not even the domain file');
});

test('park still writes a plain line in a real repo', () => {
  const { home, map } = setup();
  const repo = join(home, 'work', 'r');
  gitInit(repo);
  assert.equal(map('park', 'good idea', '--cwd', repo).code, 0);
  assert.match(readFileSync(join(repo, '.onscope', 'parked.md'), 'utf8'), /good idea/);
});

test('park does not trust a repo whose core.worktree points somewhere else', () => {
  const { home, map } = setup();
  const repo = join(home, 'work', 'r');
  const other = join(home, 'work', 'other');
  gitInit(repo);
  mkdirSync(other);
  execFileSync('git', ['config', 'core.worktree', other], { cwd: repo });
  assert.notEqual(map('park', 'idea', '--cwd', repo).code, 0);
  assert.ok(!existsSync(join(other, '.onscope')) && !existsSync(join(repo, '.onscope')));
});
