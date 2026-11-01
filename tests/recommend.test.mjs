import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';

const catalog = JSON.parse(readFileSync(join(ROOT, 'skills/recommend/catalog.json'), 'utf8'));

function sandbox() {
  const home = tempDir();
  const config = join(home, 'config');
  const data = join(home, 'data');
  const goRepo = join(home, 'go-shop');
  const webRepo = join(home, 'web-shop');
  mkdirSync(config);
  mkdirSync(join(goRepo, '.git'), { recursive: true });
  writeFileSync(join(goRepo, 'go.mod'), 'module example.test/shop\n');
  mkdirSync(join(webRepo, '.git'), { recursive: true });
  writeFileSync(join(webRepo, 'package.json'), JSON.stringify({ dependencies: { next: '15.0.0', react: '19.0.0' } }));
  const env = { HOME: home, CLAUDE_CONFIG_DIR: config, CLAUDE_PLUGIN_DATA: data };
  const rec = (...args) => run('scripts/recommend.mjs', { args, env });
  const match = (dir) => {
    const res = rec('match', '--dir', dir);
    assert.equal(res.code, 0, res.stderr);
    return JSON.parse(res.stdout);
  };
  return { home, config, data, goRepo, webRepo, rec, match };
}

test('catalog: every entry has name, purpose, source, licence verified with a date, install, triggers and why', () => {
  assert.ok(catalog.items.length >= 15);
  const names = new Set();
  for (const it of catalog.items) {
    assert.match(it.name, /^[a-z0-9-]+$/, JSON.stringify(it));
    assert.ok(!names.has(it.name), `duplicate ${it.name}`);
    names.add(it.name);
    assert.ok(it.for && it.for.length <= 120 && !it.for.includes('\n'), `${it.name}: one-line purpose`);
    assert.match(it.source, /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/, `${it.name}: source`);
    assert.match(it.licence, /^(MIT|Apache-2\.0)$/, `${it.name}: licence`);
    assert.match(it.licenceVerified, /^\d{4}-\d{2}-\d{2} gh api repos\/[\w.-]+\/[\w.-]+/, `${it.name}: licence check record`);
    assert.ok(['user', 'project'].includes(it.scope), `${it.name}: scope`);
    assert.ok(it.install.plugin || (Array.isArray(it.install.skills) && it.install.skills.length), `${it.name}: install`);
    assert.ok(it.triggers && Array.isArray(it.triggers.topics) && it.triggers.topics.length, `${it.name}: triggers`);
    assert.ok(it.why, `${it.name}: why`);
  }
  for (const want of ['rodu', 'frontend-design', 'context7', 'golang-samber']) assert.ok(names.has(want), want);
});

test('command prints an unmodified install from the source and runs nothing', () => {
  const { config, rec } = sandbox();
  const skills = rec('command', 'golang-samber');
  assert.equal(skills.code, 0, skills.stderr);
  assert.match(skills.stdout, /git clone --depth 1 https:\/\/github\.com\/samber\/cc-skills-golang /);
  assert.match(skills.stdout, /skills\/golang-testing/);
  const plugin = rec('command', 'rodu');
  assert.match(plugin.stdout, /claude plugin install rodu@onscope --scope user/);
  assert.equal(existsSync(join(config, 'skills')), false, 'printing a command installs nothing');
  assert.notEqual(rec('command', 'no-such-item').code, 0);
});

test('a project-scope command names the project root in full, never the shell cwd', () => {
  const { goRepo, rec } = sandbox();
  const sub = join(goRepo, 'cmd');
  mkdirSync(sub);
  const skills = rec('command', 'ddd', '--dir', sub);
  assert.equal(skills.code, 0, skills.stderr);
  assert.ok(skills.stdout.includes(`mkdir -p '${join(goRepo, '.claude', 'skills')}'`), skills.stdout);
  assert.doesNotMatch(skills.stdout, /(^|[ ])\.claude\/skills/);
  const plugin = rec('command', 'slidev', '--dir', sub);
  assert.ok(plugin.stdout.startsWith(`cd '${goRepo}' && `), plugin.stdout);
  assert.match(plugin.stdout, /--scope project$/m);
});

test('list --scope user gives only the everywhere items, each with its source, licence and install line', () => {
  const { rec } = sandbox();
  const res = rec('list', '--scope', 'user');
  assert.equal(res.code, 0, res.stderr);
  const lines = res.stdout.trim().split('\n');
  assert.equal(lines.length, catalog.items.filter((i) => i.scope === 'user').length);
  for (const l of lines) assert.match(l, /\(everywhere\).*Source: https:\/\/github\.com\/.*\((MIT|Apache-2\.0)\)\. Install: `.+`$/);
});

