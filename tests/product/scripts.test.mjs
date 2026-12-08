// product's scripts/pm.mjs against throwaway git repos: check (the requirements files a branch changed read clean with
// qa-web's parser, every new or reworded criterion is checkable, no id that was there is gone) and requirements (one
// file, with the next free ids).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { allIds, checkText, nextIds } from '../../plugins/product/scripts/pm.mjs';
import { parseRequirements } from '../../plugins/product/scripts/lib/formats.mjs';
import { ROOT, run, tempDir } from '../helpers.mjs';

const PLUGIN = join(ROOT, 'plugins', 'product');
const QA_WEB = join(ROOT, 'plugins', 'qa', 'web');
const head = '---\nqa-web: 1\napp: A booking app\n---\n\n# Requirements\n\n';
const GOOD = `${head}## R1 Book an appointment\n> "Patients book a slot without calling us." (the owner, 2026-11-16)\n\n- AC1.1 A signed-out visitor sees the open slots of the next 7 days on /book.\n- AC1.2 Choosing a slot and entering a name and phone number shows a booking number.\n`;

const write = (dir, files) => {
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), body);
  }
};
const gitIn = (cwd) => (...a) => {
  const r = spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};
// A repo whose main holds `base` and whose feature branch holds `branch` (committed), then `work` (uncommitted).
function repo(base = {}, branch = {}, work = {}) {
  const dir = tempDir('onscope-product-');
  const git = gitIn(dir);
  git('init', '-q', '-b', 'main');
  write(dir, { 'README.md': 'demo\n', ...base });
  git('add', '.');
  git('commit', '-qm', 'base');
  git('switch', '-q', '-c', 'feat/stories');
  if (Object.keys(branch).length) {
    write(dir, branch);
    git('add', '.');
    git('commit', '-qm', 'stories');
  }
  write(dir, work);
  return dir;
}
const pm = (cwd, ...args) => {
  const r = run('plugins/product/scripts/pm.mjs', { args, cwd, env: { HOME: tempDir('onscope-product-home-') } });
  return { code: r.code, json: r.stdout.startsWith('{') ? JSON.parse(r.stdout) : null, stdout: r.stdout, stderr: r.stderr };
};

test("formats.mjs is qa's parser, byte for byte: product writes what qa reads", () => {
  assert.equal(readFileSync(join(PLUGIN, 'scripts', 'lib', 'formats.mjs'), 'utf8'), readFileSync(join(QA_WEB, 'scripts', 'lib', 'formats.mjs'), 'utf8'), 'copy plugins/qa/web/scripts/lib/formats.mjs over it');
});

test('check: a requirements file deleted or moved away on the branch fails, since every id it held is gone', () => {
  const dir = repo({ 'qa/requirements.md': GOOD });
  gitIn(dir)('rm', '-q', 'qa/requirements.md');
  const r = pm(dir, 'check');
  assert.equal(r.code, 1, JSON.stringify(r.json));
  assert.match(r.json.files[0].problems[0], /qa\/requirements\.md was there before and is gone/);
  // Taken out of the index but still on disk: checked as present, not gone.
  const kept = repo({ 'qa/requirements.md': GOOD });
  gitIn(kept)('rm', '-q', '--cached', 'qa/requirements.md');
  const k = pm(kept, 'check');
  assert.equal(k.code, 0, JSON.stringify(k.json));
  assert.deepEqual(k.json.files.map((f) => f.file), ['qa/requirements.md']);
});

test('check: a requirements file moved with git mv is checked against its old path, so its ids travel with it', () => {
  const moved = repo({ 'qa/requirements.md': GOOD });
  mkdirSync(join(moved, 'apps/web'), { recursive: true });
  gitIn(moved)('mv', 'qa', 'apps/web/qa');
  const ok = pm(moved, 'check');
  assert.equal(ok.code, 0, JSON.stringify(ok.json));
  assert.deepEqual(ok.json.files.map((f) => f.file), ['apps/web/qa/requirements.md']);
  writeFileSync(join(moved, 'apps/web/qa/requirements.md'), GOOD.replace(/- AC1\.2 .*\n/, ''));
  const lost = pm(moved, 'check');
  assert.equal(lost.code, 1, JSON.stringify(lost.json));
  assert.match(lost.json.files[0].problems.join('\n'), /^AC1\.2 was there before and is gone/m);
});

