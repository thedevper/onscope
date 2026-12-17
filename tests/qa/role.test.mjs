// qa (qa-web, qa-backend, qa-app and qa-cli merged, 2026-12-08): its role file against this onscope
// (skills/master/scripts/lib/role.mjs), a dry-run worker start with --role qa, qa without onscope, each surface's hand-off
// formats against the web surface's, each surface's research tags, and the one entry script that runs every surface.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from '../helpers.mjs';
import { POINTS, readRole, ROLE_FILE } from '../../skills/master/scripts/lib/role.mjs';

const PLUGIN = join(ROOT, 'plugins', 'qa');
const SURFACES = ['web', 'backend', 'app', 'cli'];
const REFS = join(PLUGIN, 'skills', 'qa', 'references');
const file = JSON.parse(readFileSync(join(PLUGIN, ROLE_FILE), 'utf8'));
const plugin = JSON.parse(readFileSync(join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8'));
const WORKER = join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs');
const QA = join(PLUGIN, 'scripts', 'qa.mjs');
const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));

test('qa declares all four points at versions this onscope reads, and they read with no note', () => {
  for (const k of ['brief', 'doneCheck', 'review', 'recommend']) assert.ok(file[k]?.v <= POINTS[k], `${k} v${file[k]?.v}`);
  const r = readRole({ id: 'qa@onscope', dir: PLUGIN, version: plugin.version, file });
  assert.deepEqual(r.notes, []);
  assert.deepEqual(r.brief.skills, ['qa:qa']);
  assert.equal(r.doneCheck.blocks, false, 'QA reports and never blocks');
  assert.match(file.doneCheck.run, /^node \{\{plugin\}\}\/scripts\/qa\.mjs run --pr <PR>$/);
  assert.match(file.doneCheck.pass, /failed 0/);
  assert.match(file.doneCheck.pass, /not run.*no pass/);
  assert.match(file.doneCheck.pass, /never against production/);
  // qa-cli's spend gate stays: the figure goes to the owner, the flag only after their yes.
  assert.match(file.doneCheck.pass, /Exit 4.*atMostUsd.*\[อนุมัติ\].*--yes-spend.*never pass the flag on your own/);
  // A repo that keeps a suite of any surface, or looks like one the old plugins named, keeps the check.
  for (const m of ['qa/*', 'npm:dev', '**/openapi.*', 'go.mod', 'dep:flutter', 'dep:react-native', '*.xcodeproj']) assert.ok(file.doneCheck.appliesWhen.includes(m), m);
  assert.equal(r.review.questions.length, 10);
  assert.ok(readFileSync(join(PLUGIN, 'onscope-role.md')).length <= 8000);
});

test('the merged rules keep each surface safety line', () => {
  const rules = readFileSync(join(PLUGIN, 'onscope-role.md'), 'utf8');
  for (const line of [/Never read the implementer's code, diff or reasoning/, /Never write to production/, /Never touch the real home/, /--yes-spend <USD>/, /What a simulator cannot show/, /outside the owner's repos it is an `\[อนุมัติ\]`/]) assert.match(rules, line);
});

