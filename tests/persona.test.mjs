import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';

const TRAITS = ['--length', 'terse', '--praise', 'none', '--teaching', 'why', '--ideas', 'many', '--register', 'casual', '--language', 'th'];

function sandbox() {
  const home = tempDir();
  const config = join(home, 'config');
  const project = join(home, 'project');
  mkdirSync(config);
  mkdirSync(project);
  const compose = (...args) => run('scripts/compose.mjs', { args, env: { HOME: home, CLAUDE_CONFIG_DIR: config } });
  return { home, config, project, compose };
}

const frontmatter = (text) => /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? '';

test('compose writes persona-<name>.md with keep-coding-instructions: true and no force-for-plugin', () => {
  const { config, compose } = sandbox();
  const res = compose('--name', 'work', ...TRAITS);
  assert.equal(res.code, 0, res.stderr);
  const file = join(config, 'output-styles', 'persona-work.md');
  const text = readFileSync(file, 'utf8');
  const fm = frontmatter(text);
  assert.match(fm, /^name: persona-work$/m);
  assert.match(fm, /^keep-coding-instructions: true$/m);
  assert.match(fm, /^description: .+/m);
  assert.doesNotMatch(text, /force-for-plugin/);
  assert.match(text, /Thai/);
  assert.match(text, /truthful/i, 'the hard rule is in every persona');
  assert.match(res.stdout, /restart/i);
});

test('compose refuses a missing trait, a bad value and a path-like name, writing nothing', () => {
  const { config, compose } = sandbox();
  assert.notEqual(compose('--name', 'x', '--length', 'terse').code, 0);
  assert.notEqual(compose('--name', 'x', ...TRAITS.slice(0, -1), 'klingon').code, 0);
  assert.notEqual(compose('--name', '../evil', ...TRAITS).code, 0);
  assert.equal(existsSync(join(config, 'output-styles')), false);
});

test('compose does not replace an existing persona without --replace', () => {
  const { config, compose } = sandbox();
  assert.equal(compose('--name', 'work', ...TRAITS).code, 0);
  const file = join(config, 'output-styles', 'persona-work.md');
  writeFileSync(file, 'hand edited\n');
  const again = compose('--name', 'work', ...TRAITS);
  assert.notEqual(again.code, 0);
  assert.equal(readFileSync(file, 'utf8'), 'hand edited\n');
  assert.equal(compose('--name', 'work', ...TRAITS, '--replace').code, 0);
  assert.match(readFileSync(file, 'utf8'), /keep-coding-instructions: true/);
});

test('--select project writes outputStyle to the project settings.local.json and keeps other keys', () => {
  const { project, compose } = sandbox();
  mkdirSync(join(project, '.claude'));
  const local = join(project, '.claude', 'settings.local.json');
  writeFileSync(local, JSON.stringify({ permissions: { allow: ['Bash(ls)'] } }));
  const res = compose('--name', 'work', ...TRAITS, '--select', 'project', '--dir', project);
  assert.equal(res.code, 0, res.stderr);
  const s = JSON.parse(readFileSync(local, 'utf8'));
  assert.equal(s.outputStyle, 'persona-work');
  assert.deepEqual(s.permissions, { allow: ['Bash(ls)'] });
});

test('--use selects a shipped preset as the user default without composing', () => {
  const { config, compose } = sandbox();
  const res = compose('--use', 'onscope:owner', '--select', 'user');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(JSON.parse(readFileSync(join(config, 'settings.json'), 'utf8')).outputStyle, 'onscope:owner');
  assert.equal(existsSync(join(config, 'output-styles')), false);
});

test('shipped presets: owner, silent, helper, teacher, each keeping coding instructions and never forced', () => {
  const dir = join(ROOT, 'output-styles');
  assert.deepEqual(readdirSync(dir).sort(), ['helper.md', 'owner.md', 'silent.md', 'teacher.md']);
  for (const f of readdirSync(dir)) {
    const text = readFileSync(join(dir, f), 'utf8');
    const fm = frontmatter(text);
    assert.match(fm, /^keep-coding-instructions: true$/m, f);
    assert.match(fm, new RegExp(`^name: ${f.replace('.md', '')}$`, 'm'), f);
    assert.match(fm, /^description: .+/m, f);
    assert.doesNotMatch(text, /force-for-plugin/, f);
    assert.match(text, /truthful/i, `${f} carries the hard rule`);
  }
});

test('--select project from a subfolder writes to the repo root, the folder holding .git', () => {
  const { project, compose } = sandbox();
  mkdirSync(join(project, '.git'));
  const sub = join(project, 'src', 'deep');
  mkdirSync(sub, { recursive: true });
  const res = compose('--use', 'onscope:silent', '--select', 'project', '--dir', sub);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(JSON.parse(readFileSync(join(project, '.claude', 'settings.local.json'), 'utf8')).outputStyle, 'onscope:silent');
  assert.equal(existsSync(join(sub, '.claude')), false);
});