test('check: a clean new requirements file on the branch passes and names what it read', () => {
  const r = pm(repo({}, { 'qa/requirements.md': GOOD }), 'check');
  assert.equal(r.code, 0, JSON.stringify(r.json));
  assert.equal(r.json.against, 'main');
  assert.deepEqual(r.json.files.map((f) => [f.file, f.requirements, f.criteria, f.problems]), [['qa/requirements.md', 1, 2, []]]);
});

test('check: no requirements file changed passes with a note, never a silent pass', () => {
  const r = pm(repo({ 'qa/requirements.md': GOOD }, { 'docs/prd.md': '# PRD\n' }), 'check');
  assert.equal(r.code, 0);
  assert.deepEqual(r.json.files, []);
  assert.match(r.json.note, /no requirements file changed/);
});

test("check: qa-web's parser problems fail it: a duplicate id, a criterion under the wrong requirement, a requirement with none", () => {
  const bad = `${head}## R1 Book\n- AC1.1 Shows the open slots on /book.\n- AC1.1 Shows the price on /book.\n- AC2.1 Shows a map on /book.\n\n## R2 Sign in\n`;
  const r = pm(repo({}, {}, { 'qa/requirements.md': bad }), 'check');
  assert.equal(r.code, 1);
  const p = r.json.files[0].problems;
  assert.ok(p.includes('AC1.1 is used twice'), p.join('\n'));
  assert.ok(p.some((x) => /AC2\.1 sits under R1/.test(x)), p.join('\n'));
  assert.ok(p.some((x) => /^R2 has no acceptance criteria/.test(x)), p.join('\n'));
});

test('check: a new criterion with a word no test can check fails; the same words already on main are only noted', () => {
  const oldVague = `${GOOD}- AC1.3 The form is easy to use.\n`;
  const r = pm(repo({ 'qa/requirements.md': oldVague }, { 'qa/requirements.md': `${oldVague}- AC1.4 The booking list loads fast.\n` }), 'check');
  assert.equal(r.code, 1);
  const f = r.json.files[0];
  assert.deepEqual(f.problems.map((x) => x.split(' ')[0]), ['AC1.4']);
  assert.match(f.problems[0], /\(fast\)/);
  assert.match(f.notes[0], /^AC1\.3 .*\(easy\).*already there before this change/);
  // Reworded but still vague is this change's, so it blocks.
  const reworded = pm(repo({ 'qa/requirements.md': oldVague }, { 'qa/requirements.md': oldVague.replace('easy to use', 'easy to fill in') }), 'check');
  assert.equal(reworded.code, 1);
  assert.match(reworded.json.files[0].problems[0], /^AC1\.3 /);
});

test('check: a vague word inside "quotes" or `backticks` is a literal and passes; the same word bare still blocks', () => {
  const add = (line) => pm(repo({ 'qa/requirements.md': GOOD }, { 'qa/requirements.md': `${GOOD}${line}\n` }), 'check');
  for (const line of ['- AC1.3 With the network throttled to "slow 3G", a spinner shows within 1 s.', '- AC1.3 Pressing `Quick add` puts the first open slot in the cart.', '- AC1.3 The button labelled \u201cEasy book\u201d opens the form.']) {
    const r = add(line);
    assert.equal(r.code, 0, `${line}\n${JSON.stringify(r.json)}`);
  }
  const bare = add('- AC1.3 With the network throttled to slow 3G, a spinner shows within 1 s.');
  assert.equal(bare.code, 1);
  assert.match(bare.json.files[0].problems[0], /^AC1\.3 .*\(slow\)/);
  // A quoted literal does not hide a bare vague word next to it.
  const both = add('- AC1.3 Pressing "Quick add" is quick.');
  assert.equal(both.code, 1);
  assert.match(both.json.files[0].problems[0], /\(quick\)/);
});

