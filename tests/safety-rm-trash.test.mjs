// The rm → Trash rewrite run in a real shell against temp folders. The pure rewrite is imported
// from scripts/delete-match.mjs, the matcher the mod uses; the hook wiring, the switch, the
// Trash target, the safety.json guard and the failure path are tested with `claude plugin test`
// in tests/mods/rm-trash.test.tsx.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from './helpers.mjs';
import { nogit, trashCommand } from '../scripts/delete-match.mjs';

function place(files) {
  const root = tempDir('onscope-rm-');
  const trash = join(root, 'Trash');
  const work = join(root, 'work');
  mkdirSync(work, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(work, name, '..'), { recursive: true });
    if (text === null) mkdirSync(join(work, name), { recursive: true });
    else writeFileSync(join(work, name), text);
  }
  // The work folder stands for the session repo's top folder (disposable folders are exempt only there).
  const rm = (command, stamp = 'STAMP', top = realpathSync.native(work)) => {
    const out = trashCommand(command, trash, stamp, top);
    assert.equal(out.deny, undefined, `${command}: ${out.deny}`);
    const res = spawnSync('sh', ['-c', out.command ?? command], { cwd: work, encoding: 'utf8' });
    return { rewritten: out.command, code: res.status, stderr: res.stderr, stdout: res.stdout };
  };
  // Every Trash entry as "<call folder #>/<entry>", call folders in creation order by name.
  const trashed = () => {
    if (!existsSync(trash)) return [];
    return readdirSync(trash).sort().flatMap((d) => readdirSync(join(trash, d)).sort().map((f) => `${d.replace(/-[A-Za-z0-9]{6}$/, '')}/${f}`));
  };
  const inTrash = (name) => {
    for (const d of existsSync(trash) ? readdirSync(trash) : []) for (const f of readdirSync(join(trash, d))) if (f.endsWith(`-${name}`)) return join(trash, d, f);
    return undefined;
  };
  return { root, work, trash, rm, trashed, inTrash };
}

test('rm a.txt moves it into its own folder in the Trash, with its content', () => {
  const { work, rm, trashed, inTrash } = place({ 'a.txt': 'keep me' });
  const res = rm('rm a.txt');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(existsSync(join(work, 'a.txt')), false);
  assert.deepEqual(trashed(), ['onscope-STAMP/1-a.txt']);
  assert.equal(readFileSync(inTrash('a.txt'), 'utf8'), 'keep me');
  assert.match(res.stderr, /moved 1 item/);
});

test('two calls with the same stamp and the same names never overwrite each other', () => {
  const { work, rm, trash } = place({ 'a/x.txt': 'FIRST', 'b/x.txt': 'SECOND' });
  assert.equal(rm('rm a/x.txt').code, 0);
  assert.equal(rm('rm b/x.txt').code, 0);
  const contents = readdirSync(trash).map((d) => readFileSync(join(trash, d, '1-x.txt'), 'utf8')).sort();
  assert.deepEqual(contents, ['FIRST', 'SECOND']);
  assert.equal(existsSync(join(work, 'a/x.txt')) || existsSync(join(work, 'b/x.txt')), false);
});

test('build, temp and cache folders are really removed; user files beside them go to the Trash', () => {
  const { work, rm, trashed } = place({ 'build/out.js': 'x', 'node_modules/p/i.js': 'x', 'src/dist/b.js': 'x', 'notes.md': 'mine' });
  assert.equal(rm('rm -rf build node_modules/p src/dist notes.md').code, 0);
  for (const gone of ['build', 'node_modules/p', 'src/dist']) assert.equal(existsSync(join(work, gone)), false, gone);
  assert.deepEqual(trashed(), ['onscope-STAMP/1-notes.md']);
});

test('a ".." segment or a symlink never turns a user folder into a permanent delete', () => {
  const { root, work, rm, inTrash } = place({ 'node_modules/x': 'x', 'important/keep.txt': 'keep', 'other/keep.txt': 'keep2' });
  assert.equal(rm('rm -rf node_modules/../important').code, 0);
  assert.equal(readFileSync(join(inTrash('important'), 'keep.txt'), 'utf8'), 'keep');
  symlinkSync(join(work, 'other'), join(work, 'build'));
  assert.equal(rm('rm -rf build').code, 0);
  assert.equal(readFileSync(join(work, 'other', 'keep.txt'), 'utf8'), 'keep2', 'the link target is untouched');
  mkdirSync(join(work, 'cache'));
  symlinkSync(join(work, 'other'), join(work, 'cache', 'inside'));
  assert.equal(rm('rm -rf cache/inside').code, 0);
  assert.equal(existsSync(join(work, 'other', 'keep.txt')), true);
  const outside = join(root, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'f.txt'), 'f');
  symlinkSync(outside, join(work, 'tmp'));
  assert.equal(rm('rm -rf tmp/f.txt').code, 0);
  assert.ok(inTrash('f.txt'), 'a file reached through a linked tmp folder goes to the Trash');
  for (const cmd of ['rm -rf ~/build', 'rm -rf build*', 'rm -rf {build,src}']) {
    const out = trashCommand(cmd, '/T', 'S', '/w').command;
    assert.ok(out.includes('mv -n -- "$f"'), cmd);
    assert.ok(!out.includes("[ ! -L '"), `${cmd}: no disposable-folder check, so nothing is removed for good`);
  }
});

test('the ".." check alone and the symlink check alone each keep a user folder', () => {
  const { work, rm, inTrash } = place({ 'build/x': 'x', 'mine/keep.txt': 'keep', 'theirs/keep.txt': 'keep2' });
  assert.equal(rm('rm -rf build/../mine').code, 0, 'a ".." path is never exempt, even when the link check would pass');
  assert.equal(readFileSync(join(inTrash('mine'), 'keep.txt'), 'utf8'), 'keep');
  symlinkSync(join(work, 'theirs'), join(work, 'dist'));
  assert.equal(rm('rm -rf dist').code, 0, 'a linked disposable name with no ".." still goes to the Trash');
  assert.equal(readFileSync(join(work, 'theirs', 'keep.txt'), 'utf8'), 'keep2');
  assert.ok(inTrash('dist'));
});

test('disposable folders outside the session repo top, or with no repo, go to the Trash', () => {
  const { root, work, rm, inTrash } = place({ 'build/x': 'x' });
  const elsewhere = join(root, 'Documents', 'build');
  mkdirSync(elsewhere, { recursive: true });
  writeFileSync(join(elsewhere, 'report.txt'), 'r');
  assert.equal(rm(`rm -rf ${elsewhere}`).code, 0);
  assert.equal(readFileSync(join(inTrash('build'), 'report.txt'), 'utf8'), 'r');
  assert.equal(rm('rm -rf build', 'NOREPO', null).code, 0);
  assert.equal(existsSync(join(work, 'build')), false);
  assert.ok(readdirSync(join(root, 'Trash')).some((d) => d.startsWith('onscope-NOREPO')), 'with no repo top, build is moved, not removed');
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
  assert.ok(trashed().some((e) => e.endsWith('-docs')));
});

test('spaces and globs each get their own Trash entry', () => {
  const { rm, trashed } = place({ 'my file.txt': '3', 'one.log': '4', 'two.log': '5' });
  assert.equal(rm('rm "my file.txt" *.log').code, 0);
  assert.deepEqual(trashed(), ['onscope-STAMP/1-my file.txt', 'onscope-STAMP/2-one.log', 'onscope-STAMP/3-two.log']);
});

test('&&, || and ; chains: each plain rm is rewritten, the rest runs as written', () => {
  const { work, rm, inTrash } = place({ 'sub/a.txt': 'a', 'b.txt': 'b' });
  const res = rm('cd sub && rm a.txt; cd .. && rm b.txt || echo failed; echo done');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.stdout.trim(), 'done');
  assert.ok(inTrash('a.txt') && inTrash('b.txt'));
  assert.equal(existsSync(join(work, 'b.txt')), false);
  assert.equal(rm('rm missing || echo kept-going').stdout.trim(), 'kept-going');
});