test('qa works alone: none of its files reads the role file or imports from outside the plugin', () => {
  const code = walk(PLUGIN).filter((f) => /\.(m?js|ts)$/.test(f));
  assert.ok(code.length >= 15);
  for (const f of code) {
    const text = readFileSync(f, 'utf8');
    assert.doesNotMatch(text, /onscope-role/, relative(ROOT, f));
    for (const [, spec] of text.matchAll(/(?:from|import\()\s*['"](\.[^'"]+)['"]/g)) {
      assert.ok(!relative(PLUGIN, resolve(dirname(f), spec)).startsWith('..'), `${relative(ROOT, f)} imports ${spec}`);
    }
  }
  // Every file the skill, its references and the READMEs link to is in the plugin.
  const docs = [join(PLUGIN, 'skills', 'qa', 'SKILL.md'), ...walk(REFS), join(PLUGIN, 'README.md'), ...SURFACES.flatMap((s) => [join(PLUGIN, s, 'README.md'), join(PLUGIN, s, 'CREDITS.md')])];
  for (const f of docs) {
    for (const [, p] of readFileSync(f, 'utf8').matchAll(/\]\(([^)#:]+)(?:#[^)]*)?\)/g)) assert.ok(existsSync(join(dirname(f), p)), `${relative(ROOT, f)}: ${p}`);
  }
});

test('one skill, a references file per surface, and the agents of every surface', () => {
  assert.deepEqual(readdirSync(join(PLUGIN, 'skills')), ['qa']);
  const skill = readFileSync(join(PLUGIN, 'skills', 'qa', 'SKILL.md'), 'utf8');
  assert.match(skill, /^---\nname: qa\n/);
  for (const s of SURFACES) {
    assert.ok(skill.includes(`(references/${s}.md)`), s);
    for (const k of ['explorer', 'judge', 'reviewer']) assert.ok(existsSync(join(PLUGIN, 'agents', `qa-${s}-${k}.md`)), `qa-${s}-${k}`);
    assert.ok(statSync(join(PLUGIN, s, 'scripts', 'qa.mjs')).isFile());
    assert.ok(existsSync(join(PLUGIN, s, 'formats.md')));
  }
});

test("each surface's hand-off formats are the web surface's: formats.mjs byte for byte, the same version keys", () => {
  const web = readFileSync(join(PLUGIN, 'web', 'scripts', 'lib', 'formats.mjs'), 'utf8');
  for (const s of ['backend', 'app', 'cli']) {
    assert.equal(readFileSync(join(PLUGIN, s, 'scripts', 'lib', 'formats.mjs'), 'utf8'), web, `copy plugins/qa/web/scripts/lib/formats.mjs over plugins/qa/${s}/scripts/lib/formats.mjs`);
    const ours = readFileSync(join(PLUGIN, s, 'formats.md'), 'utf8');
    for (const key of ['qa-web: 1', 'qa-web-bug: 1', 'status: open', '## QA notes', 'qa/not-bugs.md']) assert.ok(ours.includes(key), `${s}: ${key}`);
  }
  assert.ok(readFileSync(join(PLUGIN, 'cli', 'formats.md'), 'utf8').includes('QA-CHECK'));
  assert.equal(readFileSync(join(PLUGIN, 'app', 'scripts', 'lib', 'feature-map.mjs'), 'utf8'), readFileSync(join(PLUGIN, 'web', 'scripts', 'lib', 'feature-map.mjs'), 'utf8'));
});

test('every [R-…] tag a surface cites is defined in its research file, with a URL', () => {
  for (const s of SURFACES) {
    const research = readFileSync(join(REFS, `${s}-research.md`), 'utf8');
    const lines = research.split('\n').filter((l) => /^- \*\*\[R-/.test(l));
    const defined = new Set(lines.map((l) => /\[(R-[\w-]+)\]/.exec(l)[1]));
    assert.equal(defined.size, lines.length, `${s}: a tag is defined twice`);
    const readers = [join(REFS, `${s}-heuristics.md`), join(REFS, `${s}.md`), ...['explorer', 'judge', 'reviewer'].map((k) => join(PLUGIN, 'agents', `qa-${s}-${k}.md`))];
    const used = new Set(readers.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/\[(R-[\w-]+)\]/g)].map((m) => m[1])));
    assert.ok(used.size > 3, s);
    assert.deepEqual([...used].filter((t) => !defined.has(t)), [], s);
    // The app surface's sources each carry a URL (the web surface's dates and URLs are checked in web/research.test.mjs).
    if (s === 'app') for (const tag of defined) assert.match(research.split(`**[${tag}]**`)[1].split('\n- ')[0], /https:\/\//, `${s} ${tag}`);
    assert.match(research, /read 20\d{2}-\d{2}-\d{2}/, s);
  }
  // The shared skill text cites none, so no tag hangs without its surface's research file.
  assert.doesNotMatch(readFileSync(join(PLUGIN, 'skills', 'qa', 'SKILL.md'), 'utf8'), /\[R-[\w-]+\]/);
});

test('the cli surface states what a pass costs', () => {
  const cli = readFileSync(join(REFS, 'cli.md'), 'utf8');
  assert.match(cli, /## What it costs/);
  assert.match(cli, /cli-sessions` × `cli-budget-usd/);
  assert.match(cli, /pre-release|before a release/);
});

test('the name agrees across plugin.json, the role file, the marketplace and the README', () => {
  assert.equal(plugin.name, 'qa');
  assert.equal(file.role, plugin.name);
  const market = JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8'));
  const entry = market.plugins.find((p) => p.source === './plugins/qa');
  assert.ok(entry, 'marketplace.json has an entry with source ./plugins/qa');
  assert.equal(entry.name, plugin.name);
  for (const old of ['qa-web', 'qa-backend', 'qa-app', 'qa-cli']) assert.ok(!market.plugins.some((p) => p.name === old), `${old} is still listed`);
  assert.ok(existsSync(join(PLUGIN, 'LICENSE')));
});

test('qa.mjs: a surface runs as its own script; run with no surface set up exits 2; with two set up, failed is their sum', () => {
  const dir = tempDir();
  const qa = (args, cwd = dir) => spawnSync(process.execPath, [QA, ...args], { cwd, encoding: 'utf8' });
  const surfaces = (cwd) => JSON.parse(qa(['surfaces'], cwd).stdout);
  assert.equal(qa(['nope']).status, 2);
  const none = qa(['run']);
  assert.equal(none.status, 2);
  assert.match(JSON.parse(none.stdout).message, /no QA surface is set up/);
  // A surface's own command, passed on: the cli surface's requirements check on a repo with none exits 2 as it does alone.
  const own = qa(['cli', 'requirements']);
  assert.equal(own.status, spawnSync(process.execPath, [join(PLUGIN, 'cli', 'scripts', 'qa.mjs'), 'requirements'], { cwd: dir, encoding: 'utf8' }).status);
  // A web app's first run: no surface set up and only web fits, so web runs and writes its config itself.
  const web = tempDir();
  writeFileSync(join(web, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' }, devDependencies: { vite: '^6' } }));
  assert.deepEqual(surfaces(web), { ok: true, root: realpathSync(web), setUp: [], fits: ['web'], runs: ['web'] });
  assert.equal(qa(['run'], web).status, spawnSync(process.execPath, [join(PLUGIN, 'web', 'scripts', 'qa.mjs'), 'run'], { cwd: web, encoding: 'utf8' }).status, 'the web script ran');
  // A dev or start script alone (an API or a CLI has one too): nothing is guessed, so no web config is written.
  const plain = tempDir();
  writeFileSync(join(plain, 'package.json'), JSON.stringify({ scripts: { dev: 'node serve.js', start: 'node serve.js' } }));
  assert.deepEqual(surfaces(plain), { ok: true, root: realpathSync(plain), setUp: [], fits: [], runs: [] });
  assert.equal(qa(['run'], plain).status, 2);
  assert.ok(!existsSync(join(plain, 'playwright.qa-web.config.mjs')));
  // A Capacitor-style web app keeps an ios/ folder: still only web.
  mkdirSync(join(plain, 'ios'));
  writeFileSync(join(plain, 'index.html'), '');
  assert.deepEqual(surfaces(plain).fits, ['web']);
  // An API with a start script is no web app: only backend fits, and its run says what to write first.
  const api = tempDir();
  writeFileSync(join(api, 'package.json'), JSON.stringify({ scripts: { start: 'node server.js' }, dependencies: { express: '^5' } }));
  assert.deepEqual(surfaces(api).runs, ['backend']);
  const apiRun = qa(['run'], api);
  assert.equal(apiRun.status, 2);
  assert.match(JSON.parse(apiRun.stdout).message, /backend[\\/]formats\.md/);
  // A Python API (the role file's dep:fastapi) fits backend too; a word in a comment does not.
  const py = tempDir();
  writeFileSync(join(py, 'requirements.txt'), '# not django\nFastAPI==0.115\n');
  assert.deepEqual(surfaces(py).fits, ['backend']);
  for (const other of ['# not django\n', 'flask\ndjango-environ==0.11\nfastapi_utils\n']) {
    writeFileSync(join(py, 'requirements.txt'), other);
    assert.deepEqual(surfaces(py).fits, [], other);
  }
  writeFileSync(join(py, 'pyproject.toml'), '[project]\ndependencies = [\n  "django>=5",\n]\n');
  assert.deepEqual(surfaces(py).fits, ['backend']);
  // PEP 621 deps on one line, the framework first or after another dependency; a look-alike name does not fit.
  for (const dep of ['["fastapi>=0.115", "uvicorn"]', '["httpx", "django>=5"]', "['uvicorn',\"FastAPI\"]"]) {
    writeFileSync(join(py, 'pyproject.toml'), `[project]\ndependencies = ${dep}\n`);
    assert.deepEqual(surfaces(py).fits, ['backend'], dep);
  }
  for (const dep of ['["django-environ>=0.11", "httpx"]', '["httpx", "fastapi_utils"]']) {
    writeFileSync(join(py, 'pyproject.toml'), `[project]\ndependencies = ${dep}\n`);
    assert.deepEqual(surfaces(py).fits, [], dep);
  }
  // A framework named in another list (keywords) is no dependency.
  writeFileSync(join(py, 'pyproject.toml'), '[project]\nkeywords = ["httpx", "django"]\ndependencies = ["httpx"]\n');
  assert.deepEqual(surfaces(py).fits, []);
  // optional-dependencies (extras) are no dependency of the app either.
  writeFileSync(join(py, 'pyproject.toml'), '[project]\noptional-dependencies = ["django"]\n');
  assert.deepEqual(surfaces(py).fits, []);
  // Two fit (an Expo app with a web build): none is guessed; exit 2 names both.
  const expoWeb = tempDir();
  writeFileSync(join(expoWeb, 'package.json'), JSON.stringify({ dependencies: { expo: '^52', 'react-dom': '^19' } }));
  const two = qa(['run'], expoWeb);
  assert.equal(two.status, 2);
  assert.deepEqual(JSON.parse(two.stdout).fits, ['web', 'app']);
  // An option no surface reads is a usage error.
  assert.equal(qa(['run', '--nope']).status, 2);
  mkdirSync(join(dir, 'qa', 'cli'), { recursive: true });
  mkdirSync(join(dir, 'qa', 'api'), { recursive: true });
  assert.deepEqual(JSON.parse(qa(['surfaces']).stdout).setUp, ['backend', 'cli']);
  // No requirements file: each surface exits 2 with its own message (cli first); the run passes on the first non-zero code.
  const both = qa(['run']);
  const out = JSON.parse(both.stdout);
  assert.deepEqual(Object.keys(out.surfaces), ['cli', 'backend']);
  assert.equal(both.status, out.exits.cli);
  assert.notEqual(both.status, 0);
  assert.equal(out.ok, false);
  // Neither has a count of its own: both are not run, never a "failed 0".
  assert.deepEqual(out.summary, { failed: 0, notRun: ['cli', 'backend'] });
  // A fitting surface not set up beside them is named in the output, with several surfaces run and with one.
  writeFileSync(join(dir, 'next.config.js'), '');
  assert.deepEqual(JSON.parse(qa(['run']).stdout).notSetUp, ['web']);
  const one = tempDir();
  mkdirSync(join(one, 'qa', 'cli'), { recursive: true });
  writeFileSync(join(one, 'next.config.js'), '');
  const single = JSON.parse(qa(['run'], one).stdout);
  assert.deepEqual(single.notSetUp, ['web']);
  assert.match(single.message, /no requirements file/, "the one surface's own output, with notSetUp added");
  // Each surface gets only its own options: --url (backend) and --yes-spend (cli) would stop the other's strict parse.
  const opts = qa(['run', '--url', 'http://localhost:1', '--yes-spend', '1']);
  // A strict-parse stop prints a stack on stderr and no JSON (kept as { stdout }) and exits 1; each surface instead
  // reaches its own missing-requirements message, exit 2.
  const each = JSON.parse(opts.stdout);
  for (const s of ['cli', 'backend']) {
    assert.equal(each.exits[s], 2, s);
    assert.match(each.surfaces[s].message, /no requirements file/, s);
  }
});

test("qa.mjs: each surface's first step it names (and requirements) is a command that surface's script has", () => {
  const entry = readFileSync(QA, 'utf8');
  const FIRST = new Function(`${/const FIRST = \{[^\n]*\};/.exec(entry)[0]} return FIRST;`)();
  assert.deepEqual(Object.keys(FIRST), SURFACES);
  for (const s of SURFACES) {
    const own = readFileSync(join(PLUGIN, s, 'scripts', 'qa.mjs'), 'utf8');
    for (const cmd of ['requirements', FIRST[s]]) assert.match(own, new RegExp(`^  '?${cmd}'?[,:]|cmd === '${cmd}'`, 'm'), `${s} ${cmd}`);
  }
});

test('no file of qa names the old plugins as places to read (skills/qa-<surface>/, the qa-<surface> plugin)', () => {
  const stale = /skills\/qa-(web|backend|app|cli)\/|the qa-(web|backend|app|cli) plugin/;
  const hits = walk(PLUGIN).filter((f) => /\.(md|mjs|json)$/.test(f) && stale.test(readFileSync(f, 'utf8')));
  assert.deepEqual(hits.map((f) => relative(ROOT, f)), []);
});

test("qa.mjs: the options it hands each surface are the ones that surface's parseArgs declares", () => {
  const entry = readFileSync(QA, 'utf8');
  const OPTIONS = new Function(`${/const S = [\s\S]*?\n\};/.exec(entry)[0]}; return OPTIONS;`)();
  for (const s of SURFACES) {
    const own = /options: (\{[^\n]*\}),?\n/.exec(readFileSync(join(PLUGIN, s, 'scripts', 'qa.mjs'), 'utf8'))[1];
    assert.deepEqual(OPTIONS[s], new Function(`return ${own};`)(), s);
  }
});

test("qa.mjs: with several surfaces, the app's failed counts, not run is no pass, and the cli spend gate stops the pass first", () => {
  // Stand-in surfaces in a copy of the plugin's layout: each prints a fixed result, exits with a fixed code, and
  // leaves a file when it runs.
  const plugin = tempDir();
  const repo = tempDir();
  mkdirSync(join(plugin, 'scripts'), { recursive: true });
  writeFileSync(join(plugin, 'scripts', 'qa.mjs'), readFileSync(QA));
  const fake = (results) => {
    for (const [s, [o, code]] of Object.entries(results)) {
      mkdirSync(join(plugin, s, 'scripts'), { recursive: true });
      writeFileSync(join(plugin, s, 'scripts', 'qa.mjs'), `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(join(repo, `ran-${s}`))}, ''); process.stdout.write(${JSON.stringify(JSON.stringify(o))}); process.exit(${code});\n`);
    }
  };
  const run = () => {
    const r = spawnSync(process.execPath, [join(plugin, 'scripts', 'qa.mjs'), 'run'], { cwd: repo, encoding: 'utf8' });
    return { code: r.status, out: JSON.parse(r.stdout) };
  };
  writeFileSync(join(repo, 'playwright.qa-web.config.mjs'), '');
  for (const d of ['api', 'app', 'cli']) mkdirSync(join(repo, 'qa', d), { recursive: true });
  // A surface that prints `null` (no JSON object) is kept as its stdout, not lost to a TypeError.
  fake({ web: [null, 1], app: [{ ok: true, ran: true, failed: 0, summary: 'passed 1, failed 0' }, 0], backend: [{ ok: true, summary: { failed: 0 } }, 0], cli: [{ ok: true, summary: { failed: 0 } }, 0] });
  const nul = run();
  assert.equal(nul.code, 1);
  assert.deepEqual(nul.out.surfaces.web, { ok: false, stdout: 'null' });
  assert.deepEqual(nul.out.summary.notRun, ['web']);
  // A surface whose summary is null (typeof null is 'object') is counted by its own failed, never a TypeError.
  fake({ web: [{ ok: false, summary: null, failed: 2 }, 1], app: [{ ok: false, summary: null }, 1], backend: [{ ok: true, summary: { failed: 0 } }, 0], cli: [{ ok: true, summary: { failed: 0 } }, 0] });
  const nullSummary = run();
  assert.equal(nullSummary.code, 1);
  assert.deepEqual(nullSummary.out.summary, { failed: 2, notRun: ['app'] });
  fake({ web: [{ ok: false, summary: { failed: 1 } }, 1], app: [{ ok: true, ran: true, summary: 'passed 3, failed 2; bug flows: 0 still failing, 0 passing', failed: 2 }, 0], backend: [{ ok: false, ran: false, summary: 'not run: no Hurl' }, 3], cli: [{ ok: true, summary: { failed: 0 } }, 0] });
  const all = run();
  assert.equal(all.code, 1, 'the first non-zero code, in run order (cli, then web)');
  assert.deepEqual(all.out.summary, { failed: 3, notRun: ['backend'] });
  assert.equal(all.out.ok, false);
  // The spend gate: nothing else runs, and the figure is at the top.
  for (const s of SURFACES) rmSync(join(repo, `ran-${s}`), { force: true });
  fake({ cli: [{ ok: false, message: 'spend', atMostUsd: 5 }, 4] });
  const gate = run();
  assert.equal(gate.code, 4);
  assert.equal(gate.out.atMostUsd, 5);
  assert.deepEqual(Object.keys(gate.out.surfaces), ['cli']);
  assert.deepEqual(SURFACES.filter((s) => existsSync(join(repo, `ran-${s}`))), ['cli']);
});

// A dry-run start in a throwaway home, as the setup in tests/lib/worker-fixture.mjs does: the brief is rendered and printed, nothing opens.
test('--role qa --dry-run: the brief carries its skill and rules, its report-only done-check and its review questions', () => {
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
  writeFileSync(join(cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'qa@onscope': [{ scope: 'user', installPath: PLUGIN, version: '0.5.0' }] } }));

  const res = spawnSync(process.execPath, [WORKER, '--repo', realpathSync(repo), '--name', 'qa-one', '--domain', 'shop-demo', '--thread', 'shop-demo/booking', '--destination', 'the booking screen is QAed', '--owns', 'qa/**', '--master', 'master-sid', '--model', 'sonnet', '--role', 'qa', '--dry-run'], { env, cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const { brief, entry: started, role } = JSON.parse(res.stdout);
  assert.match(brief, /^\*\*Role: qa\*\* \(from the qa plugin 0\.5\.0\)\. Use its skills: qa:qa\.$/m);
  assert.ok(brief.includes(readFileSync(join(PLUGIN, 'onscope-role.md'), 'utf8').trim()), 'the rules file is in the brief as written');
  // a pubspec naming flutter matches dep:flutter in appliesWhen, so the check applies, with the plugin's own path, and reports only.
  const done = brief.split('\n').find((l) => l.startsWith('**Role done-check (qa):**'));
  assert.ok(done, brief);
  assert.ok(done.includes(`node '${PLUGIN}'/scripts/qa.mjs run --pr <PR>`), done);
  assert.match(done, /It is report-only/);
  assert.doesNotMatch(done, /not applicable/);
  const review = brief.split('\n').find((l) => l.startsWith('**Role review questions (qa):**'));
  assert.ok(review, brief);
  file.review.questions.forEach((q, i) => assert.ok(review.includes(`${i + 1}. ${q}`), `question ${i + 1}`));
  assert.equal(started.role, 'qa');
  assert.deepEqual(role, { name: 'qa', plugin: 'qa', version: '0.5.0', points: ['brief', 'doneCheck', 'review', 'recommend'], notes: [] });
  assert.doesNotMatch(brief, /\{\{\w+\}\}/);
});
