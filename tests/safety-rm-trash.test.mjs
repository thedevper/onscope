// The rm → Trash rewrite run in a real shell against temp folders. The pure rewrite is imported
// from scripts/delete-match.mjs, the matcher the mod uses; the hook wiring, the switch, the
// Trash target, the safety.json guard and the failure path are tested with `claude plugin test`
// in tests/mods/rm-trash.test.tsx.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from './helpers.mjs';
import { trashCommand } from '../scripts/delete-match.mjs';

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
  for (const cmd of ['rm -rf ~/build', 'rm -rf build*', 'rm -rf {build,src}']) assert.ok(trashCommand(cmd, '/T', 'S', '/w').command.includes('trash '), cmd);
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
    `python3 -c "import shutil; shutil.rmtree('x')"`, `python -c "import os; os.remove('a')"`, "perl -e 'unlink \"a\"'", `node -e "require('fs').rmSync('x', { recursive: true })"`, "ruby -e 'File.unlink(\"a\")'",
    'git clean -fen', 'git clean -f -e -n', 'git clean -fd --exclude -n', 'git -C sub clean -fdx', `osascript -e 'do shell script "rm -rf x"'`, 'caffeinate -i rm a', 'nice -n 5 rm a', 'stdbuf -o0 rm a',
    // Review probes, round 5: interpreters shelling out, code from a pipe, computed names, more wrappers.
    `python3 -c "import os; os.system('rm -rf x')"`, `python3 -c "import subprocess; subprocess.run(['rm', '-rf', 'x'])"`, `node -e "require('child_process').execSync('rm -rf x')"`,
    `perl -e 'system("rm", "a")'`, `ruby -e '\`rm a\`'`, `echo "import shutil; shutil.rmtree('x')" | python3`, `python3 - <<'EOF'\nimport os\nos.remove('a')\nEOF`, `python3 - <<'EOF'\nimport os\nos.system('rm -rf x')\nEOF`, 'cat s.js | node',
    'X=rm; $X a', 'busybox rm a', 'watch -n 1 rm a', 'watch "rm a"', 'parallel rm ::: a b', 'script -q /dev/null rm a',
    'find . -exec sh -c "rm $1" _ {} \\;', 'find . -exec mv {} /tmp \\;', 'find . -execdir python3 -c "import os; os.remove(1)" \\;',
  ];
  for (const cmd of forms) {
    const out = trashCommand(cmd, '/T', 'S');
    assert.equal(out.command, undefined, cmd);
    assert.match(out.deny ?? '', /cannot be moved to the Trash.*plain `rm <paths>`.*turn rm-trash off/s, cmd);
  }
  // A program name built at run time is denied with its own way out: write the name literally.
  for (const cmd of ['$(echo rm) a', '${RM:-rm} a', '`echo unlink` a', 'X=r; ${X}m -rf b']) {
    const out = trashCommand(cmd, '/T', 'S');
    assert.equal(out.command, undefined, cmd);
    assert.match(out.deny ?? '', /built at run time.*Write the program name literally.*turn rm-trash off/s, cmd);
  }
});

