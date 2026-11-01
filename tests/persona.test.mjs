import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