test('--select project needs a root: no .git and no --dir refuses, and the home folder is never a project', () => {
  const { home, project, config } = sandbox();
  const env = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: config };
  const res = spawnSync(process.execPath, [join(ROOT, 'scripts/compose.mjs'), '--use', 'default', '--select', 'project'], { cwd: project, env, encoding: 'utf8' });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /--dir/);
  const atHome = spawnSync(process.execPath, [join(ROOT, 'scripts/compose.mjs'), '--use', 'default', '--select', 'project', '--dir', home], { env, encoding: 'utf8' });
  assert.notEqual(atHome.status, 0);
  assert.equal(existsSync(join(project, '.claude')), false);
  assert.equal(existsSync(join(home, '.claude')), false);
});

test('--use accepts only default, an onscope preset, or a persona file that exists', () => {
  const { config, compose } = sandbox();
  for (const bad of ['onscope:bogus', 'persona-missing', '../x', 'Explanatory', 'onscope:owner ']) {
    assert.notEqual(compose('--use', bad, '--select', 'user').code, 0, bad);
  }
  assert.equal(existsSync(join(config, 'settings.json')), false);
  assert.equal(compose('--use', 'default', '--select', 'user').code, 0);
  assert.equal(compose('--name', 'work', ...TRAITS).code, 0);
  assert.equal(compose('--use', 'persona-work', '--select', 'user').code, 0);
  assert.equal(JSON.parse(readFileSync(join(config, 'settings.json'), 'utf8')).outputStyle, 'persona-work');
});

test('--select project with a dotfiles repo at HOME: an explicit --dir wins, HOME and a link to it are refused', () => {
  const { home, project, compose } = sandbox();
  mkdirSync(join(home, '.git'));
  const res = compose('--use', 'onscope:owner', '--select', 'project', '--dir', project);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(JSON.parse(readFileSync(join(project, '.claude', 'settings.local.json'), 'utf8')).outputStyle, 'onscope:owner');
  const link = join(tempDir(), 'home-link');
  symlinkSync(home, link);
  assert.notEqual(compose('--use', 'onscope:owner', '--select', 'project', '--dir', link).code, 0);
  assert.equal(existsSync(join(home, '.claude')), false);
});

test('--select project refuses a case-swapped HOME on a case-insensitive volume', (t) => {
  const { home, compose } = sandbox();
  const up = join(dirname(home), basename(home).toUpperCase());
  if (up === home || !existsSync(up)) return t.skip('the temp volume is case-sensitive');
  assert.notEqual(compose('--use', 'onscope:owner', '--select', 'project', '--dir', up).code, 0);
  assert.equal(existsSync(join(home, '.claude')), false);
});

test('compose refuses a dangling link at the persona path instead of writing through it', () => {
  const { home, config, compose } = sandbox();
  mkdirSync(join(config, 'output-styles'), { recursive: true });
  const target = join(home, 'elsewhere', 'written.md');
  symlinkSync(target, join(config, 'output-styles', 'persona-work.md'));
  for (const extra of [[], ['--replace']]) {
    const res = compose('--name', 'work', ...TRAITS, ...extra);
    assert.notEqual(res.code, 0, extra.join());
    assert.match(res.stderr, /link/);
  }
  assert.equal(existsSync(target), false);
});

test('--select does not replace a settings.json that changed while compose was running', () => {
  const { home, config, compose } = sandbox();
  assert.equal(compose('--name', 'work', ...TRAITS).code, 0);
  const settings = join(config, 'settings.json');
  writeFileSync(settings, '{"model": "opus"}');
  const res = spawnSync(process.execPath, ['--import', join(import.meta.dirname, 'fixtures', 'change-settings-after-read.mjs'), join(ROOT, 'scripts', 'compose.mjs'), '--use', 'persona-work', '--select', 'user'], { env: { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: config }, encoding: 'utf8' });
  assert.notEqual(res.status, 0, res.stdout);
  assert.match(res.stderr, /settings\.json changed while it was being written; run it again/);
  assert.doesNotMatch(res.stderr, /setup|\n\s+at /, 'one line, no stack, no mention of setup');
  assert.match(readFileSync(settings, 'utf8'), /edited/, 'the other process\'s edit survives');
  assert.doesNotMatch(readFileSync(settings, 'utf8'), /outputStyle/);
});

test('--select writes settings.json under the settings lock', () => {
  const { home, config, compose } = sandbox();
  assert.equal(compose('--name', 'work', ...TRAITS).code, 0);
  const settings = join(config, 'settings.json');
  writeFileSync(settings, '{"model": "opus"}');
  writeFileSync(`${settings}.lock`, `${process.pid} held-by-the-test`);
  const res = spawnSync(process.execPath, [join(ROOT, 'scripts', 'compose.mjs'), '--use', 'persona-work', '--select', 'user'], { env: { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: config, ONSCOPE_LOCK_WAIT_MS: '300' }, encoding: 'utf8' });
  assert.notEqual(res.status, 0, res.stdout);
  assert.match(res.stderr, /locked/);
  assert.equal(readFileSync(settings, 'utf8'), '{"model": "opus"}');
});
