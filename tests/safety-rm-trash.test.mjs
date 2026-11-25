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

// Code review of the 2026-11-26 trim: an rm after then, do, { or ! was deleted for good once the refusal went.
test('an rm after a shell keyword is moved to the Trash; the keyword stays', () => {
  const { work, rm, inTrash } = place({ docs: null, 'docs/x': 'x', 'a.log': 'a', 'b.log': 'b', c: 'c', d: 'd', e: 'e', f: 'f', g: 'g', h: 'h', i: 'i' });
  for (const c of ['if [ -d docs ]; then rm -rf docs; fi', 'for f in a.log b.log; do rm "$f"; done', '{ rm c; }',
    // Master review of the 2026-11-26 trim: if, while, until, else and elif too.
    'if rm e; then :; fi', 'while rm f; do break; done', 'until rm g; do :; done', 'if false; then :; else rm h; fi', 'if false; then :; elif rm i; then :; fi'])
    assert.equal(rm(c).code, 0, c);
  assert.notEqual(rm('! rm d').code, 0, '! still inverts the exit code');
  for (const f of ['docs', 'a.log', 'b.log', 'c', 'd', 'e', 'f', 'g', 'h', 'i']) {
    assert.equal(existsSync(join(work, f)), false, f);
    assert.ok(inTrash(f), f);
  }
});

