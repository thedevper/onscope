// qa's role file against this onscope (skills/master/scripts/lib/role.mjs), and qa without onscope. qa merged qa-web,
// qa-backend, qa-app and qa-cli on 2026-12-08: scripts/qa.mjs runs each surface's <surface>/scripts/qa.mjs.
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { fittedRoleBrief, invokeLine, namedRoleSkills, POINTS, reachedStacks, readRole, renamedRole, RENAMED, ROLE_FILE, roleBrief } from '../skills/master/scripts/lib/role.mjs';

const QA = join(ROOT, 'plugins', 'qa');
const file = JSON.parse(readFileSync(join(QA, ROLE_FILE), 'utf8'));

test('qa declares all three points at versions this onscope reads, and they read with no note', () => {
  for (const k of ['brief', 'doneCheck', 'review']) assert.ok(file[k]?.v <= POINTS[k], `${k} v${file[k]?.v}`);
  const r = readRole({ id: 'qa@onscope', dir: QA, version: '0.1.0', file });
  assert.deepEqual(r.notes, []);
  assert.deepEqual(r.brief.skills, ['qa:qa']);
  assert.equal(r.doneCheck.blocks, false, 'a failing QA comments on the PR and does not block the merge (owner 2026-11-16)');
});

test("qa's done-check names commands its entry script runs on every surface, and options each surface has", () => {
  const entry = readFileSync(join(QA, 'scripts', 'qa.mjs'), 'utf8');
  const surfaces = ['web', 'backend', 'app', 'cli'].map((s) => readFileSync(join(QA, s, 'scripts', 'qa.mjs'), 'utf8'));
  assert.match(entry, /\['run', 'report', 'surfaces'\]\.includes/, 'the entry script takes run and report');
  for (const text of [file.doneCheck.run, file.doneCheck.onFail]) {
    for (const [, cmd] of text.matchAll(/qa\.mjs (\w+)/g)) {
      assert.ok(['run', 'report'].includes(cmd), cmd);
      // A surface's commands are a `const commands = {…}` table or, in the app surface, `cmd === '<name>'` branches.
      for (const qa of surfaces) assert.match(qa, new RegExp(`^  ${cmd}[,:]|cmd === '${cmd}'`, 'm'), cmd);
    }
    for (const [, flag] of text.matchAll(/qa\.mjs \w+ --(\w[\w-]*)/g)) for (const qa of surfaces) assert.match(qa, new RegExp(`'?${flag}'?: \\{ type:`), flag);
  }
  // It reads the run's summary key it names, which qa.mjs run prints (summed over the surfaces; web's report.mjs count).
  assert.match(file.doneCheck.pass, /failed 0/);
  assert.match(readFileSync(join(QA, 'web', 'scripts', 'lib', 'report.mjs'), 'utf8'), /STATUS_WORD = \{ passed: [^}]*failed:/);
});

