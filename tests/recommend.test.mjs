import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';

const catalog = JSON.parse(readFileSync(join(ROOT, 'skills/recommend/catalog.json'), 'utf8'));
// The role plugins this repo ships, each with the catalog its role file's recommend point names.
const ROLES = ['dev-app', 'dev-backend', 'dev-ops', 'dev-web', 'po-pm', 'ux-ui'];
const roleCatalog = (r) => JSON.parse(readFileSync(join(ROOT, 'plugins', r, JSON.parse(readFileSync(join(ROOT, 'plugins', r, 'onscope-role.json'), 'utf8')).recommend.catalog), 'utf8'));
const allItems = [...catalog.items, ...ROLES.flatMap((r) => roleCatalog(r).items)];
const record = (config, plugins) => {
  mkdirSync(join(config, 'plugins'), { recursive: true });
  writeFileSync(join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins }));
};
const shipped = (...names) => Object.fromEntries(names.map((n) => [`${n}@onscope`, [{ scope: 'user', installPath: join(ROOT, 'plugins', n) }]]));

function sandbox() {
  const home = tempDir();
  const config = join(home, 'config');
  const data = join(home, 'data');
  const goRepo = join(home, 'go-shop');
  const webRepo = join(home, 'web-shop');
  mkdirSync(config);
  record(config, shipped(...ROLES)); // onscope's role plugins installed for the user: their catalogs count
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

test('catalog: every entry, in onscope and each role catalog, has name, purpose, source, licence verified with a date, install, triggers and why', () => {
  assert.ok(catalog.items.length >= 15);
  const names = new Set();
  for (const it of allItems) {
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
    if (it.install.marketplace) assert.match(it.install.marketplace, /^[\w.-]+\/[\w.-]+$/, `${it.name}: marketplace`);
    if (it.install.plugin) assert.match(it.install.plugin, /^[\w.-]+@[\w.-]+$/, `${it.name}: plugin`);
    if (it.install.skills) {
      assert.match(it.ref ?? '', /^[0-9a-f]{40}$/, `${it.name}: a skill install is pinned to a 40-hex commit`);
      for (const p of it.install.skills) assert.ok(!p.split('/').includes('..') && !p.startsWith('/'), `${it.name}: ${p}`);
    }
  }
  assert.match(catalog.note, /plugin entries are not pinned/i, 'the plugin pin limit is recorded');
  assert.match(catalog.note, /oiloil-ui-ux-guide/, 'the left-out item and its reason are recorded');
  for (const want of ['rodu', 'context7', 'ddd']) assert.ok(catalog.items.some((i) => i.name === want), want);
});

test('catalog: the exa plugin is offered for research topics and carries its privacy note', () => {
  const exa = catalog.items.find((i) => i.name === 'exa');
  assert.ok(exa, 'exa entry');
  assert.equal(exa.install.plugin, 'exa@claude-plugins-official');
  assert.equal(exa.source, 'https://github.com/exa-labs/exa-mcp-server');
  assert.equal(exa.licence, 'MIT');
  assert.equal(exa.scope, 'user');
  for (const t of ['research', 'deep research', 'หาข้อมูล', 'competitor analysis', 'literature review']) assert.ok(exa.triggers.topics.includes(t), t);
  assert.match(exa.why, /trains on query data/);
  assert.match(exa.why, /never a client, project or person's name or code/);
});

test('command prints an unmodified install from the source and runs nothing', () => {
  const { config, rec } = sandbox();
  for (const n of ['golang-samber', 'rodu']) assert.equal(rec('answer', n, 'yes', '--global').code, 0);
  const skills = rec('command', 'golang-samber');
  assert.equal(skills.code, 0, skills.stderr);
  assert.match(skills.stdout, /git clone -q -- 'https:\/\/github\.com\/samber\/cc-skills-golang' /);
  assert.match(skills.stdout, /skills\/golang-testing/);
  const plugin = rec('command', 'rodu');
  assert.match(plugin.stdout, /claude plugin install 'rodu@onscope' --scope user/);
  assert.equal(existsSync(join(config, 'skills')), false, 'printing a command installs nothing');
  assert.notEqual(rec('command', 'no-such-item').code, 0);
});

test('a project-scope command names the project root in full, never the shell cwd', () => {
  const { goRepo, rec } = sandbox();
  for (const n of ['ddd', 'slidev']) assert.equal(rec('answer', n, 'yes', '--global').code, 0);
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

test('list --scope user gives only the everywhere items, each with its source and licence, no install line before a yes', () => {
  const { rec } = sandbox();
  const res = rec('list', '--scope', 'user');
  assert.equal(res.code, 0, res.stderr);
  const lines = res.stdout.trim().split('\n');
  assert.equal(lines.length, allItems.filter((i) => i.scope === 'user').length);
  const from = new RegExp(`\\(everywhere; from (onscope|${ROLES.join('|')})\\).*Source: https://github\\.com/\\S+ \\((MIT|Apache-2\\.0)\\)\\.$`);
  for (const l of lines) assert.match(l, from);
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

test('an item onscope installed (its folders carry .onscope-source) is not offered', () => {
  const { config, goRepo, match } = sandbox();
  for (const p of ['golang-concurrency', 'golang-testing']) {
    mkdirSync(join(config, 'skills', p), { recursive: true });
    writeFileSync(join(config, 'skills', p, '.onscope-source'), 'https://github.com/samber/cc-skills-golang 246b6c4c1ab3077dee114beb9ade3bb0527dfebc\n');
  }
  assert.ok(!match(goRepo).offer.some((o) => o.name === 'golang-samber'));
});

test('a same-named folder not from onscope is reported as a conflict, never offered or counted as installed', () => {
  const { config, goRepo, rec, match } = sandbox();
  mkdirSync(join(config, 'skills', 'golang-concurrency'), { recursive: true });
  const check = () => {
    const res = match(goRepo);
    assert.ok(!res.offer.some((o) => o.name === 'golang-samber'), 'not offered');
    assert.ok(!res.candidates.some((o) => o.name === 'golang-samber'), 'not a candidate');
    const c = res.conflicts.find((o) => o.name === 'golang-samber');
    assert.ok(c, 'reported as a conflict');
    assert.match(c.reason, /a folder named golang-concurrency exists, not from onscope: rename or remove it to install/);
  };
  check();
  assert.equal(rec('answer', 'golang-samber', 'yes', '--dir', goRepo).code, 0);
  check();
  assert.equal(rec('answer', 'golang-samber', 'no', '--dir', goRepo).code, 0);
  assert.ok(!match(goRepo).conflicts.some((o) => o.name === 'golang-samber'), 'a no hides it');
});

test('a plugin record that is not a list counts as not installed; a managed install counts everywhere', () => {
  const { config, goRepo, match } = sandbox();
  writeFileSync(join(goRepo, 'slides.md'), '# deck\n');
  const record = (entries) => {
    mkdirSync(join(config, 'plugins'), { recursive: true });
    writeFileSync(join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'slidev@cc-rhuss-marketplace': entries } }));
  };
  record({ scope: 'user' });
  assert.ok(match(goRepo).offer.some((o) => o.name === 'slidev'), 'an unknown shape is offered');
  record([{ scope: 'managed' }]);
  assert.ok(!match(goRepo).offer.some((o) => o.name === 'slidev'), 'managed counts');
});

test('a plugin installed for project A does not count in project B; a user install counts everywhere', () => {
  const { config, home, match } = sandbox();
  const a = join(home, 'deck-a');
  const b = join(home, 'deck-b');
  for (const d of [a, b]) {
    mkdirSync(join(d, '.git'), { recursive: true });
    writeFileSync(join(d, 'slides.md'), '# deck\n');
  }
  const record = (entries) => {
    mkdirSync(join(config, 'plugins'), { recursive: true });
    writeFileSync(join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'slidev@cc-rhuss-marketplace': entries } }));
  };
  record([{ scope: 'project', projectPath: a }, { scope: 'local', projectPath: join(home, 'elsewhere') }]);
  assert.ok(!match(a).offer.some((o) => o.name === 'slidev'), 'installed in A');
  assert.ok(match(b).offer.some((o) => o.name === 'slidev'), 'not installed in B');
  record([{ scope: 'user' }]);
  assert.ok(!match(b).offer.some((o) => o.name === 'slidev'), 'a user install counts in B');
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

// A catalog of one local repo, so the printed install chain can really run, offline.
function localRepo(home) {
  const repo = join(home, 'author-repo');
  const git = (...a) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
  mkdirSync(join(repo, 'skills', 'alpha'), { recursive: true });
  mkdirSync(join(repo, 'skills', 'beta'), { recursive: true });
  spawnSync('git', ['init', '-q', repo]);
  writeFileSync(join(repo, 'LICENSE'), 'MIT\n');
  writeFileSync(join(repo, 'skills', 'alpha', 'SKILL.md'), 'alpha v1\n');
  writeFileSync(join(repo, 'skills', 'beta', 'SKILL.md'), 'beta v1\n');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-qm', 'v1');
  const ref = git('rev-parse', 'HEAD').stdout.trim();
  writeFileSync(join(repo, 'skills', 'alpha', 'SKILL.md'), 'alpha v2\n');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-qam', 'v2');
  const plugin = join(home, 'plugin');
  mkdirSync(join(plugin, 'skills', 'recommend'), { recursive: true });
  const item = { name: 'pack', for: 'x', source: `file://${repo}`, ref, licence: 'MIT', scope: 'user', install: { skills: ['skills/alpha', 'skills/beta'] }, triggers: { topics: ['x'] }, why: 'x' };
  writeFileSync(join(plugin, 'skills', 'recommend', 'catalog.json'), JSON.stringify({ version: 1, note: '', items: [item] }));
  return plugin;
}

test('command refuses until a yes is recorded for this project or for every project', () => {
  const { goRepo, home, rec } = sandbox();
  const before = rec('command', 'golang-samber', '--dir', goRepo);
  assert.notEqual(before.code, 0);
  assert.match(before.stderr, /yes/);
  assert.equal(rec('answer', 'golang-samber', 'no', '--dir', goRepo).code, 0);
  assert.notEqual(rec('command', 'golang-samber', '--dir', goRepo).code, 0, 'a no is not a yes');
  assert.equal(rec('answer', 'golang-samber', 'yes', '--dir', goRepo).code, 0);
  assert.equal(rec('command', 'golang-samber', '--dir', goRepo).code, 0);
  const other = join(home, 'other');
  mkdirSync(join(other, '.git'), { recursive: true });
  assert.notEqual(rec('command', 'rodu', '--dir', other).code, 0);
  assert.equal(rec('answer', 'rodu', 'yes', '--global').code, 0);
  assert.equal(rec('command', 'rodu', '--dir', other).code, 0);
});

test('the install chain checks out the pinned ref, skips a target that exists, and removes its temp clone', () => {
  const { home, config, goRepo } = sandbox();
  const plugin = localRepo(home);
  const tmp = join(home, 'tmp');
  mkdirSync(tmp);
  const env = { HOME: home, CLAUDE_CONFIG_DIR: config, CLAUDE_PLUGIN_DATA: join(home, 'data'), CLAUDE_PLUGIN_ROOT: plugin, TMPDIR: tmp };
  assert.equal(run('scripts/recommend.mjs', { args: ['answer', 'pack', 'yes', '--global'], env }).code, 0);
  const cmd = run('scripts/recommend.mjs', { args: ['command', 'pack', '--dir', goRepo], env });
  assert.equal(cmd.code, 0, cmd.stderr);
  assert.match(cmd.stdout, /trap /);
  // The clone folder is a literal path under TMPDIR, named but not made when printed (issue #1).
  const clone = new RegExp(`mkdir -m 700 '(${tmp}/skill-install-[0-9a-f]{12})'`).exec(cmd.stdout)?.[1];
  assert.ok(clone, cmd.stdout);
  assert.doesNotMatch(cmd.stdout, /\$/, 'no word built from $');
  assert.deepEqual(readdirSync(tmp), [], 'printing makes no folder');
  // A folder already there under that name stops the chain and is left alone.
  mkdirSync(clone);
  writeFileSync(join(clone, 'keep'), 'x\n');
  assert.notEqual(spawnSync('sh', ['-c', cmd.stdout], { env: { PATH: process.env.PATH, HOME: home }, encoding: 'utf8' }).status, 0);
  assert.equal(readFileSync(join(clone, 'keep'), 'utf8'), 'x\n', 'a folder it did not make is not removed');
  assert.equal(existsSync(join(config, 'skills')), false);
  rmSync(clone, { recursive: true });
  mkdirSync(join(config, 'skills', 'alpha'), { recursive: true });
  writeFileSync(join(config, 'skills', 'alpha', 'SKILL.md'), 'mine\n');
  const sh = spawnSync('sh', ['-c', cmd.stdout], { env: { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: config, TMPDIR: tmp }, encoding: 'utf8' });
  assert.equal(sh.status, 0, sh.stderr + sh.stdout);
  assert.match(sh.stdout, /skipped .*alpha.*exists, not from onscope/);
  assert.equal(readFileSync(join(config, 'skills', 'alpha', 'SKILL.md'), 'utf8'), 'mine\n', 'an existing folder is left alone');
  assert.equal(readFileSync(join(config, 'skills', 'beta', 'SKILL.md'), 'utf8'), 'beta v1\n', 'the chain went on to the next skill');
  assert.ok(existsSync(join(config, 'skills', 'beta', 'LICENSE')), 'the licence travels with the copy');
  const marker = readFileSync(join(config, 'skills', 'beta', '.onscope-source'), 'utf8');
  assert.ok(marker.includes(`file://${join(home, 'author-repo')}`) && /\b[0-9a-f]{40}\b/.test(marker), marker);
  assert.deepEqual(readdirSync(tmp), [], 'the temp clone is removed');
  rmSync(join(config, 'skills', 'alpha'), { recursive: true });
  rmSync(join(config, 'skills', 'beta'), { recursive: true });
  spawnSync('sh', ['-c', cmd.stdout], { env: { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: config, TMPDIR: tmp } });
  assert.equal(readFileSync(join(config, 'skills', 'alpha', 'SKILL.md'), 'utf8'), 'alpha v1\n', 'the pinned commit, not the newest one');
});

test('every catalog value in the printed shell is single-quoted', () => {
  const { goRepo, rec } = sandbox();
  assert.equal(rec('answer', 'golang-eduardo', 'yes', '--global').code, 0);
  assert.equal(rec('answer', 'slidev', 'yes', '--global').code, 0);
  const skills = rec('command', 'golang-eduardo', '--dir', goRepo).stdout;
  assert.match(skills, /git clone -q -- 'https:\/\/github\.com\/eduardo-sl\/go-agent-skills' '[^']*\/skill-install-[0-9a-f]{12}'/);
  assert.match(skills, /'[^']*\/skill-install-[0-9a-f]{12}'\/'skills\/\(code-quality\)\/go-error-handling'/);
  assert.match(skills, /checkout -q --detach '[0-9a-f]{40}'/);
  const plugin = rec('command', 'slidev', '--dir', goRepo).stdout;
  assert.ok(plugin.includes(`marketplace add 'rhuss/cc-rhuss-marketplace'`), plugin);
  assert.ok(plugin.includes(`plugin install 'slidev@cc-rhuss-marketplace'`), plugin);
});

test('match re-offers an item answered yes that is not installed, and not once it is', () => {
  const { config, goRepo, rec, match } = sandbox();
  assert.equal(rec('answer', 'ddd', 'yes', '--dir', goRepo).code, 0);
  const again = match(goRepo).offer.find((o) => o.name === 'ddd');
  assert.ok(again, 'offered again');
  assert.match(again.reason, /yes/);
  mkdirSync(join(goRepo, '.claude', 'skills', 'ddd'), { recursive: true });
  writeFileSync(join(goRepo, '.claude', 'skills', 'ddd', '.onscope-source'), 'https://github.com/svngoku/coding-agents-skills x\n');
  assert.ok(!match(goRepo).offer.some((o) => o.name === 'ddd'));
  assert.ok(config);
});

test('project scope needs a root: no .git needs --dir, and the home folder is refused', () => {
  const { home, config, rec } = sandbox();
  const loose = join(home, 'loose');
  mkdirSync(loose);
  const env = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: config, CLAUDE_PLUGIN_DATA: join(home, 'data') };
  assert.equal(rec('answer', 'ddd', 'yes', '--global').code, 0);
  const noRoot = spawnSync(process.execPath, [join(ROOT, 'scripts/recommend.mjs'), 'command', 'ddd'], { cwd: loose, env, encoding: 'utf8' });
  assert.notEqual(noRoot.status, 0);
  assert.match(noRoot.stderr, /--dir/);
  assert.equal(rec('command', 'ddd', '--dir', loose).code, 0, 'an explicit --dir is a root');
  const atHome = rec('command', 'ddd', '--dir', home);
  assert.notEqual(atHome.code, 0);
  assert.match(atHome.stderr, /home/);
});

test('readme prints a marked "Recommended, not carried" section with one line per catalog item', () => {
  const { rec } = sandbox();
  const res = rec('readme');
  assert.equal(res.code, 0, res.stderr);
  const lines = res.stdout.trim().split('\n');
  assert.equal(lines[0], '<!-- recommend:start -->');
  assert.equal(lines.at(-1), '<!-- recommend:end -->');
  assert.ok(res.stdout.includes('## Recommended, not carried'));
  for (const it of catalog.items) assert.ok(lines.some((l) => l.startsWith(`- [${it.name}](${it.source})`) && l.includes(it.licence)), it.name);
  assert.equal(rec('readme').stdout, res.stdout, 'deterministic');
});

test('command refuses catalog values that could act as options or leave the clone', () => {
  const { home, config, goRepo } = sandbox();
  const plugin = join(home, 'plugin');
  mkdirSync(join(plugin, 'skills', 'recommend'), { recursive: true });
  const base = { for: 'x', source: 'https://github.com/a/b', licence: 'MIT', scope: 'user', triggers: { topics: ['x'] }, why: 'x' };
  const bad = [
    { ...base, name: 'opt-ref', ref: '--upload-pack=touch', install: { skills: ['skills/x'] } },
    { ...base, name: 'up-path', ref: 'a'.repeat(40), install: { skills: ['../x'] } },
    { ...base, name: 'abs-path', ref: 'a'.repeat(40), install: { skills: ['/etc'] } },
    { ...base, name: 'opt-plugin', install: { plugin: '-x@y' } },
    { ...base, name: 'opt-market', install: { marketplace: '--evil', plugin: 'x@y' } },
    { ...base, name: 'opt-source', source: '--upload-pack=touch', ref: 'a'.repeat(40), install: { skills: ['skills/x'] } },
  ];
  writeFileSync(join(plugin, 'skills', 'recommend', 'catalog.json'), JSON.stringify({ version: 1, note: '', items: bad }));
  const env = { HOME: home, CLAUDE_CONFIG_DIR: config, CLAUDE_PLUGIN_DATA: join(home, 'data'), CLAUDE_PLUGIN_ROOT: plugin };
  for (const it of bad) {
    assert.equal(run('scripts/recommend.mjs', { args: ['answer', it.name, 'yes', '--global'], env }).code, 0);
    const res = run('scripts/recommend.mjs', { args: ['command', it.name, '--dir', goRepo], env });
    assert.notEqual(res.code, 0, `${it.name}: ${res.stdout}`);
    assert.equal(res.stdout, '', it.name);
  }
});

test('an explicit --dir wins even when HOME is a dotfiles repo, and HOME .git is never the project', () => {
  const { home, config, data, rec } = sandbox();
  mkdirSync(join(home, '.git'));
  const loose = join(home, 'loose');
  mkdirSync(join(loose, 'sub'), { recursive: true });
  assert.equal(rec('answer', 'ddd', 'yes', '--global').code, 0);
  const res = rec('command', 'ddd', '--dir', loose);
  assert.equal(res.code, 0, res.stderr);
  assert.ok(res.stdout.includes(`'${join(loose, '.claude', 'skills')}'`), res.stdout);
  const env = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: config, CLAUDE_PLUGIN_DATA: data };
  const noDir = spawnSync(process.execPath, [join(ROOT, 'scripts/recommend.mjs'), 'command', 'ddd'], { cwd: join(loose, 'sub'), env, encoding: 'utf8' });
  assert.notEqual(noDir.status, 0, noDir.stdout);
  assert.match(noDir.stderr, /--dir/);
  const link = join(tempDir(), 'home-link');
  symlinkSync(home, link);
  const viaLink = rec('command', 'ddd', '--dir', link);
  assert.notEqual(viaLink.code, 0, viaLink.stdout);
  assert.match(viaLink.stderr, /home/);
});

