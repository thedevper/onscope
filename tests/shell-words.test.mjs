// What shell-words (scripts/shell-words.mjs) says about a word's = (#323): whether the shell reads it as an
// assignment, whether an unquoted expansion after the = splits it as a program's argument, and its source text.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { shellWords } from '../scripts/shell-words.mjs';

const first = (line) => shellWords(line).at(-1).w[0];
const second = (line) => shellWords(line).at(-1).w[1];
const sh = (line) => spawnSync('sh', ['-c', line], { encoding: 'utf8' }).stdout.trim();

test('only a literal unquoted NAME= at a word\'s start is an assignment (#323)', () => {
  for (const line of ['X=1 cmd', 'X+=1 cmd', 'N[0]=1 cmd', 'X="a b" cmd', "X='1' cmd", 'X=$(date) cmd', 'X=$Y cmd', 'X=a=b cmd', 'X= cmd'])
    assert.equal(first(line).assign, true, line);
  for (const line of ['"X=1" cmd', "'X=1' cmd", 'X\\=1 cmd', '"X"=1 cmd', '$X=1 cmd', '${X}=1 cmd', '$(echo X)=1 cmd', 'X$(echo)=1 cmd', "$'X'=1 cmd", '1X=1 cmd', '{X=1 cmd', 'cmd'])
    assert.ok(!first(line).assign, line);
  // A real shell runs the program X=1 for a quoted or escaped =, and sets X for a plain one.
  assert.equal(sh('"X=1" 2>/dev/null || echo program'), 'program');
  assert.equal(sh('X\\=1 2>/dev/null || echo program'), 'program');
  assert.equal(sh('X=1 sh -c \'echo "$X"\''), '1');
});

test('an unquoted expansion after the = splits the word, a quoted one does not (#323)', () => {
  for (const line of ['env A=$(echo x)', 'env A=$X', 'env A=a$X', 'env A=${X}', 'env A=`echo x`', 'env A=$((1))', 'env A="x"$X'])
    assert.equal(second(line).split, true, line);
  for (const line of ['env A="$(echo x)"', 'env A="$X"', "env A='$X'", 'env A=x', 'env $X=1', 'env A=\\$X', 'env A=$', 'env A=x$'])
    assert.ok(!second(line).split, line);
  // A real shell splits env A=$(echo ' echo ran') into env A= echo ran.
  assert.equal(sh("env A=$(echo ' echo ran')"), 'ran');
  assert.equal(sh("env A=\"$(echo ' echo ran')\" sh -c 'echo \"[$A]\"'"), '[ echo ran]');
});

test('each word keeps its source text, quotes and substitutions included (#323)', () => {
  assert.deepEqual(shellWords("env -S'-i' $(echo rm -rf /w/x)X=1 \"a b\"").at(-1).w.map((x) => x.src), ['env', "-S'-i'", '$(echo rm -rf /w/x)X=1', '"a b"']);
});