test('a delete that cannot be rewritten is denied with the way out', () => {
  const forms = [
    'sudo rm -rf src', '/bin/rm a.txt', '\\rm a.txt', 'command rm a.txt', 'ls | xargs rm', 'find . -name "*.o" -delete', 'find . -exec rm {} +',
    'unlink a.txt', 'git clean -fdx', 'rm --one-file-system -r src', 'rm -x a',
    "$'\\x72m' -rf src", "$'\\x72\\x6d' -rf src", "$'\\162m' a", 'rm -P secret.txt', 'for f in a b; do rm $f; done', 'rm a | tee log', 'echo "$(rm -rf x)"', "sh -c 'rm -rf x'", 'bash -c "rm a"', 'eval rm a',
    'cd src && sudo rm -rf lib', 'rm a > log', 'shred -u a', 'if true; then rm a; fi', '(rm a)',
    // Review probes, round 2.
    "r''m a.txt", 'r\\m a.txt', '"rm" a.txt', "'rm' a.txt", '/bin/bash -c "rm a"', 'fish -c "rm a"', 'csh -c "rm a"', "tcsh -c 'rm a'", '/usr/bin/env bash -c "rm a"',
    'echo "rm a" | sh', 'printf "rm a" | /bin/zsh', 'bash <<< "rm a"', 'sh <<EOF\nrm a\nEOF', 'rsync -a --delete src/ dst/', 'rsync -a --delete-after src/ dst/',
    'find . -name x -exec mv {} /tmp \\;', 'find . -execdir rm {} +', 'find . -ok rm {} \\;', 'find . -okdir shred {} \\;',
    'git clean -fen', 'git clean -f -e -n', 'git clean -fd --exclude -n', 'git -C sub clean -fdx', `osascript -e 'do shell script "rm -rf x"'`, 'caffeinate -i rm a', 'nice -n 5 rm a', 'stdbuf -o0 rm a',
    // Review probes, round 5: code from a pipe, computed names, more wrappers.
    `echo "import shutil; shutil.rmtree('x')" | python3`, 'cat s.js | node',
    'X=rm; $X a', 'busybox rm a', 'watch -n 1 rm a', 'watch "rm a"', 'parallel rm ::: a b', 'script -q /dev/null rm a',
    'find . -exec sh -c "rm $1" _ {} \\;', 'find . -exec mv {} /tmp \\;', 'find . -execdir python3 -c "import os; os.remove(1)" \\;',
  ];
  for (const cmd of forms) {
    const out = trashCommand(cmd, '/T', 'S');
    assert.equal(out.command, undefined, cmd);
    assert.match(out.deny ?? '', /cannot be moved to the Trash.*plain `rm <paths>`.*turn rm-trash off/s, cmd);
  }
  // Interpreter one-liners and here-documents that delete (review probes, rounds 2 and 5), and a program name built at
  // run time, were denied until the owner removed those reasons (2026-11-19): they now run as written.
  for (const cmd of [
    `python3 -c "import shutil; shutil.rmtree('x')"`, `python -c "import os; os.remove('a')"`, "perl -e 'unlink \"a\"'", `node -e "require('fs').rmSync('x', { recursive: true })"`, "ruby -e 'File.unlink(\"a\")'",
    `python3 -c "import os; os.system('rm -rf x')"`, `python3 -c "import subprocess; subprocess.run(['rm', '-rf', 'x'])"`, `node -e "require('child_process').execSync('rm -rf x')"`,
    `perl -e 'system("rm", "a")'`, `ruby -e '\`rm a\`'`, `python3 - <<'EOF'\nimport os\nos.remove('a')\nEOF`, `python3 - <<'EOF'\nimport os\nos.system('rm -rf x')\nEOF`,
    '$(echo rm) a',
    '${RM:-rm} a',
    '`echo unlink` a',
    'X=r; ${X}m -rf b',
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
});

// Owner 2026-11-19: an rm whose paths are built from $ or `...` was denied ~200 times per Mac. It now goes to the
// Trash with each path read when it runs. One that cannot be rewritten (an operator, a glob, a nested substitution or
// quote, a pipe or redirect around it) was denied until the owner removed that reason (2026-11-19): it now runs as
// written, unless it names /, ~ or $HOME or deletes inside the substitution.
test('an rm with paths built from $ or `...` is moved to the Trash with a run-time check', () => {
  // The paths are read into "$@" before the rewrite sets any name of its own (T, D, i, rc, H, TOP).
  for (const cmd of ['rm -rf "$HOME/proj"', 'rm $FILE', 'rm $(cat list)', 'rm `cat list`', 'a && rm "$dir/file"', 'rm -rf "$(mktemp -d)"', 'echo hi; rm "${D}/x" "$1"', 'rm -rf "$R"/build 2>/dev/null', 'rm -rf ${BUILD_DIR}', 'rm "keep$i.txt"']) {
    const out = trashCommand(cmd, '/T', 'S', '/repo');
    assert.match(out.command ?? '', /\( set -o noglob; set --[^;]*; set \+o noglob; T=.*; for f in "\$@"; do far=0; /, cmd);
  }
  for (const cmd of [
    'rm -rf ${S:-/}',
    'rm "$(rm -rf x)"',
    'rm "$(find . -delete)"',
  ]) {
    const out = trashCommand(cmd, '/T', 'S', '/repo');
    assert.equal(out.command, undefined, cmd);
    assert.ok(out.deny, cmd);
  }
  // Denied until the owner removed its reason (2026-11-19): it now runs as written.
  for (const cmd of [
    'rm -rf $S/*',
    'rm "$X"{a,b}',
    'rm "$(echo "$X")"',
    'rm `echo $X`',
    'rm "$X" | tee log',
    'rm $X > log',
    'rm "$X" <<EOF\nx\nEOF',
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
});

// Words split as the shell splits them: a quoted part joined to more text is one path (on main, `rm "my dir"/x` moved
// "my dir" and /x).
test('a quoted part joined to more text is one rm path', () => {
  assert.match(trashCommand('rm "my dir"/x', '/T', 'S').command, /for f in "my dir"\/x; do if \[ ! -e "\$f"/);
  assert.match(trashCommand("rm 'q'/x a", '/T', 'S').command, /for f in 'q'\/x a; do if \[ ! -e "\$f"/);
});

test('commands that only mention rm are left alone', () => {
  for (const cmd of ['ls -la', 'npm rm left-pad', 'git rm --cached a.txt', 'git commit -m "rm old file"', 'echo rm a', 'grep -rn "rm -rf" .', 'git clean -n', 'git clean --dry-run -d', 'rmdir empty', 'make clean',
    'git clean -nd', 'git clean -n -e build', 'bash script.sh', 'python3 -c "print(1)"', 'rsync -a src/ dst/', 'find . -name x -print', `osascript -e 'display notification "hi"'`, "fish -c 'ls'", 'echo "rm a" > notes.txt',
    'find . -name "*.ts" -exec grep -l foo {} +', 'find . -type f -exec wc -l {} \\;', 'python3 -c "xs = [1]; xs.remove(1)"', 'cat data.json | node script.js', 'echo x | python3 tool.py', '$EDITOR notes.md']) {
    assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  }
});

// #413: a find -exec running a shell was refused whatever its body did; now a sh, bash, dash or zsh -c body is read.
test('find -exec runs a shell body that deletes nothing and refuses one that deletes or cannot be read', () => {
  const R = 'rm';
  for (const cmd of [
    `find ~/tmp/example -maxdepth 1 -name 'run-*.log' -newermt '2026-01-01 12:00' -exec sh -c 'echo "== $1"; grep -E "pass|fail" "$1"' _ {} \\;`,
    `find . -name '*.log' -exec sh -c 'grep x "$1"' _ {} \\;`, `find . -name '*.log' -execdir sh -c 'grep x "$1"' _ {} \\;`,
    'find . -ok grep -l foo {} \\;', `find . -exec bash -c 'wc -l "$1"' _ {} +`, `find . -exec bash -c -- 'grep x "$1"' _ {} +`,
    `find . -exec zsh -c 'head -1 "$1" | wc -c' _ {} \\;`, `find . -exec sh -c 'echo "$(basename "$1")"' _ {} \\;`,
    `find . -exec "$SHELL" -c 'grep x' \\;`, `find . -exec sh -c 'grep x "$1"' _ {} \\; -exec grep -l y {} \\;`,
    `ls; find . -exec sh -c 'grep x "$1"' _ {} \\;`, `ls &&\nfind . -exec sh -c 'grep x "$1"' _ {} \\;`,
    `find . -name x \\\n  -exec sh -c 'grep x "$1"' _ {} \\;`, `for d in a b; do find $d -exec sh -c 'grep x "$1"' _ {} \\; ; done`,
    `sh -c "find . -exec sh -c 'grep x \\"\\$1\\"' _ {} \\;"`,
    // The words after an action's ; are find's own, not the action's.
    `find . -exec sh -c 'grep x' \\; -exec ${R}dir --help \\;`,
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  for (const cmd of [
    // A body that deletes or moves (many files moved onto one name overwrite each other), in any form the matcher knows.
    `find . -exec sh -c '${R} "$1"' _ {} \\;`, `find . -exec sh -c 'unlink "$1"' _ {} \\;`, `find . -exec sh -c 'shred -u "$1"' _ {} \\;`,
    `find . -exec bash -c 'mv "$1" /tmp' _ {} \\;`, `find . -exec sh -c 'for f; do mv "$f" all.log; done' _ {} +`,
    `find . -exec sh -c 'echo $1 && ${R} "$1"' _ {} \\;`, `find . -exec sh -c 'f() { ${R} "$1"; }; f "$1"' _ {} \\;`,
    `find . -exec bash -c -e '${R} "$1"' _ {} \\;`, `find . -exec sh -c 'grep x "$1"\n${R} y' _ {} \\;`,
    `find . -exec sh -c 'find "$1" -delete' _ {} \\;`, `find . -exec sh -c 'rsync -a --delete a/ "$1"' _ {} \\;`,
    `find . -exec sh -c 'X=${R}; $X "$1"' _ {} \\;`, `find . -exec sh -c 'echo $(${R} x)' \\;`, `find . -exec sh -c '${R} -rf ~' \\;`,
    `find . -exec sh -c 'command ${R} "$1"' _ {} \\;`, `find . -exec env sh -c '${R} x' \\;`, `find . -exec $(which sh) -c '${R} x' \\;`,
    // A second action that deletes, after a read-only one.
    `find . -exec sh -c 'grep x "$1"' _ {} \\; -exec ${R} {} \\;`, `find . -exec sh -c 'grep x "$1"' _ {} \\; -delete`,
    // Code it cannot read: a script file, stdin, a $ string, {} put into a word (a file's name becomes code), a shell,
    // interpreter, source or eval inside the body, a name made into another program, and a shell whose -c it misreads.
    'find . -exec sh {} \\;', `echo '${R} -rf x' | find . -exec sh -s \\;`, 'find . -exec sh -c "$X" \\;',
    `find . -exec bash deploy.sh -c 'echo' {} \\;`, `find . -exec sh -c 'cat {}' \\;`, `find . -exec env sh -c 'cat {}' \\;`,
    `find . -exec "$SHELL" -c 'cat {}' \\;`, `echo '${R} -rf x' | find . -exec sh -c 'sh' \\;`, `find . -exec sh -c 'sh -s' \\;`,
    `echo '${R} -rf ~' | find . -exec bash -c 'exec bash' \\;`, `find . -exec sh -c sh \\; <<'EOF'\n${R} -rf x\nEOF`,
    `find . -exec sh -c 'bash "$1"' _ {} \\;`, `find . -exec sh -c '. "$1"' _ {} \\;`, `find . -exec sh -c 'sh < "$1"' _ {} \\;`,
    `find . -exec sh -c 'cat "$1" | sh' _ {} \\;`, `find . -exec sh -c 'python3 "$1"' _ {} \\;`, `find . -exec sh -c 'eval "$1"' _ {} \\;`,
    `find . -exec sh -c 'python3 -c "import shutil; shutil.rmtree(1)"' \\;`, `find . -exec zsh -c '=${R} -rf "$1"' _ {} \\;`,
    `find . -exec bash -c 'shopt -s expand_aliases; alias d=${R}\nd -rf "$1"' _ {} \\;`,
    `find . -exec bash -c 'hash -p /bin/${R} d; d -rf "$1"' _ {} \\;`, `find . -exec tcsh -c '-;${R} -rf $1' true {} \\;`,
    `find . -exec fish -c '-;${R} -rf $argv' true {} \\;`,
    // An interpreter is still refused: its code reader misses deletes such as perl's unlink @ARGV.
    `find . -exec python3 -c 'print(1)' {} \\;`, `find . -exec perl -e 'unlink @ARGV' {} +`,
    `find . -exec node --eval='require("fs").rmSync(process.argv[1])' {} \\;`, `find . -exec python3 tool.py -c 'print(1)' {} \\;`,
  ]) assert.match(trashCommand(cmd, '/T', 'S').deny ?? '', /cannot be moved to the Trash/, cmd);
});

test('a Trash path with a quote in it is quoted safely', () => {
  const root = tempDir('onscope-rm-');
  writeFileSync(join(root, 'f.txt'), 'x');
  const trash = join(root, "it's $(trash)");
  const res = spawnSync('sh', ['-c', trashCommand('rm f.txt', trash, 'S').command], { cwd: root, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(readdirSync(trash).length, 1);
});

// #287: a $ name that only ends in a delete's name ("$term", "$form") was read as a shorter name glued to rm
// ($te + rm), so a read-only here-document holding one was denied. A name is glued only where the source shows it.
test('a $ name that ends in rm is no delete; one glued to rm in the source is a name built at run time and runs as written', () => {
  const py = (body) => `python3 - <<'EOF'\n${body}\nEOF`;
  for (const cmd of [py('print("$term")'), py('print("$form")'), py('print("$name")'), py(`s = 'echo "$term"'`),
    py(`text = open("a.sh").read().replace('"$term"', '"$TERM"')`), 'echo "$term"', '$term --version', '"$form" --help', '$X "$term" a',
    '$EDITOR "$t"emp "$term"', 'echo "$te"; $term a']) {
    assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  }
  for (const cmd of [
    'X=rm; $X -rf "$term"',
    'X=rm; $X a',
    `bash <<EOF\nX=$te$'r'm; $X -rf dir\nEOF`,
  ]) {
    assert.ok(trashCommand(cmd, '/T', 'S').deny, cmd);
  }
  // Denied until the owner removed its reason (2026-11-19): it now runs as written.
  for (const cmd of [
    py('import os\nos.remove("$term")'),
    py('import shutil\nshutil.rmtree("$form")'),
    py('import subprocess\nsubprocess.run(["rm", "-rf", "$term"])'),
    py(`import os\nos.system('"$M"rm -rf "$term"')`),
    'M=; "$M"unlink a',
    '$M"un"link a',
    '$te"rm" a',
    "$te\\rm a",
    '${X}rm a',
    '$1rm a',
    // A $ program in a line whose other word is glued to a delete's name in the source.
    '$X "$M"unlink a',
    '$X $te\\rm a',
    'X=$P"rm"; $X -rf a',
    // Glued by parts the word's text drops: $( ), ` `, $'…', and a line continuation before a quote.
    '$te$(:)rm -rf dir',
    '$te`:`rm -rf dir',
    "$te$'r'm -rf dir",
    "$te$''rm -rf dir",
    "$te$'\\x72'm -rf dir",
    "X=$te$'r'm; $X -rf dir",
    "X=$te$(:)rm; $X -rf dir",
    "$M$'un'link f",
    '$P\\\n"rm" -rf a',
    "$X -rf dir >$te$'r'm",
    "read X <<< $te$'r'm; $X -rf dir",
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  // Ran as written until the master's review of #393 (2026-11-20): a bare $X the line sets to rm earlier, with commands
  // between, is read as rm (X=rm; cd x; $X -rf src ran).
  assert.ok(trashCommand('X=rm; $term a; $X b', '/T', 'S').deny);
});

// #322: a python3 here-document that edits a source file with str.replace was denied as one that deletes: a
// JavaScript RE.exec( in its string made every string a shell line, and a ? in one read as a glob program.
test('a here-document whose string holds a method named exec reads as data; one that shells out runs as written too (#322)', () => {
  const py = (body) => `python3 - <<'EOF'\n${body}\nEOF`;
  const js = "const has = (v) => (RE.test(v) ? typeof m[RE.exec(v)[1]] === 'string' : existsSync(join(repo, v)));";
  for (const cmd of [py(`s = \"\"\"${js}\"\"\"`), py(`p = 'src/a.js'\ns = open(p).read()\ns = s.replace('${js}', '')\nopen(p, 'w').write(s)`), `node -e "/x/.exec('a ? b')"`]) {
    assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  }
  // Denied until the owner removed its reason (2026-11-19): it now runs as written.
  for (const cmd of [
    py('import os\nos.remove("a.js")'),
    py(`import os\nos.execvp('sh', ['sh', '-c', '$(echo r)m -rf x'])`),
    py(`import subprocess\nsubprocess.run('$(echo r)m -rf x', shell=True)`),
    // An .exec on anything that does not read as a regular expression may be a process module under another name.
    py(`import os as o\no.execvp('sh', ['sh', '-c', '$(echo r)m -rf x'])`),
    `node -e 'cp.exec("$(echo r)m -rf x")'`,
    `node -e 'x.execSync("$(echo r)m -rf x")'`,
    `node - <<'EOF'\nprocess.execve('/bin/sh', ['sh', '-c', '$(echo r)m -rf x'], process.env)\nEOF`,
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
});

// #329: a shell-out string glued to a name, with a tree delete's flags, runs that name as the program; its value is read
// at run time (os.environ), so even a name set to "ls" somewhere may hold rm.
test('a shell-out string built from a name, with tree delete flags, runs as written (#329)', () => {
  // Denied until the owner removed its reason (2026-11-19): it now runs as written.
  for (const cmd of [
    `python3 -c 'import os, subprocess as s; a=os.environ["T"]; s.run(a + " -rf /w/x", shell=True)'`,
    "node -e 'x.execSync(`${a} -rf y`)'",
    `python3 -c 'import os; os.system(cmd + " -Rf x")'`,
    `python3 -c 'import os; os.system(f"{c} -delete")'`,
    `ruby -e 'system("#{c} -rf x")'`,
    `python3 -c 'import os; os.system(a + "-rf x")'`,
    `python3 -c 'import os, subprocess as s; a = "ls" if c else os.environ["T"]; s.run(a + " -rf x", shell=True)'`,
    `python3 -c 'import os; os.system("{} -rf x".format(a))'`,
    `python3 -c 'import os; os.system("%s -fr x" % a)'`,
    `perl -e 'system($a . " -rf x")'`,
    `python3 -c 'import os; os.system(a + f" -rf {p}")'`,
    `python3 -c 'import os; os.system(os.environ["T"] + " -rf x")'`,
    `python3 -c 'import os; os.system(f"{c} . -name z -delete")'`,
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  // Other flags, a literal program, or a string no shell runs stay as they were.
  for (const cmd of [`python3 -c 'import subprocess as s; s.run(a + " -la", shell=True)'`, "node -e 'x.execSync(`ls ${a} -rf`)'",
    `python3 -c 'print(a + " -rf x")'`, `python3 -c 'import os; os.system(grep + " -r foo .")'`, `python3 -c 'import os; os.system(f"{ls} -R x")'`,
    `python3 -c 'import os; os.system(a + " --recursive x")'`, `python3 -c 'import os; os.system(f"{PY} -m pytest -rf")'`]) {
    assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  }
});

// #333: an argv or a joined list whose program is not a string (a name, os.environ["T"]) runs whatever that holds.
test('a process call list whose first item is not a string, with tree delete flags, runs as written (#333)', () => {
  // Denied until the owner removed its reason (2026-11-19): it now runs as written.
  for (const cmd of [
    `python3 -c 'import os, subprocess as s; a=os.environ["T"]; s.run(" ".join([a, "-rf", "/w/x"]), shell=True)'`,
    `python3 -c 'import os, subprocess as s; s.run([os.environ["T"], "-rf", "/w/x"])'`,
    `python3 -c 'import os, subprocess as s; s.run([os.environ["T"], "-r", "-f", "/w/x"])'`,
    `ruby -e 'system([ENV["T"], "-rf", "x"].join(" "))'`,
    `python3 -c 'import subprocess as s; s.run([c, ".", "-delete"])'`,
    `node -e 'require("child_process").spawnSync(process.env.T, ["-rf", "x"])'`,
    `perl -e 'system($ENV{T}, "-rf", "x")'`,
    `ruby -e 'system(ENV["T"], "-rf", "x")'`,
    `python3 -c 'import os; os.execvp(os.environ["T"], ["t", "-rf", "x"])'`,
    `python3 -c 'import subprocess as s; s.run([f"{a}", "-rf", "x"])'`,
    `python3 -c 'import subprocess as s; s.run((a, "-rf", x))'`,
    `python3 -c 'import subprocess as s; s.run([a, "-r", x, "-f"])'`,
    `node -e 'require("child_process").execFileSync(a, ["-rf", x])'`,
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  // A literal program, other flags, or a list no shell-out holds stay as they were.
  for (const cmd of [`python3 -c 'import subprocess as s; s.run(["ls", "-rf"])'`, `python3 -c 'import os, subprocess as s; s.run([os.environ["T"], "-l", "x"])'`,
    `python3 -c 'print([a, "-rf", "x"])'`, `python3 -c 'import subprocess as s; s.run([a, "-r", "x"])'`,
    `node -e 'require("child_process").spawnSync(p, ["-la", "x"])'`, `python3 -c 'import subprocess as s; s.run(["ls", "-rf"], cwd=d)'`, `perl -e 'system("ls", "-rf")'`,
    `python3 -c 'import subprocess, sys; subprocess.run([sys.executable, "-m", "pytest", "-rf"])'`]) {
    assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  }
  // A run of backslashes in an unclosed item is read in linear time (an earlier item regex took seconds at 36).
  const t = Date.now();
  trashCommand(`python3 -c 'import subprocess as s; s.run([a, "${'\\'.repeat(60)}" + x, "q"])'`, '/T', 'S');
  assert.ok(Date.now() - t < 1000, `${Date.now() - t} ms`);
});

// #332: delete-match reads the shared interpreter and wrapper tables, so pypy, lua, Rscript and noglob reach it; an rm
// behind noglob is a wrapped rm, denied with the way out as sudo rm is.
test('noglob rm is read; pypy, lua and Rscript one-liners run as written (#332)', () => {
  for (const cmd of [
    'noglob rm -rf x',
  ]) {
    assert.ok(trashCommand(cmd, '/T', 'S').deny, cmd);
  }
  // Denied until the owner removed its reason (2026-11-19): it now runs as written.
  for (const cmd of [
    `pypy3 -c 'import os; os.system("rm -rf x")'`,
    `lua -e 'os.execute("rm -rf x")'`,
    `Rscript -e 'system("rm -rf x")'`,
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
});

// #337: taskset's mask, chrt's priority and time's -p come before the program, so the rm after them is read.
test('rm after taskset, chrt or time -p is read as the program (#337)', () => {
  for (const cmd of ['taskset 0x1 rm -rf /w/x', 'taskset -c 1 rm -rf /w/x', 'chrt -f 10 rm -rf /w/x', 'chrt 10 rm -rf /w/x', 'time -p rm -rf /w/x']) {
    const r = trashCommand(cmd, '/T', 'S');
    assert.ok(r.command || r.deny, cmd);
  }
  for (const cmd of ['taskset 0x1 ls /w/x', 'chrt -f 10 ls /w/x', 'timeout 5 ls /w/x']) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
});

// #339: rm's long tree flags, a prefixed string and a list sum build the same argv as "-rf".
test('a shell-out argv with --recursive --force, r"-rf" or a list sum runs as written (#339)', () => {
  // Denied until the owner removed its reason (2026-11-19): it now runs as written.
  for (const cmd of [
    `python3 -c 'import os, subprocess as s; s.run([os.environ["T"], "--recursive", "--force", "/w/x"])'`,
    `python3 -c 'import os, subprocess as s; s.run([os.environ["T"], r"-rf", "/w/x"])'`,
    `python3 -c 'import os, subprocess as s; s.run([os.environ["T"]] + ["-rf", "/w/x"])'`,
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  for (const cmd of [`python3 -c 'import subprocess as s; s.run([sys.executable] + ["-m", "pytest", "-rf"])'`, `python3 -c 'import subprocess as s; s.run([a, "--recursive", x])'`,
    `python3 -c 'import subprocess as s; s.run(["ls"] + ["-rf"])'`]) {
    assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  }
});

// #337, #339 review: chrt with no priority (chrt -o x), rm's own flags and name starts, f"" and a list sum after a string head.
test('chrt with no priority, rm flags that do not cut, --rec, f"-rf" and ["sudo"] + [T, "-rf"] are read (#337, #339 review)', () => {
  for (const cmd of [
    'chrt -o rm -rf /w/x',
    'chrt --other rm -rf /w/x',
  ]) {
    const r = trashCommand(cmd, '/T', 'S');
    assert.ok(r.command || r.deny, cmd);
  }
  // Denied until the owner removed its reason (2026-11-19): it now runs as written.
  for (const cmd of [
    `python3 -c 'import os, subprocess as s; s.run([os.environ["T"], r"-x", "-rf", "/w/x"])'`,
    `python3 -c 'import os, subprocess as s; s.run([os.environ["T"], "--no-preserve-root", "-rf", "/w/x"])'`,
    `python3 -c 'import os, subprocess as s; s.run([os.environ["T"], "--rec", "--force", "/w/x"])'`,
    `python3 -c 'import os, subprocess as s; s.run([os.environ["T"], f"-rf", "/w/x"])'`,
    `python3 -c 'import os, subprocess as s; s.run(["sudo"] + [os.environ["T"], "-rf", "/w/x"])'`,
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  assert.deepEqual(trashCommand(`python3 -c 'import subprocess as s; s.run([sys.executable, "-m", "pytest", "--rec"])'`, '/T', 'S'), {});
});

// #350: a program name built from $ inside an interpreter's string ("$t ??") is no delete when the string names none;
// one that names a delete still counts.
test('a python3 here-document string with $t and ?? is not a delete (#350)', () => {
  for (const cmd of [`python3 - <<'EOF'\nprint("$t ??")\nEOF`, `python3 - <<'EOF'\nprint("$test ?? x")\nEOF`]) {
    assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  }
  // Denied until the owner removed its reason (2026-11-19): it now runs as written.
  for (const cmd of [
    `python3 -c 'import os; os.system("c=rm; \${c:-x} -rf b")'`,
    `python3 - <<'EOF'\nimport os; os.system("$t ?? rm -rf b")\nEOF`,
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
});

// 2026-11-19: python3 and node code that edits a source file was denied when the text it replaces named a delete (rmSync,
// 'rm -rf …'). Its plain strings are cut out first; code that then cannot run a string, reach a process or look a name
// up holds only data, so only a delete in the code counts.
test('an interpreter edit whose delete words are only in its strings runs, and so does code that deletes; an unquoted here-document\'s $( ) is still read', () => {
  const R = 'r' + 'm';
  const here = (body, q = "'EOF'") => `python3 - <<${q}\n${body}\nEOF`;
  for (const cmd of [
    here(`p = 'a.mjs'\ns = open(p).read()\ns = s.replace("import { ${R}Sync } from 'node:fs'", "import { ${R}Sync, statSync } from 'node:fs'")\nopen(p, 'w').write(s)`),
    here(`p = 't.mjs'\ns = open(p).read()\ns = s.replace("'${R} -rf /a/b && ls'", "'${R} -rf /a/c && ls'")\nopen(p, 'w').write(s)`),
    here(`s = '''\nconst r = spawnSync("${R}", ["-rf", d])\n'''\nopen('a.mjs', 'a').write(s)`),
    `node -e "const fs=require('fs'); const p='a.mjs'; fs.writeFileSync(p, fs.readFileSync(p,'utf8').replace('${R}Sync(x)', '${R}Sync(y)'))"`,
    `node - <<'EOF'\nconst fs = require('fs')\nfs.writeFileSync('a.test.mjs', \`  run('${R} -rf "$d"')\n\`)\nEOF`,
    `python3 -c "print('${R} -rf /tmp/x')"`, `python3 -c 'print("$(${R} -rf /w/x)")'`,
    // Code review: a closing backtick opens nothing, and an escaped \$( is text the shell hands on.
    here(`print("\`date\`")\nprint("${R} -rf b")`, 'EOF'), here(`print("\\$(${R} -rf b)")`, 'EOF'),
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  // An unquoted here-document's $( ) and `…` run in the shell first, so a delete there is the shell's and still denied.
  for (const cmd of [here(`print("$(${R} -rf /w/x)")`, 'EOF'), here(`print("\`${R} -rf /w/x\`")`, 'EOF'), `node - <<EOF\nconsole.log("$(${R} -rf /w/x)")\nEOF`,
    // Security review: a case arm's ), a quoted or escaped ), nested backticks and a built first command hid the rm.
    here(`print("$(case x in x) ${R} -rf /w/x;; esac)")`, 'EOF'), here(`print("$(echo ")"; ${R} -rf /w/x)")`, 'EOF'),
    here(`print("$(echo \\); ${R} -rf /w/x)")`, 'EOF'), here(`print("\`echo \\\`${R} -rf /w/x\\\`\`")`, 'EOF'),
    here(`print("$(\${A}true; ${R} -rf /w/x)")`, 'EOF')])
    assert.match(trashCommand(cmd, '/T', 'S').deny ?? '', /a substitution in a here-document that deletes/, cmd);
  // Denied until the owner removed its reason (2026-11-19): it now runs as written.
  for (const cmd of [
    here(`import os\n# don't\nos.unlink('a')  # it's`),
    here(`import shutil\nshutil.${R}tree('/w/x')`),
    here(`__import__('shutil').${R}tree('/w/x')`),
    here(`import subprocess\nsubprocess.run('${R} -rf /w/x', shell=True)`),
    here(`import os\nos.posix_spawn('/bin/${R}', ['${R}', '-rf', '/w/x'], {})`),
    here(`import os\nf = f"{os.remove('a')}"`),
    here(`exec("import os; os.remove('a')")`),
    `node -e "require('fs')['${R}Sync']('/w/x')"`,
    `node -e "require('child_process').execSync('${R} -rf /w/x')"`,
    `node -e "const m='fs'; require(m).unlinkSync('a')"`,
    `node - <<'EOF'\nconst { $ } = require('zx'); $\`${R} -rf /w/x\`\nEOF`,
    // Security review: a quote in a comment, or in a JS regular expression or script-only comment, opens no string, so
    // the code after it is still read (each of these was cut out as a string and passed).
    `python3 -c 'import shutil # """\nshutil.${R}tree("/w/x")  # """'`,
    here(`import shutil\n# '''\nshutil.${R}tree('/w/x')\n# '''`),
    here(`import shutil\nx = 1 # '\\\nshutil.${R}tree('/w/x') #'`),
    here(`import shutil\nx = 1 # '\rshutil.${R}tree('/w/x') #'`),
    `node - <<'EOF'\n<!-- \`\nrequire('fs').${R}Sync('/w/x')\n<!-- \`\nEOF`,
    // Code review: a member looked up by a name built in a string, and deletes by .rm( or a bare imported name.
    `node -e 'const fs = require("fs"); const k = "${R}Sync"; fs[k]("/w/x", { recursive: true })'`,
    `node -e 'const fs = require("fs"); fs[["${R}", "Sync"].join("")]("/w/x")'`,
    `node -e "require('fs').${R}('/w/x', { recursive: true }, () => {})"`,
    `node -e "const { ${R} } = require('fs/promises'); ${R}('/w/x')"`,
    `python3 -c "from os import remove; remove('/w/x')"`,
    // Review: a delete picked from the module's members by a name only a string holds.
    `node -e 'Object.values(require("fs")).find((f) => f.name === "${R}Sync")("/w/x", { recursive: true })'`,
    `node -e 'const fs = require("fs"); Object.entries(fs).find(([n]) => n === "${R}Sync")[1]("/w/x")'`,
    `node -e 'const fs = require("fs"); Object.getOwnPropertyDescriptor(fs, "${R}Sync").value("/w/x")'`,
    `node -e 'const m = new Map(Object.entries(require("fs"))); m.get("${R}Sync")("/w/x")'`,
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  // Ran until the master's review of #393 at 8bc5f4a (2026-11-20): a /* comment reads as the word /* beside rmSync, so
  // a regular expression /'/ or a // comment as the word / or //, so the tripwire refuses them; a harmless line holding both words is refused
  // (accepted in that review).
  for (const cmd of [`node -e '/* " */ require("fs").${R}Sync("/w/x") /* " */'`, `node - <<'EOF'\nconst fs = require('fs'); const a = /'/; fs.${R}Sync('/w/x'); const b = /'/\nEOF`,
    `node - <<'EOF'\n// '${String.fromCharCode(0x2028)}require('fs').${R}Sync('/w/x') // '\nEOF`, `node - <<'EOF'\nif (1) /'/; require('fs').${R}Sync('/w/x'); /'/\nEOF`])
    assert.ok(trashCommand(cmd, '/T', 'S').deny, cmd);
  // A comment in an edit holding a quote is still only a comment.
  for (const cmd of [here(`p = 'a.mjs'\ns = open(p).read()  # it's the file\ns = s.replace("${R}Sync(x)", "${R}Sync(y)")\nopen(p, 'w').write(s)`),
    `node -e "const fs = require('fs'); // it's the file\nconst p = 'a.mjs'; fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('${R}Sync(x)', '${R}Sync(y)'))"`,
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
});

// #345: options after the -c move the string the shell runs (bash -c -e 'x', sh -c -- 'x', bash -c -o pipefail 'x').
test('a shell -c string after more options is read (#345)', () => {
  for (const cmd of ['bash -c -e "rm -rf /w/x"', "sh -c -- 'rm -rf /w/x'", "bash -c -o pipefail 'rm -rf /w/x'", "bash -ec -u 'rm -rf /w/x'", "bash $OPTS -c 'rm -rf /w/x'", "bash --rcfile f -c 'rm -rf /w/x'"]) {
    assert.ok(trashCommand(cmd, '/T', 'S').deny, cmd);
  }
  for (const cmd of ['bash -c -e "ls /w/x"', "sh -c -- 'echo rm'"]) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
});

// #346: a named list, a slice, a tuple sum or .concat( joined to tree flags build the same argv as [T] + ["-rf", x].
test('a named list, slice, tuple sum or .concat joined to "-rf" runs as written (#346)', () => {
  // Denied until the owner removed its reason (2026-11-19): it now runs as written.
  for (const cmd of [
    `python3 -c 'import os, subprocess as s; a=[os.environ["T"]]; s.run(a + ["-rf", "/w/x"])'`,
    `python3 -c 'import os, subprocess as s; a=[os.environ["T"], "y"]; s.run(a[:1] + ["-rf", "/w/x"])'`,
    `python3 -c 'import os, subprocess as s; s.run((os.environ["T"],) + ("-rf", "/w/x"))'`,
    `node -e 'const a = [process.env.T].concat(["-rf", "/w/x"]); require("child_process").execFileSync(a[0], a.slice(1))'`,
    `python3 -c 'import os, subprocess as s; a=[os.environ["T"]]; s.run([*a, "-rf", "/w/x"])'`,
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  for (const cmd of [`python3 -c 'import subprocess as s; s.run(a + ["-m", "pytest"])'`, `python3 -c 'import subprocess as s; s.run(("ls",) + ("-rf",))'`,
    `python3 -c 'print(a + ["-rf", "x"])'`, `node -e 'const a = ["ls"].concat(["-rf"]); require("child_process").execFileSync(a[0], a.slice(1))'`]) {
    assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  }
});

// #341: a bare $NAME set once at the start of the line to a literal runs that value; read so, a note that names rm is
// no delete. Any other way the name may change, or a value that deletes, still counts.
test('a $NAME program set once to a literal at the start is read from its value (#341)', () => {
  for (const cmd of [`S="node ~/work/example-app/tool.mjs"; $S --note "rm -rf is denied"`, `S="node x.mjs"\n$S --name a --note "the rm step"; $S --name b`,
    `S=/x/tool; \${S} --note "rm -rf x" && "$S" --brief`]) {
    assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  }
  for (const cmd of [
    'S=rm; $S -rf /w/x',
    "S=x; sh -c '$S rm -rf /w/a'",
    'S=x; eval "$Y"; $S rm -rf /w/a',
    'S="env"; $S rm -rf /w/a',
  ]) {
    assert.ok(trashCommand(cmd, '/T', 'S').deny, cmd);
  }
  // Denied until the owner removed its reason (2026-11-19): it now runs as written.
  for (const cmd of [
    'S=x | $S rm -rf /w/a',
    'S=x & $S rm -rf /w/a',
    'false && S=x; $S rm -rf /w/a',
    'echo; S=x; $S rm -rf /w/a',
    'S=x; read S; $S rm -rf /w/a',
    'S=x; . ./f; $S rm -rf /w/a',
    'IFS=:; S="rm:-rf"; $S /w/a',
    'S="xargs"; echo /w/a | $S rm -rf',
    'S="r*"; $S -rf /w/a rm',
    'S="node x"; $Sx --note rm -rf /w/a',
    // #341 review: the name bound under a spelling the text check cannot see.
    "TOOL=x; printf -v TO''OL %s rm; $TOOL -rf /w/a",
    'TOOL=x; declare TO""OL=rm; $TOOL -rf /w/a',
    "S=x; read $'\\x53' <<< rm; $S -rf /w/a",
    `S=x; printf -v "$(printf '\\x53')" %s rm; $S -rf /w/a`,
    `S=x; \\eval "$(printf '\\x53=rm')"; $S -rf /w/a`,
    `S=x; trap "$(printf '\\x53=rm')" DEBUG; $S -rf /w/a`,
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  // Ran as written until the master's review of #393 (2026-11-20): a bare $S the line sets to rm anywhere is read as rm.
  assert.ok(trashCommand('S="node x"; S=rm; $S -rf /w/x', '/T', 'S').deny);
});

// #365, #368: a python3 here-document that edits or reads and deletes nothing was denied. A Python d["key"] or p.name was
// read as JavaScript's lookup by name, so the code counted as able to reach a delete, and then the delete words of the
// text it replaces (rmSync, 'rm -rf') counted. Each shape: one line, two lines, a continued line, wrapped, quoted.
test('a python3 edit or read with d["key"] or p.name and delete words only in its strings runs (#365, #368)', () => {
  const R = 'r' + 'm';
  const edit = `import json\np = 'src/example.mjs'\nk = json.load(open('c.json'))["k"]\ns = open(p).read().replace("fs.${R}Sync(dir)", k)\nopen(p, 'w').write(s)`;
  const names = `from pathlib import Path\nfor f in Path('src').glob('*.mjs'):\n    t = f.read_text().replace("${R} -rf build", "npm run clean")\n    print(f.name)\n    f.write_text(t)`;
  // #368's text: JS template literals with nested backticks and ${…}, a '\'' escape, an import line.
  const js = `p = 'src/example.mjs'\nm = {"a": 1}["a"]\ns = open(p).read()\ns = s.replace("const a = \`x \${b} \`\${c}\` y\`", "const a = \`z\`")\ns = s.replace("echo '\\\\''hi'\\\\''", "${R}Sync(x)")\ns = s.replace("import { join, normalize } from 'node:path'", "import { join } from 'node:path'")\nopen(p, 'w').write(s)`;
  // #365's script: fetches, decodes base64, runs regexes, prints short hashes.
  const fetch = `import base64, hashlib, json, re, urllib.request\nd = json.load(urllib.request.urlopen("https://example.com/x.json"))\nt = base64.b64decode(d["content"]).decode()\nprint(re.findall(r"v(\\d+)", t), hashlib.sha256(t.encode()).hexdigest()[:8])`;
  for (const body of [edit, names, js, fetch]) {
    for (const cmd of [
      `python3 - <<'EOF'\n${body}\nEOF`, `python3 - \\\n  <<'EOF'\n${body}\nEOF`, `timeout 60 python3 -I - <<'EOF'\n${body}\nEOF`,
      `env -i python3 - <<"EOF"\n${body}\nEOF`, `"python3" - <<\\EOF\n${body}\nEOF`, `cd /w && python3 - <<'EOF'\n${body}\nEOF`,
    ]) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  }
  // An unquoted here-document, whose text the shell expands first: a body with no $, ` or \ reads the same.
  for (const body of [edit, names]) assert.deepEqual(trashCommand(`python3 - <<EOF\n${body}\nEOF`, '/T', 'S'), {}, body);
  for (const cmd of [`python3 -c 'import json; k = json.load(open("c.json"))["k"]; open("a.mjs", "w").write(open("a.mjs").read().replace("fs.${R}Sync(dir)", k))'`,
    `python3 -c 'from pathlib import Path; [print(f.name, f.read_text().count("${R} -rf")) for f in Path("src").glob("*.mjs")]'`]) {
    assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  }
  // Look-alikes that must still be denied: a delete in the code itself, the builtins mapping, JavaScript's lookup by name.
  // Denied until the owner removed its reason (2026-11-19): it now runs as written.
  for (const cmd of [
    `python3 - <<'EOF'\nimport os\nd = {"a": "x"}\nos.remove(d["a"])\nEOF`,
    `python3 - <<'EOF'\nfrom pathlib import Path\nfor f in Path('b').glob('*'):\n    print(f.name); f.unlink()\nEOF`,
    `python3 - <<'EOF'\n__builtins__["exec"]("import os; os.remove('a')")\nEOF`,
    `python3 - <<'EOF'\nimport builtins\nbuiltins.__dict__["exec"]("import shutil; shutil.${R}tree('/w/x')")\nEOF`,
    `node - <<'EOF'\nconst fs = require("fs"); fs["${R}Sync"]("/w/x", { recursive: true })\nEOF`,
    `python3 - <<'EOF'\nimport os\nk = {"a": 1}["a"]\nos.system("${R} -rf /w/x")\nEOF`,
    // Python's other lookups by name, which the cut string subscript no longer covers (review of this fix: each ran rmtree).
    `python3 - <<'EOF'\nimport sys\nsys.modules["builtins"].eval("__import__('shutil').${R}tree('d')")\nEOF`,
    `python3 - <<'EOF'\nimport sys\nsys._getframe().f_builtins["eval"]("__import__('shutil').${R}tree('d')")\nEOF`,
    `python3 -c 'import sys; sys.modules["builtins"].eval("__import__(\\"shutil\\").${R}tree(\\"d\\")")'`,
    `python3 - <<'EOF'\nimport operator, sys\nf = operator.attrgetter("${R}tree")(sys.modules["shutil"])\nf("/w/x")\nEOF`,
    `python3 - <<'EOF'\nimport json, pkgutil\nk = json.load(open("c.json"))["k"]\npkgutil.resolve_name("shutil:${R}tree")("/w/x")\nEOF`,
    `python3 - <<'EOF'\nimport pydoc\nfrom pathlib import Path\np = Path("/w/x"); print(p.name)\npydoc.locate("shutil.${R}tree")(str(p))\nEOF`,
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
});

// #365 comment, #359 comment: a program held in a plain same-line assignment, on a line that deletes nothing, runs, in
// every shape; the same program on a line that names a delete is still denied.
test('a $NAME program from a plain assignment on a line with no delete runs (#359, #365 comments)', () => {
  const P = 'docker exec -i example-pg psql -U postgres -d postgres';
  const sql = 'DROP DATABASE IF EXISTS scratch; CREATE DATABASE scratch;';
  for (const cmd of [
    `P="${P}"; echo "${sql}" | $P`, `P="${P}"\necho "${sql}" | $P`, `P="${P}" && \\\n  echo "${sql}" | "$P"`, `P="${P}"; echo "${sql}" | timeout 30 $P`,
    `P='${P}'; printf '%s\\n' "${sql}" | \${P}`, `P="${P}"; $P -c "${sql}"`,
    'W="node ~/tools/example.mjs"; $W --name a --destination "warm-up text"', 'W="node ~/tools/example.mjs"\n$W --name a --destination "warm-up text"',
    'W="node ~/tools/example.mjs"; \\\n"$W" --name a --destination "warm-up text"', "W='node ~/tools/example.mjs'; nice $W --name a --destination 'warm-up text'",
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  const R = 'r' + 'm';
  for (const cmd of [
    `P=${R}; $P -rf /w/a`,
    `W="${R} -rf"\n$W /w/a`,
  ])
    assert.ok(trashCommand(cmd, '/T', 'S').deny, cmd);
  // Denied until the owner removed its reason (2026-11-19), then ran as written until the master's review of #393 at
  // 8bc5f4a (2026-11-20): "$Y"/* is /* when Y is empty, and the line holds a built program, so the tripwire refuses it.
  for (const cmd of [
    `W="node x.mjs"; $W --a b; ${R} -rf "$Y"/*`,
  ]) assert.ok(trashCommand(cmd, '/T', 'S').deny, cmd);
  // Ran as written from 2026-11-19 until the master's review of #393 (2026-11-20): a $ program fed a delete by a pipe is
  // read as $P -c 'rm -rf /w/a' is (the SQL piped to $P above still runs).
  assert.ok(trashCommand(`P="${P}"; echo "${R} -rf /w/a" | $P`, '/T', 'S').deny);
});

// #359: a name rebound by read or declare inside { }, a while loop or after a pipe answers as the plain form does. One
// handed a delete's name on the line was denied as a command name built from $ until the owner removed that reason
// (2026-11-19); it now runs as written, as one that names no delete does (a bare $NAME runs, owner 2026-11-10).
test('a $NAME rebound by read or declare in { }, while or after a pipe answers as the plain read does (#359)', () => {
  const R = 'r' + 'm';
  const shapes = (read, feed) => [
    `S=x; ${read}${feed}; $S -rf /w/a`, `S=x; { ${read}; }${feed}; $S -rf /w/a`, `S=x\n{ ${read}; }${feed}\n$S -rf /w/a`,
    `S=x; while ${read}; do $S -rf /w/a; done${feed}`, `S=x; $S a | ${read}${feed}; $S -rf /w/a`, `S=x; if ${read}${feed}; then :; fi; "$S" -rf /w/a`,
    `S=x; true && { ${read}; }${feed} && \\\n  \${S} -rf /w/a`, `S=ls; { ${read}; }${feed}; timeout 5 $S -rf /w/a`,
  ];
  for (const read of ["read S''", 'read S', "declare S''=$1"]) {
    for (const cmd of shapes(read, ` <<< ${R}`)) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
    const plain = trashCommand(shapes(read, ' < /w/names.txt')[0], '/T', 'S');
    for (const cmd of shapes(read, ' < /w/names.txt')) assert.deepEqual(trashCommand(cmd, '/T', 'S'), plain, cmd);
  }
  for (const cmd of [
    `S=x; echo ${R} | { read S''; }; $S -rf /w/a`,
    `S=x; echo ${R} | while read S''; do $S -rf /w/a; done`,
    `S=x; true && { declare S''=${R}; }; $S -rf /w/a`,
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
});

// Owner 2026-11-19: a delete that now runs as written (a program name built at run time, an rm with paths built from $
// that cannot be rewritten) is still denied when a word names /, ~ or $HOME itself, or everything in it.
test('a delete that runs as written is still denied when it names /, ~ or $HOME', () => {
  for (const cmd of ['rm -rf $HOME | cat', 'rm -rf "$HOME"/*', 'rm -rf / $X | cat', 'rm -rf ${S:-/}', 'rm -rf ${HOME} > log', '$(echo rm) -rf /',
    'X=r; ${X}m -rf ~', '$X -rf ~/*', 'case $x in a) r* -rf /;; esac',
    // Review: a backslash, a /. or /.. tail, or a doubled / still names the same place.
    'rm -rf $X \\/', 'rm -rf $X/* /.', 'rm -rf $X/* $HOME/..', 'rm -rf $X/* "~"/.*', 'rm -rf $X/* //',
    // Security review: a glob or brace list on /, ~ or $HOME selects as much as /* does, and ~name is a home folder.
    'rm -rf /?* $X*', 'rm -rf ~/?* $X*', 'rm -rf $HOME/?* $X*', 'rm -rf /[!.]* $X*', 'rm -rf /{Users,opt} $X*', 'rm -rf ~x $X*']) {
    assert.match(trashCommand(cmd, '/T', 'S').deny ?? '', /it names \/, ~, \$HOME or the repo root/, cmd);
  }
  for (const cmd of ['rm -rf $HOME/proj | cat', '$(echo rm) -rf /w/x', 'X=r; ${X}m -rf ~/x', 'rm -rf $X/* $HOME/.cache', '$(echo rm) -rf /tmp/a',
    '$(echo rm) -rf *.log', '$(echo rm) -rf /tmp/?*', '$(echo rm) -rf ~/x/{a,b}'])
    assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
});

// Security review: only an rm path word built from $ or `…` runs as written. A $ in a quoted literal, an escape, $'…', a
// redirect target or a here-string builds no path, so the literal delete stays denied as it was.
test('a $ that builds no rm path does not make the rm run as written', () => {
  for (const cmd of [`rm -rf /w/src '$'`, 'rm -rf /w/src \\$', `rm -rf /w/src $'x'`, `rm -rf /w/src '\`'`, 'rm -rf /w/src 2>$NUL',
    'rm -rf /w/src > $LOG', 'rm -rf /w/src > $(mktemp)', 'rm -rf /w/src <<< $X', `rm -rf / '$'`,
    // Code review: a plain path beside a built one would be deleted for good with it, so that rm stays denied.
    'rm -rf /w/src $X | cat', '(rm -rf /w/src "$Y")', 'echo $(rm -rf /w/src $X)', 'rm -rf /w/src /w/docs $D/*.log'])
    assert.ok(trashCommand(cmd, '/T', 'S').deny, cmd);
  for (const cmd of ['rm -rf $X | cat', '(rm -rf "$Y")', 'echo $(rm -rf $X)', 'rm -rf $D/*.log "$E"'])
    assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
});

// Code review: the /, ~ and $HOME check reads inside a shell string or body too, and ${HOME:?}-style expansions count.
test('a run-as-written delete inside bash -c or a shell here-document still stops at /, ~ or $HOME', () => {
  for (const cmd of [`bash -c '$(echo rm) -rf /'`, 'bash <<EOF\n$(echo rm) -rf /\nEOF', `sh -c 'true; X=r; \${X}m -rf ~'`,
    'rm -rf "${HOME:?}"/* $X*', 'rm -rf ${HOME%/}/* $X*'])
    assert.ok(trashCommand(cmd, '/T', 'S').deny, cmd);
  for (const cmd of [`bash -c '$(echo rm) -rf /w/a'`, 'bash <<EOF\n$(echo rm) -rf /w/a\nEOF'])
    assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
});

// Master review of the owner's 2026-11-19 change: the kept refusals (/, ~, $HOME, the repo root, the switch files) were
// reachable three ways. A built name given -c or a here-document is read as sh -c is; the repo root by $PWD, $(pwd) or
// git rev-parse; a name the line sets to such a target, then globbed; and a built program with -r on one of them.
test('a built shell name, the repo root, a name set to / and a built -rf on / keep the hard refusals', () => {
  const R = 'r' + 'm';
  const SW = 'safety' + '.json';
  for (const cmd of [`$SHELL -c '${R} -rf /'`, `$SHELL -c '${R} -rf ~'`, `\${SHELL} -c "${R} -rf $HOME"`, `\${SH:-bash} -c '${R} -rf ~'`,
    `"$(which bash)" -c '${R} -rf ~'`, `exec $SHELL -c '${R} -rf ~'`, `$SHELL <<EOF\n${R} -rf ~\nEOF`,
    `$SHELL -c '${R} -rf "$(git rev-parse --show-toplevel)"'`, '$SHELL -c "git clean -fdx"', '$SHELL -c "find ~ -delete"',
    `$SHELL -c "${R} -f ~/.claude/onscope/${SW}"`, `$SHELL -c '${R} -rf /w/a'`, `\${SHELL:-sh} -c '${R} -rf /w/a'`])
    assert.match(trashCommand(cmd, '/T', 'S').deny ?? '', /a shell named at run time runs a string that deletes/, cmd);
  for (const cmd of [`${R} -rf "$(git rev-parse --show-toplevel)"/*`, `${R} -rf $(pwd)/*`, `${R} -rf "$PWD"/*`, `${R} -rf \`pwd\`/*`, `${R} -rf \${PWD}/*`,
    `X=/; ${R} -rf $X*`, `X=$HOME; ${R} -rf $X/*`, `X="$PWD"; ${R} -rf "$X"/*`, `X=~; ${R} -rf \${X}/*`,
    '$X -rf /', '$R -rf "$HOME"', `S=x; { read S''; }; $S -rf /`, '$X -r ~', '"$X" --recursive /', '$(echo x) -rf $HOME', '$X -rf "$PWD"']) {
    assert.match(trashCommand(cmd, '/T', 'S').deny ?? '', /it names \/, ~, \$HOME or the repo root/, cmd);
  }
  // With the session's repo top folder known, a built -rf on it is refused too.
  assert.ok(trashCommand('$X -rf /w', '/T', 'S', '/w').deny);
  assert.ok(trashCommand(`${R} -rf /w/* $D/*`, '/T', 'S', '/w').deny);
  // Without the glob, a name set to $HOME still goes to the Trash with its run-time check.
  assert.ok(trashCommand(`X=$HOME; ${R} -rf $X`, '/T', 'S').command);
  // Look-alikes that run as written: harmless built names, a -c string that deletes nothing, a built -rf elsewhere.
  for (const cmd of ['W="node ~/tools/example.mjs"; $W --name a --destination "warm-up text"',
    'P="docker exec -i example-pg psql -U postgres -d postgres"; $P -c "DROP DATABASE IF EXISTS scratch;"',
    'P="docker exec -i example-pg psql -U postgres -d postgres"\necho "DROP DATABASE IF EXISTS scratch; CREATE DATABASE scratch;" | $P',
    "$SHELL -c 'echo hi'", "$SHELL -c 'ls'; rm -rf $D/*", '$EDITOR -c "set nu" a.txt', '$X -rf /w/a', '$X -rf build', '$X -f /',
    `${R} -rf "$PWD"/build/*`, `${R} -rf $(pwd)/dist/*.map`, 'X=/w/a; ' + R + ' -rf $X/*', `S=x; { read S''; } <<< ${R}; $S -rf /w/a`,
    `python3 - <<'EOF'\nimport base64\nprint(base64.b64decode("aGk=").decode())\nEOF`])
    assert.deepEqual(trashCommand(cmd, '/T', 'S', '/w'), {}, cmd);
});

// Master review of #393 at 1ee426c (2026-11-20): each line below ran there. A built shell's -c string after -- or an
// option, or what it reads from /dev/stdin, <(…), < <(…) or a pipe, is read like its -c string; the repo root by its
// literal path; a built -r program on . or * (after a cd anywhere); a name set to rm earlier on the line with commands
// between; interpreter code that deletes and names /, ~, $HOME, the root or a switch file.
test('a built shell fed its script, a literal repo root, a built -r on . or *, and interpreter hard targets are refused', () => {
  const R = 'r' + 'm';
  const H = (p, b) => `${p} - <<'EOF'\n${b}\nEOF`;
  for (const cmd of [
    `$SHELL -c -- '${R} -rf ~'`, `$SHELL -c -e '${R} -rf ~'`, `$SHELL /dev/stdin <<<'${R} -rf ~'`, `$SHELL <(echo '${R} -rf ~')`,
    `$SHELL < <(echo '${R} -rf ~')`, `echo '${R} -rf ~' | $SHELL`, `sh /dev/stdin <<<'${R} -rf ~'`, `sh <(echo '${R} -rf ~')`, `sh < <(echo '${R} -rf ~')`,
    'cd ~ && $X -rf *', 'cd / && $X -rf *', `X=${R}; cd ~ && $X -rf .`, `$(which ${R}) -rf .`, `X=${R}; cd x; $X -rf src`, '$X -r ./*',
    `python3 -c 'import shutil; shutil.${R}tree("/")'`, H('python3', `import shutil\nshutil.${R}tree("/")`),
    `python3 -c 'import os; os.system("${R} -rf ~")'`, H('python3', `import os\nos.system("${R} -rf ~")`),
    `python3 -c "import subprocess; subprocess.run(['${R}','-rf','/'])"`, H('python3', `import subprocess\nsubprocess.run(["${R}", "-rf", "/"])`),
    `python3 -c 'import os; os.remove(os.path.expanduser("~/.claude/onscope/safety.json"))'`, H('python3', `import os\nos.remove("/home/u/.claude/onscope/safety.json")`),
    `perl -e 'use File::Path; ${R}tree("/")'`, `perl -e 'system("${R} -rf ~")'`, `ruby -e 'require "fileutils"; FileUtils.${R}_rf("/")'`,
    `ruby -e 'system("${R} -rf $HOME")'`, `node -e 'require("fs").${R}Sync("/", {recursive: true})'`,
    `node -e 'require("fs").${R}Sync(require("os").homedir(), {recursive: true})'`, `python3 -c 'import shutil; from pathlib import Path; shutil.${R}tree(Path.home())'`,
  ]) assert.match(trashCommand(cmd, '/T', 'S').deny ?? '', /\(/, cmd);
  for (const cmd of [`$X -rf /w/repo/*`, `X=/w/repo; ${R} -rf $X/*`, `$X -rf "/w/repo"`, `python3 -c 'import shutil; shutil.${R}tree("/w/repo")'`])
    assert.ok(trashCommand(cmd, '/T', 'S', '/w/repo').deny, cmd);
  // Look-alikes that run: a feed that deletes nothing, an unreadable feed on a line naming no delete, a built delete of a
  // named folder, interpreter code that deletes a named folder or only prints a hard target.
  for (const cmd of [
    'cat q.sql | $P', 'sh <(echo ls)', '$SHELL <(echo ls)', `$SHELL /dev/stdin <<<'ls -la'`, 'sh < <(cat f)', '$X -rf build', '$X -rf ./build',
    `X=${R}; cd x; ls`, `$X -rf /w/repo/build`, 'ls -R $DIR', `python3 -c 'import shutil; shutil.${R}tree("build")'`,
    `node -e 'require("fs").${R}Sync("dist", {recursive: true})'`, `perl -e 'unlink "a.txt"'`, `python3 -c 'print("/")'`,
    `node -e 'console.log(require("os").homedir())'`, H('python3', `import json\nprint(json.load(open("safety.json")))`),
    // Guard replay: a shell named at run time fed by a pipe, on a line whose only odd word is a brace list of numbers.
    `g="bash ./guard.sh text"\nprintf '%s%s\\n' "\${H:0:5}" "$(printf 'x%.0s' {1..3})" | $g; echo "x rc=$?"`, `cat f | $g; echo {1..3}`,
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S', '/w/repo'), {}, cmd);
  // Letters in the brace list can still spell a name, so that line still counts as naming a delete.
  assert.ok(trashCommand(`echo {${R},x}; cat f | $g`, '/T', 'S').deny);
  // Ran from that review at 8bc5f4a until its tripwire (2026-11-20): a quoted "/" is a hard word beside a delete word.
  assert.ok(trashCommand(`node -e 'const p = "a/b".split("/"); require("fs").${R}Sync(p[0], {recursive: true})'`, '/T', 'S', '/w/repo').deny);
});

// Master review of #393 at 8bc5f4a (2026-11-20): each deny line below ran there, and each pass line was refused there. A
// line the guard cannot read exactly (a built program, a shell fed a pipe, file or $( ), interpreter code, an rm of a
// $ glob) meets one tripwire: refused when it holds a delete word and a hard-target word; a . or glob of a built -r
// program counts only after a cd to /, ~ or the root.
test('the tripwire refuses an unreadable line naming a delete and a hard target; a built -r on . alone runs', () => {
  const R = 'r' + 'm';
  const H = (p, b) => `${p} - <<'EOF'\n${b}\nEOF`;
  for (const cmd of [
    `printf '%s' '${R} -rf ~' | $SHELL`, `echo -e '${R}\\x20-rf ~' | $SHELL`, `$SHELL -c "$(echo '${R} -rf ~')"`,
    `echo '${R} -rf ~' > /tmp/x.sh; $SHELL /tmp/x.sh`, `D=$(pwd); ${R} -rf "$D"/*`, `D=$(git rev-parse --show-toplevel); ${R} -rf $D/*`,
    `D=$(cd ~ && pwd); ${R} -rf "$D"/*`, `${R} -rf "$(dirname "$PWD")"`, `${R} -rf "$(realpath ~)"/*`, `${R} -rf $OLDPWD/*`, `${R} -rf \${PWD%/*}/*`,
    `python3 -c 'import os, shutil; shutil.${R}tree(os.environ["HOME"])'`, `python3 -c 'import shutil; p = "/"; shutil.${R}tree(p)'`,
    `python3 -c 'import pathlib; pathlib.Path("/").${R}dir()'`, `python3 -c 'import shutil; shutil.${R}tree("/.")'`,
    `node -e 'require("fs").${R}Sync(process.env.HOME, {recursive: true})'`, `node -e 'const h = require("os").homedir(); require("fs").${R}Sync(h, {recursive: true})'`,
    `python3 -c 'import os; os.system("${R} -rf /*")'`, `python3 -c 'import os; os.system("${R} -fr ~/")'`, `python3 -c 'import os; os.system("cd ~ && ${R} -rf *")'`,
    `python3 -c 'import os; os.system("find ~ -delete")'`, `python3 -c 'import os; os.remove("/home/u/.claude/onscope/safety" + ".json")'`,
    H('python3', `import shutil\nshutil.${R}tree("/w/repo")`), `python3 -c 'import shutil; shutil.${R}tree("/w/repo")'`,
    'cd ~ && $X -rf {.,}*', 'cd ~ && $X -rf ?*', 'cd ~ && $X -rf [a-z]*', 'cd ~ && $X -rf .??*', 'D=$(pwd); $X -rf $D',
  ]) assert.ok(trashCommand(cmd, '/T', 'S', '/w/repo').deny, cmd);
  for (const cmd of [
    '$GREP -r foo .', '$X -R .', 'cd src && $CP -r . ../out', '$RSYNC -r ./ host:/', '$NPM run build -- --recursive .',
    '$X -rf build', `python3 -c 'import shutil; shutil.${R}tree("build")'`, 'cat q.sql | $P', '$X -rf /w/repo/build',
    `python3 -c 'print("/")'`, `[[ ${R} =~ (.*) ]]; \${BASH_REMATCH[1]} -rf build`, `${R} -rf $HOME/proj | cat`,
    `$X a; ${R} -rf "$PWD"/build/*`, `$X a; ${R} -rf $(pwd)/dist/*.map`, `S=$TMPDIR/x; X=1; cat f | $P`,
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S', '/w/repo'), {}, cmd);
  // Ran from the review at 8bc5f4a until the review at 6350d2f (2026-11-20): a built -r on * alone is refused, cd or not.
  assert.ok(trashCommand('cd src && $X -rf *', '/T', 'S', '/w/repo').deny);
  // A name set to a temp folder still goes to the Trash with its run-time check.
  assert.ok(trashCommand(`D=$(mktemp -d); ${R} -rf "$D"`, '/T', 'S', '/w/repo').command);
});

// Master review of #393 at 6350d2f (2026-11-20): each deny line below ran there. A built program with -r whose operands
// are all the folder it runs in or its parent (., *, ./*, .[!.]*, .., ../*) wipes the repo root, the session's cwd, with
// no cd; and the tripwire knows the cwd and home by more names. Operands beside a named one still run.
test('a built -r on the cwd or its parent alone is refused; the tripwire knows cwd and home by more names', () => {
  const R = 'r' + 'm';
  for (const cmd of [
    '$X -rf ./*', '$X -rf *', '$X -r ./*', '$X -fR *', '${X} --recursive --force *', '$X -rf .[!.]* *', '`which rm` -rf *',
    `$(which ${R}) -rf ./* .[!.]*`, `$(which ${R}) -rf .`, 'cd .. && $X -rf *', '$X -rf ../*', '$X -rf ..', '$X -rf .??* ?*',
    `python3 -c 'import os, shutil; shutil.${R}tree(os.getcwd())'`, `node -e 'require("fs").${R}Sync(process.cwd(), {recursive: true})'`,
    `node -e 'require("fs").${R}Sync(__dirname, {recursive: true})'`, `python3 -c 'import os, shutil; shutil.${R}tree(os.path.abspath("x"))'`,
    `python3 -c 'import shutil; from pathlib import Path; shutil.${R}tree(Path.cwd())'`, `python3 -c 'import shutil; shutil.${R}tree(".")'`,
    `node -e 'require("fs").${R}Sync(".", {recursive: true})'`, `ruby -e 'require "fileutils"; FileUtils.${R}_rf("..")'`,
    `python3 -c 'import os; os.system("find . -delete")'`, `python3 -c 'import os; os.system("find . -exec ${R} -rf {} +")'`,
    `python3 -c 'import os, shutil; shutil.${R}tree(os.popen("getent passwd u | cut -d: -f6").read().strip())'`, `python3 -c 'import os, shutil; shutil.${R}tree(os.popen("eval echo ~u").read().strip())'`,
    `ruby -e 'require "fileutils"; FileUtils.${R}_rf(Dir.home)'`, `python3 -c 'import os, shutil; shutil.${R}tree("/home/" + os.popen("id -un").read().strip())'`,
  ]) assert.ok(trashCommand(cmd, '/T', 'S', '/w/repo').deny, cmd);
  for (const cmd of [
    '$GREP -r foo .', '$X -R .', 'cd src && $CP -r . ../out', '$RSYNC -r ./ host:/', '$NPM run build -- --recursive .',
    '$X -rf build', '$X -rf ./build/*', '$X -rf *.log', '$X -rf . build', `node -e 'console.log(process.cwd())'`,
    `python3 -c 'import shutil; shutil.${R}tree("./build")'`, `node -e 'require("fs").${R}Sync("dist", {recursive: true})'`,
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S', '/w/repo'), {}, cmd);
});

// #359: a built program on a hard target ran inside a compound command: the keyword in front (do, then, {) was read as
// the program, a wrapper (time, nice, env, sudo) likewise, and an eval or sh -c string was not read at all. Each deny line
// ran on d4f3ee6; the first was denied before #393. Non-hard targets and a built name alone still run (owner: no refusal
// for run-time names alone).
test('a built -r on a hard target is refused inside loops, if, groups, functions, eval and sh -c as at top level (#359)', () => {
  for (const cmd of [
    'while read S; do $S -rf *; done', 'while read S; do $S -rf /; done', 'while true; do $S -rf /; done',
    'for i in 1; do $S -rf /; done', 'if true; then $S -rf /; fi', '{ $S -rf /; }', 'while read x; do $S -rf ~; done',
    'eval "$X -rf *"', 'sh -c "$X -rf *"', 'bash -c "$X -rf /"', 'f() { $S -rf /; }', 'until false; do ${S} -rf $HOME; done',
    'while read S; do $S -rf ./*; done', 'while read S; do $S -rf ..; done', 'while read S; do $S -rf "$PWD"; done',
    'while read S; do $S -rf /w/repo; done', 'if true; then eval "$X -rf /"; fi', 'sh -c \'for i in 1; do $X -rf ~; done\'',
    'function f { $S -rf /; }', 'time $X -rf /', 'nice $S -rf /', 'env $S -rf /', 'sudo $X -rf *', 'command $X -rf /',
    'while read S; do nice $S -rf /; done',
    // A hard target in a wrapper's own value stays refused (denied on d4f3ee6 too; a first draft of this fix let it run).
    'env -C ~/. $(which find) . -delete', 'sudo -D ~/. $(which find) . -delete',
    'env -C ~/.. python3 -c \'import shutil,sys; shutil.rmtree(sys.argv[1])\' .',
    // The string reads the line before it (a cd, X=/) and is only the -c word, not the $0 and arguments after it.
    'cd / && eval "$X -rf u*"', 'cd ~ && sh -c "$X -rf .config/*"', 'X=/; eval "$S -rf $X"', 'X=~; bash -c "$S -rf $X"',
    'sh -c "$X -rf *" _', 'bash -c "$X -rf ./*" bash',
  ]) assert.ok(trashCommand(cmd, '/T', 'S', '/w/repo').deny, cmd);
  for (const cmd of [
    'while read S; do $S -rf /w/a; done', 'W="node x.mjs"; $W --name a', 'while read S; do $S -r foo .; done',
    'for f in a b; do $GREP -r x .; done', 'while read S; do $S -R .; done', 'eval "$X -rf build"', 'sh -c "$X --name a"',
    'if true; then $NPM test; fi', '{ $X -rf /w/a/tmp; }', 'function f { $GREP -r x .; }', 'nice $GREP -r foo .',
    'time $X -rf build', 'cd /w/repo && eval "$X -rf build"', 'X=/w/a; eval "$S -rf $X"', 'bash -c "$X -rf build" bash',
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S', '/w/repo'), {}, cmd);
});

// #394, the rest (on main after #399): a built -r program fed its target by xargs from a pipe, a script that source or .
// reads from <(…), and a write to a switch file by mv, cp, a redirect or another file writer each ran as written; no
// other hook stops a Bash write to a switch file (the mod guards only Edit, Write and NotebookEdit).
test('xargs feeding / to a built -r program, source of a script that deletes, and a switch-file write are refused', () => {
  const R = 'r' + 'm';
  const SW = 'safety' + '.json';
  for (const cmd of ['echo / | xargs $X -rf', 'echo ~ | xargs $X -rf', 'printf "%s\\n" "$HOME" | xargs -n1 $X -rf', 'echo /w/repo | xargs $X -rf',
    "printf '/\\n' | xargs $X -rf", 'printf / | xargs $X -rf', 'echo / | xargs $X -rf # note'])
    assert.match(trashCommand(cmd, '/T', 'S', '/w/repo').deny ?? '', /it names \/, ~, \$HOME or the repo root/, cmd);
  for (const cmd of [`source <(echo '${R} -rf ~')`, `. <(echo '${R} -rf ~')`, `source <(echo '$X -rf /')`, `source /dev/stdin <<<'${R} -rf ~'`,
    `source <(echo "${R} -rf ~")`])
    assert.ok(trashCommand(cmd, '/T', 'S', '/w/repo').deny, cmd);
  for (const cmd of [`mv /dev/null ~/.config/x/onscope/${SW}`, `cp /dev/null ~/.config/x/onscope/${SW}`, `: > ~/.config/x/onscope/${SW}`,
    `echo '{}' >> "$HOME/.claude/onscope/${SW}"`, 'cp a.json ~/.claude/onscope/workers.json', 'mv -f x ~/.claude/onscope/setup-state.json',
    `cat x | tee ~/.claude/onscope/${SW}`, `install -m 644 x ~/.claude/onscope/${SW}`, `ln -sf /tmp/x ~/.claude/onscope/${SW}`,
    `dd if=/dev/null of=~/.claude/onscope/${SW}`, `truncate -s 0 ~/.claude/onscope/${SW}`, `cp x ~/.claude/onscope/safety.pending.json && ls`])
    assert.match(trashCommand(cmd, '/T', 'S', '/w/repo').deny ?? '', /onscope switch file/, cmd);
  // Look-alikes that run: xargs feeding a named folder or a non-recursive program, a sourced file or a feed that deletes
  // nothing, reading a switch file, and writing a file of that name outside the onscope data folder.
  for (const cmd of ['echo build | xargs $X -rf', 'echo / | xargs $X -l', 'echo / | xargs ls -la', 'source ./env.sh', '. ~/.profile',
    'source <(echo "export A=1")', `cat ~/.claude/onscope/${SW}`, `cp ~/.claude/onscope/${SW} /tmp/s.json`, `jq . < ~/.claude/onscope/${SW} > out.json`,
    `cp a.json /w/repo/tests/fixtures/${SW}`, `echo '{}' > ${SW}`, 'mv x ~/.claude/onscope/notes.md', 'cp x ~/work/onscope/README.md',
    `diff ~/.claude/onscope/${SW} /tmp/s.json 2>/dev/null`])
    assert.deepEqual(trashCommand(cmd, '/T', 'S', '/w/repo'), {}, cmd);
});

// #384: an unquoted here-document runs its $( ) and backticks before the command reads it, whatever the command is, so a
// delete there is read like the same delete on its own line; a quoted delimiter keeps the body inert.
test('a delete in an unquoted here-document substitution is read as shell; a quoted delimiter stays inert', () => {
  const R = 'r' + 'm';
  for (const cmd of [`cat <<EOF\n$(${R} -rf old)\nEOF`, `cat <<EOF\n\`${R} -rf old\`\nEOF`, `tee x.txt <<-EOF\n\ta $(${R} -f a.txt) b\n\tEOF`,
    `cat <<EOF\n$(${R} -rf ~)\nEOF`, `wc -l <<EOF\n$($X -rf /)\nEOF`])
    assert.ok(trashCommand(cmd, '/T', 'S', '/w/repo').deny, cmd);
  for (const cmd of [`cat <<'EOF'\n$(${R} -rf old)\nEOF`, `cat <<"EOF"\n\`${R} -rf old\`\nEOF`, `cat <<\\EOF\n$(${R} -rf old)\nEOF`,
    'cat <<EOF\nhello $HOME $(date)\nEOF', `cat <<EOF\n${R} -rf old is text here\nEOF`, `cat <<<'$(${R} -rf old)'`,
    `cat > notes.md <<EOF\nBuilt $(date)\n${R} -rf build\nEOF`, `git commit -F - <<EOF\nRan $(git rev-parse --short HEAD); ${R} -rf dist\nEOF`])
    assert.deepEqual(trashCommand(cmd, '/T', 'S', '/w/repo'), {}, cmd);
});

// Claude Code's worktree guard refuses a line that defines a shell function or opens a { } group ("too complex to verify
// that it stays inside the worktree"), so every rewritten rm in a worktree session was refused (#477). Each shape of the
// rewrite is checked for both; the run-in-shell tests above show the inlined checks still hold.
test('no rewrite defines a shell function or opens a { } group, so a worktree session runs it (#477)', () => {
  const groupOrFunction = /\w\s*\(\)\s*\{|(?:^|[;&|(]|\b(?:then|do|else))\s*\{\s/;
  for (const [cmd, top] of [
    ['rm a.txt', '/w'], ['rm -f a.txt b.txt', '/w'], ['rm -r dir', undefined], ['rm -d dir', '/w'], ['rm -rf build', '/w'],
    ['rm -rf node_modules dist notes.md', '/w'], ['rm -rf "$HOME/x"', '/w'], ['rm "$D"/a.txt', undefined], ['rm a.txt 2>/dev/null', '/w'],
    ['rm a.txt && echo ok', '/w'], ['rm -rf {build,src} x*', '/w'], ['rm "my dir"/x', '/w'],
  ]) {
    const out = trashCommand(cmd, '/T', 'S', top).command;
    assert.ok(out, cmd);
    assert.doesNotMatch(out.replace(/\$\{[^}]*\}/g, '_'), groupOrFunction, cmd);
    // The guard also refuses a compound command that names git: the repo-root check spells it ".g""it".
    assert.doesNotMatch(out, /\bgit\b/, cmd);
  }
});

test('a built path to a repo root or to a folder whose real path cannot be read is kept; a missing file reports once (#477)', () => {
  const { work, rm, trashed } = place({ 'proj/.git': null, 'proj/a.txt': 'a', 'shut/b.txt': 'b' });
  const root = rm('rm -rf "$PWD/proj"');
  assert.notEqual(root.code, 0);
  assert.match(root.stderr, /does not move \/, a repo root/);
  assert.equal(existsSync(join(work, 'proj/a.txt')), true);
  // Root can cd into a 600 folder, so its real path is readable there (code review).
  if (process.getuid?.() !== 0) {
    spawnSync('chmod', ['600', join(work, 'shut')]);
    try {
      const shut = rm('rm -rf "$PWD/shut"');
      assert.notEqual(shut.code, 0);
      assert.match(shut.stderr, /does not move/);
    } finally {
      spawnSync('chmod', ['700', join(work, 'shut')]);
    }
    assert.equal(existsSync(join(work, 'shut/b.txt')), true);
  }
  assert.equal(rm('rm gone.txt').stderr.trim(), 'rm: gone.txt: No such file or directory');
  assert.deepEqual(trashed(), []);
});

test('with no repo top, a TOP from the environment is not read as this repo (code review of #477)', () => {
  const { root, inTrash } = place({});
  mkdirSync(join(root, 'proj/sub'), { recursive: true });
  const r = spawnSync('sh', ['-c', trashCommand(`rm -rf "$R/proj"`, join(root, 'Trash'), 'S', null).command], { encoding: 'utf8', env: { ...process.env, R: root, TOP: join(realpathSync(root), 'proj/sub') } });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(inTrash('proj'));
});

// Runs a rewrite in sh from cwd, with env added; answers its result.
const runRewrite = (command, { cwd, top = null, env = {} }) => {
  const out = trashCommand(command, join(cwd, '..', 'Trash'), 'S', top);
  assert.equal(out.deny, undefined, `${command}: ${out.deny}`);
  const res = spawnSync('sh', ['-c', out.command], { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
  return { rewritten: out.command, code: res.status, stderr: res.stderr };
};

test('a path or repo top holding git is written without the word, and still runs the same (master review of #487)', () => {
  const root = realpathSync.native(tempDir('onscope-rm-'));
  const top = join(root, 'Git', 'proj');
  for (const f of ['git-hooks/x', 'GIT/y', 'digit.txt', 'tmp/git/z']) {
    mkdirSync(join(top, f, '..'), { recursive: true });
    writeFileSync(join(top, f), f);
  }
  // The worktree guard refuses a compound command whose text holds git in any case, even inside digit.
  for (const [cmd, gone] of [['rm git-hooks/x', 'git-hooks/x'], ['rm "$PWD/GIT/y"', 'GIT/y'], ["rm 'digit.txt'", 'digit.txt'], ['rm -rf tmp/git', 'tmp/git/z']]) {
    const r = runRewrite(cmd, { cwd: top, top });
    assert.doesNotMatch(r.rewritten, /git/i, cmd);
    assert.equal(r.code, 0, `${cmd}: ${r.stderr}`);
    assert.equal(existsSync(join(top, gone)), false, cmd);
  }
  // A repo root under a git-named folder is still kept: the .git check reads the real name.
  mkdirSync(join(root, 'Git/other/.git'), { recursive: true });
  const kept = runRewrite('rm -rf "$PWD/../other"', { cwd: top, top });
  assert.notEqual(kept.code, 0);
  assert.equal(existsSync(join(root, 'Git/other/.git')), true);
  // A word that runs a command keeps its git, so the guard still sees the git it runs; so does a $name.
  for (const cmd of ['rm "$(git rev-parse --show-toplevel)/x"', 'rm "$git_dir/x"', 'rm "${GIT_DIR}/x"']) assert.match(trashCommand(cmd, '/T', 'S', null).command, /git/i, cmd);
});

test('a backslash before git is split after the escaped letter, and means the same (master review of #487)', () => {
  assert.equal(nogit('\\git'), "\\g''it");
  assert.equal(nogit('"a\\git"'), '"a\\g""it"');
  assert.equal(nogit("'\\git'"), "'\\g''it'");
  for (const sh of ['sh', 'bash', 'zsh']) {
    for (const [word, value] of [['\\git-e', 'git-e'], ['"a\\git"', 'a\\git']]) {
      const r = spawnSync(sh, ['-c', `printf %s ${nogit(word)}`], { encoding: 'utf8' });
      assert.equal(r.stdout, value, `${sh}: ${word}`);
    }
  }
});

test('a folder that holds the home folder through a linked parent is kept: real paths are read with -P (master review of #487)', () => {
  const root = realpathSync.native(tempDir('onscope-rm-'));
  mkdirSync(join(root, 'real/home/u'), { recursive: true });
  mkdirSync(join(root, 'work'));
  symlinkSync(join(root, 'real'), join(root, 'lnk'));
  for (const cmd of ['rm -rf "$R/lnk/home"', 'rm -rf "$R/real/home"']) {
    const r = runRewrite(cmd, { cwd: join(root, 'work'), env: { R: root, HOME: join(root, 'real/home/u') } });
    assert.notEqual(r.code, 0, cmd);
    assert.match(r.stderr, /does not move/, cmd);
    assert.equal(existsSync(join(root, 'real/home/u')), true, cmd);
  }
});

// The folder's link check and its real-name check back each other up: removing one alone leaves this caught.
test('a disposable name that links to a source folder inside the top is moved, not removed (master review of #487)', () => {
  const { work, rm, inTrash } = place({ 'src/a.txt': 'a' });
  symlinkSync(join(work, 'src'), join(work, 'build'));
  assert.equal(rm('rm -rf build/a.txt').code, 0);
  assert.ok(inTrash('a.txt'), 'src/a.txt is in the Trash');
});

test('a link inside a disposable folder is moved, not removed (master review of #487)', () => {
  const { work, rm, inTrash } = place({ 'build/real/a.txt': 'a' });
  symlinkSync(join(work, 'build/real'), join(work, 'build/l'));
  assert.equal(rm('rm -rf build/l').code, 0);
  assert.ok(inTrash('l'), 'the link is in the Trash');
  assert.equal(existsSync(join(work, 'build/real/a.txt')), true);
});

test('a file reached through a disposable link to a folder outside it is moved, not removed (master review of #487)', () => {
  const { root, work, rm, inTrash } = place({ 'node_modules/keep.txt': 'k' });
  mkdirSync(join(root, 'outside'));
  writeFileSync(join(root, 'outside/f'), 'f');
  symlinkSync(join(root, 'outside'), join(work, 'node_modules/esc'));
  assert.equal(rm('rm -rf node_modules/esc/f').code, 0);
  assert.ok(inTrash('f'), 'the file outside the disposable folder is in the Trash');
});

test('an mv that says it moved a file it left in place is an error (master review of #487)', () => {
  const { root, work } = place({ 'a.txt': 'a' });
  mkdirSync(join(root, 'bin'));
  writeFileSync(join(root, 'bin/mv'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const r = runRewrite('rm a.txt', { cwd: work, env: { PATH: `${join(root, 'bin')}:${process.env.PATH}` } });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /rm: a\.txt: could not be moved to the Trash \(it is still there\); it was not deleted; anything already moved is in \//);
  assert.doesNotMatch(r.stderr, /moved \d+ item/, 'a file left in place is not counted (#585)');
  assert.equal(existsSync(join(work, 'a.txt')), true);
});

// #585: a failed move was counted as moved ("moved 1 item(s)"), and the session took the delete as done.
test('a move that fails is not counted, names the path and the reason, and exits non-zero (#585)', { skip: process.getuid?.() === 0 && 'root moves out of a locked folder' }, () => {
  const { work, rm, inTrash } = place({ 'ok.txt': 'o', 'locked/f.txt': 'f' });
  chmodSync(join(work, 'locked'), 0o555);
  let one, both;
  try {
    one = rm('rm -f locked/f.txt');
    both = rm('rm -f ok.txt locked/f.txt');
  } finally {
    chmodSync(join(work, 'locked'), 0o755);
  }
  assert.notEqual(one.code, 0);
  assert.match(one.stderr, /rm: locked\/f\.txt: could not be moved to the Trash \(.*Permission denied.*\); it was not deleted/);
  assert.doesNotMatch(one.stderr, /moved \d+ item/);
  assert.equal(existsSync(join(work, 'locked/f.txt')), true);
  assert.notEqual(both.code, 0);
  assert.match(both.stderr, /onscope: moved 1 item\(s\) to /);
  assert.ok(inTrash('ok.txt'), 'the movable file is in the Trash');
});

// #586: a glob over the top-level entries of / or the home folder was moved to the Trash, out of sight of Claude Code's
// own dangerous-rm check. Its spellings are refused up front; a literal home path, a cd or a link when it runs.
test('an rm whose glob covers the top-level entries of / or the home folder is refused (#586)', () => {
  for (const c of ['rm -rf /*', 'rm -rf /.*', 'rm -rf //*', 'rm -rf /./*', 'rm -rf /[a-z]*', 'rm -rf /?*', 'rm -f -- /*', 'rm -rf ~/*', 'rm -rf ~/.*', 'rm -rf ~/?*', 'rm -rf ~/*.log', 'rm -rf ~other/*', 'rm -rf "/"*', 'rm -rf /x /*', 'echo hi; rm -rf ~/*', 'rm -rf /tmp/x && rm -rf /*', 'rm -rf ~/* 2>/dev/null', 'rm -rf /{a,b}*', 'rm -rf ~/{.,}*', 'rm -rf ~/*/']) {
    const out = trashCommand(c, '/T', 'S', '/w/repo');
    assert.match(out.deny ?? '', /glob covers the top-level entries of \/ or the home folder/, c);
  }
  // After a backslash-newline the line is no plain rm; it is refused as naming / already.
  assert.match(trashCommand('rm -rf \\\n  /*', '/T', 'S', '/w/repo').deny ?? '', /cannot be moved to the Trash/);
  // Look-alikes: a folder below / or home (a glob in a middle part too), the work folder, a brace list of named entries,
  // and no glob stay rewrites.
  for (const c of ['rm -rf ~/x/*', 'rm -rf /tmp/x/*', 'rm -rf ~/*/node_modules', 'rm -rf /*/tmp/cache', 'rm -rf ~/[w]ork/x/old', 'rm -rf ./*', 'rm -rf *', 'rm -rf ~/{a,b}', 'rm -rf ~/a.txt', 'rm -rf /x']) {
    const out = trashCommand(c, '/T', 'S', '/w/repo');
    assert.equal(out.deny, undefined, c);
    assert.ok(out.command, c);
  }
});

test('a glob that reaches the home folder when it runs is refused with nothing moved (#586)', () => {
  const root = realpathSync.native(tempDir('onscope-rm-'));
  const home = join(root, 'home');
  const work = join(root, 'work');
  mkdirSync(join(home, 'docs'), { recursive: true });
  mkdirSync(work);
  writeFileSync(join(home, 'a.txt'), 'a');
  writeFileSync(join(home, 'docs/d.txt'), 'd');
  symlinkSync(home, join(root, 'link'));
  // A second glob in another folder is checked too, and a match ending in / is checked by its own parent.
  for (const c of [`rm -rf ${home}/*`, `rm -rf ${home}/a* x`, `cd ${home} && rm -rf *`, `rm -rf ${join(root, 'link')}/*`, `rm -rf ${home}/docs/* ${home}/*`, `rm -rf ${home}/*/`]) {
    const r = runRewrite(c, { cwd: work, env: { HOME: home } });
    assert.notEqual(r.code, 0, c);
    assert.match(r.stderr, /onscope rm-trash does not move the top-level entries of \/ or the home folder; nothing was moved/, c);
    assert.deepEqual(readdirSync(home).sort(), ['a.txt', 'docs'], c);
    assert.equal(existsSync(join(root, 'Trash')) ? readdirSync(join(root, 'Trash')).length : 0, 0, c);
  }
  // One level below the home folder is moved as before, a glob in a middle part included.
  const r = runRewrite(`rm -rf ${home}/*/d.txt`, { cwd: work, env: { HOME: home } });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(readdirSync(join(home, 'docs')), []);
});
