// scripts/delete-match.mjs, the line reader of the safety-guard mod: case patterns are no commands, a Bash write to a
// switch file is refused, and a folder tree deleted by an interpreter's inline code is refused (#830). A plain rm is no
// longer read here: Claude Code's own rm approval and /setup's Bash(rm *) deny rule hold it (#702).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { interpDelete, segments, switchDeny } from '../scripts/delete-match.mjs';

// mods/lib/requests.ts reads each segment's program name: a pattern read as a command would look like an rm to it.
test('a case pattern is no segment; the command in its arm is', () => {
  const names = (line) => segments(line).map((c) => c.w[0]?.t);
  assert.deepEqual(names('case $x in rm) echo y;; esac'), ['case', 'echo', 'esac']);
  assert.deepEqual(names('case $x in a|rm|unlink) echo y;; b) ls;; esac'), ['case', 'echo', 'ls', 'esac']);
  assert.deepEqual(names('case $x in *a*|*b*) python3 -c "print(1)";; esac'), ['case', 'python3', 'esac']);
});

test('a Bash write to a switch file is refused; reading one, or a file of that name elsewhere, runs', () => {
  const SW = 'safety' + '.json';
  for (const cmd of [`mv /dev/null ~/.config/x/onscope/${SW}`, `cp /dev/null ~/.config/x/onscope/${SW}`, `: > ~/.config/x/onscope/${SW}`,
    `echo '{}' >> "$HOME/.claude/onscope/${SW}"`, 'cp a.json ~/.claude/onscope/workers.json', 'mv -f x ~/.claude/onscope/setup-state.json',
    `cat x | tee ~/.claude/onscope/${SW}`, `install -m 644 x ~/.claude/onscope/${SW}`, `ln -sf /tmp/x ~/.claude/onscope/${SW}`,
    `dd if=/dev/null of=~/.claude/onscope/${SW}`, `truncate -s 0 ~/.claude/onscope/${SW}`, `cp x ~/.claude/onscope/safety.pending.json && ls`,
    // Inside a shell string, eval or a shell here-document too (security review of the 2026-11-26 trim).
    `sh -c 'cp /dev/null ~/.claude/onscope/${SW}'`, `bash -c 'echo hi > ~/.claude/onscope/${SW}'`, `eval 'cp /dev/null ~/.claude/onscope/${SW}'`, `sh -c -- 'cp /dev/null ~/.claude/onscope/${SW}'`, `echo 'cp /dev/null ~/.claude/onscope/${SW}' | sh`,
    `bash <<EOF\ncp /dev/null ~/.claude/onscope/${SW}\nEOF`, `env -S 'cp /dev/null ~/.claude/onscope/${SW}'`])
    assert.match(switchDeny(cmd)?.deny ?? '', /onscope switch file/, cmd);
  for (const cmd of [`cat ~/.claude/onscope/${SW}`, `cp ~/.claude/onscope/${SW} /tmp/s.json`, `jq . < ~/.claude/onscope/${SW} > out.json`,
    `cp a.json /w/repo/tests/fixtures/${SW}`, `echo '{}' > ${SW}`, 'mv x ~/.claude/onscope/notes.md', 'cp x ~/work/onscope/README.md',
    `diff ~/.claude/onscope/${SW} /tmp/s.json 2>/dev/null`, `sh -c 'cat ~/.claude/onscope/${SW}'`])
    assert.equal(switchDeny(cmd), undefined, cmd);
});

// #830: the incident's shape, a python3 -c with os.system and a recursive delete, ran with no rm for any check to see.
// One line per shape: each library call, a shell rm in a string or an argv list, another option first, after another
// command, after a backslash-newline, wrapped (&&, ;, timeout, sh -c, eval), a here-document, a here-string and a pipe.
test('a folder tree deleted by an interpreter\'s inline code is refused, in every place of a line', () => {
  const V = '/tmp/example/victim';
  for (const cmd of [
    `python3 -c "import shutil; shutil.rmtree('${V}')"`,
    `python3 -c "import os; os.system('rm -rf ${V}')"`,
    `python3 -c "import subprocess; subprocess.run(['rm', '-rf', '${V}'])"`,
    `python3 -c "import subprocess; subprocess.run(['rm', '-f', '-r', '${V}'])"`,
    `node -e "require('fs').rmSync('${V}', { recursive: true, force: true })"`,
    `node -e "require('fs').rmdirSync('${V}', {recursive:true})"`,
    `node -e "fs.rmSync(path.join(d, 'x'), {recursive: true, force: true})"`,
    `python3 -c "import os; os.system('/bin/rm -rf ${V}')"`,
    `python3 -c "import subprocess; subprocess.run(['/bin/rm', '-rf', '${V}'])"`,
    `env -S 'python3 -c "import shutil; shutil.rmtree(1)"'`,
    `node -e "require('fs').rmSync(require('os').tmpdir() + '/x', {recursive:true})"`,
    `node -e "require('fs/promises').rm('${V}', { force: true, recursive: true })"`,
    `node -e "require('child_process').execSync('rm -rf ${V}')"`,
    `node -e "require('child_process').spawnSync('rm', ['-r', '-f', '${V}'])"`,
    `perl -e 'use File::Path qw(remove_tree); remove_tree("${V}")'`,
    `perl -MFile::Path -e 'rmtree "${V}"'`,
    `ruby -e 'require "fileutils"; FileUtils.rm_rf("${V}")'`,
    `osascript -e 'do shell script "rm -Rf ${V}"'`,
    `python3 -I -c "import shutil; shutil.rmtree('${V}')"`,
    `cd /tmp/example && python3 -c "import shutil; shutil.rmtree('${V}')"`,
    `ls; node -e "require('fs').rmSync('${V}', {recursive: true})"`,
    `echo a\npython3 -c "import shutil; shutil.rmtree('${V}')"`,
    `python3 \\\n  -c "import shutil; shutil.rmtree('${V}')"`,
    `timeout 5 python3 -c "import shutil; shutil.rmtree('${V}')"`,
    `sh -c "python3 -c 'import shutil; shutil.rmtree(\\"${V}\\")'"`,
    `eval "python3 -c 'import os; os.system(\\"rm -r ${V}\\")'"`,
    `python3 - <<'EOF'\nimport shutil\nshutil.rmtree('${V}')\nEOF`,
    `python3 <<< "import shutil; shutil.rmtree('${V}')"`,
    `echo "import shutil; shutil.rmtree('${V}')" | python3`,
    `p''ython3 -c "import shutil; shutil.rmtree('${V}')"`,
  ])
    assert.match(interpDelete(cmd)?.deny ?? '', /deletes a folder tree/, cmd);
});

test('a single file, a file named for the call, and a delete outside interpreter code are not refused here', () => {
  for (const cmd of [
    `python3 -c "import os; os.remove('/tmp/example/a.txt')"`,
    `node -e "require('fs').rmSync('/tmp/example/a.txt')"`,
    `node -e "require('fs').rmSync('/tmp/example/a.txt', { recursive: false })"`,
    'node --test tests/rmtree.test.mjs',
    'python3 manage.py --rm-old',
    'docker run --rm -it img',
    'grep -rn rmtree scripts',
    `python3 -c "print('see docs/remove_dir notes')"`,
    'node tool.mjs --mode rm_rf',
    `cat > notes.md <<'EOF'\nshutil.rmtree deletes a tree\nEOF`,
    'rm -rf build', // Claude Code's own rm approval and the deny rule hold it, not this check
    'find . -delete',
  ])
    assert.equal(interpDelete(cmd), undefined, cmd);
});
