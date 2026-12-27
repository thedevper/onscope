// #1341 part 1: one requirements file per feature in qa/requirements/*.md, read together with qa/requirements.md, so
// two branches that each add criteria merge without a conflict and the product check and the four qa surfaces read both.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { loadRequirements } from '../../plugins/qa/scripts/lib/requirements.mjs';
import { parseRequirements } from '../../plugins/qa/web/scripts/lib/formats.mjs';
import { ROOT, run, tempDir } from '../helpers.mjs';

const MAIN = 'qa/requirements.md';
const HEAD = '---\nqa-web: 1\napp: A booking app\n---\n\n## R1 Book\n\n- AC1.1 A visitor sees the open slots on /book.\n';
const feature = (n, extra = '') => `---\nqa-web: 1\n---\n\n## R${n} Feature ${n}\n\n- AC${n}.1 The page /f${n} shows the word ok.\n${extra}`;
const SURFACES = ['web', 'backend', 'app', 'cli'];

const write = (dir, files) => {
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), body);
  }
};
const gitIn = (cwd) => (...a) => {
  const r = spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stdout}${r.stderr}`);
  return r.stdout;
};
// main holds `base`; a branch feat/x is checked out.
function repo(base) {
  const dir = tempDir('onscope-reqdir-');
  const git = gitIn(dir);
  git('init', '-q', '-b', 'main');
  write(dir, { 'README.md': 'demo\n', ...base });
  git('add', '.');
  git('commit', '-qm', 'base');
  git('switch', '-q', '-c', 'feat/x');
  return dir;
}
const script = (path, cwd, ...args) => {
  const r = run(path, { args, cwd, env: { HOME: tempDir('onscope-reqdir-home-') } });
  return { code: r.code, out: r.stdout.startsWith('{') ? JSON.parse(r.stdout) : null, text: r.stdout + r.stderr };
};
const pm = (cwd, ...args) => script('plugins/product/scripts/pm.mjs', cwd, ...args);
const problems = (r) => (r.out.files ?? []).flatMap((f) => f.problems).join('\n');
const set = (files) => {
  const dir = tempDir('onscope-reqdir-set-');
  write(dir, files);
  return loadRequirements(join(dir, MAIN), parseRequirements);
};

test('two branches that each add a feature file merge with no conflict; the product check and all four surfaces read both', () => {
  const dir = repo({ [MAIN]: HEAD });
  const git = gitIn(dir);
  for (const [branch, n] of [['feat/a', 2], ['feat/b', 3]]) {
    git('switch', '-q', 'main');
    git('switch', '-q', '-c', branch);
    write(dir, { [`qa/requirements/f${n}.md`]: feature(n) });
    git('add', '.');
    git('commit', '-qm', branch);
  }
  git('switch', '-q', 'main');
  git('merge', '-q', '--no-ff', '-m', 'a', 'feat/a');
  git('merge', '-q', '--no-ff', '-m', 'b', 'feat/b');
  const ids = ['AC1.1', 'AC2.1', 'AC3.1'];
  const all = pm(dir, 'check', '--all');
  assert.equal(all.code, 0, all.text);
  assert.deepEqual(all.out.files.map((f) => f.file), [MAIN, 'qa/requirements/f2.md', 'qa/requirements/f3.md']);
  const one = pm(dir, 'requirements');
  assert.deepEqual([one.code, one.out.criteria, one.out.next.requirement], [0, 3, 'R4'], one.text);
  for (const s of SURFACES) {
    const r = script(`plugins/qa/${s}/scripts/qa.mjs`, dir, 'requirements');
    assert.equal(r.code, 0, `${s}: ${r.text}`);
    assert.deepEqual(r.out.criteria.map((c) => c.id), ids, s);
    assert.equal(r.out.files.length, 3, s);
    assert.equal(r.out.meta.app, 'A booking app', s);
  }
});

test('a repo with only the main file reads exactly as the parser reads it, with no new key in the output', () => {
  const found = set({ [MAIN]: HEAD });
  assert.deepEqual({ data: found.data, problems: found.problems }, parseRequirements(HEAD));
  const dir = repo({ [MAIN]: HEAD });
  for (const s of SURFACES) assert.equal(script(`plugins/qa/${s}/scripts/qa.mjs`, dir, 'requirements').out.files, undefined, s);
});

test('feature files with no main file are a set; with neither there is no requirements file (exit 2)', () => {
  const dir = repo({ 'qa/requirements/a.md': feature(1) });
  for (const s of SURFACES) {
    const r = script(`plugins/qa/${s}/scripts/qa.mjs`, dir, 'requirements');
    assert.deepEqual([r.code, r.out.criteria.map((c) => c.id)], [0, ['AC1.1']], `${s}: ${r.text}`);
  }
  const none = repo({ 'qa/requirements/notes.txt': 'x\n' });
  for (const s of SURFACES) assert.equal(script(`plugins/qa/${s}/scripts/qa.mjs`, none, 'requirements').code, 2, s);
});

test('an id or the Roles table in two files is an error that names both files', () => {
  const roles = '\n## Roles\n| Action | admin |\n|---|---|\n| P1 see it | yes |\n';
  const found = set({ [MAIN]: HEAD + roles, 'qa/requirements/a.md': feature(1, roles) });
  const said = found.problems.join('\n');
  for (const id of ['R1', 'AC1.1', 'P1']) assert.match(said, new RegExp(`${id.replace('.', '\\.')} is used twice: in qa/requirements\\.md and in qa/requirements/a\\.md`), said);
  assert.match(said, /## Roles is in both qa\/requirements\.md and qa\/requirements\/a\.md/);
  // A struck id is still taken.
  const struck = set({ 'qa/requirements/a.md': feature(2, '- ~~AC2.2 gone~~\n'), 'qa/requirements/b.md': feature(3, '- ~~AC2.2 gone~~\n') });
  assert.match(struck.problems.join('\n'), /AC2\.2 is used twice: in qa\/requirements\/a\.md and in qa\/requirements\/b\.md/);
  const dir = repo({ [MAIN]: HEAD });
  write(dir, { 'qa/requirements/a.md': feature(1) });
  // Named by one of its files, the whole set is reported; a file that is not there is said to be missing.
  const whole = pm(dir, 'requirements', 'qa/requirements/a.md');
  assert.equal(whole.code, 1, whole.text);
  assert.match(whole.out.problems.join('\n'), /AC1\.1 is used twice/);
  assert.match(pm(dir, 'requirements', 'qa/requirements/typo.md').out.problems[0], /typo\.md not found/);
  const r = pm(dir, 'check');
  assert.equal(r.code, 1, r.text);
  assert.match(problems(r), /AC1\.1 is used twice: in qa\/requirements\.md and in qa\/requirements\/a\.md/);
});

test('a feature file holds no run settings, and each of its problems names it', () => {
  const found = set({ [MAIN]: HEAD, 'qa/requirements/a.md': feature(2).replace('qa-web: 1', 'qa-web: 1\nurl: http://localhost:1') });
  assert.match(found.problems.join('\n'), /^qa\/requirements\/a\.md: the front matter of a feature file holds only/m);
  const dir = repo({ [MAIN]: HEAD });
  write(dir, { 'qa/requirements/a.md': feature(2).replace('---\nqa-web: 1\n---\n', '') });
  assert.match(problems(pm(dir, 'check')), /no front matter/);
});

test('a main file holding only the run settings is fine beside feature files, and a set with no requirement is not', () => {
  const bare = '---\nqa-web: 1\n---\n';
  const dir = repo({ [MAIN]: HEAD });
  write(dir, { [MAIN]: bare, 'qa/requirements/a.md': feature(1) });
  const ok = pm(dir, 'check');
  assert.equal(ok.code, 0, ok.text);
  write(dir, { 'qa/requirements/a.md': bare });
  assert.match(problems(pm(dir, 'check')), /no requirements: add at least one/);
});

test('a renamed or deleted feature file is read as a rename or delete of the requirements file is', () => {
  const base = { [MAIN]: HEAD, 'qa/requirements/a.md': feature(2, '- AC2.2 The page /g shows the word ok.\n') };
  const renamed = repo(base);
  gitIn(renamed)('mv', 'qa/requirements/a.md', 'qa/requirements/booking.md');
  const ok = pm(renamed, 'check');
  assert.equal(ok.code, 0, ok.text);
  assert.deepEqual(ok.out.files.map((f) => f.file), ['qa/requirements/booking.md']);
  // Renamed and an id lost: the old path's ids are checked.
  write(renamed, { 'qa/requirements/booking.md': feature(2) });
  assert.match(problems(pm(renamed, 'check')), /AC2\.2 was there before and is gone/);

  const deleted = repo(base);
  rmSync(join(deleted, 'qa/requirements/a.md'));
  const gone = pm(deleted, 'check');
  assert.equal(gone.code, 1, gone.text);
  assert.match(problems(gone), /qa\/requirements\/a\.md was there before and is gone/);

  const out = repo(base);
  gitIn(out)('mv', 'qa/requirements/a.md', 'notes.md');
  assert.match(problems(pm(out, 'check')), /qa\/requirements\/a\.md was there before and is gone/);
});

test('a criterion moved to another file of the set is not gone; one in no file is', () => {
  const dir = repo({ [MAIN]: HEAD, 'qa/requirements/a.md': feature(2, '- AC2.2 The page /g shows the word ok.\n') });
  write(dir, { 'qa/requirements/a.md': feature(2), 'qa/requirements/b.md': '---\nqa-web: 1\n---\n\n## R3 Moved\n\n- AC3.1 The page /h shows the word ok.\n' });
  assert.match(problems(pm(dir, 'check')), /AC2\.2 was there before and is gone/);
  write(dir, { 'qa/requirements/a.md': '---\nqa-web: 1\n---\n\n## R4 Left\n\n- AC4.1 The page /i shows the word ok.\n', [MAIN]: `${HEAD}\n## R2 Feature 2\n\n- AC2.1 The page /f2 shows the word ok.\n- AC2.2 The page /g shows the word ok.\n` });
  const moved = pm(dir, 'check');
  assert.equal(moved.code, 0, moved.text);
});

