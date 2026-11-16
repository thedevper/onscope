// dev-web's scripts/build.mjs: the repo's own checks (check) and QA's bug reports (bugs), against throwaway repos.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { findSteps, marked, packageManager } from '../../plugins/dev-web/scripts/build.mjs';
import { ROOT, run, tempDir } from '../helpers.mjs';

const PLUGIN = join(ROOT, 'plugins', 'dev-web');
const QA_WEB = join(ROOT, 'plugins', 'qa-web');

const build = (cwd, ...args) => {
  const home = tempDir('onscope-dev-web-home-');
  const r = run('plugins/dev-web/scripts/build.mjs', { args, cwd, env: { HOME: home, npm_config_cache: join(home, '.npm') } });
  return { code: r.code, json: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr };
};
// A repo whose package.json has the given scripts; each is a node one-liner, so npm run needs no install.
const repo = (scripts, files = {}) => {
  const dir = tempDir('onscope-dev-web-');
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'demo', private: true, scripts }));
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), body);
  }
  return dir;
};
const node = (code) => `node -e ${JSON.stringify(code)}`;

test('steps: the first script name found per step; npm init\'s placeholder test is no test', () => {
  assert.deepEqual(findSteps({ lint: 'eslint .', 'type-check': 'tsc --noEmit', tsc: 'tsc', build: 'next build', test: 'echo "Error: no test specified" && exit 1', 'test:unit': 'vitest' }), [
    { step: 'lint', script: 'lint' },
    { step: 'typecheck', script: 'type-check' },
    { step: 'build', script: 'build' },
    { step: 'test', script: 'test:unit' },
  ]);
  assert.deepEqual(findSteps(undefined).map((s) => s.script), [null, null, null, null]);
  assert.equal(findSteps({ lint: '  ' })[0].script, null, 'an empty script is none');
});

test('package manager: packageManager field first, then the lockfile, else npm', () => {
  const dir = tempDir('onscope-dev-web-pm-');
  assert.equal(packageManager(dir, {}), 'npm');
  writeFileSync(join(dir, 'yarn.lock'), '');
  assert.equal(packageManager(dir, {}), 'yarn');
  assert.equal(packageManager(dir, { packageManager: 'pnpm@9.12.0' }), 'pnpm');
  assert.equal(packageManager(dir, { packageManager: 'corepack-thing' }), 'yarn', 'an unknown packageManager falls back to the lockfile');
});

test('check: every step found runs with CI=1; a failing one fails the check with its tail; a missing one is named', () => {
  const dir = repo({
    lint: node("console.log('lint ok', process.env.CI)"),
    build: node("console.log('building'); console.error('Type error: x is not a string'); process.exit(2)"),
    test: node("console.log('tests ok')"),
  });
  const r = build(dir, 'check');
  assert.equal(r.code, 1, r.stderr);
  assert.equal(r.json.ok, false);
  assert.equal(r.json.packageManager, 'npm');
  assert.equal(r.json.failed, 1);
  assert.deepEqual(r.json.missing, ['typecheck']);
  const [lint, typecheck, b, t] = r.json.steps;
  assert.deepEqual([lint.status, typecheck.status, b.status, t.status], ['passed', 'missing', 'failed', 'passed'], 'a failing step does not stop the later ones');
  assert.equal(b.command, 'npm run build');
  assert.equal(b.code, 2);
  assert.match(b.tail, /Type error: x is not a string/);
  assert.equal(lint.tail, undefined, 'a passing step carries no output');
});

test('check: all found steps pass → exit 0, failed 0', () => {
  const dir = repo({ lint: node("process.env.CI === '1' || process.exit(9)"), test: node('') });
  const r = build(dir, 'check');
  assert.equal(r.code, 0, JSON.stringify(r.json));
  assert.equal(r.json.ok, true);
  assert.equal(r.json.failed, 0);
  assert.deepEqual(r.json.missing, ['typecheck', 'build']);
});

test('check: no package.json is exit 2; none of the scripts is exit 3, never a pass', () => {
  assert.equal(build(tempDir('onscope-dev-web-'), 'check').code, 2);
  const r = build(repo({ dev: 'next dev', test: 'echo "Error: no test specified" && exit 1' }), 'check');
  assert.equal(r.code, 3);
  assert.equal(r.json.ok, false);
  assert.match(r.json.message, /nothing proves the change/);
  assert.deepEqual([r.json.failed, r.json.missing], [0, ['lint', 'typecheck', 'build', 'test']], 'the same shape as a run');
  const bad = repo({});
  writeFileSync(join(bad, 'package.json'), '{ not json');
  assert.equal(build(bad, 'check').code, 2);
});

