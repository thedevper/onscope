#!/usr/bin/env node
// dev-app's mechanical steps. Run from the app's repo root (or pass --root):
//   app.mjs check [--timeout <minutes>]  the repo's own checks for the app stack at the root: Flutter or Dart
//       (pubspec.yaml: dart format, analyze, test) and React Native or Expo (package.json scripts: lint, typecheck, test)
//   app.mjs bugs [--dir qa/bugs]         list QA's bug reports and whether each regression test is still marked to fail
// Each prints JSON on stdout. check exits 0 when every step found passed, 1 when one failed (or a project file cannot be
// read), 2 when the root has no stack it automates (Swift or Xcode, Gradle for Kotlin or Java, or no app project at
// all) and nothing failed: those checks are run by hand, 3 when there is no test step or it ran no tests (nothing
// proves the change). bugs exits 0. A wrong option exits 64.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
// A verbatim copy of qa-web's reader (a test keeps the two equal): dev-app must work without qa-web installed.
import { parseBug } from './lib/formats.mjs';
import { takeSlot } from './lib/slot.mjs';

const TAIL = 30;
const read = (f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };
const has = (root, ...files) => files.some((f) => existsSync(join(root, f)));
const names = (dir) => { try { return readdirSync(dir); } catch { return []; } };

// The package.json script names each step answers to, first found wins. No build step: in an app repo `build` is
// often a store or cloud build (eas build), not a check.
const NODE_STEPS = [['lint', ['lint']], ['typecheck', ['typecheck', 'type-check', 'check-types', 'types', 'tsc']], ['test', ['test', 'test:unit', 'test:ci']]];
// npm init's placeholder test script fails by design: it is no test.
const PLACEHOLDER = /no test specified/;
// Jest (--passWithNoTests, or -o and --changedSince with nothing related) and Vitest (passWithNoTests) exit 0 having run
// nothing; a runner's summary with a count means the script ran tests after all (`jest && jest -c e2e --passWithNoTests`).
const NO_NODE_TESTS = /No tests found, exiting with code 0|No test files found, exiting with code 0|No tests found related to files changed/;
const RAN_NODE_TESTS = /^\s*Tests?(?: Files)?:?\s+\d+ passed/m;
const pick = (scripts, list) => list.find((n) => typeof scripts?.[n] === 'string' && scripts[n].trim() && !(n === 'test' && PLACEHOLDER.test(scripts[n])));

export function nodeManager(root, pkg) {
  const declared = /^(npm|pnpm|yarn|bun)@/.exec(pkg.packageManager ?? '')?.[1];
  if (declared) return declared;
  for (const [file, pm] of [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['bun.lockb', 'bun']]) if (existsSync(join(root, file))) return pm;
  return 'npm';
}

// Whether a folder holds a Dart test file (*_test.dart), outside build output and dot-folders.
function dartTests(dir) {
  for (const n of names(dir)) {
    const p = join(dir, n);
    if (n.endsWith('_test.dart')) return true;
    if (!n.startsWith('.') && n !== 'build' && lstatSync(p, { throwIfNoEntry: false })?.isDirectory() && dartTests(p)) return true;
  }
  return false;
}