test("the design contract's flows may cite a criterion of a feature file", async () => {
  const { requirementsFile, check } = await import('../../plugins/product/scripts/contract.mjs');
  const dir = tempDir('onscope-reqdir-design-');
  write(dir, {
    'qa/requirements/a.md': feature(2),
    'design/flows.md': '## Book\n- **Requirement:** R2 / AC2.1, AC2.9\n- **Error paths:** a\n- **Empty path:** b\n- **Exit:** c\n',
    '.git/HEAD': '',
  });
  assert.match(requirementsFile(join(dir, 'design')), /qa[\\/]requirements\.md$/);
  const flows = check(join(dir, 'design')).checks.find((c) => c.name === 'flows');
  assert.deepEqual(flows.problems, ['Book: AC2.9 is not a live id in qa/requirements.md or qa/requirements/*.md']);
});

test("product's loader is qa's, byte for byte", () => {
  const read = (p) => readFileSync(join(ROOT, 'plugins', p, 'scripts', 'lib', 'requirements.mjs'), 'utf8');
  assert.equal(read('product'), read('qa'), 'copy plugins/qa/scripts/lib/requirements.mjs over it');
});

// Review of #1411.
const PAY = 'qa/requirements/pay.md';

test('a Markdown file the set does not read is a problem that says where it must go, on every side', () => {
  for (const [file, to] of [['qa/requirements/booking/slots.md', 'qa/requirements/booking-slots.md'], ['qa/requirements/Pay.MD', 'qa/requirements/Pay.md']]) {
    const said = new RegExp(`${file.replace(/\./g, '\\.')} is not read: .*move it to ${to.replace(/\./g, '\\.')}`);
    const dir = repo({ [MAIN]: HEAD });
    write(dir, { [file]: feature(1) });
    for (const args of [['check'], ['check', '--all']]) {
      const r = pm(dir, ...args);
      assert.equal(r.code, 1, r.text);
      assert.match(problems(r), said);
    }
    for (const path of [MAIN, file]) assert.match(pm(dir, 'requirements', path).out.problems.join('\n'), said);
    for (const s of SURFACES) assert.match(script(`plugins/qa/${s}/scripts/qa.mjs`, dir, 'requirements').out.problems.join('\n'), said, s);
    // With nothing else there the file is still named, not "no requirements file".
    const alone = repo({ [file]: feature(1) });
    for (const s of SURFACES) assert.match(script(`plugins/qa/${s}/scripts/qa.mjs`, alone, 'requirements').out.problems.join('\n'), said, s);
    assert.match(problems(pm(alone, 'check', '--all')), said);
  }
  assert.deepEqual(set({ [MAIN]: HEAD, 'qa/requirements/.old/a.md': feature(1) }).problems, []);
});