test('match offers the Go items in a Go repo and the web items in a Next repo', () => {
  const { goRepo, webRepo, match } = sandbox();
  const go = match(goRepo).offer.map((o) => o.name);
  assert.ok(go.includes('golang-samber'), go.join());
  assert.ok(!go.includes('ecc-web'), go.join());
  const web = match(webRepo).offer.map((o) => o.name);
  assert.ok(web.includes('ecc-web'), web.join());
  assert.ok(!web.includes('golang-samber'), web.join());
});

test('a "no" is remembered per project: never re-offered there, still offered elsewhere', () => {
  const { goRepo, home, rec, match } = sandbox();
  assert.equal(rec('answer', 'golang-samber', 'no', '--dir', goRepo).code, 0);
  assert.ok(!match(goRepo).offer.some((o) => o.name === 'golang-samber'));
  assert.ok(!match(join(goRepo)).candidates.some((o) => o.name === 'golang-samber'));
  const other = join(home, 'go-other');
  mkdirSync(join(other, '.git'), { recursive: true });
  writeFileSync(join(other, 'go.mod'), 'module example.test/other\n');
  assert.ok(match(other).offer.some((o) => o.name === 'golang-samber'));
});

test('a subfolder counts as the same project as its repo root', () => {
  const { goRepo, rec, match } = sandbox();
  const sub = join(goRepo, 'internal', 'api');
  mkdirSync(sub, { recursive: true });
  assert.equal(rec('answer', 'golang-samber', 'no', '--dir', sub).code, 0);
  assert.ok(!match(goRepo).offer.some((o) => o.name === 'golang-samber'));
});

test('a global "no" (from /setup) applies in every project', () => {
  const { goRepo, rec, match } = sandbox();
  assert.equal(rec('answer', 'golang-samber', 'no', '--global').code, 0);
  assert.ok(!match(goRepo).offer.some((o) => o.name === 'golang-samber'));
});

test('an item already installed is not offered', () => {
  const { config, goRepo, match } = sandbox();
  for (const p of ['golang-concurrency', 'golang-testing']) mkdirSync(join(config, 'skills', p), { recursive: true });
  assert.ok(!match(goRepo).offer.some((o) => o.name === 'golang-samber'));
});

test('answer refuses an unknown item or answer and writes nothing', () => {
  const { data, goRepo, rec } = sandbox();
  assert.notEqual(rec('answer', 'nope', 'no', '--dir', goRepo).code, 0);
  assert.notEqual(rec('answer', 'golang-samber', 'maybe', '--dir', goRepo).code, 0);
  assert.equal(existsSync(join(data, 'recommend.json')), false);
});

test('the recommend script has no way to install: it never spawns a process', () => {
  const src = readFileSync(join(ROOT, 'scripts/recommend.mjs'), 'utf8');
  assert.doesNotMatch(src, /child_process|execSync|spawn/);
});

test('persona, research and recommend descriptions are at most 300 chars and name Thai triggers', () => {
  for (const name of ['persona', 'research', 'recommend']) {
    const text = readFileSync(join(ROOT, 'skills', name, 'SKILL.md'), 'utf8');
    const desc = /^description: (.*)$/m.exec(text)?.[1] ?? '';
    assert.ok(desc.length > 50 && [...desc].length <= 300, `${name}: ${[...desc].length} chars`);
    assert.match(desc, /[฀-๿]/, `${name}: Thai trigger words`);
  }
});

test('trigger evals: 5 should-fire and 5 near-miss cases per skill, Thai and English, free graders only', () => {
  for (const name of ['persona', 'research', 'recommend']) {
    // Flat case folders: claude plugin eval names a case by its folder, so names must be unique.
    const dir = join(ROOT, 'evals');
    const prefix = `${name}-trigger-`;
    const cases = readdirSync(dir).filter((c) => c.startsWith(prefix)).sort();
    assert.deepEqual(cases.map((c) => c.slice(prefix.length)), ['fire-1', 'fire-2', 'fire-3', 'fire-4', 'fire-5', 'near-1', 'near-2', 'near-3', 'near-4', 'near-5'], name);
    let thai = 0;
    for (const c of cases) {
      assert.doesNotMatch(readFileSync(join(dir, c, 'prompt.md'), 'utf8').split('---')[1], /: .*: /, `${c}: frontmatter value holds ": "`);
      const prompt = readFileSync(join(dir, c, 'prompt.md'), 'utf8');
      if (/[฀-๿]/.test(prompt)) thai++;
      const graders = readdirSync(join(dir, c, 'graders'));
      assert.deepEqual(graders, ['skill.md'], `${name}/${c}`);
      const g = readFileSync(join(dir, c, 'graders', 'skill.md'), 'utf8');
      assert.match(g, /^type: tool_used$/m);
      assert.match(g, /^tool: Skill$/m);
      assert.ok(g.includes(`${name}"`), `${name}/${c}: grader matches the skill`);
      assert.match(g, c.includes('-fire-') ? /^min: 1$/m : /^max: 0$/m, `${name}/${c}`);
    }
    assert.ok(thai >= 4 && thai <= 6, `${name}: ${thai} Thai prompts`);
  }
});
