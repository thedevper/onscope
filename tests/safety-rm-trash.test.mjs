// The rm → Trash rewrite run in a real shell against temp folders. The mod's pure rewrite is
// imported from a .mts copy (Node strips the type annotations); the hook wiring, the switch and
// the failure path are tested with `claude plugin test` in tests/mods/rm-trash.test.tsx.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { ROOT, tempDir } from './helpers.mjs';

const copy = join(tempDir('onscope-mod-'), 'rm-trash.mts');
copyFileSync(join(ROOT, 'mods', 'rm-trash.tsx'), copy);
const { trashCommand } = await import(pathToFileURL(copy).href);

function place(files) {
  const dir = tempDir('onscope-rm-');
  const trash = join(dir, 'Trash');
  const work = join(dir, 'work');
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(work, name, '..'), { recursive: true });
    if (text === null) mkdirSync(join(work, name), { recursive: true });
    else writeFileSync(join(work, name), text);
  }
  mkdirSync(work, { recursive: true });
  const rm = (command) => {
    const rewritten = trashCommand(command, trash, 'STAMP');
    const res = spawnSync('sh', ['-c', rewritten ?? command], { cwd: work, encoding: 'utf8' });
    return { rewritten, code: res.status, stderr: res.stderr };
  };
  const trashed = () => (existsSync(trash) ? readdirSync(trash).sort() : []);
  return { work, trash, rm, trashed };
}

test('rm a.txt moves it into the Trash with its content', () => {
  const { work, trash, rm, trashed } = place({ 'a.txt': 'keep me' });
  const res = rm('rm a.txt');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(existsSync(join(work, 'a.txt')), false);
  assert.deepEqual(trashed(), ['a.txt STAMP-1']);
  assert.equal(readFileSync(join(trash, 'a.txt STAMP-1'), 'utf8'), 'keep me');
  assert.match(res.stderr, /moved 1 item/);
});

test('build, temp and cache folders are left to rm', () => {
  for (const cmd of ['rm -rf build', 'rm -rf dist/', 'rm -rf node_modules .next', 'rm tmp/x.log', 'rm -r .cache/a coverage', 'rm /tmp/onscope-x', 'rm -rf target out __pycache__']) {
    assert.equal(trashCommand(cmd, '/T', 'S'), undefined, cmd);
  }
  const { work, rm, trashed } = place({ 'build/out.js': 'x', 'notes.md': 'mine' });
  assert.equal(rm('rm -rf build notes.md').code, 0);
  assert.equal(existsSync(join(work, 'build')), false, 'build is really removed');
  assert.deepEqual(trashed(), ['notes.md STAMP-1']);
});

test('rm keeps its own errors: a missing file fails unless -f, a folder needs -r', () => {
  const { work, rm, trashed } = place({ docs: null, 'docs/x.md': 'x' });
  assert.notEqual(rm('rm missing.txt').code, 0);
  assert.equal(rm('rm -f missing.txt').code, 0);
  const noR = rm('rm docs');
  assert.notEqual(noR.code, 0);
  assert.match(noR.stderr, /is a directory/);
  assert.equal(existsSync(join(work, 'docs/x.md')), true);
  assert.equal(rm('rm -r docs').code, 0);
  assert.deepEqual(trashed(), ['docs STAMP-1']);
});

test('same names, spaces and globs each get their own Trash entry', () => {
  const { rm, trashed } = place({ 'a/x.txt': '1', 'b/x.txt': '2', 'my file.txt': '3', 'one.log': '4', 'two.log': '5' });
  assert.equal(rm('rm a/x.txt b/x.txt').code, 0);
  assert.equal(rm('rm "my file.txt"').code, 0);
  assert.equal(rm('rm *.log').code, 0);
  assert.deepEqual(trashed(), ['my file.txt STAMP-1', 'one.log STAMP-1', 'two.log STAMP-2', 'x.txt STAMP-1', 'x.txt STAMP-2']);
});

test('anything but one plain rm runs as written', () => {
  for (const cmd of ['rm a && echo done', 'rm $(cat list)', 'rm a; ls', 'rm -P secret.txt', 'sudo rm a', 'echo rm a', 'rm `x`', 'rm a | tee log', 'rm']) {
    assert.equal(trashCommand(cmd, '/T', 'S'), undefined, cmd);
  }
});

test('a Trash path with a quote in it is quoted safely', () => {
  const dir = tempDir('onscope-rm-');
  writeFileSync(join(dir, 'f.txt'), 'x');
  const trash = join(dir, "it's trash");
  const res = spawnSync('sh', ['-c', trashCommand('rm f.txt', trash, 'S')], { cwd: dir, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(readdirSync(trash), ['f.txt S-1']);
});