test('an unchanged vague criterion moved within the set is a note; a reworded one fails', () => {
  const story = `\n## R2 Pay\n\n- AC2.1 The page loads fast.\n`;
  const file = `---\nqa-web: 1\n---\n${story}`;
  const dir = repo({ [MAIN]: HEAD + story });
  write(dir, { [MAIN]: HEAD, [PAY]: file });
  const moved = pm(dir, 'check');
  assert.equal(moved.code, 0, moved.text);
  assert.match(moved.out.files.flatMap((f) => f.notes).join('\n'), /AC2\.1 has a word .*already there before/);
  write(dir, { [PAY]: file.replace('loads', 'opens') });
  assert.match(problems(pm(dir, 'check')), /AC2\.1 has a word no test can check/);
  // The other way: out of a deleted feature file back into the main one.
  const back = repo({ [MAIN]: HEAD, [PAY]: file });
  rmSync(join(back, PAY));
  write(back, { [MAIN]: HEAD + story });
  assert.doesNotMatch(problems(pm(back, 'check')), /has a word no test can check/);
});

test('a dot file is no requirements file, for the loader and the check alike', () => {
  const draft = 'qa/requirements/.draft.md';
  const dir = repo({ [MAIN]: HEAD, [draft]: feature(9) });
  write(dir, { [draft]: feature(9, '- AC9.2 More.\n') });
  const r = pm(dir, 'check');
  assert.deepEqual([r.code, r.out.files], [0, []], r.text);
});