test('check: a step that runs past --timeout fails, saying so', () => {
  const r = build(repo({ test: node('setTimeout(() => {}, 30000)') }), 'check', '--timeout', '0.03');
  assert.equal(r.code, 1);
  assert.match(r.json.steps[3].why, /timed out after 0.03 min/);
});

test('usage: an unknown command or a bad --timeout is refused', () => {
  assert.equal(build(tempDir('onscope-dev-web-'), 'deploy').code, 64);
  assert.equal(build(tempDir('onscope-dev-web-'), 'check', '--timeout', 'soon').code, 64);
});

test('marked: the mark on the title line, in the body, or as a decorator; BUG-1 is not BUG-12', () => {
  assert.equal(marked("test.fail('BUG-3 AC1.3 refuses', async () => {});", 'BUG-3'), true);
  assert.equal(marked("test('BUG-3 AC1.3 refuses', async ({ page }) => {\n  test.fail();\n  await page.goto('/');\n});\ntest('next', () => {});", 'BUG-3'), true);
  assert.equal(marked("test('BUG-3 x', () => {});\ntest('other', () => { test.fail(); });", 'BUG-3'), false, 'a mark in the next test is not this one\'s');
  assert.equal(marked("test.failing('BUG-12 x', () => {});\ntest('BUG-1 y', () => {});", 'BUG-1'), false);
  assert.equal(marked('@pytest.mark.xfail(reason="BUG-4")\ndef test_bug_4():\n    pass', 'BUG-4'), true);
  assert.equal(marked("it('BUG-5 z', { todo: true }, () => {});", 'BUG-5'), true);
  assert.equal(marked("test('BUG-6 z', () => {});", 'BUG-6'), false);
  assert.equal(marked("test('BUG-3 fixed', () => {});\ntest(\n  'BUG-4 wrapped by a formatter',\n  async () => {\n    test.fail();\n  },\n);", 'BUG-3'), false, 'a wrapped next test is still the next test');
  assert.equal(marked("test(\n  'BUG-4 wrapped by a formatter',\n  async () => {\n    test.fail();\n  },\n);", 'BUG-4'), true);
  assert.equal(marked('def test_total():\n    """BUG-7 total"""\n    assert 1\n\n@pytest.mark.xfail\ndef test_other():\n    pass', 'BUG-7'), false, "the next pytest test's decorator is not this one's");
  assert.equal(marked('@pytest.mark.xfail\n@pytest.mark.slow\ndef test_total():\n    """BUG-8 total"""\n    assert 1', 'BUG-8'), true, 'a decorator above the def, the id in the docstring');
});

test('bugs: each report with its status and mark; a missing test and a broken report are said', () => {
  const report = (id, status, testPath, extra = '') => `---\nqa-web-bug: 1\nid: ${id}\ntitle: "Total shows #0 items" # quoted, so the # stays\nseverity: high\nstatus: ${status}\ncriteria: [AC1.3, AC2.1]\ntest: ${testPath}\n${extra}---\n\n## Steps\n1. Open /.\n\n## Expected\nx\n\n## Actual\ny\n`;
  const dir = repo({}, {
    'qa/bugs/BUG-2-total.md': report('BUG-2', 'open', 'qa/e2e/bug-2.spec.mjs'),
    'qa/bugs/BUG-10-later.md': report('BUG-10', 'fixed', 'qa/e2e/bug-10.spec.mjs'),
    'qa/bugs/BUG-3-gone.md': report('BUG-3', 'open', 'qa/e2e/missing.spec.mjs'),
    'qa/bugs/BUG-4-broken.md': 'no front matter here\n',
    'qa/bugs/notes.md': 'not a report\n',
    'qa/e2e/bug-2.spec.mjs': "test.fail('BUG-2 AC1.3 total', async () => {});\n",
    'qa/e2e/bug-10.spec.mjs': "test('BUG-10 AC2.1 later', async () => {});\n",
  });
  const r = build(dir, 'bugs');
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.open, 2);
  assert.deepEqual(r.json.bugs.map((b) => [b.id, b.status, b.marked]), [['BUG-2', 'open', true], ['BUG-3', 'open', null], ['BUG-10', 'fixed', false]], 'sorted by number, not text');
  assert.equal(r.json.bugs[0].title, 'Total shows #0 items');
  assert.deepEqual(r.json.bugs[0].criteria, ['AC1.3', 'AC2.1']);
  assert.equal(r.json.bugs[1].note, 'test file not found');
  assert.deepEqual(r.json.problems, [{ file: 'qa/bugs/BUG-4-broken.md', problem: 'no front matter with id and status (qa-web formats.md)' }]);
  assert.deepEqual(build(tempDir('onscope-dev-web-'), 'bugs').json, { dir: 'qa/bugs', open: 0, bugs: [], problems: [] }, 'no qa/bugs folder: no bugs');
});

