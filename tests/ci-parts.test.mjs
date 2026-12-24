// CI runs the suite in parts (#1323): .github/workflows/test.yml starts one job per part, tests/lib/isolated.mjs says
// which files each holds. Together the parts are the whole suite, and the job "test" passes only when every one passed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tempDir } from './helpers.mjs';
import { repoFiles } from './mods/helpers/roots.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const yml = readFileSync(join(ROOT, '.github/workflows/test.yml'), 'utf8');
const run = (...args) => spawnSync(process.execPath, [join(ROOT, 'tests/lib/isolated.mjs'), '--list', ...args], { cwd: ROOT, encoding: 'utf8' });
const list = (...args) => {
  const r = run(...args);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};
// The matrix's two lists: the whole run as one part, and the parts.
const [whole, parts] = [...yml.matchAll(/'(\["\d+\/\d+"[^']*\])'/g)].map((m) => JSON.parse(m[1]));

test('every test file under tests/ and evals/reviewer-replay/ is in the suite; a file in a folder no glob names fails here', () => {
  const files = repoFiles(ROOT).filter((f) => f.startsWith('tests/') || f.startsWith('evals/reviewer-replay/'));
  const suite = list();
  assert.deepEqual(suite.node, files.filter((f) => /\.test\.[cm]?js$/.test(f)).sort());
  assert.deepEqual(suite.mods, files.filter((f) => /\.test\.tsx?$/.test(f)).sort());
});

test("the workflow's parts are 1 to n of n, and together hold every file of the suite exactly once", () => {
  assert.deepEqual(whole, ['1/1']);
  assert.deepEqual(parts, parts.map((_, i) => `${i + 1}/${parts.length}`));
  const suite = list();
  assert.deepEqual(list('--part=1/1'), suite);
  const held = parts.map((p) => list(`--part=${p}`));
  assert.deepEqual(held.flatMap((p) => p.node).sort(), suite.node);
  assert.deepEqual(held.flatMap((p) => p.mods).sort(), suite.mods);
  for (const p of held) assert.ok(p.node.length + p.mods.length, 'no empty part');
});

// What a part really starts, not what --list says: a preload notes each test file's process (and the mod tests' script)
// and ends it before any test runs.
// The qa-web dry run: the test files that import its browser helper. Named in two pieces, as the workflow looks for the
// import in each test file, this one too.
const HELPER = 'dry-run-browser.mjs';
const dryRun = () => list().node.filter((f) => readFileSync(join(ROOT, f), 'utf8').includes(`./${HELPER}`));

test('a part runs every file it lists, and the slowest files, the dry run, have two parts of their own', () => {
  const dir = tempDir();
  const preload = join(dir, 'note.mjs');
  writeFileSync(preload, `import { appendFileSync } from 'node:fs';
const file = process.argv[1] ?? '';
if (/\\.test\\.[cm]?js$|[\\\\/]roots\\.mjs$/.test(file)) {
  appendFileSync(process.env.PART_LOG, file + '\\n');
  process.exit(0);
}
`);
  const own = parts.slice(1, 3).map((p) => list(`--part=${p}`));
  assert.ok(own.every((p) => p.node.length && !p.mods.length));
  assert.deepEqual(own.flatMap((p) => p.node), dryRun());
  // Without NODE_TEST_CONTEXT, which would make the inner node --test run no file and exit 0; no heavy-check slot, as
  // nothing heavy runs.
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  for (const [i, p] of parts.entries()) {
    const log = join(dir, `part-${i}.log`);
    const r = spawnSync(process.execPath, [join(ROOT, 'tests/lib/isolated.mjs'), `--part=${p}`], { cwd: ROOT, encoding: 'utf8', env: { ...env, ONSCOPE_HEAVY_SLOTS: '0', NODE_OPTIONS: `--import=${pathToFileURL(preload)}`, PART_LOG: log } });
    assert.equal(r.status, 0, `${p}: ${r.stdout.slice(-2000)}${r.stderr.slice(-2000)}`);
    const ran = readFileSync(log, 'utf8').trim().split('\n').map((f) => relative(ROOT, f).split('\\').join('/')).sort();
    const { node, mods } = list(`--part=${p}`);
    assert.deepEqual(ran, mods.length ? ['tests/mods/helpers/roots.mjs'] : node, p);
  }
});

test('a part that is not one, or that would run nothing, is refused and never run as something else', () => {
  for (const args of [['--part=0/6'], ['--part=7/6'], ['--part=1/2'], ['--part=1/3'], ['--part=1'], ['--part='], ['--part', '1/6'], ['--part=1/6', '--part=2/6'], ['--part=1/6', 'tests/ci-parts.test.mjs'], ['--part=998/999']]) {
    const r = run(...args);
    assert.equal(r.status, 2, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /^npm test: /);
  }
});