test('qa works alone: none of its files reads the role file or imports from outside the plugin', () => {
  const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  const code = walk(QA).filter((f) => /\.(m?js|ts)$/.test(f));
  assert.ok(code.length > 3);
  for (const f of code) {
    const text = readFileSync(f, 'utf8');
    assert.doesNotMatch(text, /onscope-role/, relative(ROOT, f));
    for (const [, spec] of text.matchAll(/(?:from|import\()\s*['"](\.[^'"]+)['"]/g)) {
      assert.ok(!relative(QA, resolve(dirname(f), spec)).startsWith('..'), `${relative(ROOT, f)} imports ${spec}`);
    }
  }
});

test('each shipped role with a recommend point reads it with no note, and counts its catalog items', () => {
  for (const name of ['dev', 'dev-ops', 'product', 'qa']) {
    const dir = join(ROOT, 'plugins', name);
    const role = JSON.parse(readFileSync(join(dir, ROLE_FILE), 'utf8'));
    const r = readRole({ id: `${name}@onscope`, dir, version: '0.1.0', file: role });
    assert.deepEqual(r.notes, [], name);
    assert.equal(r.recommend.items, JSON.parse(readFileSync(join(dir, role.recommend.catalog), 'utf8')).items.length, name);
  }
});

// The role plugins merged on 2026-12-08: every old name maps to a shipped merged role, the surface it named kept.
test('renamedRole: each old role name is a shipped merged role with its surface and one note; any other name is as given', () => {
  assert.deepEqual(Object.keys(RENAMED).sort(), ['dev-app', 'dev-backend', 'dev-web', 'po-pm', 'qa-app', 'qa-backend', 'qa-cli', 'qa-web', 'ux-ui']);
  for (const [old, [role]] of Object.entries(RENAMED)) assert.equal(JSON.parse(readFileSync(join(ROOT, 'plugins', role, ROLE_FILE), 'utf8')).role, role, old);
  assert.deepEqual(renamedRole('dev-app'), { role: 'dev', surface: 'app', note: 'role dev-app is now role dev (surface app): read from the dev plugin; uninstall dev-app@onscope and install dev@onscope if it is missing' });
  for (const name of ['qa', 'dev', 'product', 'dev-ops', 'deal-desk', 'constructor', 'toString']) assert.deepEqual(renamedRole(name), { role: name }, name);
});

test('a recommend point that cannot be read is skipped with a note, never fatal, and the other points still read', () => {
  const dir = tempDir();
  writeFileSync(join(dir, 'bad.json'), '{ nope');
  writeFileSync(join(dir, 'ok.json'), JSON.stringify({ version: 1, items: [] }));
  const read = (recommend) => readRole({ id: 'x@test', dir, version: '', file: { role: 'x', review: { v: 1, questions: ['Is it right?'] }, recommend } });
  const cases = [
    [{ v: 1, catalog: 'bad.json' }, /x's bad\.json cannot be read: .*: skipped$/],
    [{ v: 1, catalog: 'missing.json' }, /recommend\.catalog: missing\.json is not there: skipped$/],
    [{ v: 1, catalog: '../outside.json' }, /is outside the plugin: skipped$/],
    [{ v: 1 }, /recommend\.catalog must be a path inside the plugin: skipped$/],
    [{ catalog: 'ok.json' }, /point recommend needs a version, "v": 1 or more: skipped$/],
    [{ v: 2, catalog: 'ok.json' }, /point recommend is version 2, newer than this onscope reads \(1\): skipped/],
  ];
  for (const [point, note] of cases) {
    const r = read(point);
    assert.equal(r.notes.length, 1, JSON.stringify(point));
    assert.match(r.notes[0], note, JSON.stringify(point));
    assert.equal(r.recommend, undefined);
    assert.equal(r.review.questions.length, 1);
  }
  assert.deepEqual(read({ v: 1, catalog: 'ok.json' }).recommend, { catalog: realpathSync(join(dir, 'ok.json')), items: 0 });
});

test('brief.plugins: the plugin names a role\'s skills call are read; anything but a list of names stops the start (#580)', () => {
  const dir = tempDir();
  const read = (plugins) => readRole({ id: 'x@test', dir, version: '', file: { role: 'x', brief: { v: 1, plugins } } });
  assert.deepEqual(read(undefined).brief.plugins, []);
  assert.deepEqual(read(['financial-analysis', 'equity-research']).brief.plugins, ['financial-analysis', 'equity-research']);
  for (const bad of ['financial-analysis', ['Fin Analysis'], [3], ['a@b']]) assert.throws(() => read(bad), /brief\.plugins must be a list of plugin names/, JSON.stringify(bad));
});

test("qa-web's done-check: not applicable in a repo with none of its markers, kept in one with any, and kept when the repo folder is gone (#311)", () => {
  const read = (repo) => readRole({ id: 'qa@onscope', dir: QA, version: '', file }, repo).doneCheck;
  const lib = tempDir();
  writeFileSync(join(lib, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
  assert.match(read(lib).notApplicable, /^a file matching `qa\/\*`, a `dev` script/);
  writeFileSync(join(lib, 'package.json'), JSON.stringify({ scripts: { start: 'node server.js' } }));
  assert.equal(read(lib).notApplicable, undefined);
  // A worker's entry whose clone was moved: nothing can be read, so the check stays rather than being dropped.
  assert.equal(read(join(lib, 'moved-away')).notApplicable, undefined);
  // Without a repo (the plugin's own tests), the check is kept.
  assert.equal(read().notApplicable, undefined);
});

test('appliesWhen globs and dep:<package> markers: a glob matches from the repo root, a dep: names a dependency in package.json, pubspec.yaml, go.mod or pyproject.toml', () => {
  const read = (appliesWhen, repo) => readRole({ id: 'probe@onscope', dir: QA, version: '', file: { role: 'probe', doneCheck: { v: 1, run: 'x', blocks: false, appliesWhen } } }, repo).doneCheck.notApplicable;
  const repo = (files) => {
    const d = tempDir();
    for (const [f, text] of Object.entries(files)) {
      mkdirSync(dirname(join(d, f)), { recursive: true });
      writeFileSync(join(d, f), text);
    }
    return d;
  };
  // Globs: `*` stays in one folder, `**/` is any depth or none; a folder counts (an .xcodeproj is one).
  const api = repo({ 'services/api/openapi.yaml': 'openapi: 3.1.0', 'App.xcodeproj/project.pbxproj': '' });
  assert.equal(read(['**/openapi.yaml'], api), undefined);
  assert.equal(read(['*.xcodeproj'], api), undefined);
  assert.equal(read(['*.yaml'], api), 'a file matching `*.yaml`');
  assert.equal(read(['**/openapi.yaml'], repo({ 'node_modules/x/openapi.yaml': '' })), 'a file matching `**/openapi.yaml`', 'dependency folders are not entered');
  // dep: in each manifest, at the root or one level down.
  const many = repo({
    'package.json': JSON.stringify({ dependencies: { express: '^5' }, devDependencies: { '@nestjs/core': '11' } }),
    'app/pubspec.yaml': 'name: shop\ndependencies:\n  flutter:\n    sdk: flutter\n  http: ^1.2.0\ndev_dependencies:\n  flutter_test:\n    sdk: flutter\nflutter:\n  uses-material-design: true\n',
    'go.mod': 'module example.com/shop\n\ngo 1.23\n\nrequire (\n\texample.org/chi/v5 v5.1.0\n)\nrequire example.org/pq v1.10.9 // indirect\n',
    'py/pyproject.toml': '[project]\nname = "shop"\ndependencies = [\n  "FastAPI>=0.110",  # web\n  "uvicorn[standard]",\n  "starlette",\n]\n[project.optional-dependencies]\ntest = ["pytest"]\n[tool.poetry.dependencies]\npython = "^3.12"\nDjango_Rest = "*"\n',
    'site/requirements-dev.txt': '# pinned\nDjango==5.1\n  gunicorn>=22  # serve\n-r base.txt\n--hash=sha256:abc\n',
  });
  for (const d of ['express', '@nestjs/core', 'flutter', 'http', 'flutter_test', 'example.org/chi/v5', 'example.org/pq', 'fastapi', 'FastAPI', 'uvicorn', 'pytest', 'django-rest', 'Django_Rest', 'django', 'gunicorn', 'starlette']) assert.equal(read([`dep:${d}`], many), undefined, d);
  for (const d of ['react-native', 'uses-material-design', 'sdk', 'python', 'shop', 'chi', 'pinned', 'base', 'hash', 'r']) assert.equal(read([`dep:${d}`], many), `a \`${d}\` dependency`, d);
  // pubspec indented with 4 spaces, with a comment at column 0 inside the section; a file 6 folders down is seen.
  const deep = repo({ 'pubspec.yaml': 'name: app\ndependencies:\n    http: ^1.0\n# pinned for now\n    dio: ^5.0\n      nested: x\n', 'a/b/c/d/e/f/openapi.yaml': '' });
  for (const d of ['http', 'dio']) assert.equal(read([`dep:${d}`], deep), undefined, d);
  assert.equal(read(['dep:nested'], deep), 'a `nested` dependency');
  assert.equal(read(['**/openapi.yaml'], deep), undefined);
  // A walk cut off at its count (20000 entries) keeps the check: what it did not see may hold the marker.
  const huge = repo({ 'z/openapi.yaml': '' });
  mkdirSync(join(huge, 'a'));
  for (let i = 0; i < 20000; i++) writeFileSync(join(huge, 'a', `f${i}`), '');
  assert.equal(read(['**/nothing.yaml'], huge), undefined);
  assert.equal(read(['dep:nothing'], huge), undefined);
  // A manifest that cannot be read names nothing; the other markers still count.
  assert.equal(read(['dep:express', 'npm:dev'], repo({ 'package.json': '{ not json' })), 'a `express` dependency, a `dev` script in package.json');
  // The shapes refused: a dep: that is no name, and a glob outside the repo.
  for (const bad of ['dep:', 'dep:a b', 'dep:../x', '../**/x.yaml', '/abs/*.yaml']) {
    assert.throws(() => read([bad]), /appliesWhen\[0\] must be a path inside the repo or npm:<script> \(or a glob, or dep:<package>\)/, bad);
  }
});

// #919: a brief naming two role skills was followed for one or none. Each is said to be invoked, and the done report
// names any skipped, with why; one skill keeps the plain line.
test('a brief naming two or more role skills says each is invoked before the first edit and a skipped one is named in the report', () => {
  const two = invokeLine(['dev:dev', 'product:product']);
  assert.match(two, /invoke each of these skills `dev:dev`, `product:product` with the Skill tool/);
  assert.match(two, /every one of them, not only the first/);
  assert.match(two, /your done report names each one you did not invoke and why/);
  const one = invokeLine(['dev:dev']);
  assert.equal(one, '**Before your first edit,** invoke the skill `dev:dev` with the Skill tool, and work by it.');
  // The skills a brief named, as --go reads them back.
  const brief = `x\n${fittedRoleBrief([{ role: 'dev', plugin: 'dev', why: 'a web frontend', brief: { skills: ['dev:dev'] } }, { role: 'product', plugin: 'product', why: 'stories', brief: { skills: ['product:product'] } }])}\n**Helper role:** x. ${one}\n\`not:named\`\n`;
  assert.deepEqual(namedRoleSkills(brief), ['dev:dev', 'product:product']);
});

// #933: 2 of 4 fitted web dev workers never ran the role's done-check: a fitted role's brief had only the skill line.
// It now has the same done-check line a --role brief has, the not-applicable one too; a role with none adds nothing.
test('a fitted role brief has the same Role done-check line as a --role brief, the not-applicable variant too', () => {
  const check = (r) => roleBrief(r).split('\n').find((l) => l.startsWith('**Role done-check'));
  const web = { role: 'dev', plugin: 'dev', why: 'a web frontend', surfaces: ['web'], brief: { skills: ['dev:dev'] }, doneCheck: { run: 'node x/build.mjs check', pass: 'it exits 0', onFail: 'fix it', blocks: true } };
  const qa = { role: 'qa', plugin: 'qa', why: 'a web frontend', brief: { skills: ['qa:qa'] }, doneCheck: { run: 'node y/qa.mjs', blocks: false, notApplicable: 'package.json' } };
  const api = { role: 'product', plugin: 'product', why: 'stories', brief: { skills: ['product:product'] } };
  const lines = fittedRoleBrief([web, qa, api]).split('\n');
  assert.equal(lines.length, 3, lines.join('\n'));
  assert.match(lines[0], /^\*\*Role that fits this repo:\*\* it holds a web frontend \(dev, from the dev plugin; surface in play: web\), a web frontend \(qa, from the qa plugin\), stories \(product, from the product plugin\)\./);
  assert.equal(lines[1], check(web));
  assert.match(lines[1], /^\*\*Role done-check \(dev\):\*\* `node x\/build\.mjs check`, on the PR head\. It passes when it exits 0\. On a failure: fix it\. It is part of done/);
  assert.equal(lines[2], check(qa));
  assert.match(lines[2], /not applicable in this repo: it has none of package\.json/);
  // The skills --go reads back stay the role skills only.
  assert.deepEqual(namedRoleSkills(lines.join('\n')), ['dev:dev', 'qa:qa', 'product:product']);
  assert.equal(fittedRoleBrief([api]).split('\n').length, 1, 'no done-check, no line');
});

// #919: the fit reads the stacks the --owns globs reach.
test('reachedStacks: a glob reaches the deepest stack holding its fixed part and each stack under it; doc globs reach none', () => {
  const stacks = ['', 'apps/web', 'services/api'];
  const reach = (owns) => [...(reachedStacks(stacks, owns) ?? ['(all)'])].sort();
  assert.deepEqual(reach('services/api/resources/*.py'), ['services/api']);
  assert.deepEqual(reach('apps/web/src/a.ts services/api/x.py'), ['apps/web', 'services/api']);
  assert.deepEqual(reach('services/**'), ['', 'services/api']);
  assert.deepEqual(reach('**'), ['', 'apps/web', 'services/api']);
  assert.deepEqual(reach('scripts/clean.sh'), ['']);
  assert.deepEqual(reach('docs/** README.md apps/web/*.md'), []);
  assert.deepEqual(reach('apps/webby/x.ts'), [''], 'a folder name that only starts like a stack is not in it');
  assert.deepEqual(reach('whole clone'), ['(all)'], 'no file globs: the whole repo');
  // An absolute glob is read from the repo folder; the repo folder itself is all of it.
  assert.deepEqual([...reachedStacks(stacks, '/w/app/services/api/**', '/w/app')], ['services/api']);
  assert.deepEqual([...reachedStacks(stacks, '/w/app', '/w/app')].sort(), ['', 'apps/web', 'services/api']);
  // A docs site's own stack is code; a .txt manifest is no prose; a root-only glob reaches the root only.
  assert.deepEqual([...reachedStacks(['', 'apps/docs'], 'apps/docs/**')].sort(), ['apps/docs']);
  assert.deepEqual(reach('services/api/requirements.txt'), ['services/api']);
  assert.deepEqual(reach('*.config.ts'), ['']);
  assert.deepEqual(reach('apps/*/src/a.ts'), ['', 'apps/web']);
});

// #945 items 1 and 3.
test('reachedStacks: a root file glob adds the root stack only when no other stack was reached; an absolute glob outside the repo reaches none', () => {
  const stacks = ['', 'apps/web', 'services/api'];
  const reach = (owns, repo) => [...reachedStacks(stacks, owns, repo)].sort();
  assert.deepEqual(reach('apps/web/src/a.ts tests/a.test.ts'), ['apps/web'], 'a root test file beside a stack file');
  assert.deepEqual(reach('apps/web/src/a.ts *.config.ts package.json'), ['apps/web'], 'root config files beside a stack file');
  assert.deepEqual(reach('tests/a.test.ts'), [''], 'alone it reaches the root');
  assert.deepEqual(reach('apps/web/src/a.ts src/*.ts'), ['', 'apps/web'], 'a folder wildcard is root code, not a root file');
  assert.deepEqual(reach('apps/web/src/a.ts src/server.ts'), ['', 'apps/web'], 'a literal root path that is code keeps the root stack');
  assert.deepEqual(reach('apps/web/src/a.ts src/lib/deep/server.ts'), ['', 'apps/web']);
  assert.deepEqual(reach('apps/web/src/a.ts .eslintrc.json vitest.config.ts spec/a_spec.rb'), ['apps/web'], 'a dotfile, a config file and a spec do not');
  assert.deepEqual(reach('apps/web/** src/**'), ['', 'apps/web'], 'a root folder glob still reaches the root');
  assert.deepEqual(reach('/other/place/**', '/w/app'), [], 'outside the repo: no stack');
  assert.deepEqual(reach('/w/app/apps/web/** /elsewhere/x.ts', '/w/app'), ['apps/web']);
  assert.deepEqual(reach('/w/application/x.ts', '/w/app'), [], 'a folder that only starts like the repo is outside it');
});

// #923: workers edited docs with sed -i and heredoc scripts; each asked for permission in the master pane and some
// expired unanswered.
test('the worker brief says file edits go through Edit and Write, a shell edit only through a script file in the worktree', () => {
  const brief = readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8');
  const line = brief.split('\n').find((l) => l.startsWith('- **Edit files with the Edit and Write tools'));
  assert.ok(line, 'no edit-tools line');
  assert.match(line, /`sed -i`/);
  assert.match(line, /heredoc/);
  assert.match(line, /only for a mechanical change across many files/);
  assert.match(line, /a script file in your worktree/);
});
