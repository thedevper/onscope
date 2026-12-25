// No bug report is left out silently (#1347): on every surface, a BUG-*.md that the reader does not take is named,
// with why and what to rename it to, by `bugs` (not ok, non-zero) and by each other command that reads the list.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from '../helpers.mjs';

const SURFACES = { web: null, backend: 'qa/api/bugs', app: 'qa/app/bugs', cli: 'qa/cli/bugs' };
// A report with no problem of its own, so only a skipped one can make `bugs` not ok.
const report = (n) => `---
qa-web-bug: 1
id: BUG-${n}
title: focus is lost
severity: low
criteria: [AC1.1]
status: wontfix
found: 2026-01-02
---
## Steps
1. open
## Expected
focus stays
## Actual
focus is lost
`;

function repo(files) {
  const dir = tempDir('qa-skipped-');
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}
const qa = (surface, dir, ...args) => {
  const r = spawnSync(process.execPath, [join(ROOT, 'plugins', 'qa', surface, 'scripts', 'qa.mjs'), ...args, '--root', dir], { encoding: 'utf8' });
  return { status: r.status, json: JSON.parse(r.stdout) };
};
const names = (r) => (r.json.skipped ?? []).map((s) => s.file.replaceAll('\\', '/')).sort();
const nextOf = (r) => Number(String(r.json.next).replace('BUG-', ''));

for (const [surface, testDir] of Object.entries(SURFACES)) {
  test(`${surface} bugs: a subfolder, a prefixed name, another letter case and a second folder's same number are named`, () => {
    const dir = repo({
      'qa/bugs/BUG-1-good.md': report(1),
      'qa/bugs/BUG-orders-1-focus-lost.md': report(1),
      'qa/bugs/bug-3-lower.md': report(3),
      'qa/bugs/BUG-4-upper.MD': report(4),
      'qa/bugs/orders/deep/BUG-1-same-number.md': report(1),
      'qa/bugs/orders/BUG-7-sub.md': report(7),
      // Not reports.
      'qa/bugs/BUG-1-test.qa.ts': '', 'qa/bugs/BUG-1-test.hurl': '', 'qa/bugs/BUG-1-test.yaml': '', 'qa/bugs/BUG-1-test.sh': '', 'qa/bugs/orders/notes.md': '',
      ...(testDir && { [`${testDir}/BUG-9-misplaced.md`]: report(9), [`${testDir}/BUG-1-good.hurl`]: '' }),
    });
    const r = qa(surface, dir, 'bugs');
    assert.equal(r.status, 1, JSON.stringify(r.json));
    assert.equal(r.json.ok, false);
    assert.deepEqual(r.json.bugs[0].problems, []);
    assert.equal(r.json.bugs.length, 1);
    assert.deepEqual(names(r), [
      'qa/bugs/BUG-4-upper.MD', 'qa/bugs/BUG-orders-1-focus-lost.md', 'qa/bugs/bug-3-lower.md',
      'qa/bugs/orders/BUG-7-sub.md', 'qa/bugs/orders/deep/BUG-1-same-number.md',
      ...(testDir ? [`${testDir}/BUG-9-misplaced.md`] : []),
    ].sort());
    // A skipped report still holds its number, each one is told a number of its own, and `next` is after those.
    const first = testDir ? 10 : 8;
    assert.equal(nextOf(r), first + r.json.skipped.length);
    const told = r.json.skipped.map((s) => Number(/qa\/bugs\/BUG-(\d+)-<slug>\.md/.exec(s.why)[1])).sort((a, b) => a - b);
    assert.deepEqual(told, r.json.skipped.map((_, i) => first + i));
    assert.match(r.json.skipped.find((s) => s.file.includes('BUG-7-sub')).why, /not directly in qa\/bugs\//);
    assert.match(r.json.skipped.find((s) => s.file.includes('focus-lost')).why, /name is not BUG-<number>/);
  });

  test(`${surface} bugs: an empty or missing folder is ok, and a symlink is followed once`, () => {
    for (const files of [{ 'README.md': '' }, { 'qa/bugs/.gitkeep': '' }]) {
      const r = qa(surface, repo(files), 'bugs');
      assert.equal(r.status, 0, JSON.stringify(r.json));
      assert.equal(r.json.skipped, undefined);
      assert.equal(nextOf(r), 1);
    }
    const dir = repo({ 'qa/bugs/BUG-1-good.md': report(1), 'elsewhere/BUG-2-linked.md': report(2) });
    symlinkSync(join(dir, 'elsewhere'), join(dir, 'qa', 'bugs', 'linked'), 'junction');
    symlinkSync(join(dir, 'qa', 'bugs'), join(dir, 'elsewhere', 'back'), 'junction');
    const r = qa(surface, dir, 'bugs');
    assert.equal(r.status, 1, JSON.stringify(r.json));
    assert.deepEqual(names(r), ['qa/bugs/linked/BUG-2-linked.md']);
  });
}

for (const surface of Object.keys(SURFACES)) {
  test(`${surface} bugs: a good report is ok and exits 0; one skipped report beside it exits 1`, () => {
    const dir = repo({ 'qa/bugs/BUG-1-a.md': report(1) });
    const good = qa(surface, dir, 'bugs');
    assert.equal(good.status, 0, JSON.stringify(good.json));
    assert.equal(good.json.ok, true);
    writeFileSync(join(dir, 'qa', 'bugs', 'BUG-orders-2.md'), report(2));
    const r = qa(surface, dir, 'bugs');
    assert.equal(r.status, 1, JSON.stringify(r.json));
    assert.equal(r.json.ok, false);
    // The number offered to the skipped one is not offered again as the next free one.
    assert.match(r.json.skipped[0].why, /BUG-2-<slug>\.md/);
    assert.equal(nextOf(r), 3);
  });

  // chmod and relative links need a POSIX file system, and root reads a folder of mode 000.
  test(`${surface} bugs: a link loop and an unreadable folder are named, and the JSON still comes`, { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'needs POSIX permissions' }, () => {
    const dir = repo({ 'qa/bugs/BUG-1-a.md': report(1), 'qa/bugs/locked/BUG-5-inside.md': report(5) });
    symlinkSync('loop', join(dir, 'qa', 'bugs', 'loop'));
    chmodSync(join(dir, 'qa', 'bugs', 'locked'), 0o000);
    const r = qa(surface, dir, 'bugs');
    // Readable again before anything can fail: the temp folder's cleanup runs ahead of a t.after.
    chmodSync(join(dir, 'qa', 'bugs', 'locked'), 0o755);
    assert.equal(r.status, 1, JSON.stringify(r.json));
    assert.equal(r.json.bugs.length, 1);
    assert.deepEqual(r.json.skipped, [{ file: 'qa/bugs/locked', why: 'could not be read: EACCES' }, { file: 'qa/bugs/loop', why: 'could not be read: ELOOP' }]);
    assert.equal(nextOf(r), 2);
  });
}