test("the browser is installed in the part that holds qa-web's dry run, and a list that fails is no reason to skip it", () => {
  const step = /- name: a browser for the tests that need one\n[\s\S]*?run: \|\n([\s\S]*?) {10}prefix=/.exec(yml)[1].replace(/^ {10}/gm, '');
  const go = (PART, FILES = '') => {
    const r = spawnSync('bash', ['-e', '-c', `${step}echo installs`], { cwd: ROOT, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, PART, FILES } });
    return { status: r.status, installs: /^installs$/m.test(r.stdout) };
  };
  const dry = dryRun();
  for (const p of parts) assert.deepEqual(go(p), { status: 0, installs: list(`--part=${p}`).node.some((f) => dry.includes(f)) }, p);
  // A test file that looked for the browser by itself would skip in a part with none.
  const env = ['QA_WEB_TEST', 'PLAYWRIGHT'].join('_');
  assert.ok(readFileSync(join(ROOT, 'tests/qa/web', HELPER), 'utf8').includes(`process.env.${env}`));
  assert.deepEqual(list().node.filter((f) => readFileSync(join(ROOT, f), 'utf8').includes(env)), []);
  assert.deepEqual(go('1/1'), { status: 0, installs: true });
  assert.deepEqual(go('1/1', dry[0]), { status: 0, installs: true });
  assert.deepEqual(go('9/6'), { status: 2, installs: false });
});

test('each part job tests its own part, and nothing can switch the test step or the gate step off unseen', () => {
  const steps = (job) => job.split(/^ {6}- /m).slice(1);
  const part = steps(yml.slice(yml.indexOf('\n  part:\n')));
  const named = (list, name) => list.filter((s) => s.startsWith(`name: ${name}\n`));
  const ifs = (s) => [...s.matchAll(/^(?: {8})?if: (.*)$/gm)].map((m) => m[1]);
  const [run_, ...more] = named(part, 'node and mod tests');
  assert.deepEqual(more, []);
  assert.deepEqual(ifs(run_), ["steps.tested.outputs.hit != 'true'"]);
  assert.match(run_, /^ {8}run: .* npm test -- \$\{FILES:---part=\$PART\}$/m);
  for (const s of part.filter((s) => /^ {10}PART:/m.test(s))) assert.match(s, /^ {10}PART: \$\{\{ matrix\.part \}\}$/m);
  assert.match(run_, /^ {10}PART: /m);
  // A fixed file name here would run that file in every part, and pass.
  for (const s of part.filter((s) => /^ {10}FILES:/m.test(s))) assert.match(s, /^ {10}FILES: \$\{\{ inputs\.files \}\}$/m);
  assert.match(run_, /^ {10}FILES: /m);
  for (const name of ['validate', 'budgets']) assert.deepEqual(named(part, name).flatMap(ifs), ["steps.tested.outputs.hit != 'true' && strategy.job-index == 0"], name);
  const gate = steps(/\n {2}test:\n([\s\S]*?)\n {2}part:\n/.exec(yml)[1]);
  const [passed] = named(gate, 'every part passed');
  assert.deepEqual(ifs(passed), []);
});

test('the job "test" runs even when a part did not pass, and passes only on success', () => {
  const gate = /\n {2}test:\n([\s\S]*?)\n {2}part:\n/.exec(yml)[1];
  const part = yml.slice(yml.indexOf('\n  part:\n'));
  assert.match(gate, /^ {4}needs: part$/m);
  const only = /^ {4}if: always\(\) && \((.*)\)$/m.exec(gate)[1];
  assert.ok(part.includes(`\n    if: ${only}\n`), 'skipped only when the parts are skipped on purpose: a closed or a fork PR');
  assert.match(gate, /RESULT: \$\{\{ needs\.part\.result \}\}/);
  assert.doesNotMatch(yml, /^\s*(- )?continue-on-error:/m);
  const first = /run: \|\n((?: {10}.*\n)+)/.exec(gate)[1].replace(/^ {10}/gm, '');
  const code = (RESULT) => spawnSync('bash', ['-e', '-c', first], { env: { PATH: process.env.PATH, RESULT } }).status;
  assert.deepEqual(['success', 'failure', 'cancelled', 'skipped', ''].map(code), [0, 1, 1, 1, 1]);
  // The tested-tree record is the gate's, after that step, and no part writes one.
  assert.ok(gate.indexOf('tested-tree-${{') > gate.indexOf('[ "$RESULT" = success ]'));
  assert.ok(!part.includes('actions/upload-artifact'));
});
