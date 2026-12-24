// CI runs the suite in parts (#1323): .github/workflows/test.yml starts one job per part, tests/lib/isolated.mjs says
// which files each holds. Together the parts are the whole suite, and the job "test" passes only when every one passed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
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

test('every test file under tests/ is in the suite; a file in a folder no glob names fails here', () => {
  const files = repoFiles(ROOT).filter((f) => f.startsWith('tests/'));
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

test('a part that is not one, or that would run nothing, is refused and never run as something else', () => {
  for (const args of [['--part=0/6'], ['--part=7/6'], ['--part=1/2'], ['--part=1'], ['--part='], ['--part', '1/6'], ['--part=1/6', '--part=2/6'], ['--part=1/6', 'tests/ci-parts.test.mjs'], ['--part=998/999']]) {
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
  const dry = 'tests/qa/web/dry-run.test.mjs';
  for (const p of parts) if (list(`--part=${p}`).node.includes(dry)) assert.deepEqual(go(p), { status: 0, installs: true }, p);
  assert.deepEqual(go(parts[0]), { status: 0, installs: false }, 'the mod tests need none');
  assert.deepEqual(go('1/1'), { status: 0, installs: true });
  assert.deepEqual(go('1/1', dry), { status: 0, installs: true });
  assert.deepEqual(go('9/6'), { status: 2, installs: false });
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