// Owner 2026-11-19: an rm whose paths are built from $ or `...` was denied ~200 times per Mac. It now goes to the
// Trash with each path read when it runs; one with an operator, a glob, a nested substitution or quote, or around a
// pipe or redirect is still denied, and so is a delete inside the substitution.
test('an rm with paths built from $ or `...` is moved to the Trash with a run-time check', () => {
  // The paths are read into "$@" before the rewrite sets any name of its own (T, D, i, rc, H, TOP).
  for (const cmd of ['rm -rf "$HOME/proj"', 'rm $FILE', 'rm $(cat list)', 'rm `cat list`', 'a && rm "$dir/file"', 'rm -rf "$(mktemp -d)"', 'echo hi; rm "${D}/x" "$1"', 'rm -rf "$R"/build 2>/dev/null', 'rm -rf ${BUILD_DIR}', 'rm "keep$i.txt"']) {
    const out = trashCommand(cmd, '/T', 'S', '/repo');
    assert.match(out.command ?? '', /\( set -o noglob; set --[^;]*; set \+o noglob; T=.*; for f in "\$@"; do if far "\$f"; then/, cmd);
  }
  for (const cmd of ['rm -rf ${S:-/}', 'rm -rf $S/*', 'rm "$X"{a,b}', 'rm "$(rm -rf x)"', 'rm "$(find . -delete)"', 'rm "$(echo "$X")"', 'rm `echo $X`', 'rm "$X" | tee log', 'rm $X > log', 'rm "$X" <<EOF\nx\nEOF']) {
    const out = trashCommand(cmd, '/T', 'S', '/repo');
    assert.equal(out.command, undefined, cmd);
    assert.ok(out.deny, cmd);
  }
});

// Words split as the shell splits them: a quoted part joined to more text is one path (on main, `rm "my dir"/x` moved
// "my dir" and /x).
test('a quoted part joined to more text is one rm path', () => {
  assert.match(trashCommand('rm "my dir"/x', '/T', 'S').command, /for f in "my dir"\/x; do trash/);
  assert.match(trashCommand("rm 'q'/x a", '/T', 'S').command, /for f in 'q'\/x a; do trash/);
});

test('commands that only mention rm are left alone', () => {
  for (const cmd of ['ls -la', 'npm rm left-pad', 'git rm --cached a.txt', 'git commit -m "rm old file"', 'echo rm a', 'grep -rn "rm -rf" .', 'git clean -n', 'git clean --dry-run -d', 'rmdir empty', 'make clean',
    'git clean -nd', 'git clean -n -e build', 'bash script.sh', 'python3 -c "print(1)"', 'rsync -a src/ dst/', 'find . -name x -print', `osascript -e 'display notification "hi"'`, "fish -c 'ls'", 'echo "rm a" > notes.txt',
    'find . -name "*.ts" -exec grep -l foo {} +', 'find . -type f -exec wc -l {} \\;', 'python3 -c "xs = [1]; xs.remove(1)"', 'cat data.json | node script.js', 'echo x | python3 tool.py', '$EDITOR notes.md']) {
    assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  }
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
test('a $ name that ends in rm is no delete; one glued to rm in the source still is', () => {
  const py = (body) => `python3 - <<'EOF'\n${body}\nEOF`;
  for (const cmd of [py('print("$term")'), py('print("$form")'), py('print("$name")'), py(`s = 'echo "$term"'`),
    py(`text = open("a.sh").read().replace('"$term"', '"$TERM"')`), 'echo "$term"', '$term --version', '"$form" --help', '$X "$term" a',
    '$EDITOR "$t"emp "$term"', 'echo "$te"; $term a']) {
    assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  }
  for (const cmd of [py('import os\nos.remove("$term")'), py('import shutil\nshutil.rmtree("$form")'), py('import subprocess\nsubprocess.run(["rm", "-rf", "$term"])'),
    py(`import os\nos.system('"$M"rm -rf "$term"')`), 'X=rm; $X -rf "$term"', 'X=rm; $X a', 'M=; "$M"unlink a', '$M"un"link a', '$te"rm" a', "$te\\rm a",
    '${X}rm a', '$1rm a', 'X=rm; $term a; $X b',
    // A $ program in a line whose other word is glued to a delete's name in the source.
    '$X "$M"unlink a', '$X $te\\rm a', 'X=$P"rm"; $X -rf a',
    // Glued by parts the word's text drops: $( ), ` `, $'…', and a line continuation before a quote.
    '$te$(:)rm -rf dir', '$te`:`rm -rf dir', "$te$'r'm -rf dir", "$te$''rm -rf dir", "$te$'\\x72'm -rf dir", "X=$te$'r'm; $X -rf dir",
    "X=$te$(:)rm; $X -rf dir", "$M$'un'link f", '$P\\\n"rm" -rf a', "$X -rf dir >$te$'r'm", "read X <<< $te$'r'm; $X -rf dir",`bash <<EOF\nX=$te$'r'm; $X -rf dir\nEOF`]) {
    assert.ok(trashCommand(cmd, '/T', 'S').deny, cmd);
  }
});

// #322: a python3 here-document that edits a source file with str.replace was denied as one that deletes: a
// JavaScript RE.exec( in its string made every string a shell line, and a ? in one read as a glob program.
test('a here-document whose string holds a method named exec reads as data; os.exec* still runs a shell line (#322)', () => {
  const py = (body) => `python3 - <<'EOF'\n${body}\nEOF`;
  const js = "const has = (v) => (RE.test(v) ? typeof m[RE.exec(v)[1]] === 'string' : existsSync(join(repo, v)));";
  for (const cmd of [py(`s = \"\"\"${js}\"\"\"`), py(`p = 'src/a.js'\ns = open(p).read()\ns = s.replace('${js}', '')\nopen(p, 'w').write(s)`), `node -e "/x/.exec('a ? b')"`]) {
    assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  }
  for (const cmd of [py('import os\nos.remove("a.js")'), py(`import os\nos.execvp('sh', ['sh', '-c', '$(echo r)m -rf x'])`), py(`import subprocess\nsubprocess.run('$(echo r)m -rf x', shell=True)`),
    // An .exec on anything that does not read as a regular expression may be a process module under another name.
    py(`import os as o\no.execvp('sh', ['sh', '-c', '$(echo r)m -rf x'])`), `node -e 'cp.exec("$(echo r)m -rf x")'`, `node -e 'x.execSync("$(echo r)m -rf x")'`,
    `node - <<'EOF'\nprocess.execve('/bin/sh', ['sh', '-c', '$(echo r)m -rf x'], process.env)\nEOF`]) {
    assert.match(trashCommand(cmd, '/T', 'S').deny ?? '', /here-document that deletes|one-liner that deletes|built at run time|built from \$/, cmd);
  }
});

// #329: a shell-out string glued to a name, with a tree delete's flags, runs that name as the program; its value is read
// at run time (os.environ), so even a name set to "ls" somewhere may hold rm.
test('a shell-out string built from a name, with tree delete flags, is denied (#329)', () => {
  for (const cmd of [`python3 -c 'import os, subprocess as s; a=os.environ["T"]; s.run(a + " -rf /w/x", shell=True)'`, "node -e 'x.execSync(`${a} -rf y`)'",
    `python3 -c 'import os; os.system(cmd + " -Rf x")'`, `python3 -c 'import os; os.system(f"{c} -delete")'`, `ruby -e 'system("#{c} -rf x")'`, `python3 -c 'import os; os.system(a + "-rf x")'`, `python3 -c 'import os, subprocess as s; a = "ls" if c else os.environ["T"]; s.run(a + " -rf x", shell=True)'`,
    `python3 -c 'import os; os.system("{} -rf x".format(a))'`, `python3 -c 'import os; os.system("%s -fr x" % a)'`, `perl -e 'system($a . " -rf x")'`,
    `python3 -c 'import os; os.system(a + f" -rf {p}")'`, `python3 -c 'import os; os.system(os.environ["T"] + " -rf x")'`, `python3 -c 'import os; os.system(f"{c} . -name z -delete")'`]) {
    assert.ok(trashCommand(cmd, '/T', 'S').deny, cmd);
  }
  // Other flags, a literal program, or a string no shell runs stay as they were.
  for (const cmd of [`python3 -c 'import subprocess as s; s.run(a + " -la", shell=True)'`, "node -e 'x.execSync(`ls ${a} -rf`)'",
    `python3 -c 'print(a + " -rf x")'`, `python3 -c 'import os; os.system(grep + " -r foo .")'`, `python3 -c 'import os; os.system(f"{ls} -R x")'`,
    `python3 -c 'import os; os.system(a + " --recursive x")'`, `python3 -c 'import os; os.system(f"{PY} -m pytest -rf")'`]) {
    assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  }
});

// #333: an argv or a joined list whose program is not a string (a name, os.environ["T"]) runs whatever that holds.
test('a process call list whose first item is not a string, with tree delete flags, is denied (#333)', () => {
  for (const cmd of [`python3 -c 'import os, subprocess as s; a=os.environ["T"]; s.run(" ".join([a, "-rf", "/w/x"]), shell=True)'`,
    `python3 -c 'import os, subprocess as s; s.run([os.environ["T"], "-rf", "/w/x"])'`, `python3 -c 'import os, subprocess as s; s.run([os.environ["T"], "-r", "-f", "/w/x"])'`,
    `ruby -e 'system([ENV["T"], "-rf", "x"].join(" "))'`, `python3 -c 'import subprocess as s; s.run([c, ".", "-delete"])'`,
    `node -e 'require("child_process").spawnSync(process.env.T, ["-rf", "x"])'`, `perl -e 'system($ENV{T}, "-rf", "x")'`, `ruby -e 'system(ENV["T"], "-rf", "x")'`,
    `python3 -c 'import os; os.execvp(os.environ["T"], ["t", "-rf", "x"])'`, `python3 -c 'import subprocess as s; s.run([f"{a}", "-rf", "x"])'`,
    `python3 -c 'import subprocess as s; s.run((a, "-rf", x))'`, `python3 -c 'import subprocess as s; s.run([a, "-r", x, "-f"])'`, `node -e 'require("child_process").execFileSync(a, ["-rf", x])'`]) {
    assert.ok(trashCommand(cmd, '/T', 'S').deny, cmd);
  }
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
test('pypy, lua and Rscript one-liners and noglob rm are read (#332)', () => {
  for (const cmd of [`pypy3 -c 'import os; os.system("rm -rf x")'`, `lua -e 'os.execute("rm -rf x")'`, `Rscript -e 'system("rm -rf x")'`, 'noglob rm -rf x']) {
    assert.ok(trashCommand(cmd, '/T', 'S').deny, cmd);
  }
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
test('a shell-out argv with --recursive --force, r"-rf" or a list sum is denied (#339)', () => {
  for (const cmd of [`python3 -c 'import os, subprocess as s; s.run([os.environ["T"], "--recursive", "--force", "/w/x"])'`,
    `python3 -c 'import os, subprocess as s; s.run([os.environ["T"], r"-rf", "/w/x"])'`,
    `python3 -c 'import os, subprocess as s; s.run([os.environ["T"]] + ["-rf", "/w/x"])'`]) {
    assert.ok(trashCommand(cmd, '/T', 'S').deny, cmd);
  }
  for (const cmd of [`python3 -c 'import subprocess as s; s.run([sys.executable] + ["-m", "pytest", "-rf"])'`, `python3 -c 'import subprocess as s; s.run([a, "--recursive", x])'`,
    `python3 -c 'import subprocess as s; s.run(["ls"] + ["-rf"])'`]) {
    assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  }
});

// #337, #339 review: chrt with no priority (chrt -o x), rm's own flags and name starts, f"" and a list sum after a string head.
test('chrt with no priority, rm flags that do not cut, --rec, f"-rf" and ["sudo"] + [T, "-rf"] are read (#337, #339 review)', () => {
  for (const cmd of ['chrt -o rm -rf /w/x', 'chrt --other rm -rf /w/x',
    `python3 -c 'import os, subprocess as s; s.run([os.environ["T"], r"-x", "-rf", "/w/x"])'`,
    `python3 -c 'import os, subprocess as s; s.run([os.environ["T"], "--no-preserve-root", "-rf", "/w/x"])'`,
    `python3 -c 'import os, subprocess as s; s.run([os.environ["T"], "--rec", "--force", "/w/x"])'`,
    `python3 -c 'import os, subprocess as s; s.run([os.environ["T"], f"-rf", "/w/x"])'`,
    `python3 -c 'import os, subprocess as s; s.run(["sudo"] + [os.environ["T"], "-rf", "/w/x"])'`]) {
    const r = trashCommand(cmd, '/T', 'S');
    assert.ok(r.command || r.deny, cmd);
  }
  assert.deepEqual(trashCommand(`python3 -c 'import subprocess as s; s.run([sys.executable, "-m", "pytest", "--rec"])'`, '/T', 'S'), {});
});

// #350: a program name built from $ inside an interpreter's string ("$t ??") is no delete when the string names none;
// one that names a delete still counts.
test('a python3 here-document string with $t and ?? is not a delete (#350)', () => {
  for (const cmd of [`python3 - <<'EOF'\nprint("$t ??")\nEOF`, `python3 - <<'EOF'\nprint("$test ?? x")\nEOF`]) {
    assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  }
  for (const cmd of [`python3 -c 'import os; os.system("c=rm; \${c:-x} -rf b")'`, `python3 - <<'EOF'\nimport os; os.system("$t ?? rm -rf b")\nEOF`]) {
    assert.ok(trashCommand(cmd, '/T', 'S').deny, cmd);
  }
});

// 2026-11-19: python3 and node code that edits a source file was denied when the text it replaces named a delete (rmSync,
// 'rm -rf …'). Its plain strings are cut out first; code that then cannot run a string, reach a process or look a name
// up holds only data, so only a delete in the code counts.
test('an interpreter edit whose delete words are only in its strings runs; code that can run a string is still read', () => {
  const R = 'r' + 'm';
  const here = (body, q = "'EOF'") => `python3 - <<${q}\n${body}\nEOF`;
  for (const cmd of [
    here(`p = 'a.mjs'\ns = open(p).read()\ns = s.replace("import { ${R}Sync } from 'node:fs'", "import { ${R}Sync, statSync } from 'node:fs'")\nopen(p, 'w').write(s)`),
    here(`p = 't.mjs'\ns = open(p).read()\ns = s.replace("'${R} -rf /a/b && ls'", "'${R} -rf /a/c && ls'")\nopen(p, 'w').write(s)`),
    here(`s = '''\nconst r = spawnSync("${R}", ["-rf", d])\n'''\nopen('a.mjs', 'a').write(s)`),
    `node -e "const fs=require('fs'); const p='a.mjs'; fs.writeFileSync(p, fs.readFileSync(p,'utf8').replace('${R}Sync(x)', '${R}Sync(y)'))"`,
    `node - <<'EOF'\nconst fs = require('fs')\nfs.writeFileSync('a.test.mjs', \`  run('${R} -rf "$d"')\n\`)\nEOF`,
    `python3 -c "print('${R} -rf /tmp/x')"`, `python3 -c 'print("$(${R} -rf /w/x)")'`,
  ]) assert.deepEqual(trashCommand(cmd, '/T', 'S'), {}, cmd);
  for (const cmd of [
    here(`import os\n# don't\nos.unlink('a')  # it's`), here(`import shutil\nshutil.${R}tree('/w/x')`), here(`__import__('shutil').${R}tree('/w/x')`),
    here(`import subprocess\nsubprocess.run('${R} -rf /w/x', shell=True)`), here(`import os\nos.posix_spawn('/bin/${R}', ['${R}', '-rf', '/w/x'], {})`),
    here(`import os\nf = f"{os.remove('a')}"`), here(`exec("import os; os.remove('a')")`),
    // An unquoted here-document's $( ) and `…` run in the shell first.
    here(`print("$(${R} -rf /w/x)")`, 'EOF'), here(`print("\`${R} -rf /w/x\`")`, 'EOF'),
    `node -e "require('fs')['${R}Sync']('/w/x')"`, `node -e "require('child_process').execSync('${R} -rf /w/x')"`,
    `node -e "const m='fs'; require(m).unlinkSync('a')"`, `node - <<'EOF'\nconst { $ } = require('zx'); $\`${R} -rf /w/x\`\nEOF`,
    // Security review: a quote in a comment, or in a JS regular expression or script-only comment, opens no string, so
    // the code after it is still read (each of these was cut out as a string and passed).
    `python3 -c 'import shutil # """\nshutil.${R}tree("/w/x")  # """'`, here(`import shutil\n# '''\nshutil.${R}tree('/w/x')\n# '''`),
    here(`import shutil\nx = 1 # '\\\nshutil.${R}tree('/w/x') #'`), here(`import shutil\nx = 1 # '\rshutil.${R}tree('/w/x') #'`),
    `node -e '/* " */ require("fs").${R}Sync("/w/x") /* " */'`, `node - <<'EOF'\nconst fs = require('fs'); const a = /'/; fs.${R}Sync('/w/x'); const b = /'/\nEOF`,
    `node - <<'EOF'\n<!-- \`\nrequire('fs').${R}Sync('/w/x')\n<!-- \`\nEOF`, `node - <<'EOF'\n// '${String.fromCharCode(0x2028)}require('fs').${R}Sync('/w/x') // '\nEOF`,
    `node - <<'EOF'\nif (1) /'/; require('fs').${R}Sync('/w/x'); /'/\nEOF`,
    // Code review: a member looked up by a name built in a string, and deletes by .rm( or a bare imported name.
    `node -e 'const fs = require("fs"); const k = "${R}Sync"; fs[k]("/w/x", { recursive: true })'`, `node -e 'const fs = require("fs"); fs[["${R}", "Sync"].join("")]("/w/x")'`,
    `node -e "require('fs').${R}('/w/x', { recursive: true }, () => {})"`, `node -e "const { ${R} } = require('fs/promises'); ${R}('/w/x')"`, `python3 -c "from os import remove; remove('/w/x')"`,
    // Review: a delete picked from the module's members by a name only a string holds.
    `node -e 'Object.values(require("fs")).find((f) => f.name === "${R}Sync")("/w/x", { recursive: true })'`, `node -e 'const fs = require("fs"); Object.entries(fs).find(([n]) => n === "${R}Sync")[1]("/w/x")'`,
    `node -e 'const fs = require("fs"); Object.getOwnPropertyDescriptor(fs, "${R}Sync").value("/w/x")'`, `node -e 'const m = new Map(Object.entries(require("fs"))); m.get("${R}Sync")("/w/x")'`,
  ]) assert.ok(trashCommand(cmd, '/T', 'S').deny, cmd);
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
test('a named list, slice, tuple sum or .concat joined to "-rf" is denied (#346)', () => {
  for (const cmd of [`python3 -c 'import os, subprocess as s; a=[os.environ["T"]]; s.run(a + ["-rf", "/w/x"])'`,
    `python3 -c 'import os, subprocess as s; a=[os.environ["T"], "y"]; s.run(a[:1] + ["-rf", "/w/x"])'`,
    `python3 -c 'import os, subprocess as s; s.run((os.environ["T"],) + ("-rf", "/w/x"))'`,
    `node -e 'const a = [process.env.T].concat(["-rf", "/w/x"]); require("child_process").execFileSync(a[0], a.slice(1))'`,
    `python3 -c 'import os, subprocess as s; a=[os.environ["T"]]; s.run([*a, "-rf", "/w/x"])'`]) {
    assert.ok(trashCommand(cmd, '/T', 'S').deny, cmd);
  }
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
  for (const cmd of ['S=rm; $S -rf /w/x', 'S="node x"; S=rm; $S -rf /w/x', "S=x; sh -c '$S rm -rf /w/a'", 'S=x | $S rm -rf /w/a', 'S=x & $S rm -rf /w/a',
    'false && S=x; $S rm -rf /w/a', 'echo; S=x; $S rm -rf /w/a', 'S=x; read S; $S rm -rf /w/a', 'S=x; . ./f; $S rm -rf /w/a', 'S=x; eval "$Y"; $S rm -rf /w/a',
    'IFS=:; S="rm:-rf"; $S /w/a', 'S="env"; $S rm -rf /w/a', 'S="xargs"; echo /w/a | $S rm -rf', 'S="r*"; $S -rf /w/a rm', 'S="node x"; $Sx --note rm -rf /w/a',
    // #341 review: the name bound under a spelling the text check cannot see.
    "TOOL=x; printf -v TO''OL %s rm; $TOOL -rf /w/a", 'TOOL=x; declare TO""OL=rm; $TOOL -rf /w/a', "S=x; read $'\\x53' <<< rm; $S -rf /w/a",
    `S=x; printf -v "$(printf '\\x53')" %s rm; $S -rf /w/a`, `S=x; \\eval "$(printf '\\x53=rm')"; $S -rf /w/a`, `S=x; trap "$(printf '\\x53=rm')" DEBUG; $S -rf /w/a`]) {
    assert.ok(trashCommand(cmd, '/T', 'S').deny, cmd);
  }
});
