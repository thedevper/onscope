// dev-app's scripts/app.mjs: the repo's own checks per app stack (check) and QA's bug reports (bugs), against throwaway
// repos. flutter and dart are fakes on PATH that log their arguments; React Native scripts are node one-liners.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { findStacks, manualStacks, marked, nodeManager } from '../../plugins/dev-app/scripts/app.mjs';
import { ROOT, run, tempDir } from '../helpers.mjs';

const PLUGIN = join(ROOT, 'plugins', 'dev-app');
const QA_WEB = join(ROOT, 'plugins', 'qa-web');

const write = (dir, files) => {
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), body);
  }
  return dir;
};
const repo = (files = {}) => write(tempDir('onscope-dev-app-'), files);
const node = (code) => `node -e ${JSON.stringify(code)}`;
const FLUTTER_PUBSPEC = 'name: tasks\nenvironment:\n  sdk: ^3.9.0\ndependencies:\n  flutter:\n    sdk: flutter\ndev_dependencies:\n  flutter_test:\n    sdk: flutter\n';
const flutterApp = (extra = {}) => repo({ 'pubspec.yaml': FLUTTER_PUBSPEC, 'lib/main.dart': 'void main() {}\n', 'test/tasks_test.dart': 'void main() {}\n', ...extra });

// Fake tools: each appends "<name> <args>" to log.txt and exits 1 when its arguments match FAIL_<name>; when they match
// ON_<name> (or it is unset) it prints OUT_<name> and exits EXIT_<name>, else it exits 0.
const fakes = (...names) => {
  const bin = tempDir('onscope-dev-app-bin-');
  for (const n of names) {
    writeFileSync(join(bin, n), `#!/bin/sh\necho "${n} $*" >> "${bin}/log.txt"\ncase "$*" in *"$FAIL_${n}"*) [ -n "$FAIL_${n}" ] && { echo "${n} broke" >&2; exit 1; };; esac\n[ -n "$ON_${n}" ] && [ "$*" != "$ON_${n}" ] && exit 0\n[ -n "$OUT_${n}" ] && printf '%b\\n' "$OUT_${n}"\nexit \${EXIT_${n}:-0}\n`);
    chmodSync(join(bin, n), 0o755);
  }
  return { bin, log: () => readFileSync(join(bin, 'log.txt'), 'utf8').trim().split('\n') };
};

const app = (cwd, args, env = {}, bin) => {
  const home = tempDir('onscope-dev-app-home-');
  const r = run('plugins/dev-app/scripts/app.mjs', { args, cwd, env: { HOME: home, npm_config_cache: join(home, '.npm'), ...(bin ? { PATH: `${bin}:${process.env.PATH}` } : {}), ...env } });
  return { code: r.code, json: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr };
};

test('flutter: dart format as a check over the folders that exist, then flutter analyze and flutter test; all pass exits 0', () => {
  const { bin, log } = fakes('flutter', 'dart');
  const dir = flutterApp();
  const r = app(dir, ['check'], {}, bin);
  assert.equal(r.code, 0, JSON.stringify(r.json));
  assert.deepEqual(r.json.stacks, ['flutter']);
  assert.deepEqual(log(), ['dart format --output=none --set-exit-if-changed lib test', 'flutter analyze', 'flutter test']);
  assert.ok(r.json.steps.every((s) => s.status === 'passed'));
});

test('flutter: an unformatted file fails the check with how to fix it; an analyzer issue fails with its tail', () => {
  const { bin } = fakes('flutter', 'dart');
  const dir = flutterApp();
  let r = app(dir, ['check'], { FAIL_dart: 'format' }, bin);
  assert.equal(r.code, 1);
  const format = r.json.steps.find((s) => s.step === 'format');
  assert.equal(format.status, 'failed');
  assert.equal(format.why, 'run dart format lib test');
  r = app(dir, ['check'], { FAIL_flutter: 'analyze' }, bin);
  assert.equal(r.code, 1);
  assert.match(r.json.steps.find((s) => s.step === 'analyze').tail, /flutter broke/);
});

test('dart: a package without the flutter SDK runs dart analyze and dart test; "No tests ran." is exit 3, not a pass', () => {
  const { bin, log } = fakes('dart');
  const dir = repo({ 'pubspec.yaml': 'name: core\nenvironment:\n  sdk: ^3.9.0\n', 'lib/core.dart': '', 'test/core_test.dart': '' });
  let r = app(dir, ['check'], {}, bin);
  assert.equal(r.code, 0, JSON.stringify(r.json));
  assert.deepEqual(log().slice(1), ['dart analyze', 'dart test']);
  r = app(dir, ['check'], { ON_dart: 'test', EXIT_dart: '79', OUT_dart: 'No tests ran.' }, bin);
  assert.equal(r.code, 3, JSON.stringify(r.json));
  assert.ok(r.json.missing.includes('dart:test (ran no tests)'));
});