test('recommend says a recorded yes is a reminder of what the user said, not consent', () => {
  const md = readFileSync(join(ROOT, 'skills/recommend/SKILL.md'), 'utf8');
  assert.match(md, /reminder of what the user said, not consent/);
  assert.match(readFileSync(join(ROOT, 'scripts/recommend.mjs'), 'utf8'), /not consent/);
});

test('a --dir of / or above HOME is refused; "below the home folder" is said only under HOME', () => {
  const { home, config, data, rec } = sandbox();
  assert.equal(rec('answer', 'ddd', 'yes', '--global').code, 0);
  for (const d of ['/', dirname(home)]) {
    const res = rec('command', 'ddd', '--dir', d);
    assert.notEqual(res.code, 0, `${d}: ${res.stdout}`);
    assert.equal(res.stdout, '', d);
  }
  const outside = tempDir();
  const env = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: config, CLAUDE_PLUGIN_DATA: data };
  const run2 = (cwd) => spawnSync(process.execPath, [join(ROOT, 'scripts/recommend.mjs'), 'command', 'ddd'], { cwd, env, encoding: 'utf8' });
  const out = run2(outside);
  assert.notEqual(out.status, 0);
  assert.match(out.stderr, /--dir/);
  assert.doesNotMatch(out.stderr, /below the home folder/);
  const inside = join(home, 'loose');
  mkdirSync(inside);
  assert.match(run2(inside).stderr, /below the home folder/);
});

