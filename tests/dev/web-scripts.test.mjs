// dev-web's scripts/build.mjs: the repo's own checks (check) and QA's bug reports (bugs), against throwaway repos.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { findSteps, marked, packageManager } from '../../plugins/dev/scripts/build.mjs';
import { ROOT, run, tempDir } from '../helpers.mjs';

const PLUGIN = join(ROOT, 'plugins', 'dev');
const QA_WEB = join(ROOT, 'plugins', 'qa', 'web');

// build(cwd, [env,] ...args): env adds to the run's own (a PATH with a fake npm first).
const build = (cwd, ...args) => {
  const extra = typeof args[0] === 'object' ? args.shift() : {};
  const home = tempDir('onscope-dev-web-home-');
  const r = run('plugins/dev/scripts/build.mjs', { args, cwd, env: { HOME: home, npm_config_cache: join(home, '.npm'), ...extra } });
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

test('check: --base is accepted (check.mjs passes it to every surface) and changes nothing (#1122)', () => {
  const dir = repo({ test: node('') });
  const r = build(dir, 'check', '--base', 'origin/main');
  assert.equal(r.code, 0, r.stderr + JSON.stringify(r.json));
  assert.equal(r.json.ok, true);
  const viaCheck = run('plugins/dev/scripts/check.mjs', { args: ['--surface', 'web', '--base', 'origin/main'], cwd: dir, env: { HOME: tempDir('onscope-dev-web-home-') } });
  assert.equal(viaCheck.code, 0, viaCheck.stderr + viaCheck.stdout);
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

// A fake build in its own file (npm's `> node -e …` banner on stdout would echo inline code, nudge text and all) that
// logs each run to runs.log and prints Next.js's upgrade nudge (#540) to stderr on the runs listed in `nudge`.
// The wording of next@16.4.3's dist/lib/upgrade/nudge.js.
const NUDGE = 'SecurityFatalError: Your version of Next.js is affected by a known security vulnerability.\n**We strongly recommend you upgrade Next.js.**\nThis command stopped to show the upgrade recommendation. Retry the same command to continue the original task.';
const FAKE = 'node fake.js';
const fakeRepo = (scripts, nudge, text = NUDGE) => repo(scripts, { 'fake.js': `const fs=require('fs');fs.appendFileSync('runs.log','x');const n=fs.readFileSync('runs.log','utf8').length;if(${JSON.stringify(nudge)}.includes(n)){console.error(${JSON.stringify(text)});process.exit(1)}` });
const runs = (dir) => readFileSync(join(dir, 'runs.log'), 'utf8').length;

test('check: a build that stops once on the Next.js upgrade nudge runs once more and says so (#540)', () => {
  const dir = fakeRepo({ build: FAKE, test: node('') }, [1]);
  const r = build(dir, 'check');
  assert.equal(r.code, 0, JSON.stringify(r.json));
  const b = r.json.steps[2];
  assert.deepEqual([b.status, b.retried, runs(dir)], ['passed', 'next-upgrade-nudge', 2]);
  assert.equal(b.nudge, NUDGE, 'the first run\'s security advisory is kept, not swallowed by the retry');
});

test('check: a retried build keeps only the nudge\'s own lines, not the log around it', () => {
  const dir = fakeRepo({ build: FAKE, test: node('') }, [1], `Creating an optimized production build ...\n${NUDGE}\n    at nudgeUpgradeForAgent (nudge.js:1:1)`);
  const r = build(dir, 'check');
  assert.equal(r.json.steps[2].nudge, NUDGE);
});

test('check: the newer-version nudge (UpgradeNudgeError) is retried the same way', () => {
  const dir = fakeRepo({ build: FAKE, test: node('') }, [1], NUDGE.replace('SecurityFatalError', 'UpgradeNudgeError'));
  const r = build(dir, 'check');
  assert.deepEqual([r.code, r.json.steps[2].retried, runs(dir), r.json.steps[2].nudge], [0, 'next-upgrade-nudge', 2, NUDGE.replace('SecurityFatalError', 'UpgradeNudgeError')]);
});

test('check: a build that nudges again is retried only once and fails with the tail', () => {
  const dir = fakeRepo({ build: FAKE, test: node('') }, [1, 2, 3]);
  const r = build(dir, 'check');
  assert.equal(r.code, 1);
  const b = r.json.steps[2];
  assert.deepEqual([b.status, b.retried, runs(dir), b.nudge], ['failed', 'next-upgrade-nudge', 2, NUDGE]);
  assert.match(b.tail, /SecurityFatalError/);
});

test('check: any other failure, a half-match of the nudge, or the nudge on another step is not retried', () => {
  for (const [scripts, nudge, text, step, why] of [
    [{ build: FAKE, test: node('') }, [1], 'Error: Module not found', 2, 'a real build error'],
    [{ build: FAKE, test: node('') }, [1], 'SecurityFatalError: blocked', 2, 'SecurityFatalError without the retry line'],
    [{ build: FAKE, test: node('') }, [1], 'Retry the same command to continue', 2, 'the retry line without SecurityFatalError'],
    [{ test: FAKE }, [1], NUDGE, 3, 'the nudge text on the test step'],
  ]) {
    const dir = fakeRepo(scripts, nudge, text);
    const r = build(dir, 'check');
    const s = r.json.steps[step];
    assert.deepEqual([r.code, s.status, s.retried, s.nudge, runs(dir)], [1, 'failed', undefined, undefined, 1], why);
  }
});

test('check: a build that passes or times out with the nudge text in its output runs once', () => {
  const passed = repo({ build: 'node fake.js', test: node('') }, { 'fake.js': `require('fs').appendFileSync('runs.log','x');console.error(${JSON.stringify(NUDGE)})` });
  const r = build(passed, 'check');
  assert.deepEqual([r.code, r.json.steps[2].retried, runs(passed)], [0, undefined, 1], 'a passing build');
  // #855: the claim is "a timed-out build is never retried", so the build must have printed the nudge before the limit
  // ends. A node fake under npm needs both to start inside the limit, which a loaded machine broke twice (#843: load 93
  // took 1.8 s). Here the npm on PATH is the build itself: for `run build` the shell logs the run and prints the nudge
  // with builtins (no program to start), then becomes sleep, which outlasts the limit, so the limit is what stops it.
  const bin = tempDir('onscope-dev-web-bin-');
  writeFileSync(join(bin, 'npm'), '#!/bin/sh\nif [ "$2" = build ]; then printf x >> runs.log; while IFS= read -r l; do printf \'%s\\n\' "$l" >&2; done < nudge.txt; exec sleep 30; fi\nPATH="${PATH#*:}" exec npm "$@"\n');
  chmodSync(join(bin, 'npm'), 0o755);
  const hung = repo({ build: 'never run: the npm above is the build', test: node('') }, { 'nudge.txt': `${NUDGE}\n` });
  const t = build(hung, { PATH: `${bin}:${process.env.PATH}` }, 'check', '--timeout', '0.15');
  assert.ok(existsSync(join(hung, 'runs.log')), `the npm stub never ran within the limit: ${JSON.stringify(t.json?.steps?.[2]) ?? t.stderr}`);
  assert.deepEqual([t.code, t.json.steps[2].status, t.json.steps[2].why, t.json.steps[2].retried, runs(hung)], [1, 'failed', 'timed out after 0.15 min', undefined, 1], 'a timed-out build');
  assert.match(t.json.steps[2].tail ?? '', /Retry the same command to continue/, 'the nudge was printed before the limit, so the retry was the one held back');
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
  assert.equal(readFileSync(join(PLUGIN, 'scripts', 'lib', 'formats.mjs'), 'utf8'), readFileSync(join(QA_WEB, 'scripts', 'lib', 'formats.mjs'), 'utf8'), 'copy plugins/qa/web/scripts/lib/formats.mjs over it');
});

test("formats.md matches qa-web's: the same format versions, status words and expected-to-fail marks", () => {
  const ours = readFileSync(join(PLUGIN, 'formats.md'), 'utf8');
  const theirs = readFileSync(join(QA_WEB, 'formats.md'), 'utf8');
  for (const s of ['qa-web: 1', 'qa-web-bug: 1', 'open | fixed | wontfix', 'critical | high | medium | low']) {
    assert.ok(theirs.includes(s), `qa-web says ${s}`);
    assert.ok(ours.includes(s), `dev-web says ${s}`);
  }
  const marks = (t) => [...t.matchAll(/`(test\.fail|test\.failing|xfail|\{ todo \}|todo)`/g)].map((m) => m[1].replace(/[{} ]/g, '')).sort();
  const skill = readFileSync(join(PLUGIN, 'skills', 'dev', 'SKILL.md'), 'utf8');
  const qaRules = readFileSync(join(QA_WEB, '..', 'onscope-role.md'), 'utf8');
  assert.deepEqual([...new Set(marks(ours))], [...new Set(marks(qaRules))]);
  assert.deepEqual([...new Set(marks(skill))], [...new Set(marks(qaRules))]);
});
