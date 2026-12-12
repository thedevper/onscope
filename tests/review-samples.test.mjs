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
  assert.match(text, /spawnSync\(command, args, \{ input: c === "tool-input" \? i : JSON\.stringify\(/);
});

// #836 item 9, #852 item 5: the list was spelled in three texts and they drifted (the skill lacked `$SHELL -c`). It is
// spelled once, in guard-inputs.md; the skill and the lens only point to it.
test('the one list of banned forms is in guard-inputs.md, and the skill and the lens only point to it', () => {
  const prose = read(GUARD_INPUTS).replace(SAMPLE_BLOCK, '');
  const ban = /never a shell here-document, here-string, `eval`, `bash -c` or `sh -c`, nor `\$SHELL -c` \(#813[^)]*\)\. This is the one list of banned forms; the review skill and the lens point here\./;
  assert.match(prose, ban);
  assert.match(skillRule(), /never pass through a shell parser \(the banned forms are listed once, in `references\/guard-inputs\.md`: read that list before the first probe\)/);
  assert.match(lensRule(), /never pass through a shell parser: none of the banned forms listed once in the guard-inputs file \(read that list before your first probe; with no such file given, run no guard sample\)/);
  // A list is two forms in a row (`eval`, `bash -c` or ...); one named alone (the lens's #813 incident, its hook's `sh -c`
  // prefilter) is no list.
  const FORM = String.raw`(?:here-document|here-string|\`eval\`|\`bash -c\`|\`sh -c\`|\`\$SHELL -c\`|\`<<\`)`;
  const LIST = new RegExp(`${FORM}(?: \\([^)]*\\))?(?:,| or| nor) ${FORM}`);
  for (const [name, l] of [['SKILL.md', skillRule()], ['lens', lensRule()]]) {
    assert.doesNotMatch(l, LIST, `${name} spells a list of banned forms: point to the one list instead`);
  }
});

test('the single-quote limit of the node program is named, and home and root samples are data only', () => {
  const text = read(GUARD_INPUTS);
  assert.match(text, /The limit of the single-quoted program: it cannot hold a raw `'`, which would end the shell quote, so each `'` is written `\\x27`/);
  assert.match(text, /name home \(`~`, `\$HOME`\), the root \(`\/`\) or the working folder \(`\.`, `\$PWD`\) on purpose: .* they stay as data handed to the guard's function or its hook's stdin, and are never run/);
});

// #836 item 8: the old pattern missed -Rf, -fr, rmdir and split flags. This is the one prose check (review-lens.test.mjs
// kept a weaker copy); the spellings below keep it from being loosened.
const RUNNABLE_DELETE = /\brm\s+(?:-\S+\s+)*-[a-zA-Z]*[rR]|(?:^|[\s`(])-[a-zA-Z]*[rR][a-zA-Z]*f\b|(?:^|[\s`(])-[a-zA-Z]*f[a-zA-Z]*[rR]\b|--recursive\b|\brmdir\b|rmtree|rm_rf|rmSync|\bfs\.rm\(|\brimraf\b|-exec\s+rm\b|\bgit\s+clean\b|\bos\.remove\b|-delete\b|\bunlink\b/;
test('no runnable delete in any spelling outside the sample block', () => {
  for (const s of ['rm -rf x', 'rm -Rf x', 'rm -fr x', 'rm -rfv x', 'rm -r -f x', 'rm -f -r x', 'rm -R x', 'rm --recursive x', 'rmdir x', 'find . -delete', 'shutil.rmtree(x)', 'fs.rmSync(x)', 'fs.rm(x)', 'rimraf x', 'find . -exec rm {} +', 'git clean -fdx', 'os.remove(x)']) assert.match(s, RUNNABLE_DELETE, s);
  for (const s of ['grep -r rm x', 'cp -r a b', 'git -C x push', 'a pre-filter in the hook', 'read-buffer']) assert.doesNotMatch(s, RUNNABLE_DELETE, s);
  assert.doesNotMatch(read(GUARD_INPUTS).replace(SAMPLE_BLOCK, ''), RUNNABLE_DELETE);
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
  writeFileSync(guard, 'export const check = (i) => (typeof i === "string" ? i.length : `tool ${i.tool_name}`);\n');
  // Run as the shell would hand it over: the program is the quoted text, <fn> the guard's export.
  const r = spawnSync(process.execPath, [line[1], '-e', line[2].replace('<fn>', 'check'), join(ROOT, GUARD_INPUTS), 'guard.mjs'], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const pairs = JSON.parse(SAMPLE_BLOCK.exec(text)[1]);
  const out = r.stdout.trim().split('\n');
  assert.equal(out.length, pairs.length);
  // #1103: a tool-input sample reaches the guard as the parsed tool call, every other sample as its string.
  pairs.forEach(([c, i, e], n) => assert.equal(out[n], `${c} ${e} ${JSON.stringify(i)} ${c === 'tool-input' ? `tool ${JSON.parse(i).tool_name}` : i.length}`));
  assert.ok(pairs.some(([c]) => c === 'tool-input'), 'the run covers a tool-input sample');
  assert.match(text, /input: c === "tool-input" \? i : JSON\.stringify\(\{ tool_name: "Bash"/, 'the hook feed sends a tool-input sample as the stdin unchanged');
});