test('wording: the added .onscope-source file is disclosed, and step 4 names the permission dialog', () => {
  const md = readFileSync(join(ROOT, 'skills/recommend/SKILL.md'), 'utf8');
  assert.match(md, /\.onscope-source/);
  assert.match(/^4\. .*$/m.exec(md)?.[0] ?? '', /permission dialog/);
  for (const text of [md, readFileSync(join(ROOT, 'skills/recommend/catalog.json'), 'utf8'), sandbox().rec('readme').stdout]) {
    for (const line of text.split('\n').filter((l) => /unmodified/.test(l))) assert.match(line, /\.onscope-source/, line);
  }
});

test('every trigger grader matches only the onscope skill, never a same-named skill of another plugin', () => {
  const dir = join(ROOT, 'evals');
  const cases = readdirSync(dir).filter((c) => /^(persona|research|recommend)-trigger-/.test(c));
  assert.equal(cases.length, 30);
  for (const c of cases) {
    const name = c.split('-trigger-')[0];
    const g = readFileSync(join(dir, c, 'graders', 'skill.md'), 'utf8');
    assert.ok(g.includes(`input_match: '"skill"\\s*:\\s*"(?:onscope:)?${name}"'`), `${c}: ${g}`);
    const re = new RegExp(/^input_match: '(.*)'$/m.exec(g)[1]);
    assert.ok(re.test(`"skill": "onscope:${name}"`) && re.test(`"skill": "${name}"`), c);
    assert.ok(!re.test(`"skill": "oh-my-claudecode:${name}"`), `${c}: another plugin's ${name} must not pass`);
  }
});

