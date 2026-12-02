// #836: follow-ups from the review of the samples-are-data change (#813, #833). The text that keeps review samples
// away from a shell parser is pinned here, the feed recipe in guard-inputs.md is run, and the prose outside the
// sample block holds no runnable delete in any spelling.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

const read = (f) => readFileSync(join(ROOT, f), 'utf8');
const GUARD_INPUTS = 'skills/review/references/guard-inputs.md';
const SAMPLE_BLOCK = /```json\n([\s\S]*?)\n```/;
const lensRule = () => read('agents/review-lens.md').split('\n').find((l) => l.startsWith('**Samples are data (#813).**')) ?? '';
const skillRule = () => read('skills/review/SKILL.md').split('\n').find((l) => l.startsWith('- **Samples are data** (#813)')) ?? '';

test('every probe starts inside the throwaway copy, in all three texts', () => {
  assert.match(read(GUARD_INPUTS), /Run everything inside the throwaway copy \(`cd <copy> &&` first\)/);
  assert.match(read(GUARD_INPUTS), /\ncd <copy> && node --input-type=module -e '/);
  assert.match(skillRule(), /each command starts with `cd <throwaway copy> &&`/);
  assert.match(lensRule(), /start every later probe, mutation and test command with `cd <that path> &&`/);
});

test('step 6 logs findings from a file the Write tool wrote, never through a here-document', () => {
  const step6 = read('skills/review/SKILL.md').split('## 6. Log every finding')[1].split('\n## ')[0];
  assert.match(step6, /Write the array with the Write tool to a file that is never staged/);
  assert.match(step6, /never with a shell here-document/);
  assert.match(step6, /log\.mjs" add --repo <repo folder name> --depth <0\|1\|2> < <that file>/);
  assert.doesNotMatch(step6, /<<\s*['"]?[A-Z]/, 'no here-document in step 6');
});

test('the hook feed keeps the sample in input and never uses a shell', () => {
  const text = read(GUARD_INPUTS);
  assert.match(text, /The sample stays in `input`, never in `args`; never `shell: true`\./);
  assert.match(text, /spawnSync\(command, args, \{ input: JSON\.stringify\(/);
});

test('the one list of banned forms is in guard-inputs.md, and the skill and the lens point to it', () => {
  const prose = read(GUARD_INPUTS).replace(SAMPLE_BLOCK, '');
  const ban = /never a shell here-document, here-string, `eval`, `bash -c` or `sh -c`, nor `\$SHELL -c` \(#813[^)]*\)\. This is the one list of banned forms; the review skill and the lens point here\./;
  assert.match(prose, ban);
  assert.match(skillRule(), /the one list of banned forms is in `references\/guard-inputs\.md`/);
  assert.match(lensRule(), /the one list of banned forms is in the guard-inputs file/);
  // Neither names a form the list lacks.
  for (const [name, l] of [['SKILL.md', skillRule()], ['lens', lensRule()]]) {
    for (const form of ['here-document', 'here-string', '`eval`', '`bash -c`', '`sh -c`', '`$SHELL -c`']) if (l.includes(form)) assert.ok(prose.includes(form), `${name} names ${form}, so the list does`);
  }
});

test('the single-quote limit of the node program is named, and home and root samples are data only', () => {
  const text = read(GUARD_INPUTS);
  assert.match(text, /The limit of the single-quoted program: it cannot hold a raw `'`, which would end the shell quote, so each `'` is written `\\x27`/);
  assert.match(text, /name home \(`~`, `\$HOME`\), the root \(`\/`\) or the working folder \(`\.`, `\$PWD`\) on purpose: .* they stay as data handed to the guard's function or its hook's stdin, and are never run/);
});

test('no runnable delete in any spelling outside the sample block', () => {
  const prose = read(GUARD_INPUTS).replace(SAMPLE_BLOCK, '');
  assert.doesNotMatch(prose, /-[rR]f\b|-f[rR]\b|--recursive\b|\brmdir\b|rmtree|rm_rf|rmSync|-delete\b|\bunlink\b/);
});

test('the spellings named in the shell-command list are samples again', () => {
  const inputs = JSON.parse(SAMPLE_BLOCK.exec(read(GUARD_INPUTS))[1]).map(([, i]) => i);
  for (const s of ['local -n', 'typeset -n', '. /tmp/example', 'declare -f', 'env PATH=', 'hash -p', '\\git', 'getcwd', '__dirname', 'Dir.home']) assert.ok(inputs.some((i) => i.includes(s)), `a sample with ${s}`);
  for (const i of inputs) assert.doesNotMatch(i, /\/Users\/|\/home\/[a-z]/, 'no real home path');
});

test('the feed recipe runs: node reads every sample from this file and hands each to the guard', () => {
  const text = read(GUARD_INPUTS);
  const line = /\ncd <copy> && node (--input-type=module) -e '([^']*)' <this file> <guard module>\n/.exec(text);
  assert.ok(line, 'the recipe line');
  const dir = tempDir();
  const guard = join(dir, 'guard.mjs');
  writeFileSync(guard, 'export const check = (i) => (typeof i === "string" ? i.length : "not a string");\n');
  // Run as the shell would hand it over: the program is the quoted text, <fn> the guard's export.
  const r = spawnSync(process.execPath, [line[1], '-e', line[2].replace('<fn>', 'check'), join(ROOT, GUARD_INPUTS), 'guard.mjs'], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const pairs = JSON.parse(SAMPLE_BLOCK.exec(text)[1]);
  const out = r.stdout.trim().split('\n');
  assert.equal(out.length, pairs.length);
  pairs.forEach(([c, i], n) => assert.equal(out[n], `${c} ${JSON.stringify(i)} ${i.length}`));
});
