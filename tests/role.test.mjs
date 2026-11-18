// qa-web's role file against this onscope (skills/master/scripts/lib/role.mjs), and qa-web without onscope.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { POINTS, readRole, ROLE_FILE } from '../skills/master/scripts/lib/role.mjs';

const QA_WEB = join(ROOT, 'plugins', 'qa-web');
const file = JSON.parse(readFileSync(join(QA_WEB, ROLE_FILE), 'utf8'));

test('qa-web declares all three points at versions this onscope reads, and they read with no note', () => {
  for (const k of ['brief', 'doneCheck', 'review']) assert.ok(file[k]?.v <= POINTS[k], `${k} v${file[k]?.v}`);
  const r = readRole({ id: 'qa-web@onscope', dir: QA_WEB, version: '0.1.0', file });
  assert.deepEqual(r.notes, []);
  assert.deepEqual(r.brief.skills, ['qa-web:qa-web']);
  assert.equal(r.doneCheck.blocks, false, 'a failing QA comments on the PR and does not block the merge (owner 2026-11-16)');
});

test("qa-web's done-check names commands and options its own qa.mjs has", () => {
  const qa = readFileSync(join(QA_WEB, 'scripts', 'qa.mjs'), 'utf8');
  const commands = /const commands = \{([\s\S]*?)\n\};/.exec(qa)[1];
  for (const text of [file.doneCheck.run, file.doneCheck.onFail]) {
    for (const [, cmd] of text.matchAll(/qa\.mjs (\w+)/g)) assert.match(commands, new RegExp(`^\\s+${cmd}[,:]`, 'm'), cmd);
    for (const [, flag] of text.matchAll(/qa\.mjs \w+ --(\w[\w-]*)/g)) assert.match(qa, new RegExp(`'?${flag}'?: \\{ type:`), flag);
  }
  // It reads the run's summary key it names, which qa.mjs run prints (report.mjs count).
  assert.match(file.doneCheck.pass, /failed 0/);
  assert.match(readFileSync(join(QA_WEB, 'scripts', 'lib', 'report.mjs'), 'utf8'), /STATUS_WORD = \{ passed: [^}]*failed:/);
});

test('qa-web works alone: none of its files reads the role file or imports from outside the plugin', () => {
  const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  const code = walk(QA_WEB).filter((f) => /\.(m?js|ts)$/.test(f));
  assert.ok(code.length > 3);
  for (const f of code) {
    const text = readFileSync(f, 'utf8');
    assert.doesNotMatch(text, /onscope-role/, relative(ROOT, f));
    for (const [, spec] of text.matchAll(/(?:from|import\()\s*['"](\.[^'"]+)['"]/g)) {
      assert.ok(!relative(QA_WEB, resolve(dirname(f), spec)).startsWith('..'), `${relative(ROOT, f)} imports ${spec}`);
    }
  }
});

test('each shipped role with a recommend point reads it with no note, and counts its catalog items', () => {
  for (const name of ['dev-app', 'dev-backend', 'dev-ops', 'dev-web', 'po-pm', 'ux-ui']) {
    const dir = join(ROOT, 'plugins', name);
    const role = JSON.parse(readFileSync(join(dir, ROLE_FILE), 'utf8'));
    const r = readRole({ id: `${name}@onscope`, dir, version: '0.1.0', file: role });
    assert.deepEqual(r.notes, [], name);
    assert.equal(r.recommend.items, JSON.parse(readFileSync(join(dir, role.recommend.catalog), 'utf8')).items.length, name);
  }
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

test("qa-web's done-check: not applicable in a repo with none of its markers, kept in one with any, and kept when the repo folder is gone (#311)", () => {
  const read = (repo) => readRole({ id: 'qa-web@onscope', dir: QA_WEB, version: '', file }, repo).doneCheck;
  const lib = tempDir();
  writeFileSync(join(lib, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
  assert.match(read(lib).notApplicable, /^`qa\/requirements\.md`, a `dev` script/);
  writeFileSync(join(lib, 'package.json'), JSON.stringify({ scripts: { start: 'node server.js' } }));
  assert.equal(read(lib).notApplicable, undefined);
  // A worker's entry whose clone was moved: nothing can be read, so the check stays rather than being dropped.
  assert.equal(read(join(lib, 'moved-away')).notApplicable, undefined);
  // Without a repo (the plugin's own tests), the check is kept.
  assert.equal(read().notApplicable, undefined);
});