test('no *_test.dart under test/ is exit 3 before anything runs: dev-app is test first', () => {
  const { bin } = fakes('flutter', 'dart');
  const r = app(repo({ 'pubspec.yaml': FLUTTER_PUBSPEC, 'lib/main.dart': '' }), ['check'], {}, bin);
  assert.equal(r.code, 3, JSON.stringify(r.json));
  assert.match(r.json.message, /no test step/);
  assert.deepEqual(r.json.missing, ['flutter:test']);
});

test('expo and react-native: lint, typecheck and test scripts through the package manager, no build step; a placeholder test is none', () => {
  const dir = repo({ 'package.json': JSON.stringify({ name: 'm', private: true, dependencies: { expo: '54.0.0', 'react-native': '0.81.0' }, scripts: {
    lint: node("if (process.env.CI !== '1') process.exit(9)"),
    build: node('process.exit(5)'),
    test: node("console.log('ok')"),
  } }) });
  let r = app(dir, ['check']);
  assert.equal(r.code, 0, JSON.stringify(r.json));
  assert.deepEqual(r.json.stacks, ['expo']);
  assert.deepEqual(r.json.missing, ['expo:typecheck']);
  assert.deepEqual(r.json.steps.map((s) => s.command ?? s.status), ['npm run lint', 'missing', 'npm run test']);
  const bare = repo({ 'package.json': JSON.stringify({ dependencies: { 'react-native': '0.81.0' }, scripts: { test: 'echo "Error: no test specified" && exit 1' } }) });
  r = app(bare, ['check']);
  assert.equal(r.code, 3);
  assert.equal(findStacks(bare)[0].stack, 'react-native');
  assert.equal(nodeManager(dir, { packageManager: 'pnpm@9.0.0' }), 'pnpm');
  assert.equal(app(repo({ 'package.json': '{ nope' }), ['check']).code, 1, 'an unreadable package.json fails');
});

test('native stacks are run by hand: alone they exit 2; beside an automated stack that passed they still exit 2', () => {
  const swift = repo({ 'Package.swift': '// swift-tools-version: 6.0\n' });
  let r = app(swift, ['check']);
  assert.equal(r.code, 2);
  assert.deepEqual(r.json.manual, ['swift or xcode']);
  assert.deepEqual(manualStacks(repo({ 'App.xcodeproj/project.pbxproj': '', 'settings.gradle.kts': '' })), ['swift or xcode', 'gradle (kotlin or java)']);
  const { bin } = fakes('flutter', 'dart');
  r = app(flutterApp({ 'build.gradle.kts': '' }), ['check'], {}, bin);
  assert.equal(r.code, 2, JSON.stringify(r.json));
  assert.equal(r.json.failed, 0);
  assert.deepEqual(r.json.manual, ['gradle (kotlin or java)']);
  r = app(repo({ 'README.md': 'x' }), ['check']);
  assert.equal(r.code, 2);
  assert.match(r.json.message, /no app project/);
});

test('marked: Dart tests carry the mark as a skip: argument, on testWidgets, test or a group named for the bug', () => {
  assert.equal(marked("testWidgets('BUG-3 AC1.3 Retry loads again', (tester) async {\n  expect(1, 1);\n}, skip: true);", 'BUG-3'), true);
  assert.equal(marked("test('BUG-4 x', () {}, skip: 'BUG-4 expected to fail');", 'BUG-4'), true);
  assert.equal(marked("group('BUG-5 retry', () {\n  test('loads', () {}, skip: true);\n});", 'BUG-5'), true);
  assert.equal(marked("testWidgets('BUG-3 x', (t) async {}, skip: false);", 'BUG-3'), false, 'skip: false is not a mark');
  assert.equal(marked("testWidgets('BUG-3 x', (t) async {});\ntestWidgets('BUG-30 y', (t) async {}, skip: true);", 'BUG-3'), false, "another bug's mark is not this one's");
  assert.equal(marked("test.fail('BUG-1 x', async () => {});", 'BUG-1'), true, "qa-web's marks still count");
  assert.equal(marked("testWidgets('BUG-6 x', (t) async {}, skip: !Platform.isIOS);", 'BUG-6'), false, 'a conditional skip is no mark');
  assert.equal(marked('test("BUG-7 x", () {}, skip: "BUG-7 expected to fail");', 'BUG-7'), true, 'a double-quoted reason is');
  assert.equal(marked("test('BUG-8 x', () {}, skip: r'BUG-8 expected to fail');", 'BUG-8'), true, 'a raw string is');
  assert.equal(marked("testWidgets(\n  'BUG-9 retry loads again',\n  (t) async {},\n  skip:\n      'BUG-9 expected to fail because the retry does nothing yet',\n);", 'BUG-9'), true, 'a reason dart format wrapped is');
});