// The temp volume decides whether a case-swapped path names the same folder; probe it.
function caseSwapped(p) {
  const swapped = join(dirname(p), basename(p).toUpperCase());
  return swapped !== p && existsSync(swapped) ? swapped : undefined;
}

test('a case-swapped HOME, HOME parent or path under HOME is no way past the HOME rules', (t) => {
  const { home, config, data, rec } = sandbox();
  const upHome = caseSwapped(home);
  if (!upHome) return t.skip('the temp volume is case-sensitive');
  mkdirSync(join(home, '.git'));
  const loose = join(home, 'loose');
  mkdirSync(join(loose, 'sub'), { recursive: true });
  assert.equal(rec('answer', 'ddd', 'yes', '--global').code, 0);
  for (const d of [upHome, caseSwapped(dirname(home)) ?? upHome]) {
    const res = rec('command', 'ddd', '--dir', d);
    assert.notEqual(res.code, 0, `${d}: ${res.stdout}`);
    assert.equal(res.stdout, '', d);
  }
  const env = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: config, CLAUDE_PLUGIN_DATA: data };
  const walk = spawnSync(process.execPath, [join(ROOT, 'scripts/recommend.mjs'), 'command', 'ddd'], { cwd: join(upHome, 'loose', 'sub'), env, encoding: 'utf8' });
  assert.notEqual(walk.status, 0, `took HOME's .git through a case-swapped cwd: ${walk.stdout}`);
});

