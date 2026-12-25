#!/usr/bin/env node
// dev's mechanical steps for the web surface. Run from the web app's repo root (or pass --root):
//   build.mjs check [--timeout <minutes>]  run the repo's own lint, typecheck, build and test scripts from package.json
//   build.mjs bugs [--dir qa/bugs]         list QA's bug reports and whether each regression test is still marked to fail
// Each prints JSON on stdout. check exits 0 when every step it found passed, 1 when one failed, 2 with no package.json,
// 3 when package.json has no test script (nothing proves the change); bugs exits 0, or 1 when it names a report it did not read (skipped). A build that stops once on Next.js's
// upgrade nudge runs once more, marked retried: 'next-upgrade-nudge', the nudge's text kept as nudge. A wrong option exits 64.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
// A verbatim copy of qa-web's reader (a test keeps the two equal): dev must work without qa-web installed.
import { parseBug } from './lib/formats.mjs';
import { pmEnv } from './lib/linked.mjs';
import { takeSlot } from './lib/slot.mjs';
// qa's copy too, for the same reason: it names the bug reports this reader does not read (#1347).
import { REPORT_NAME, scanBugs } from './lib/skipped-bugs.mjs';

// The script names each step answers to, first found wins.
const STEPS = [
  ['lint', ['lint']],
  ['typecheck', ['typecheck', 'type-check', 'check-types', 'types', 'tsc']],
  ['build', ['build']],
  ['test', ['test', 'test:unit', 'test:ci']],
];
// npm init's placeholder test script fails by design: it is no test.
const PLACEHOLDER = /no test specified/;
const TAIL = 30;
// Next.js 16.4 stops `next build` once to show an upgrade recommendation (SecurityFatalError for an advisory,
// UpgradeNudgeError for a newer version) and leaves a receipt that lets the same command pass for 5 minutes (#540;
// next/dist/lib/upgrade/nudge.js). That run says nothing about the code, so the build runs once more, only on both lines.
const NEXT_NUDGE = [/\b(?:SecurityFatalError|UpgradeNudgeError)\b/, /Retry the same command to continue/i];
// The retry replaces the first run's output, so the nudge's own lines (the error name to the retry line, the advisory
// or version text between) are kept: for SecurityFatalError they are Next's security advisory for this version.
const NUDGE_LINES = 15;
function nudgeLines(text) {
  const lines = text.split('\n');
  const from = lines.findIndex((l) => NEXT_NUDGE[0].test(l));
  const to = lines.findIndex((l, i) => i >= from && NEXT_NUDGE[1].test(l));
  return lines.slice(from, to < 0 ? from + NUDGE_LINES : Math.min(to + 1, from + NUDGE_LINES)).join('\n').trim();
}

export function packageManager(root, pkg) {
  const declared = /^(npm|pnpm|yarn|bun)@/.exec(pkg.packageManager ?? '')?.[1];
  if (declared) return declared;
  for (const [file, pm] of [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['bun.lockb', 'bun']]) if (existsSync(join(root, file))) return pm;
  return 'npm';
}

// Which script runs each step, or null when the repo has none for it.
export function findSteps(scripts = {}) {
  return STEPS.map(([step, names]) => {
    const script = names.find((n) => typeof scripts[n] === 'string' && scripts[n].trim() && !(n === 'test' && PLACEHOLDER.test(scripts[n])));
    return { step, script: script ?? null };
  });
}