test('expo: a test script that passes having run no tests (Jest --passWithNoTests, Vitest) is exit 3, not a pass', () => {
  for (const said of ['No tests found, exiting with code 0', 'No test files found, exiting with code 0', 'No tests found related to files changed since last commit.']) {
    const dir = repo({ 'package.json': JSON.stringify({ dependencies: { expo: '54.0.0' }, scripts: { test: node(`console.log(${JSON.stringify(said)})`) } }) });
    const r = app(dir, ['check']);
    assert.equal(r.code, 3, JSON.stringify(r.json));
    assert.deepEqual(r.json.missing, ['expo:lint', 'expo:typecheck', 'expo:test (ran no tests)']);
  }
  // Two runners in one script, the first with tests: the step ran tests.
  const both = repo({ 'package.json': JSON.stringify({ dependencies: { expo: '54.0.0' }, scripts: { test: node("console.log('Tests:       4 passed, 4 total'); console.log('No tests found, exiting with code 0')") } }) });
  assert.equal(app(both, ['check']).code, 0);
});

test('flutter is found with a quoted value or a comment; an unreadable tooling package.json beside it is ignored; a symlink loop under test/ is not walked', () => {
  const { bin } = fakes('flutter', 'dart');
  for (const sdk of ["sdk: 'flutter'", 'sdk: flutter  # required']) {
    assert.equal(findStacks(repo({ 'pubspec.yaml': `name: a\ndependencies:\n  flutter:\n    ${sdk}\n` }))[0].stack, 'flutter', sdk);
  }
  const dir = repo({ 'pubspec.yaml': FLUTTER_PUBSPEC, 'lib/main.dart': '', 'test/a_test.dart': '', 'package.json': '{ "devDependencies": { "@commitlint/cli": "19" }, }' });
  let r = app(dir, ['check'], {}, bin);
  assert.equal(r.code, 0, JSON.stringify(r.json));
  assert.deepEqual(r.json.stacks, ['flutter']);
  const loop = repo({ 'pubspec.yaml': FLUTTER_PUBSPEC, 'lib/main.dart': '', 'test/fixtures/x.txt': '' });
  symlinkSync('..', join(loop, 'test', 'fixtures', 'up'));
  r = app(loop, ['check'], {}, bin);
  assert.equal(r.code, 3, r.stderr);
});

test('bugs: lists the reports with whether each Dart regression test is still marked', () => {
  const dir = repo({
    'qa/bugs/BUG-3-retry.md': '---\nqa-web-bug: 1\nid: BUG-3\ntitle: Retry does nothing\nseverity: high\nstatus: open\ncriteria: [AC1.3]\ntest: test/bug_3_test.dart\n---\n\n## Steps\n1. a\n\n## Expected\nx\n\n## Actual\ny\n',
    'test/bug_3_test.dart': "void main() {\n  testWidgets('BUG-3 AC1.3 Retry loads again', (tester) async {}, skip: true);\n}\n",
  });
  const r = app(dir, ['bugs']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.open, 1);
  assert.deepEqual(r.json.bugs.map((b) => [b.id, b.marked, b.criteria]), [['BUG-3', true, ['AC1.3']]]);
});

test('cli: started through a symlinked path it still runs; a wrong option is usage (64)', () => {
  const link = join(tempDir('onscope-dev-app-link-'), 'dev-app');
  symlinkSync(PLUGIN, link);
  const r = spawnSync(process.execPath, [join(link, 'scripts', 'app.mjs'), 'bugs'], { cwd: repo(), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const bad = app(repo(), ['check', '--timout', '5']);
  assert.equal(bad.code, 64);
  assert.match(bad.stderr, /timout/);
});

test("dev-app's front matter reader is qa-web's, byte for byte", () => {
  assert.equal(readFileSync(join(PLUGIN, 'scripts', 'lib', 'formats.mjs'), 'utf8'), readFileSync(join(QA_WEB, 'scripts', 'lib', 'formats.mjs'), 'utf8'), 'copy plugins/qa-web/scripts/lib/formats.mjs over it');
});

test("formats.md matches qa-web's: the same format versions, status words and expected-to-fail marks", () => {
  const ours = readFileSync(join(PLUGIN, 'formats.md'), 'utf8');
  const theirs = readFileSync(join(QA_WEB, 'formats.md'), 'utf8');
  for (const s of ['qa-web: 1', 'qa-web-bug: 1', 'open | fixed | wontfix', 'critical | high | medium | low']) {
    assert.ok(theirs.includes(s), `qa-web says ${s}`);
    assert.ok(ours.includes(s), `dev-app says ${s}`);
  }
  const marks = (t) => [...new Set([...t.matchAll(/`(test\.fail|test\.failing|xfail|\{ todo \}|todo)`/g)].map((m) => m[1].replace(/[{} ]/g, '')))].sort();
  assert.deepEqual(marks(ours), marks(readFileSync(join(QA_WEB, 'onscope-role.md'), 'utf8')));
});