// Owner 2026-11-26 (guard audit: 236 refusals in 30 days, none a real catch): a delete that is not a plain rm runs as
// written, nothing moved and nothing refused. The known limit is in docs/formats.md, "rm-trash".
test('a delete that cannot be rewritten runs as written', () => {
  const forms = [
    'sudo rm -rf src', '/bin/rm a.txt', '\\rm a.txt', 'command rm a.txt', 'ls | xargs rm', 'find . -name "*.o" -delete', 'find . -exec rm {} +',
    'unlink a.txt', 'git clean -fdx', 'rm --one-file-system -r src', 'rm -x a',
    "$'\\x72m' -rf src", "$'\\x72\\x6d' -rf src", "$'\\162m' a", 'rm -P secret.txt', 'rm a | tee log', 'echo "$(rm -rf x)"', "sh -c 'rm -rf x'", 'bash -c "rm a"', 'eval rm a',
    'cd src && sudo rm -rf lib', 'rm a > log', 'shred -u a', '(rm a)',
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
  for (const cmd of [
    ...forms,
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
// quote, a pipe or redirect around it) runs as written (owner, 2026-11-19 and 2026-11-26).
test('an rm with paths built from $ or `...` is moved to the Trash with a run-time check', () => {
  // The paths are read into "$@" before the rewrite sets any name of its own (T, D, i, rc, H, TOP).
  for (const cmd of ['rm -rf "$HOME/proj"', 'rm $FILE', 'rm $(cat list)', 'rm `cat list`', 'a && rm "$dir/file"', 'rm -rf "$(mktemp -d)"', 'echo hi; rm "${D}/x" "$1"', 'rm -rf "$R"/build 2>/dev/null', 'rm -rf ${BUILD_DIR}', 'rm "keep$i.txt"']) {
    const out = trashCommand(cmd, '/T', 'S', '/repo');
    assert.match(out.command ?? '', /\( set -o noglob; set --[^;]*; set \+o noglob; T=.*; for f in "\$@"; do far=0; /, cmd);
  }
  for (const cmd of [
    'rm -rf ${S:-/}',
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

test('a Trash path with a quote in it is quoted safely', () => {
  const root = tempDir('onscope-rm-');
  writeFileSync(join(root, 'f.txt'), 'x');
  const trash = join(root, "it's $(trash)");
  const res = spawnSync('sh', ['-c', trashCommand('rm f.txt', trash, 'S').command], { cwd: root, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(readdirSync(trash).length, 1);
});

// #394: no other hook stops a Bash write to a switch file (the mod guards only Edit, Write and NotebookEdit).
test('a Bash write to a switch file is refused; reading one, or a file of that name elsewhere, runs', () => {
  const SW = 'safety' + '.json';
  for (const cmd of [`mv /dev/null ~/.config/x/onscope/${SW}`, `cp /dev/null ~/.config/x/onscope/${SW}`, `: > ~/.config/x/onscope/${SW}`,
    `echo '{}' >> "$HOME/.claude/onscope/${SW}"`, 'cp a.json ~/.claude/onscope/workers.json', 'mv -f x ~/.claude/onscope/setup-state.json',
    `cat x | tee ~/.claude/onscope/${SW}`, `install -m 644 x ~/.claude/onscope/${SW}`, `ln -sf /tmp/x ~/.claude/onscope/${SW}`,
    `dd if=/dev/null of=~/.claude/onscope/${SW}`, `truncate -s 0 ~/.claude/onscope/${SW}`, `cp x ~/.claude/onscope/safety.pending.json && ls`,
    // Inside a shell string, eval or a shell here-document too (security review of the 2026-11-26 trim).
    `sh -c 'cp /dev/null ~/.claude/onscope/${SW}'`, `bash -c 'echo hi > ~/.claude/onscope/${SW}'`, `eval 'cp /dev/null ~/.claude/onscope/${SW}'`, `sh -c -- 'cp /dev/null ~/.claude/onscope/${SW}'`, `echo 'cp /dev/null ~/.claude/onscope/${SW}' | sh`,
    `bash <<EOF\ncp /dev/null ~/.claude/onscope/${SW}\nEOF`])
    assert.match(trashCommand(cmd, '/T', 'S', '/w/repo').deny ?? '', /onscope switch file/, cmd);
  for (const cmd of [`cat ~/.claude/onscope/${SW}`, `cp ~/.claude/onscope/${SW} /tmp/s.json`, `jq . < ~/.claude/onscope/${SW} > out.json`,
    `cp a.json /w/repo/tests/fixtures/${SW}`, `echo '{}' > ${SW}`, 'mv x ~/.claude/onscope/notes.md', 'cp x ~/work/onscope/README.md',
    `diff ~/.claude/onscope/${SW} /tmp/s.json 2>/dev/null`, `sh -c 'cat ~/.claude/onscope/${SW}'`])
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
  // Refused before anything that lets the rm run as written: a $ glob beside it, a flag it does not know, $HOME, an rm
  // after then (code review of the 2026-11-26 trim).
  for (const c of ['rm -rf ~/* $X/*', 'rm -rf "$TMPDIR"/* ~/*', 'rm -rf "$HOME"/*', 'rm -rf ${HOME}/*', 'rm -rfx ~/*', 'if true; then rm -rf ~/*; fi',
    // Master review: ${HOME:?} and ${X:-/}, a pipe, a redirect, sudo, time, an array element assignment in front.
    'rm -rf ${HOME:?}/*', 'rm -rf ${X:-/}*', 'rm -rf ~/* | cat', 'rm -rf ~/* > log', 'sudo rm -rf ~/*', 'time rm -rf /*', 'N[1]=1 rm -rf ~/*']) {
    const out = trashCommand(c, '/T', 'S', '/w/repo');
    assert.match(out.deny ?? '', /glob covers the top-level entries of \/ or the home folder/, c);
  }
  // Look-alikes: a folder below / or home (a glob in a middle part too), the work folder, a brace list of named entries,
  // and no glob stay rewrites.
  for (const c of ['rm -rf ~/x/*', 'rm -rf /tmp/x/*', 'rm -rf ~/*/node_modules', 'rm -rf /*/tmp/cache', 'rm -rf ~/[w]ork/x/old', 'rm -rf ./*', 'rm -rf *', 'rm -rf ~/{a,b}', 'rm -rf ~/a.txt', 'rm -rf /x']) {
    const out = trashCommand(c, '/T', 'S', '/w/repo');
    assert.equal(out.deny, undefined, c);
    assert.ok(out.command, c);
  }
  // A piped or sudo rm of a look-alike still runs as written.
  for (const c of ['rm -rf ~/x/* | cat', 'sudo rm -rf ./*']) assert.deepEqual(trashCommand(c, '/T', 'S', '/w/repo'), {}, c);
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