test('check: an id deleted or renumbered since main fails; struck keeps it and passes', () => {
  const three = `${GOOD}- AC1.3 A booking with no phone number is refused with a message next to the phone field.\n`;
  const deleted = pm(repo({ 'qa/requirements.md': three }, { 'qa/requirements.md': GOOD }), 'check');
  assert.equal(deleted.code, 1);
  assert.match(deleted.json.files[0].problems.join('\n'), /^AC1\.3 was there before and is gone/m);
  const struck = pm(repo({ 'qa/requirements.md': three }, { 'qa/requirements.md': three.replace('- AC1.3 A booking', '- ~~AC1.3 A booking').replace('phone field.\n', 'phone field.~~\n') }), 'check');
  assert.equal(struck.code, 0, JSON.stringify(struck.json));
});

test('check: a requirements file in a sub-project counts; one elsewhere named so does not', () => {
  const r = pm(repo({}, { 'apps/web/qa/requirements.md': GOOD, 'notes/requirements.md': 'free text\n' }), 'check');
  assert.equal(r.code, 0, JSON.stringify(r.json));
  assert.deepEqual(r.json.files.map((f) => f.file), ['apps/web/qa/requirements.md']);
});

test('check: an unknown --base fails instead of passing on nothing; --all reads every file whole', () => {
  const dir = repo({ 'qa/requirements.md': `${GOOD}- AC1.3 It works well.\n` });
  const r = pm(dir, 'check', '--base', 'no-such-branch');
  assert.equal(r.code, 1);
  assert.match(r.json.error, /base no-such-branch not found/);
  const all = pm(dir, 'check', '--all');
  assert.equal(all.code, 1);
  assert.match(all.json.files[0].problems[0], /^AC1\.3 .*works well/);
});

test('requirements: prints the next free ids, struck criteria counted so none is reused', () => {
  const text = `${GOOD}- ~~AC1.3 Dropped.~~\n\n## R2 Sign in\n- AC2.1 A patient signs in with a phone number and a one-time code.\n\n## Roles\n| Action | admin | patient |\n|---|---|---|\n| P1 refund a payment | yes | no |\n`;
  assert.deepEqual(nextIds(text), { requirement: 'R3', criteria: { R1: 'AC1.4', R2: 'AC2.2' }, action: 'P2' });
  assert.deepEqual(allIds('```\n## R9 example\n- AC9.1 not real\n```\n' + text).slice(0, 2), ['R1', 'AC1.1']);
  assert.ok(!allIds(`${GOOD}\n## Notes\n| P7 a plan, not a role row |\n`).includes('P7'), 'a P row outside ## Roles is no id');
  const dir = repo({ 'qa/requirements.md': text });
  const r = pm(dir, 'requirements');
  assert.equal(r.code, 0, JSON.stringify(r.json));
  assert.equal(r.json.next.criteria.R1, 'AC1.4');
  const missing = pm(dir, 'requirements', 'qa/none.md');
  assert.equal(missing.code, 1);
  assert.equal(pm(dir, 'nonsense').code, 64);
  // A ref never starts with "-": git would read it as an option, so it is refused before git runs.
  for (const base of ['--base=-x', '--base=--output=/tmp/x']) {
    const r = pm(dir, 'check', base);
    assert.equal(r.code, 64, base);
    assert.match(r.stderr, /cannot start with "-"/);
  }
  assert.match(pm(dir, '--help').stdout, /^usage: pm\.mjs check/);
});

test("formats.md's example requirements file passes the check it describes", () => {
  const example = /```markdown\n([\s\S]*?)```/.exec(readFileSync(join(PLUGIN, 'formats.md'), 'utf8'))?.[1];
  assert.ok(example, 'the example block');
  assert.deepEqual(checkText(example).problems, []);
  assert.deepEqual(nextIds(example), { requirement: 'R2', criteria: { R1: 'AC1.5' }, action: 'P3' });
  // allIds scans lines with its own patterns (the parser drops struck ids): it must still see every id the parser reads.
  const { data } = parseRequirements(example);
  const ids = allIds(example);
  for (const id of [...data.requirements.map((r) => r.id), ...data.criteria.map((c) => c.id)]) assert.ok(ids.includes(id), id);
});

test('checkText: a file qa-web reads clean with no vague word passes with no notes', () => {
  assert.deepEqual(checkText(GOOD).problems, []);
  assert.deepEqual(checkText(GOOD, GOOD).notes, []);
});