test('the printed user install targets the same resolved skills folder that installed() checks', () => {
  const { config, goRepo, rec } = sandbox();
  assert.equal(rec('answer', 'golang-samber', 'yes', '--global').code, 0);
  const out = rec('command', 'golang-samber', '--dir', goRepo).stdout;
  assert.ok(out.includes(`mkdir -p '${join(config, 'skills')}'`), out);
  assert.doesNotMatch(out, /CLAUDE_CONFIG_DIR/);
});

test('a dangling symlink where a skill installs counts as a conflict', () => {
  const { config, goRepo, match } = sandbox();
  mkdirSync(join(config, 'skills'), { recursive: true });
  symlinkSync(join(config, 'nowhere'), join(config, 'skills', 'golang-concurrency'));
  assert.ok(match(goRepo).conflicts.some((o) => o.name === 'golang-samber'));
});

test('a corrupt installed_plugins.json is said in one line and counts nothing as installed', () => {
  const { config, goRepo, rec } = sandbox();
  writeFileSync(join(goRepo, 'slides.md'), '# deck\n');
  mkdirSync(join(config, 'plugins'), { recursive: true });
  writeFileSync(join(config, 'plugins', 'installed_plugins.json'), '{ not json');
  const res = rec('match', '--dir', goRepo);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.stderr.trim().split('\n').length, 1, res.stderr);
  assert.match(res.stderr, /installed_plugins\.json is not valid JSON.*counting no plugin as installed/);
  assert.doesNotMatch(res.stderr, /\n\s+at /);
  assert.ok(JSON.parse(res.stdout).offer.some((o) => o.name === 'slidev'));
});