test('pm checks a feature file for run settings and the set for vague words, with and without git', () => {
  const settings = feature(2).replace('qa-web: 1', 'qa-web: 1\nurl: http://localhost:1');
  const dir = repo({ [MAIN]: HEAD });
  write(dir, { [PAY]: settings });
  assert.match(problems(pm(dir, 'check')), /the front matter of a feature file holds only/);
  write(dir, { [PAY]: feature(2, '- AC2.2 The page loads fast.\n') });
  const whole = pm(dir, 'requirements');
  assert.equal(whole.code, 1, whole.text);
  assert.match(whole.out.problems.join('\n'), /AC2\.2 has a word no test can check/);

  const bare = tempDir('onscope-reqdir-nogit-');
  write(bare, { [MAIN]: HEAD, [PAY]: settings });
  const r = pm(bare, 'check');
  assert.deepEqual(r.out.files.map((f) => f.file), [MAIN, PAY], r.text);
  assert.match(problems(r), /the front matter of a feature file holds only/);
});

test('a surface with only feature files maps their criteria, and a set of empty files says it has no requirement', () => {
  const dir = repo({ [PAY]: feature(2) });
  for (const s of ['web', 'app']) assert.deepEqual(script(`plugins/qa/${s}/scripts/qa.mjs`, dir, 'map').out.unmapped, ['AC2.1'], s);
  const bare = '---\nqa-web: 1\n---\n';
  assert.deepEqual(set({ [MAIN]: bare, [PAY]: bare }).problems, ['no requirements: add at least one "## R1 <title>" heading']);
});