function check(root, minutes) {
  const file = join(root, 'package.json');
  if (!existsSync(file)) return done(2, { ok: false, message: `no package.json at ${root}: run from the app's repo root or pass --root` });
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    return done(2, { ok: false, message: `package.json cannot be read: ${e.message}` });
  }
  const pm = packageManager(root, pkg);
  const steps = findSteps(pkg.scripts);
  const missing = steps.filter((s) => !s.script).map((s) => s.step);
  if (missing.includes('test')) return done(3, { ok: false, packageManager: pm, failed: 0, missing, steps: steps.map((s) => ({ ...s, status: s.script ? 'not run' : 'missing' })), message: `package.json has no test script: nothing proves the change; add one (dev is test first), then run check again` });
  const out = [];
  for (const { step, script } of steps) {
    if (!script) { out.push({ step, script, status: 'missing' }); continue; }
    const args = ['run', script];
    const t = Date.now();
    // CI=1 makes watch-by-default runners (vitest, jest under some configs) run once.
    const spawn = () => spawnSync(pm, args, { cwd: root, env: { ...process.env, CI: '1', ...pmEnv(root, pm) }, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: minutes * 60_000, shell: process.platform === 'win32' });
    let r = spawn();
    let retried, nudge;
    // Only a run that ended on its own with an error: a timeout or a kill is a failure as it stands.
    if (step === 'build' && !r.error && !r.signal && r.status !== 0 && NEXT_NUDGE.every((re) => re.test(`${r.stdout}\n${r.stderr}`))) {
      retried = 'next-upgrade-nudge';
      nudge = nudgeLines(`${r.stdout}\n${r.stderr}`);
      r = spawn();
    }
    // Each stream's own tail: joined first, a long stderr would push the real error on stdout out of view.
    const tail = (t) => (t ?? '').trimEnd().split('\n').slice(-TAIL).join('\n');
    // A step that timed out, was killed or did not start never passed: a runner can exit 0 on the timeout's SIGTERM (#479).
    const status = !r.error && !r.signal && r.status === 0 ? 'passed' : 'failed';
    const why = r.error?.code === 'ETIMEDOUT' ? `timed out after ${minutes} min` : r.error ? r.error.message : r.signal ? `killed by ${r.signal}` : undefined;
    const entry = { step, script, command: `${pm} ${args.join(' ')}`, status, code: r.status, seconds: Math.round((Date.now() - t) / 100) / 10 };
    if (why) entry.why = why;
    if (retried) Object.assign(entry, { retried, nudge });
    if (status === 'failed') entry.tail = [tail(r.stdout), tail(r.stderr)].filter(Boolean).join('\n--- stderr ---\n');
    out.push(entry);
  }
  const failed = out.filter((s) => s.status === 'failed').length;
  return done(failed ? 1 : 0, { ok: !failed, packageManager: pm, failed, missing, steps: out });
}

const MARK = /\b(?:test|it)\.(?:fail|failing)\b|\bxfail\b|\btodo\s*:\s*true\b|\{\s*todo\s*[,}]/;
// A new test starts at test( or it( with its title (on that line, or the next when a formatter wrapped it), or at a
// pytest def test_. A bare call such as test.fail() inside a body starts nothing, nor do a group or a step
// (test.describe, test.step) or a hook: a mark inside them still belongs to the test around or below.
const TEST_START = /\b(?:test|it)(?:\.(?!describe\b|step\b|use\b|extend\b|info\b|before|after|setTimeout\b|slow\b)\w+)?\s*\(\s*(?:['"`]|$)|^\s*(?:async\s+)?def\s+test_/;

const DECORATOR = /^\s*@/;
const GROUP = /\b(?:test\.describe|describe)(?:\.\w+)?\s*\(/;
const indent = (l) => /^\s*/.exec(l)[0].length;

// A group named for the bug (test.describe('BUG-2 …')): every line indented under it, through its closing line.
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
  const files = existsSync(at) && statSync(at).isDirectory() ? readdirSync(at).filter((f) => REPORT_NAME.test(f)).sort((a, b) => parseInt(a.slice(4)) - parseInt(b.slice(4))) : [];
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
  // A report kept beside one surface's bug tests is left out too.
  const { skipped } = scanBugs(root, at, ...['api', 'app', 'cli'].map((s) => join(root, 'qa', s, 'bugs')));
  return done(skipped.length ? 1 : 0, { dir, open: list.filter((b) => b.status === 'open').length, bugs: list, problems, ...(skipped.length && { ok: false, skipped }) });
}

function done(code, value) {
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
  process.exitCode = code;
}

// --base is accepted and unused: check.mjs passes its options to every surface, and a web check runs the whole repo.
const USAGE = 'usage: build.mjs check [--root <dir>] [--timeout <minutes>] [--base <ref>] | build.mjs bugs [--root <dir>] [--dir qa/bugs]\n';

// realpath: an install path through a symlink (/tmp on macOS, a linked ~/.claude) must still run the CLI.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  let positionals = [];
  let o = {};
  try {
    ({ positionals, values: o } = parseArgs({ allowPositionals: true, options: { root: { type: 'string' }, dir: { type: 'string' }, timeout: { type: 'string' }, base: { type: 'string' } } }));
  } catch (e) {
    positionals = [];
    process.stderr.write(`${e.message}\n`);
  }
  const root = resolve(o.root ?? process.cwd());
  const minutes = Number(o.timeout ?? 20);
  if (positionals[0] === 'check' && Number.isFinite(minutes) && minutes > 0) {
    await takeSlot('dev-web check', root);
    check(root, minutes);
  } else if (positionals[0] === 'bugs') bugs(root, o.dir ?? 'qa/bugs');
  else {
    process.stderr.write(USAGE);
    process.exitCode = 64;
  }
}