test('the install chain skips a dangling symlink where a skill installs and leaves it alone', () => {
  const { home, config, goRepo } = sandbox();
  const plugin = localRepo(home);
  const env = { HOME: home, CLAUDE_CONFIG_DIR: config, CLAUDE_PLUGIN_DATA: join(home, 'data'), CLAUDE_PLUGIN_ROOT: plugin };
  assert.equal(run('scripts/recommend.mjs', { args: ['answer', 'pack', 'yes', '--global'], env }).code, 0);
  const cmd = run('scripts/recommend.mjs', { args: ['command', 'pack', '--dir', goRepo], env }).stdout;
  mkdirSync(join(config, 'skills'), { recursive: true });
  symlinkSync(join(home, 'nowhere'), join(config, 'skills', 'alpha'));
  const sh = spawnSync('sh', ['-c', cmd], { env: { PATH: process.env.PATH, HOME: home }, encoding: 'utf8' });
  assert.equal(sh.status, 0, sh.stderr + sh.stdout);
  assert.match(sh.stdout, /skipped .*alpha.*exists, not from onscope/);
  assert.equal(existsSync(join(home, 'nowhere')), false, 'nothing was written through the link');
  assert.ok(existsSync(join(config, 'skills', 'beta', '.onscope-source')));
});

test('a project-scope command refuses when .claude or .claude/skills in the project is a link', () => {
  for (const [label, prep] of [
    ['.claude link', (repo, away) => symlinkSync(away, join(repo, '.claude'))],
    ['.claude/skills link', (repo, away) => { mkdirSync(join(repo, '.claude')); symlinkSync(away, join(repo, '.claude', 'skills')); }],
  ]) {
    const { goRepo, rec } = sandbox();
    assert.equal(rec('answer', 'ddd', 'yes', '--global').code, 0);
    const away = join(goRepo, '..', `away-${label.length}`);
    mkdirSync(away);
    prep(goRepo, away);
    const res = rec('command', 'ddd', '--dir', goRepo);
    assert.notEqual(res.code, 0, label);
    assert.match(res.stderr, /link/, label);
    assert.equal(res.stdout, '', `${label}: no command printed`);
  }
});

test('answer is a locked read-modify-write: an answer recorded meanwhile survives, and a held lock stops it', () => {
  const { home, config } = sandbox();
  const data = join(config, 'onscope');
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, 'recommend.json'), JSON.stringify({ version: 1, answers: {} }));
  const env = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: config };
  const raced = spawnSync(process.execPath, ['--import', join(import.meta.dirname, 'fixtures', 'edit-recommend-after-read.mjs'), join(ROOT, 'scripts', 'recommend.mjs'), 'answer', 'context7', 'yes', '--global'], { env, encoding: 'utf8' });
  assert.equal(raced.status, 0, raced.stderr);
  const answers = JSON.parse(readFileSync(join(data, 'recommend.json'), 'utf8')).answers['*'];
  assert.deepEqual(Object.keys(answers).sort(), ['context7', 'rodu'], 'the answer recorded in between is not lost');
  writeFileSync(join(data, 'recommend.json.lock'), `${process.pid} held-by-the-test`);
  const held = run('scripts/recommend.mjs', { args: ['answer', 'frontend-design', 'yes', '--global'], env: { ...env, ONSCOPE_LOCK_WAIT_MS: '300' } });
  assert.notEqual(held.code, 0);
  assert.equal(JSON.parse(readFileSync(join(data, 'recommend.json'), 'utf8')).answers['*']['frontend-design'], undefined);
});

// A role plugin of the test's own, with a role file whose recommend point names its catalog (written as given).
function rolePlugin(home, name, catalog, point = { v: 1, catalog: 'recommend.json' }) {
  const dir = join(home, 'plugins', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'onscope-role.json'), JSON.stringify({ role: name, recommend: point }));
  if (catalog !== undefined) writeFileSync(join(dir, 'recommend.json'), typeof catalog === 'string' ? catalog : JSON.stringify(catalog));
  return { [`${name}@test`]: [{ scope: 'user', installPath: dir }] };
}
const entry = (name, extra = {}) => ({ name, for: 'A test item', source: 'https://github.com/example/x', licence: 'MIT', scope: 'user', install: { plugin: `${name}@example` }, triggers: { files: ['go.mod'], topics: ['test'] }, why: 'A test.', ...extra });
const named = (r) => [...r.offer, ...r.candidates].map((o) => o.name);