test('check: steps found but no test script is exit 3, not a pass: dev-web is test first', () => {
  const r = build(repo({ lint: node(''), build: node('') }), 'check');
  assert.equal(r.code, 3, JSON.stringify(r.json));
  assert.equal(r.json.ok, false);
  assert.match(r.json.message, /no test script/);
  assert.deepEqual(r.json.steps.map((s) => s.status), ['not run', 'missing', 'not run', 'missing']);
});

test("check: a failing step's tail keeps the error on stdout even after a long stderr", () => {
  const r = build(repo({ test: node("console.log('REAL ERROR on stdout'); for (let i = 0; i < 60; i++) console.error('noise ' + i); process.exit(1)") }), 'check');
  assert.equal(r.code, 1);
  assert.match(r.json.steps[3].tail, /REAL ERROR on stdout/);
  assert.match(r.json.steps[3].tail, /noise 59/);
});

test('cli: started through a symlinked path it still runs; a wrong option is usage (64), not a failed step', () => {
  const link = join(tempDir('onscope-dev-web-link-'), 'dev-web');
  symlinkSync(PLUGIN, link);
  const dir = repo({ test: node('') });
  const r = spawnSync(process.execPath, [join(link, 'scripts', 'build.mjs'), 'check'], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).ok, true);
  const bad = build(dir, 'check', '--timout', '5');
  assert.equal(bad.code, 64);
  assert.match(bad.stderr, /timout/);
});

test('marked: a group, a step or a hook starts no test; todo: false is not a mark', () => {
  assert.equal(marked("test.describe('BUG-2 group', () => {\n  test.fail('refuses', async () => {});\n});", 'BUG-2'), true, 'a mark inside the group named for the bug');
  assert.equal(marked("test('BUG-3 x', async () => {\n  await test.step('open', async () => {});\n  test.fail();\n});", 'BUG-3'), true, 'a step before the mark');
  assert.equal(marked("test('BUG-1 x', { todo: false }, () => {});", 'BUG-1'), false);
  assert.equal(marked("test('BUG-1 x', { todo }, () => {});", 'BUG-1'), true, 'the shorthand { todo } is a mark');
});

test('bugs: a test path that is a folder is a note, not a crash; a report qa-web would refuse lists its problems', () => {
  const dir = repo({}, {
    'qa/bugs/BUG-1-folder.md': '---\nqa-web-bug: 1\nid: BUG-1\ntitle: x\nseverity: high\nstatus: open\ntest: qa/e2e\n---\n\n## Steps\n1. a\n\n## Expected\nx\n\n## Actual\ny\n',
    'qa/bugs/BUG-2-loose.md': '---\nid: BUG-2\nstatus: closed\n---\n',
    'qa/e2e/a.spec.mjs': '',
  });
  const r = build(dir, 'bugs');
  assert.equal(r.code, 0, r.stderr);
  const [one, two] = r.json.bugs;
  assert.deepEqual([one.marked, one.note, one.problems], [null, 'test file not found', undefined]);
  assert.ok(two.problems.some((p) => /status must be one of/.test(p)), JSON.stringify(two.problems));
  assert.ok(two.problems.some((p) => /qa-web-bug: 1/.test(p)));
});

test("dev-web's front matter reader is qa-web's, byte for byte", () => {
  assert.equal(readFileSync(join(PLUGIN, 'scripts', 'lib', 'formats.mjs'), 'utf8'), readFileSync(join(QA_WEB, 'scripts', 'lib', 'formats.mjs'), 'utf8'), 'copy plugins/qa-web/scripts/lib/formats.mjs over it');
});

test("formats.md matches qa-web's: the same format versions, status words and expected-to-fail marks", () => {
  const ours = readFileSync(join(PLUGIN, 'formats.md'), 'utf8');
  const theirs = readFileSync(join(QA_WEB, 'formats.md'), 'utf8');
  for (const s of ['qa-web: 1', 'qa-web-bug: 1', 'open | fixed | wontfix', 'critical | high | medium | low']) {
    assert.ok(theirs.includes(s), `qa-web says ${s}`);
    assert.ok(ours.includes(s), `dev-web says ${s}`);
  }
  const marks = (t) => [...t.matchAll(/`(test\.fail|test\.failing|xfail|\{ todo \}|todo)`/g)].map((m) => m[1].replace(/[{} ]/g, '')).sort();
  const skill = readFileSync(join(PLUGIN, 'skills', 'dev-web', 'SKILL.md'), 'utf8');
  const qaRules = readFileSync(join(QA_WEB, 'onscope-role.md'), 'utf8');
  assert.deepEqual([...new Set(marks(ours))], [...new Set(marks(qaRules))]);
  assert.deepEqual([...new Set(marks(skill))], [...new Set(marks(qaRules))]);
});