// The app stacks at the root, and the command for each of their steps (null: the repo has none for that step).
export function findStacks(root) {
  const out = [];
  if (has(root, 'pubspec.yaml')) {
    // A Flutter app depends on the flutter SDK; a plain Dart package does not.
    const flutter = /^\s+sdk:\s*(['"]?)flutter\1\s*(?:#.*)?$/m.test(read(join(root, 'pubspec.yaml')));
    const tool = flutter ? 'flutter' : 'dart';
    const dirs = ['lib', 'bin', 'test', 'integration_test'].filter((d) => has(root, d));
    out.push({ stack: flutter ? 'flutter' : 'dart', steps: [
      { step: 'format', command: dirs.length ? ['dart', 'format', '--output=none', '--set-exit-if-changed', ...dirs] : null, hint: `run dart format ${dirs.join(' ')}` },
      { step: 'analyze', command: [tool, 'analyze'] },
      // Unit and widget tests in test/; integration_test/ needs a booted device, so it is run by hand. `dart test` exits
      // 79 and prints "No tests ran." when it found none.
      { step: 'test', command: dartTests(join(root, 'test')) ? [tool, 'test'] : null, noneCode: 79, ranNone: (o) => /No tests ran\./.test(o) },
    ] });
  }
  if (has(root, 'package.json')) {
    let pkg = null;
    const text = read(join(root, 'package.json'));
    // A tooling-only package.json beside a Flutter app (commitlint, say) that does not parse is not this check's business.
    try { pkg = JSON.parse(text); } catch (e) { if (!out.length || /"(?:expo|react-native)"/.test(text)) out.push({ stack: 'react-native', error: `package.json cannot be read: ${e.message}` }); }
    const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
    if (pkg && (deps.expo || deps['react-native'])) {
      const pm = nodeManager(root, pkg);
      out.push({ stack: deps.expo ? 'expo' : 'react-native', steps: NODE_STEPS.map(([step, list]) => { const s = pick(pkg.scripts, list); return { step, command: s ? [pm, 'run', s] : null, ...(step === 'test' && { ranNone: (o) => NO_NODE_TESTS.test(o) && !RAN_NODE_TESTS.test(o) }) }; }) });
    }
  }
  return out;
}

// The native stacks check does not automate, by their project files at the root.
export function manualStacks(root) {
  const n = names(root);
  return [
    ['swift or xcode', n.some((f) => f === 'Package.swift' || /\.(?:xcodeproj|xcworkspace)$/.test(f))],
    ['gradle (kotlin or java)', n.some((f) => /^(?:settings|build)\.gradle(?:\.kts)?$/.test(f))],
  ].filter(([, on]) => on).map(([s]) => s);
}

function runStep(root, stack, { step, command, ranNone, noneCode, hint }, minutes) {
  const t = Date.now();
  // CI=1 makes watch-by-default runners (jest under some configs) run once.
  const r = spawnSync(command[0], command.slice(1), { cwd: root, env: { ...process.env, CI: '1' }, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: minutes * 60_000, shell: process.platform === 'win32' });
  // Each stream's own tail: joined first, a long stderr would push the real error on stdout out of view.
  const tail = (s) => (s ?? '').trimEnd().split('\n').slice(-TAIL).join('\n');
  // A step that timed out, was killed or did not start never passed: a runner can exit 0 on the timeout's SIGTERM (#479).
  const ran = !r.error && !r.signal;
  const none = ran && noneCode !== undefined && r.status === noneCode;
  let why;
  if (r.error?.code === 'ENOENT') why = `${command[0]} not found: install the repo's tools (its own setup step) and run again`;
  else if (r.error?.code === 'ETIMEDOUT') why = `timed out after ${minutes} min`;
  else if (r.error) why = r.error.message;
  else if (r.signal) why = `killed by ${r.signal}`;
  else if (r.status !== 0 && !none) why = hint;
  const entry = { stack, step, command: command.join(' '), status: ran && (r.status === 0 || none) ? 'passed' : 'failed', code: r.status, seconds: Math.round((Date.now() - t) / 100) / 10 };
  if (why) entry.why = why;
  if (none || (entry.status === 'passed' && ranNone?.(`${r.stdout}\n${r.stderr}`))) entry.tests = 0;
  if (entry.status === 'failed') entry.tail = [tail(r.stdout), tail(r.stderr)].filter(Boolean).join('\n--- stderr ---\n');
  return entry;
}

const NO_TESTS = 'nothing proves the change; add the tests (test/*_test.dart, or the repo\'s Jest tests and its test script; dev-app is test first), then run check again';
const BY_HAND = 'run the checks for this stack by hand, as stacks.md lists (build, its tests on a simulator or emulator), and report each one with its result';

function check(root, minutes) {
  const found = findStacks(root);
  const manual = manualStacks(root);
  const stacks = found.map((e) => e.stack);
  if (!found.length) {
    const what = manual.length ? `${manual.join(', ')} not automated` : `no app project (pubspec.yaml, or package.json with expo or react-native) at ${root}`;
    return done(2, { ok: false, automated: false, stacks: [], manual, message: `${what}: ${BY_HAND}; if the app is in a subfolder, pass --root` });
  }
  const broken = found.filter((e) => e.error);
  if (broken.length) return done(1, { ok: false, stacks, failed: broken.length, steps: broken.map((e) => ({ stack: e.stack, step: 'read', status: 'failed', why: e.error })), message: `${broken.map((e) => e.error).join('; ')}: fix the file and run check again` });
  const missing = found.flatMap((e) => e.steps.filter((s) => !s.command).map((s) => `${e.stack}:${s.step}`));
  if (!found.some((e) => e.steps.some((s) => s.step === 'test' && s.command))) {
    return done(3, { ok: false, stacks, failed: 0, missing, message: `no test step: ${NO_TESTS}` });
  }
  const steps = [];
  for (const e of found) for (const s of e.steps) steps.push(s.command ? runStep(root, e.stack, s, minutes) : { stack: e.stack, step: s.step, status: 'missing' });
  for (const s of steps) if (s.tests === 0) missing.push(`${s.stack}:test (ran no tests)`);
  const failed = steps.filter((s) => s.status === 'failed').length;
  const value = { ok: !failed, stacks, failed, missing, steps };
  if (!failed && !steps.some((s) => s.step === 'test' && s.status === 'passed' && s.tests !== 0)) return done(3, { ...value, ok: false, message: `the test steps ran no tests: ${NO_TESTS}` });
  // A Flutter or Expo app beside a native project at the same root: the automated part passed, the native one did not run.
  if (!failed && manual.length) return done(2, { ...value, ok: false, automated: false, manual, message: `${manual.join(', ')} not automated: ${BY_HAND}` });
  return done(failed ? 1 : 0, value);
}

// ---- bugs: as dev-web's, plus Dart's test runner (test, testWidgets, group and its skip: mark) ----

// qa-web's expected-to-fail marks, and Dart's `skip:` argument (package:test has no fail mark) when it is `true` or a
// reason string (a raw one too, or on the next line where dart format wrapped it); a conditional skip
// (`skip: !Platform.isIOS`) is no mark.
const MARK = /\b(?:test|it)\.(?:fail|failing)\b|\bxfail\b|\btodo\s*:\s*true\b|\{\s*todo\s*[,}]|\bskip\s*:\s*(?:true\b|r?['"]|$)/;
// A new test starts at test( or it( with its title (on that line, or the next when a formatter wrapped it), at Dart's
// testWidgets(, or at a pytest def test_. A bare call such as test.fail() inside a body starts nothing, nor do a group
// or a step (test.describe, test.step) or a hook: a mark inside them still belongs to the test around or below.
const TEST_START = /\b(?:test|it|testWidgets)(?:\.(?!describe\b|step\b|use\b|extend\b|info\b|before|after|setTimeout\b|slow\b)\w+)?\s*\(\s*(?:['"`]|$)|^\s*(?:async\s+)?def\s+test_/;

const DECORATOR = /^\s*@/;
const GROUP = /\b(?:test\.describe|describe|group)(?:\.\w+)?\s*\(/;
const indent = (l) => /^\s*/.exec(l)[0].length;

// A group named for the bug (test.describe('BUG-2 …'), group('BUG-2 …')): every line indented under it, through its closing line.
function groupAt(lines, i) {
  let end = i + 1;
  while (end < lines.length && (!lines[end].trim() || indent(lines[end]) > indent(lines[i]))) end++;
  return lines.slice(i, end + 1);
}

// The lines of the test that line i belongs to: its decorators (pytest's @…xfail), its start and its body up to the
// next test. A decorator line belongs to the test below it.
function testAt(lines, i) {
  let s = i;
  while (s < lines.length && DECORATOR.test(lines[s])) s++;
  if (!TEST_START.test(lines[s] ?? '')) {
    if (GROUP.test(lines[i])) return groupAt(lines, i);
    for (s = i; s > 0 && !TEST_START.test(lines[s]); s--);
    if (!TEST_START.test(lines[s])) s = i;
  }
  let from = s;
  while (from > 0 && DECORATOR.test(lines[from - 1])) from--;
  let end = s + 1;
  while (end < lines.length && !TEST_START.test(lines[end])) end++;
  if (end < lines.length) while (end > s + 1 && DECORATOR.test(lines[end - 1])) end--; // the next test's decorators
  return lines.slice(from, end);
}

// Whether the test for `id` in `text` still carries an expected-to-fail mark, anywhere in that test.
export function marked(text, id) {
  const lines = text.split(/\r?\n/);
  const named = new RegExp(`\\b${id.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}(?!\\d)`);
  return lines.some((line, i) => named.test(line) && testAt(lines, i).some((l) => MARK.test(l)));
}

function bugs(root, dir) {
  const at = resolve(root, dir);
  const files = existsSync(at) && statSync(at).isDirectory() ? readdirSync(at).filter((f) => /^BUG-\d+.*\.md$/.test(f)).sort((a, b) => parseInt(a.slice(4)) - parseInt(b.slice(4))) : [];
  const list = [];
  const problems = [];
  for (const f of files) {
    const { data: { meta }, problems: bad } = parseBug(readFileSync(join(at, f), 'utf8'));
    if (!meta.id || !meta.status) { problems.push({ file: join(dir, f), problem: 'no front matter with id and status (qa-web formats.md)' }); continue; }
    const testFile = typeof meta.test === 'string' && meta.test ? resolve(root, meta.test) : null;
    const found = testFile && existsSync(testFile) && statSync(testFile).isFile();
    const bug = { id: meta.id, title: meta.title ?? '', severity: meta.severity ?? '', status: meta.status, criteria: [].concat(meta.criteria ?? []), file: join(dir, f), test: meta.test ?? null };
    bug.marked = found ? marked(readFileSync(testFile, 'utf8'), meta.id) : null;
    if (meta.test && !found) bug.note = 'test file not found';
    if (bad.length) bug.problems = bad;
    list.push(bug);
  }
  return done(0, { dir, open: list.filter((b) => b.status === 'open').length, bugs: list, problems });
}

function done(code, value) {
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
  process.exitCode = code;
}

const USAGE = 'usage: app.mjs check [--root <dir>] [--timeout <minutes>] | app.mjs bugs [--root <dir>] [--dir qa/bugs]\n';

// realpath: an install path through a symlink (/tmp on macOS, a linked ~/.claude) must still run the CLI.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  let positionals = [];
  let o = {};
  try {
    ({ positionals, values: o } = parseArgs({ allowPositionals: true, options: { root: { type: 'string' }, dir: { type: 'string' }, timeout: { type: 'string' } } }));
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
  }
  const root = resolve(o.root ?? process.cwd());
  const minutes = Number(o.timeout ?? 20);
  if (positionals[0] === 'check' && Number.isFinite(minutes) && minutes > 0) {
    await takeSlot('dev-app check', root);
    check(root, minutes);
  } else if (positionals[0] === 'bugs') bugs(root, o.dir ?? 'qa/bugs');
  else {
    process.stderr.write(USAGE);
    process.exitCode = 64;
  }
}