test('a role catalog is read while its plugin is installed and enabled, each item says where it is from, and is ignored when turned off', () => {
  const { config, goRepo, match, rec } = sandbox();
  const on = match(goRepo);
  assert.equal(on.offer.find((o) => o.name === 'golang-samber')?.from, 'dev-backend');
  assert.equal(on.offer.find((o) => o.name === 'context7')?.from, 'onscope');
  assert.match(rec('list').stdout, /^- \*\*golang-samber\*\* \(everywhere; from dev-backend\)/m);
  // Turned off for the user: dev-backend's items are gone, with nothing said.
  writeFileSync(join(config, 'settings.json'), JSON.stringify({ enabledPlugins: { 'dev-backend@onscope': false } }));
  const off = rec('match', '--dir', goRepo);
  assert.equal(off.code, 0, off.stderr);
  assert.equal(off.stderr, '');
  assert.ok(!named(JSON.parse(off.stdout)).some((n) => ['golang-samber', 'golang-eduardo', 'ecc-go', 'ecc-backend'].includes(n)));
  assert.notEqual(rec('command', 'golang-samber', '--dir', goRepo).code, 0, 'an item of a plugin turned off is unknown');
  // Turned off in the project's own settings only: off there, on outside it.
  writeFileSync(join(config, 'settings.json'), '{}');
  mkdirSync(join(goRepo, '.claude'), { recursive: true });
  writeFileSync(join(goRepo, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'dev-backend@onscope': false } }));
  assert.ok(!named(match(goRepo)).includes('golang-samber'));
  assert.ok(rec('list').stdout.includes('**golang-samber**'), 'list outside the project still has it');
});

test('a role plugin installed only for another project adds nothing here', () => {
  const { config, home, goRepo, match } = sandbox();
  record(config, { 'dev-backend@onscope': [{ scope: 'project', projectPath: join(home, 'elsewhere'), installPath: join(ROOT, 'plugins', 'dev-backend') }] });
  assert.ok(!named(match(goRepo)).includes('golang-samber'));
});

test('no role plugin installed: only onscope catalog items, and nothing on stderr', () => {
  const { config, goRepo, rec } = sandbox();
  record(config, {});
  const res = rec('match', '--dir', goRepo);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.stderr, '');
  const out = JSON.parse(res.stdout);
  for (const o of [...out.offer, ...out.candidates]) assert.equal(o.from, 'onscope', o.name);
  const list = rec('list');
  assert.equal(list.stderr, '');
  assert.equal(list.stdout.trim().split('\n').length, catalog.items.length);
});

test('a malformed or newer role catalog is skipped with one note; the rest still works', () => {
  const { config, home, goRepo, rec } = sandbox();
  const cases = [
    ['not JSON', '{ nope', /broken's recommend\.json cannot be read: .*: skipped/],
    ['no items', { version: 1 }, /broken's recommend\.json has no items list: skipped/],
    ['an item without why', { version: 1, items: [{ ...entry('half'), why: undefined }] }, /broken's recommend\.json: half has no why: skipped/],
    ['a newer catalog', { version: 2, items: [entry('later')] }, /broken's recommend\.json is version 2, newer than this onscope reads \(1\): skipped/],
    ['no catalog file', undefined, /recommend\.catalog: recommend\.json is not there: skipped/],
    ['a plugin id that is no string', { version: 1, items: [entry('odd', { install: { plugin: 5, skills: ['a'] } })] }, /odd: install needs a plugin or a list of skills: skipped/],
  ];
  for (const [label, cat, note] of cases) {
    rmSync(join(home, 'plugins'), { recursive: true, force: true });
    record(config, { ...shipped('dev-backend'), ...rolePlugin(home, 'broken', cat) });
    const res = rec('match', '--dir', goRepo);
    assert.equal(res.code, 0, `${label}: ${res.stderr}`);
    assert.equal(res.stderr.trim().split('\n').length, 1, `${label}: ${res.stderr}`);
    assert.match(res.stderr, note, label);
    assert.doesNotMatch(res.stderr, /\n\s+at /, label);
    assert.ok(JSON.parse(res.stdout).offer.some((o) => o.name === 'golang-samber'), `${label}: dev-backend still read`);
  }
  // A newer recommend point, or one with no version: skipped and named, never fatal.
  for (const [point, note] of [[{ v: 2, catalog: 'recommend.json' }, /recommend is version 2, newer than this onscope reads \(1\): skipped/], [{ catalog: 'recommend.json' }, /recommend needs a version/]]) {
    rmSync(join(home, 'plugins'), { recursive: true, force: true });
    record(config, rolePlugin(home, 'broken', { version: 1, items: [entry('fine')] }, point));
    const res = rec('list');
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stderr, note);
    assert.doesNotMatch(res.stdout, /\*\*fine\*\*/);
  }
  // A role file that cannot be read is named too, not passed over in silence.
  rmSync(join(home, 'plugins'), { recursive: true, force: true });
  record(config, rolePlugin(home, 'broken', { version: 1, items: [entry('fine')] }));
  writeFileSync(join(home, 'plugins', 'broken', 'onscope-role.json'), '{ nope');
  const bad = rec('list');
  assert.equal(bad.code, 0, bad.stderr);
  assert.match(bad.stderr, /onscope-role\.json of broken@test cannot be read \(EPARSE\): its recommend catalog is skipped/);
  // The same name twice in one catalog: the first is used, and the note says so.
  rmSync(join(home, 'plugins'), { recursive: true, force: true });
  record(config, rolePlugin(home, 'broken', { version: 1, items: [entry('twin'), entry('twin', { for: 'B' })] }));
  const twin = rec('list');
  assert.equal(twin.stderr, "recommend: twin is in broken's catalog twice: the first is used\n");
  assert.equal(twin.stdout.match(/\*\*twin\*\*/g).length, 1);
  // A catalog outside the plugin is refused.
  rmSync(join(home, 'plugins'), { recursive: true, force: true });
  writeFileSync(join(home, 'outside.json'), JSON.stringify({ version: 1, items: [entry('stray')] }));
  record(config, rolePlugin(home, 'broken', undefined, { v: 1, catalog: '../../outside.json' }));
  const out = rec('list');
  assert.equal(out.code, 0, out.stderr);
  assert.match(out.stderr, /is outside the plugin: skipped/);
  assert.doesNotMatch(out.stdout, /\*\*stray\*\*/);
});

test("a name in onscope's and a role's catalog: onscope's is used, named once; a role's own item says its plugin", () => {
  const { config, home, goRepo, rec } = sandbox();
  record(config, rolePlugin(home, 'extra', { version: 1, items: [entry('context7', { for: 'A copy' }), entry('extra-go')] }));
  const res = rec('match', '--dir', goRepo);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.stderr, "recommend: context7 is in onscope's catalog and extra's: onscope's is used\n");
  const offer = JSON.parse(res.stdout).offer;
  assert.equal(offer.find((o) => o.name === 'context7').for, catalog.items.find((i) => i.name === 'context7').for);
  assert.equal(offer.find((o) => o.name === 'extra-go').from, 'extra');
});

// sha256 of JSON.stringify(item) as skills/recommend/catalog.json held it before the split, first 16 hex.
const MOVED = {
  'dev-backend': { 'golang-samber': '4de18ba1aecbf297', 'golang-eduardo': '00f32c6dd8627c75', 'ecc-go': '59396026def849c1', 'ecc-backend': 'fbb1098fa4807548' },
  'dev-ops': { 'ecc-terminal-ops': 'a618687014655b92' },
  'dev-web': { 'frontend-design': 'd8519f0314da8db2', 'ecc-web': 'd9b508c2bed94dd5', 'nothing-design': 'c9235d25cd79d2bc', 'ui-ux-pro-max': '75ca56ffd3b3d080', vercel: '6bff991e04015c3f' },
  'po-pm': { 'pm-product-on-purpose': '90ba6e6c911bbbb6', 'pm-wondelai': '2d126a81df522915', 'map-user-flow': 'db8439b69703e564' },
};
// Every moved entry is still in its role catalog, byte for byte, and gone from onscope's. Other entries a role adds are
// the catalog-shape test's to judge, not this one's.
function movedProblems(moved, catalogOf, onscope) {
  const out = [];
  for (const [role, items] of Object.entries(moved)) {
    const got = catalogOf(role).items;
    for (const name of Object.keys(items)) if (!got.some((i) => i.name === name)) out.push(`${role}: ${name} is missing`);
    for (const it of got.filter((i) => i.name in items)) {
      if (createHash('sha256').update(JSON.stringify(it)).digest('hex').slice(0, 16) !== items[it.name]) out.push(`${role}: ${it.name} changed`);
      if (onscope.items.some((i) => i.name === it.name)) out.push(`${it.name} is still in onscope's catalog`);
    }
  }
  return out;
}

test('moved entries keep their exact fields: each is the entry onscope 0.3 shipped, byte for byte as JSON', () => {
  assert.deepEqual(movedProblems(MOVED, roleCatalog, catalog), []);
});

test('the moved-entry check lets a role add a well-formed entry, and still fails on one changed field or a missing entry', () => {
  const real = roleCatalog('po-pm');
  const only = { 'po-pm': MOVED['po-pm'] };
  const extra = { ...real, items: [...real.items, { ...real.items[0], name: 'pm-new-entry' }] };
  assert.deepEqual(movedProblems(only, () => extra, catalog), []);
  const target = real.items.find((i) => i.name in only['po-pm']);
  const changed = { ...real, items: real.items.map((i) => (i === target ? { ...i, why: `${i.why} ` } : i)) };
  assert.deepEqual(movedProblems(only, () => changed, catalog), [`po-pm: ${target.name} changed`]);
  const missing = { ...real, items: real.items.filter((i) => i !== target) };
  assert.deepEqual(movedProblems(only, () => missing, catalog), [`po-pm: ${target.name} is missing`]);
});

test('an answer recorded before the move still counts under the moved name', () => {
  const { config, goRepo, rec, match } = sandbox();
  const data = join(config, 'onscope');
  mkdirSync(data, { recursive: true });
  const at = '2026-11-01T00:00:00.000Z';
  writeFileSync(join(data, 'recommend.json'), JSON.stringify({ version: 1, answers: { [goRepo]: { 'golang-samber': { answer: 'no', at } }, '*': { 'ecc-web': { answer: 'yes', at } } } }));
  const out = match(goRepo);
  assert.ok(!named(out).includes('golang-samber'), 'the no holds');
  assert.equal(out.offer.find((o) => o.name === 'ecc-web')?.reason, 'answered yes, not installed yet');
  assert.equal(rec('command', 'ecc-web', '--dir', goRepo).code, 0, 'the yes still prints the install');
});
