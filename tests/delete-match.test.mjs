// scripts/delete-match.mjs, the line reader of the safety-guard mod: case patterns are no commands, a Bash write to a
// switch file is refused, and a folder tree deleted by an interpreter's inline code is refused (#830). A plain rm is no
// longer read here: Claude Code's own rm approval and /setup's Bash(rm *) deny rule hold it (#702).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inPlace, interpDelete, readings, segments, switchDeny } from '../scripts/delete-match.mjs';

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
    `bash <<EOF\ncp /dev/null ~/.claude/onscope/${SW}\nEOF`, `env -S 'cp /dev/null ~/.claude/onscope/${SW}'`,
    // A name the shell decodes first, so the line itself never spells it.
    `sh -c $'cp /dev/null ~/.claude/onscope/safety\\x2ejson'`])
    assert.match(switchDeny(cmd)?.deny ?? '', /onscope switch file/, cmd);
  for (const cmd of [`cat ~/.claude/onscope/${SW}`, `cp ~/.claude/onscope/${SW} /tmp/s.json`, `jq . < ~/.claude/onscope/${SW} > out.json`,
    `cp a.json /w/repo/tests/fixtures/${SW}`, `echo '{}' > ${SW}`, 'mv x ~/.claude/onscope/notes.md', 'cp x ~/work/onscope/README.md',
    `diff ~/.claude/onscope/${SW} /tmp/s.json 2>/dev/null`, `sh -c 'cat ~/.claude/onscope/${SW}'`])
    assert.equal(switchDeny(cmd), undefined, cmd);
});

// #1422: the careless in-line writes the first list did not know: an editor in place, a cd into the folder and then a
// bare name, and an interpreter's inline code.
test('an in-line write to a switch file by sed -i, after a cd, or in inline code is refused; its reads run', () => {
  const SW = 'safety' + '.json';
  const D = '~/.claude/onscope';
  const P = `${D}/${SW}`;
  for (const cmd of [
    `sed -i '' 's/a/b/' ${P}`, `sed -i 's/a/b/' ${P}`, `sed -i.bak -e 's/a/b/' ${P}`, `sed -E -i 's/a/b/' "$HOME/.claude/onscope/${SW}"`, `sed -Ei 's/a/b/' ${P}`,
    `sed --in-place=.bak 's/a/b/' ${P}`, `gsed -i 's/a/b/' ${D}/workers.json`, `ls\nsed -i '' \\\n  's/a/b/' ${P}`, `true && sudo sed -i 's/a/b/' ${P}`, `sh -c "sed -i 's/a/b/' ${P}"`,
    `perl -pi -e 's/a/b/' ${P}`, `perl -i.bak -pe 's/a/b/' ${P}`, `perl -0pi -e 's/a/b/' ${P}`, `ruby -i -pe '$_.upcase!' ${P}`,
    `cd ${D} && echo '{}' > ${SW}`, `cd ${D}/; echo '{}' > ./${SW}`, `cd "$HOME/.claude/onscope"\nsed -i '' 's/a/b/' ${SW}`, `pushd ${D} && tee workers.json < x`, `cd ~/.claude && cd onscope && cp /tmp/x ${SW}`,
    `cd ${D}/domains && echo x > ../${SW}`, `cd ${D} && cp /tmp/${SW} .`, `cd ${D} && mv ${SW} /tmp/`, `(cd ${D} && echo x > ${SW})`, `cd ${D} && sh -c 'echo x > ${SW}'`, `sh -c 'cd ${D} && echo x > ${SW}'`,
    `cd ${D} && (cd /tmp && ls); echo x > ${SW}`, `cd ${D} && python3 -c "open('${SW}','w').write('{}')"`, `echo x > ${D}/./${SW}`,
    `python3 -c "open('${P}','w').write('{}')"`, `python3 -c "import json; json.dump({}, open('${P}', mode='w'))"`, `python3 -c "from pathlib import Path; Path('${P}').write_text('{}')"`,
    `python3 -c "from pathlib import Path; (Path.home() / '.claude' / 'onscope' / '${SW}').write_text('{}')"`, `python3 -c "import os; os.remove('${P}')"`, `python3 -c "import shutil; shutil.copy('/tmp/x', '${P}')"`,
    `python3 -c "import os; os.replace('${P}', '/tmp/x')"`, `python3 <<'EOF'\nimport json, os\np = os.path.expanduser('${P}')\nd = json.load(open(p))\nd['push'] = 'auto'\nwith open(p, 'w') as f:\n    json.dump(d, f)\nEOF`,
    `python3 - <<'EOF'\nd = '/h/.claude/onscope'\nopen(f"{d}/${SW}", "a").write("x")\nEOF`,
    `node -e "require('fs').writeFileSync('${P}','{}')"`, `node -e "const fs=require('fs'), p='${P}'; fs.writeFileSync(p, '{}')"`, `node -e 'const f=\`\${process.env.HOME}/.claude/onscope/${SW}\`; fs.writeFileSync(f, "x")'`,
    `node -e "fs.writeFileSync(path.join(os.homedir(), '.claude', 'onscope', '${SW}'), '{}')"`, `node -e "fs.unlinkSync('${P}')"`, `node -e "fs.renameSync('/tmp/x', '${P}')"`, `node --input-type=module -e "await fs.promises.appendFile('${P}', 'x')"`,
    `echo "require('fs').writeFileSync('${P}','{}')" | node`, `ls && timeout 5 node -e "fs.writeFileSync('${P}','')"`, `sh -c 'node -e "fs.writeFileSync(\\"${P}\\", 1)"'`,
    `node -e "const c = path.join(os.homedir(), '.claude'); const d = path.join(c, 'onscope'); fs.writeFileSync(path.join(d, '${SW}'), '{}')"`, `node -e "fs.writeFileSync(process.env.CLAUDE_CONFIG_DIR + '/onscope/${SW}', '{}')"`,
    `python3 -c "import os; open(os.path.join(os.environ['CLAUDE_CONFIG_DIR'], 'onscope', '${SW}'), 'w')"`, `python3 -c "open('/x/config/onscope/workers.json','w')"`, `cd ~/.claude && python3 -c "open('onscope/${SW}','w')"`,
    `perl -e 'open(my $f, ">", "${P}"); print $f "x"'`, `ruby -e 'File.write("${P}", "{}")'`,
  ]) assert.match(switchDeny(cmd)?.deny ?? '', /onscope switch file/, cmd);
  for (const cmd of [
    `sed -n '1,5p' ${P}`, `sed 's/a/b/' ${P}`, `sed -n -e 's/i/b/p' ${P}`, `sed -i 's#x#${P}#' notes.md`, `sed -i '' 's/a/b/' ~/work/onscope/README.md`, `perl -ne 'print if /i/' ${P}`, `perl -Ilib -ne 'print' ${P}`,
    `cd ${D} && cat ${SW}`, `cd ${D} && jq . ${SW} > /tmp/out.json`, `cd ${D} && cp ${SW} /tmp/s.json`, `cd ${D} && ls; cd /tmp && echo x > ${SW}`, `(cd ${D} && ls); echo x > ${SW}`, `sh -c 'cd ${D}'; echo x > ${SW}`,
    `cd ${D} && echo x > notes.md`, `cd ${D}/domains && echo x > ${SW}`, `cd - && echo x > ${SW}`,
    `python3 -c "import json; print(json.load(open('${P}')))"`, `python3 -c "print(open('${P}', 'r').read())"`, `python3 -c "from pathlib import Path; print(Path('${P}').read_text())"`,
    `python3 -c "s = open('${P}').read(); open('/tmp/out.json', 'w').write(s)"`, `python3 -c "import shutil; shutil.copy('${P}', '/tmp/x')"`, `cd ${D} && python3 -c "print(open('${SW}').read())"`,
    `node -e "console.log(require('fs').readFileSync('${P}','utf8'))"`, `node -p "require('${P}')"`, `node -e "const s=fs.readFileSync('${P}','utf8'); fs.writeFileSync('/tmp/out.json', s)"`, `node -e "fs.copyFileSync('${P}', '/tmp/x')"`,
    `node -e "const p='${P}'; const s=fs.readFileSync(p,'utf8'); fs.writeFileSync('/tmp/p/x', s.replace('a', '${P}'))"`, `node -e "fs.writeFileSync('/tmp/${SW}', '{}')"`,
    // A folder the text does not tell: a test's own scratch config (the guard replay).
    `node -e "const c = fs.mkdtempSync('/tmp/x'); fs.writeFileSync(path.join(c, 'onscope', '${SW}'), '{}')"`, `node -e "fs.writeFileSync(join(s.env.CLAUDE_CONFIG_DIR, 'onscope', '${SW}'), '{}')"`, `node -e "const D = join(cfg, 'onscope'); fs.writeFileSync(join(D, 'workers.json'), '{}')"`,
    `node /p/onscope/scripts/safety.mjs set push auto`, `node x.mjs --note "fs.writeFileSync('${P}')"`,
  ]) assert.equal(switchDeny(cmd), undefined, cmd);
  // Linear on a long text: a pattern that backtracks would hang every Bash call. CPU time, so a busy machine does not count.
  const t0 = process.cpuUsage();
  for (const unit of ['open(', "p='", 'x = ', 'writeFileSync("a', '.write_text(', 'a = onscope,']) switchDeny(`python3 -c "${unit.replaceAll('"', "'").repeat(50_000 / unit.length)}onscope/${SW}"`);
  switchDeny(`${'cd x; '.repeat(20_000)}echo onscope > safety.json`);
  const ms = process.cpuUsage(t0).user / 1000;
  assert.ok(ms < 5000, `${ms} ms`);
});

test('#1201: a path given to a name beside a read or an exists call is still that path', () => {
  const P = '~/.claude/onscope/safety' + '.json';
  const py = (code) => `python3 - <<'E'\n${code}\nE`;
  for (const cmd of [
    py(`import os\np = '${P}' if os.path.exists('${P}') else '/tmp/x'\nopen(p, 'w').write('{}')`), py(`p = '/tmp/x' if not os.path.isfile('${P}') else '${P}'\nopen(p, 'w')`), py(`q = '${P}'\np = q if os.path.exists(q) else '/tmp/x'\nopen(p, 'w')`),
    py(`p = Path('${P}') if Path('${P}').exists() else None\np.write_text('{}')`), `ls && python3 -c "p = '${P}' if os.path.exists('${P}') else 'x'; open(p,'w')"`,
    // A read call's name inside a string is text.
    py(`p = ('read(', '${P}')[1]\nopen(p, 'w')`),
    // A later value with a read in it, which may not have been given, does not weaken the mark.
    ...['log(p=d if os.path.exists(d) else None)', "if os.environ.get('X'): p = d if os.path.exists(d) else None"].map((l) => py(`d = '~/.claude/onscope'\np = '${P}'\n${l}\nopen(p,'w').write('{}')`)),
    `node -e "const d='~/.claude/onscope'; let p='${P}'; if (process.env.X) p = fs.existsSync(d) ? d : null; fs.writeFileSync(p,'{}')"`,
    `node -e "const p = fs.existsSync('${P}') ? '${P}' : '/tmp/x'; fs.writeFileSync(p, '{}')"`, `sh -c 'node -e "const p = fs.existsSync(\\"${P}\\") ? \\"${P}\\" : 1; fs.writeFileSync(p, 1)"'`,
  ]) assert.match(switchDeny(cmd)?.deny ?? '', /onscope switch file/, cmd);
  for (const cmd of [
    py(`p = '/tmp/a' if os.path.exists('${P}') else '/tmp/b'\nopen(p, 'w').write('x')`), py(`p = Path('${P}')\nt = p.read_text() if p.exists() else '/tmp/x'\nopen(t, 'w')`), py(`t = open('${P}').read() if os.path.exists('${P}') else ''\nopen('/tmp/x', 'w').write(t)`),
    py(`p = '${P}' if os.path.exists('${P}') else '/tmp/x'\nprint(open(p).read())`), `node -e "const s = fs.existsSync('${P}') ? JSON.parse(fs.readFileSync('${P}', 'utf8')) : {}; fs.writeFileSync(s.out, 'x')"`,
  ]) assert.equal(switchDeny(cmd), undefined, cmd);
});

test('a switch file is known by a joined, interpolated or renamed path, and the folder by the group that holds the cd', () => {
  const SW = 'safety' + '.json';
  const D = '~/.claude/onscope';
  const denied = [
    // A path bound through a module loaded in place, or a name that only sounds like a read.
    `node -e "const p = require('path').join(require('os').homedir(), '.claude', 'onscope', '${SW}'); require('fs').writeFileSync(p, '{}')"`,
    `node -e "const p = require('os').homedir() + '/.claude/onscope/${SW}'; require('fs').writeFileSync(p, '{}')"`,
    `python3 -c "p = __import__('os').path.expanduser('${D}/${SW}'); open(p,'w')"`, `python3 -c "p = state_home + '/.claude/onscope/${SW}'; open(p,'w')"`,
    // The config folder interpolated.
    'node -e \'fs.writeFileSync(`${process.env.CLAUDE_CONFIG_DIR}/onscope/' + SW + '`, 1)\'', `python3 -c "open(f\\"{os.environ['CLAUDE_CONFIG_DIR']}/onscope/${SW}\\", 'w')"`,
    `python3 <<'E'\nopen(f"{os.environ['CLAUDE_CONFIG_DIR']}/onscope/${SW}", 'w')\nE`, `ruby -e 'File.write("#{ENV["CLAUDE_CONFIG_DIR"]}/onscope/${SW}", "x")'`,
    // Names given on: the config folder, then its onscope folder, then another name for that.
    `node -e "const c = path.join(home, '.claude'); fs.writeFileSync(path.join(c, 'onscope', '${SW}'), 'x')"`, `node -e "const c = home + '/.claude'; const b = c; const d = path.join(b, 'onscope'); fs.writeFileSync(d + '/${SW}', 'x')"`,
    `node -e "const d = '${D}'; const e = d; fs.writeFileSync(e + '/${SW}', 'x')"`, `python3 -c "from pathlib import Path; Path('${D}/${SW}').open('w')"`,
    // Groups and strings beside each other.
    `cd ${D} && (cd /tmp && ls) && (echo x > ${SW})`, `cd ${D} && (cd /tmp && ls) >/dev/null && (echo x > ${SW})`, `sh -c 'echo x > ${SW}'; cd ${D} && sh -c 'echo x > ${SW}'`, `cd ${D}; ((cd /tmp); echo x > ${SW})`,
    // Text between the ) and the next command that may hold a ) of its own: refused when either folder is ours.
    `(cd ${D}; cat <<'E'\n:)\nE\necho x > ${SW})`, `cd ${D} && (cd /tmp; cat <<'E'\nx\nE\n) && (echo x > ${SW})`, `cd ${D}; case $x in a) echo x > ${SW};; esac`,
    `cd -P ${D} && echo x > ${SW}`, `cd -- ${D} && echo x > ${SW}`,
    // A cd in a pipe or in the background moves another shell: the folder before it still counts, and so does its own.
    `cd ${D} && cd /tmp | true && echo x > ${SW}`, `cd ${D} && true | cd /tmp; echo x > ${SW}`, `cd ${D}; cd /tmp & echo x > ${SW}`, `cd ${D} | true; echo x > ${SW}`,
    `cd ${D}; x=$(cd /tmp && ls); (echo x > ${SW})`,
    `node -e "fs.writeFileSync('${D}/${SW}', 'x', { flag: 'wx' }); fs.openSync('${D}/${SW}', 'ax')"`, `node -e "fs.openSync('${D}/${SW}', 'rs+')"`, `ruby -e 'File.open("${D}/${SW}", "w:utf-8")'`, `perl -e 'open(my $f, "+<", "${D}/${SW}")'`,
    `python3 -c "shutil.copy('/tmp/${SW}', '${D}')"`, `python3 -c "p = '${D}/${SW}'.replace('~', home); open(p, 'w')"`, `perl -i -edie ${D}/${SW}`, `sed -i -fupdate ${D}/${SW}`,
  ];
  for (const cmd of denied) assert.match(switchDeny(cmd)?.deny ?? '', /onscope switch file/, cmd);
  for (const cmd of [
    `(cd ${D} && ls) && (echo x > ${SW})`, `(cd ${D} && ls)\n(echo x > ${SW})`, `((cd ${D})); (echo x > ${SW})`, `cd ${D} && sh -c 'echo x > a'; cd /tmp && sh -c 'echo x > a; echo x > ${SW}'`,
    `cd ${D} && cd - && echo x > ../${SW}`, `cd ${D} && cd - && echo x > ${SW}`, `pushd ${D} && popd && echo x > ${SW}`, `cd ${D} && cd && echo x > ${SW}`, `cd ${D} && cd -P /tmp && echo x > ${SW}`,
    // What a file holds, or whether it is there, is no path to it.
    `node -e "const s = fs.readFileSync('${D}/${SW}', 'utf8'); fs.writeFileSync(s, 'x')"`, `node -e "const s = require('${D}/${SW}'); fs.writeFileSync(s.out, 'x')"`, `python3 -c "d = json.load(open('${D}/${SW}')); open(d['out'], 'w')"`,
    `python3 -c "from pathlib import Path; Path('${D}/${SW}').open('r')"`,
    // A backup, or another file of the folder.
    `node -e "const p='${D}/${SW}'; fs.copyFileSync(p, p + '.bak')"`, `node -e "const p='${D}/${SW}'; const b = p + '.bak'; fs.copyFileSync(p, b)"`, `node -e "fs.writeFileSync('${D}/${SW}' + '.bak', 'x')"`,
    'node -e \'const p="' + `${D}/${SW}` + '"; fs.writeFileSync(`${p}.bak`, "x")\'', `python3 -c "p = Path('${D}/${SW}'); shutil.copy(p, p.with_suffix('.bak'))"`,
    `node -e "const s = fs.readFileSync('${D}/${SW}', 'utf8'); fs.writeFileSync('${D}/notes.md', s)"`, `node -e "const d = '${D}'; const s = fs.readFileSync(d + '/${SW}'); fs.writeFileSync(d + '/notes.md', s)"`,
    `python3 -c "shutil.copy('/tmp/x.md', '${D}'); print('${SW}')"`, `python3 -c "open('${D}/${SW}', 'r:ascii')"`, `x=$(cd ${D} && ls); (echo x > ${SW})`, `cd ${D} && cd /tmp || exit; echo x > ${SW}`,
    `sed -i 's/a/b/' notes.md`, `sed -i -e ${D}/${SW} notes.md`, `sed -i -f ${D}/${SW} notes.md`, `sed -i ${D}/${SW} notes.md`,
  ]) assert.equal(switchDeny(cmd), undefined, cmd);
});

test('inPlace gives the files an in-place edit writes, never its script or backup suffix', () => {
  const files = (cmd) => inPlace(segments(cmd)[0].w).map((x) => x.t);
  for (const cmd of ["sed -i 's/a/b/' f g", "sed -i '' 's/a/b/' f g", "sed -i .bak '/^x/d' f g", "sed -E -i .bak -e '/^x/d' f g", "sed -i.bak -e 's/a/b/' -e /x/d f g", 'sed -i -f s.sed f g', 'sed -i --expression s/a/b/ f g', "sed -ne p -i f g",
    "perl -pi -e '$_ = lc' f g", "perl -i.bak -pe 's/a/b/' f g", "ruby -i -pe '$_.upcase!' f g", 'perl -i x.pl f g', "gsed --in-place 's/a/b/' f g"])
    assert.deepEqual(files(cmd), ['f', 'g'], cmd);
  for (const cmd of ['perl -i -edie f g', 'sed -i -fupdate f g', 'sed -i --expression=s/a/e f g']) assert.deepEqual(files(cmd), ['f', 'g'], cmd); // the script attached
  assert.deepEqual(files("sed -e 's/a/b/' -i .env"), ['.env']); // GNU sed: its only file, no suffix
  for (const cmd of ["sed 's/a/b/' f", 'sed -n p f', "perl -ne 'print' f", 'perl -Ilib x.pl f', 'cat -i f']) assert.deepEqual(files(cmd), [], cmd);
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
    // #867 item 4: the sibling forms, R, Ruby another way, Deno, fs-extra and rimraf.
    `Rscript -e 'unlink("${V}", recursive = TRUE)'`,
    `Rscript -e 'unlink("${V}", recursive=T)'`,
    `Rscript -e 'fs::dir_delete("${V}")'`,
    `ruby -e 'require "fileutils"; FileUtils.remove_entry("${V}")'`,
    `ruby -e 'FileUtils.remove_entry_secure "${V}"'`,
    `ruby -rfileutils -e 'FileUtils.rm_rf dir'`,
    `deno eval 'await Deno.remove("${V}", { recursive: true })'`,
    `deno eval "Deno.removeSync('${V}', {recursive:true})"`,
    `deno eval -q --ext=js "Deno.removeSync('${V}', {recursive:true})"`,
    `deno run -A - <<'EOF'\nawait Deno.remove("${V}", { recursive: true })\nEOF`,
    `node -e "require('fs-extra').removeSync('${V}')"`,
    `node -e "require('fs-extra').remove('${V}')"`,
    `node -e "const fse = require('fs-extra'); fse.emptyDirSync('${V}')"`,
    `node -e "require('rimraf').sync('${V}')"`,
    `node -e "require('rimraf')('${V}', () => {})"`,
    `node --input-type=module -e "import { rimraf } from 'rimraf'; await rimraf('${V}')"`,
    `bun -e "import { rimrafSync } from 'rimraf'; rimrafSync('${V}')"`,
    // A shell rm run through each language's runner.
    `perl -e 'system("rm -rf ${V}")'`,
    `ruby -e '\`rm -rf ${V}\`'`,
    `python3 -c "import subprocess; subprocess.call('rm -rf ${V}', shell=True)"`,
    // Security review: runner names with the verb after an underscore or a digit after it.
    `php -r 'shell_exec("rm -rf ${V}");'`,
    `php -r 'passthru("rm -rf ${V}");'`,
    `ruby -e 'require "open3"; Open3.capture2("rm -rf ${V}")'`,
    `python3 -c "import asyncio; asyncio.create_subprocess_shell('rm -rf ${V}')"`,
    `python3 -c "import os; os.popen3('rm -rf ${V}')"`,
    // Lens review: calls without parentheses, and runners that take no parentheses or come from a loaded module.
    `ruby -e 'FileUtils.rm_rf [a, b]'`,
    `ruby -e 'FileUtils.rm_rf %w[a b]'`,
    `ruby -e 'include FileUtils; rm_rf x'`,
    `ruby -e 'FileUtils.rm_r :x'`,
    `perl -e 'rmtree [x]'`,
    `perl -e 'remove_tree @x'`,
    `ruby -e "exec 'rm -rf ${V}'"`,
    `ruby -e "system %q(rm -rf ${V})"`,
    `perl -e "system qw(rm -rf ${V})"`,
    `node -e "require('execa')('rm', ['-rf', '${V}'])"`,
    `node -e "require('shelljs').rm('-rf', '${V}')"`,
    // The code word attached to its flag, and a runner with a blank before its string.
    `node --eval="require('fs').rmSync('${V}', {recursive: true})"`,
    `perl -e'system "rm -rf ${V}"'`,
    // Gemini review: a bundle with the code attached, deno eval's option values, a runner and its string in two words.
    `perl -le'system "rm -rf ${V}"'`,
    `node -p"require('fs').rmSync('${V}', {recursive: true})"`,
    `deno eval --ext js "Deno.removeSync('${V}', {recursive:true})"`,
    `osascript -e 'set c to "rm -rf ${V}"' -e 'do shell script c'`,
    `printf '%s\\n' 'const fse = require("fs-extra")' 'fse.removeSync("${V}")' | node`,
    // Code review: php's other code flags, node --import with a data: URL, Perl qw and @ARGV.
    `php -R 'system("rm -rf ${V}");'`,
    `php -B 'shell_exec("rm -rf ${V}");'`,
    `node --import 'data:text/javascript,import fs from "fs";fs.rmSync("${V}",{recursive:true})'`,
    `perl -MFile::Path -e 'rmtree @ARGV' ${V}`,
    `perl -MFile::Path=rmtree -e 'rmtree qw(${V})'`,
    `python3 -Bc'import shutil; shutil.rmtree("${V}")'`,
    // PR #925 review: a shell rm string counts wherever it sits, not only beside a listed runner; R by its own name; a
    // positional recursive TRUE; python -m timeit runs its words; a printed string counts when the output is run.
    `perl -e 'open(F, "|rm -rf ${V}")'`,
    `php -r 'proc_open("rm -rf ${V}", $d, $p);'`,
    `ruby -e '%x|rm -rf ${V}|'`,
    `perl -e 'qx!rm -rf ${V}!'`,
    `python3 -m timeit "import shutil; shutil.rmtree('${V}')"`,
    `R -e 'unlink("${V}", recursive = TRUE)'`,
    `Rscript -e 'unlink("${V}", TRUE)'`,
    `python3 -c "print('rm -rf ${V}', file=os.popen('sh', 'w'))"`,
    `python3 -c "print('rm -rf ${V}')" | sh`,
    `node -e "console.log('rm -rf ${V}')" > /tmp/example/run.sh`,
    `ruby -e 'puts "#{\`rm -rf ${V}\`}"'`,
    `python3 -W ignore -c "import shutil; shutil.rmtree('${V}')"`,
    `node --require ./setup.js -e "require('fs').rmSync('${V}', {recursive: true})"`,
    // Master review round 2: a printed string whose output the shell runs, from a command or process substitution.
    `eval "$(python3 -c "print('rm -rf ${V}')")"`,
    `$(python3 -c "print('rm -rf ${V}')")`,
    `sh -c "$(python3 -c "print('rm -rf ${V}')")"`,
    `bash <(python3 -c "print('rm -rf ${V}')")`,
    `\`python3 -c "print('rm -rf ${V}')"\``,
  ])
    assert.match(interpDelete(cmd)?.deny ?? '', /deletes a folder tree/, cmd);
});

// #1244: stdin is code only where the interpreter reads its program from it; for a script file it is the script's data.
test('text piped or fed to an interpreter is code unless the interpreter runs a script file', () => {
  const V = '/tmp/example/build';
  const js = `require("fs").rmSync("${V}", {recursive: true})`;
  const py = `import shutil; shutil.rmtree("${V}")`;
  for (const cmd of [
    `echo '${js}' | node`,
    `echo '${js}' | node -`,
    `echo '${js}' | node - --depth 2`,
    `echo '${js}' | node --no-warnings`,
    `echo '${js}' | node --input-type=commonjs`,
    `echo '${js}' | node --require ./setup.js`, // the file is the option's value
    `echo '${js}' | node -r ./setup.js`,
    `echo '${js}' | node /dev/stdin`,
    `echo '${js}' | node "$SCRIPT"`, // unsure: a name built at run time
    `echo '${py}' | python3 -`,
    `echo '${py}' | python3 -u`,
    `echo '${py}' | python3 - scripts/x.py`,
    `echo '${py}' | python3 -i scripts/x.py`, // -i reads stdin as code after the script
    `echo '${py}' | python3 -c 'import sys; exec(sys.stdin.read())'`,
    `python3 - <<'EOF'\n${py}\nEOF`,
    `python3 <<< '${py}'`,
    `cd /tmp/example && echo '${py}' | sudo python3 /dev/fd/0`,
    `echo 'unlink("${V}", recursive = TRUE)' | R --no-save`,
    `echo 'unlink("${V}", recursive = TRUE)' | R scripts/x.R`, // R runs no file named so
    `echo "node -e '${js.replaceAll('"', '\\"')}'" | bash -s`,
    `echo '${js}' | node scripts/x.mjs; echo '${js}' | node`,
    `node -e '${js}' scripts/x.mjs`,
    // A script that runs its own stdin as code: a framework's shell, a REPL or runner, or one told to read stdin (-).
    `python manage.py shell <<'EOF'\n${py}\nEOF`,
    `echo '${py}' | sudo -u app env A=1 python3 manage.py shell_plus`,
    `echo 'FileUtils.rm_rf("${V}")' | ruby bin/rails runner -`,
    `echo 'FileUtils.rm_rf("${V}")' | ruby script/rails.rb console`,
    `echo '${js}' | node ./node_modules/.bin/tsx`,
    `echo '${js}' | node node_modules/tsx/dist/cli.mjs`,
    `echo '${py}' | python3 .venv/bin/ipython`,
    `echo '${js}' | node scripts/run.mjs -`,
    // Its name is built at run time, though it ends like a script's.
    `python3 "$F.py" <<< '${py}'`,
    `python3 "$(pwd)/x.py" <<< '${py}'`,
    `python3 {a,b}.py <<< '${py}'`,
    // The script's output is run: piped on into a shell or an interpreter, a substitution, a script file.
    `echo '${js}' | node pass.js | sh`,
    `echo 'rm -rf ${V}' | node pass.js | sudo bash`,
    `echo '${py}' | python3 cat.py | python3`,
    `echo '${js}' | node pass.js | tee /tmp/example/a.log | node -`,
    `echo 'rm -rf ${V}' | node pass.js | node pass.js | sh`,
    `echo 'rm -rf ${V}' | node pass.js | source /dev/stdin`,
    `python3 cat.py <<'EOF' | python3\n${py}\nEOF`,
    `bash <(echo 'rm -rf ${V}' | node pass.js)`,
    `echo 'rm -rf ${V}' | node pass.js > /tmp/example/run.sh`,
    // The script is no plain top-level stage: a group, a loop, a nested shell or a function whose output goes on.
    `{ echo '${js}' | node x.mjs; } | node`,
    `(echo '${js}' | node x.mjs) | node`,
    `(echo 'rm -rf ${V}' | node x.mjs) > /tmp/example/run.sh`,
    `{ echo 'rm -rf ${V}' | node x.mjs; } > /tmp/example/run.sh`,
    `for i in 1; do echo '${py}' | python3 x.py; done | python3`,
    `if true; then echo '${py}' | python3 x.py; fi | python3`,
    `sh -c "echo 'rm -rf ${V}' | node x.mjs" | sh`,
    `sh -c "echo 'rm -rf ${V}' | node scripts/x.mjs"`,
    // A process substitution, a loop, a file or a program that runs what it reads, later on the line.
    `echo '${py}' | python3 x.py | tee >(python3)`,
    `exec > >(python3); echo '${py}' | python3 x.py`,
    `echo '${py}' | python3 x.py | while read l; do python3 -c "$l"; done`,
    `echo 'rm -rf ${V}' | node x.mjs | cat > /tmp/example/run.sh`,
    `echo 'rm -rf ${V}' | node x.mjs | tee /tmp/example/run.sh`,
    `echo 'rm -rf ${V}' | node x.mjs | xargs -I{} sh -c '{}'`,
    `echo 'rm -rf ${V}' | node x.mjs | parallel`,
    `echo 'rm -rf ${V}' | node x.mjs | ssh build.example.com`,
    `echo 'rm -rf ${V}' | node x.mjs > /tmp/example/a.log; sh /tmp/example/a.log`,
    `echo 'rm -rf ${V}' | node x.mjs > /tmp/example/a.log\nsource /tmp/example/a.log`,
    `echo 'rm -rf ${V}' | node x.mjs > /tmp/example/a.log && eval "$(cat /tmp/example/a.log)"`,
    `echo 'rm -rf ${V}' | node x.mjs > /tmp/example/a.log && chmod +x /tmp/example/a.log && /tmp/example/a.log`,
    // The environment may make the interpreter read stdin after all.
    `echo '${py}' | PYTHONINSPECT=1 python3 x.py`,
    `echo '${js}' | NODE_OPTIONS='--require ./run-stdin.js' node x.mjs`,
    `echo '${py}' | env PYTHONINSPECT=1 python3 x.py`,
    `export PYTHONINSPECT=1; echo '${py}' | python3 x.py`,
    // The shell runs a substitution in an unquoted here-document itself.
    `node x.js <<EOF\n$(python3 -c '${py}')\nEOF`,
    `node x.js <<EOF\n\`python3 -c '${py}'\`\nEOF`,
  ])
    assert.match(interpDelete(cmd)?.deny ?? '', /deletes a folder tree/, cmd);
  for (const cmd of [
    `echo '[{"finding":"a word after -- that looks like an option (rm -rf -- -rf) was dropped"}]' | node ~/work/example-app/scripts/log.mjs add --depth 2`,
    `echo '${js}' | node scripts/x.mjs`,
    `printf '%s\\n' '${py}' | python3 tools/report.py`,
    `echo '${py}' | python3 -u tools/report.py`,
    `echo '${js}' | node --no-warnings scripts/x.mjs`,
    `cd /tmp/example && echo '${js}' | node scripts/x.mjs`,
    `node scripts/x.mjs <<'EOF'\n${js}\nEOF`,
    `python3 tools/report.py <<< 'rm -rf ${V}'`,
    `echo 'rm -rf ${V}' | ruby tools/report.rb`,
    `echo 'rm -rf ${V}' | node scripts/log.mjs add | tail -3`,
    `echo 'rm -rf ${V}' | node scripts/log.mjs add | python3 tools/report.py`,
    `echo 'rm -rf ${V}' | node scripts/log.mjs add > /tmp/example/a.log 2>&1`,
    `echo 'rm -rf ${V}' | node scripts/log.mjs add && git status`,
    `echo 'rm -rf ${V}' | node scripts/log.mjs add | tee -a /tmp/example/a.log | grep -c ok`,
    `node x.js <<'EOF'\n$(python3 -c '${py}')\nEOF`,
    `node x.js <<EOF\n${js}\nEOF`,
  ])
    assert.equal(interpDelete(cmd), undefined, cmd);
});

// #1460: cat hands its here-document on whole, so an interpreter or a shell behind the pipe runs it as code.
test('a here-document that cat pipes into an interpreter is code; one it writes to a file or a reader is not', () => {
  const V = '/tmp/example/build';
  const js = `require('fs').rmSync('${V}', { recursive: true })`;
  const py = `import shutil; shutil.rmtree('${V}')`;
  const doc = (first, rest, text = js) => `${first} <<'X'${rest}\n${text}\nX`;
  for (const cmd of [
    doc('cat', ' | node'), doc('cat', ' | python3', py), doc('cat', ' | sh', `node -e "${js}"`), doc('cat', ' | bash -s', `python3 -c "${py}"`),
    doc('cat -', ' | node -'), doc('cat', ' |& node'), `cat <<< "${js}" | node`, `cat <<X | node\n${js}\nX`,
    // Through stages that pass the text on whole, and an echo through them.
    doc('cat', ' | cat | node'), doc('cat', ' | tee /tmp/example/a.log | node'), doc('cat', ' | cat - | tee -a a.log | cat | node'),
    doc('tee a.log', ' | node'), doc('cat head.js -', ' | node'), `echo "${js}" | cat | node`, doc('cat', ' | cat | sh', `node -e "${js}"`),
    // In other places of a line: after a command, over a line break, wrapped, in sh -c, and a script file whose output runs.
    doc('git status\ncat', ' | node'), doc('cd /tmp/example && cat', ' \\\n  | node'), doc('command cat', ' | sudo env A=1 node'), `sh -c "cat <<X | python3\n${py}\nX"`,
    `${doc('cat', ' | node')}\necho done`, doc('cat', ' | node x.mjs | sh', `rm -rf ${V}`), doc('cat', ' 2>/dev/null | node'),
  ])
    assert.match(interpDelete(cmd)?.deny ?? '', /deletes a folder tree/, cmd);
  for (const cmd of [
    doc('cat > /tmp/example/probe.mjs', ''), doc('cat', ' > /tmp/example/probe.mjs'), doc('cat', ''), `${doc('cat > probe.mjs', '')}\nnode probe.mjs`,
    doc('cat', ' | grep rmSync'), doc('cat', ' | wc -l'), doc('cat', ' | tee notes.md'), doc('cat', ' | cat | head -3'), doc('cat', ' | git commit -F -'),
    'cat probe.mjs | node', `${doc('cat', ' | grep rm')}\ncat probe.mjs | node`, doc('cat', ' && node'), doc('cat', '; echo 1 | node'), doc('cat probe.mjs', ' | node'),
    doc('cat', ' | node scripts/x.mjs'), doc('cat', ' | cat | python3 tools/report.py', py), doc('cat', ' | node scripts/log.mjs add | tail -3'),
    doc('cat', ' | grep -c rm | node'), doc('cat', ' | node', "console.log('rm -rf is risky')"), doc('cat', ' | node', `fs.rmSync('${V}/a.txt')`),
  ])
    assert.equal(interpDelete(cmd), undefined, cmd);
  // A shell's text is opened for the other checks too.
  assert.ok(segments(doc('cat', ' | bash', 'git push')).some(c => c.raw === 'git push'));
  assert.match(switchDeny(doc('cat', ' | bash', 'cp /dev/null ~/.claude/onscope/safety.json'))?.deny ?? '', /./);
  assert.equal(switchDeny(doc('cat', ' | grep cp', 'cp /dev/null ~/.claude/onscope/safety.json')), undefined);
});

test('#1471: -norc and -rcfile are bash\'s long options, no -c: what is piped in is read as commands', () => {
  const ran = (cmd) => segments(cmd).some((c) => c.raw === 'git push');
  for (const sh of ['bash -norc', 'bash -rcfile /dev/null', 'bash --norc']) assert.ok(ran(`echo 'git push' | ${sh}`), sh);
  for (const o of ['-c', '-lc', '-ec', '-ce', '-norc -c', '-rcfile /dev/null -c']) assert.ok(ran(`bash ${o} 'git push'`), o);
});

// #1460, the master's review: the stage before a pipe is found past the commands of a $(…) in the stage behind it, a line
// that opens with a pipe is no crash, and a shell that runs a script file keeps its stdin as that script's data.
test('the piped text is found past a substitution, and a line that starts with a pipe never throws', () => {
  const js = "require('fs').rmSync('/tmp/example/build', { recursive: true })";
  const doc = (rest, text = js) => `cat <<'X'${rest}\n${text}\nX`;
  const run = `node -e "${js}"`;
  for (const cmd of ['| sh', '| node', 'bash -c "| sh"', 'echo "| bash" | sh', "bash <<'X'\n| bash\nX", doc(' | sh', '| bash'), "sh -c '| cat | node'"]) {
    assert.equal(interpDelete(cmd), undefined, cmd);
    assert.equal(switchDeny(`${cmd} # onscope`), undefined, cmd);
  }
  for (const cmd of [
    doc(' | tee "/tmp/example/$(date +%s).log" | node'), doc(' | NODE_PATH="$(npm root -g)" node'), doc(' | node - "$(pwd)"'), doc(' | node - `pwd`'),
    doc(' | node > "/tmp/example/a$(date | cat).log"'), doc(' | tee "$(echo "$(pwd)").log" | cat | node - "$(echo "$(pwd)")"'), doc(' | bash -s "$(pwd)"', run),
    `echo "${js}" | node - "$(pwd)"`, `printf "${js}" | tee "$(date).log" | node`, `echo '${run.replaceAll("'", '"')}' | sh -s "$(pwd)"`,
    // A cat that reads its stdin by name, and one that numbers lines: read, the safe side.
    doc(' /dev/stdin | node'), doc(' -n | node'),
    // The number before a redirect is its descriptor, no file.
    `sh 0<<'X'\n${run}\nX`, `cat 0<<'X' | node\n${js}\nX`,
    // A shell that reads its stdin as commands.
    ...['bash -', 'bash -s', 'bash -e', 'bash -o pipefail', 'bash --norc', 'bash /dev/stdin', 'bash "$F"', 'bash -s run.sh', 'sudo sh', 'bash -n -i',
      // An option that may take a value: the word after it is no script file.
      "fish -C 'set x 1'", 'fish -N -d 3', 'zsh --emulate sh', 'bash -o pipefail run.sh'].map(sh => doc(` | ${sh}`, run)),
  ])
    assert.match(interpDelete(cmd)?.deny ?? '', /deletes a folder tree/, cmd);
  for (const cmd of [
    ...['bash ./run.sh', 'bash -eu ./run.sh', 'bash -e -x run.sh --all', 'bash -- run.sh', 'bash -n', 'bash -en', 'sudo bash run.sh'].map(sh => doc(` | ${sh}`, run)),
    `bash run.sh <<'X'\n${run}\nX`,
    // The echo runs inside bash -c and writes a file: it is no stage of the outer pipe.
    `bash -c 'echo "${js.replaceAll("'", '')}" > /tmp/example/a.txt' | node`, doc(' | grep "$(whoami)" | node'), `cat <<'X' > a.txt; date | node - "$(pwd)"\n${js}\nX`,
  ])
    assert.equal(interpDelete(cmd), undefined, cmd);
  const sw = 'cp /dev/null ~/.claude/onscope/safety.json';
  assert.ok(switchDeny(doc(' | tee "$(date).log" | bash -s "$(pwd)"', sw)));
  assert.equal(switchDeny(doc(' | bash run.sh', sw)), undefined);
  for (const cmd of [`echo '${sw}' | fish -C 'set x 1'`, `echo '${sw}' | fish -N -d 3`, `echo '${sw}' | zsh --emulate sh`, `sh 0<<'X'\n${sw}\nX`]) assert.ok(switchDeny(cmd), cmd);
});

// #1258: worker.mjs --report <name> - keeps its stdin as the report's text, so a report may name a delete. Only that
// call of onscope's own script, by its full path; any other script, path, option or shape is read as before.
test("the report text onscope's own worker.mjs reads from stdin is data", () => {
  const V = '/tmp/example/build';
  const own = '/home/example/.claude/onscope/bin/worker.mjs';
  const text = `A worker that runs rm -r ${V} would ask first.`;
  const doc = (cmd) => `${cmd} <<'EOF'\n${text}\nEOF`;
  for (const cmd of [
    doc(`node ${own} --report demo -`),
    doc('node ~/.claude/onscope/bin/worker.mjs --report demo -'),
    doc(`node "${own}" --report 'demo' -`),
    doc(`cd /tmp/example && node ${own} --report demo -`),
    doc(`git status\nnode ${own} --report demo -`),
    doc(`node ${own} \\\n  --report demo -`),
    `echo '${text}' | node ${own} --report demo -`,
    `node ${own} --report demo - <<'EOF' | tail -3\n${text}\nEOF`,
    `node ${own} --report demo - <<'EOF'\nIt ran $(date), then rm -r ${V}\nEOF`, // quoted: nothing in it is expanded
    `node ${own} --report demo - <<EOF\n${text}\nEOF`,
  ])
    assert.equal(interpDelete(cmd), undefined, cmd);
  for (const cmd of [
    doc('node /home/example/work/worker.mjs --report demo -'), // another script of that name
    doc('node worker.mjs --report demo -'),
    doc('node onscope/bin/worker.mjs --report demo -'), // not by its full path
    doc('node "$D/onscope/bin/worker.mjs" --report demo -'),
    doc('node /home/example/onscope/bin/other.mjs --report demo -'),
    doc(`node ${own}.d/run.mjs --report demo -`),
    doc(`node ${own} -`),
    doc(`node ${own} --wake demo -`),
    doc(`node ${own} --report demo - -`),
    doc(`node ${own} --report "$N" -`),
    doc(`node --require ./x.js ${own} --report demo -`),
    doc(`node - ${own} --report demo -`),
    doc(`python3 ${own} --report demo -`), // not node: nothing onscope runs
    doc(`NODE_OPTIONS='--require ./x.js' node ${own} --report demo -`),
    `sh -c "echo '${text}' | node ${own} --report demo -"`,
    `node ${own} --report demo - <<'EOF' | sh\n${text}\nEOF`,
    `node ${own} --report demo - <<'EOF' > /tmp/example/run.sh\n${text}\nEOF`,
    // The shell expands an unquoted here-document first: any $ or backquote in it makes the text code, in every spelling.
    `node ${own} --report demo - <<EOF\n$(rm -r ${V})\nEOF`,
    `node ${own} --report demo - <<EOF\n\`rm -r ${V}\`\nEOF`,
    `node ${own} --report demo - <<EOF\n$\\\n(rm -r ${V})\nEOF`,
    `node ${own} --report demo - <<EOF\n\${ rm -r ${V}; }\nEOF`,
    `node ${own} --report demo - <<EOF\n\${| rm -r ${V}; }\nEOF`,
    doc('node /home/*/onscope/bin/worker.mjs --report demo -'),
    doc('node /home/{a,b}/onscope/bin/worker.mjs --report demo -'),
    doc(`node ${own} --report -x -`),
    doc(`node ${own} --report demo shell`), // a last word that is no -
    `${doc(`node ${own} --report demo -`)}\necho '${text}' | node`,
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
    // #867 item 3: free text that only names a delete. A script file's own arguments are its data, not inline code.
    'node x.mjs --note "rm -rf build is risky"',
    `python3 tools/report.py --title "shutil.rmtree('/tmp/x') and rm -rf"`,
    `node bin/notes.mjs thread x --note "fs-extra removeSync and rimraf.sync('x') were missed"`,
    `python3 -c "print('rm -rf is risky')"`,
    `node -e "console.log('never run rm -r dir by hand')"`,
    // PR #925 review: a printed name of a tree delete, and a script's own -e argument.
    `python3 -c "print('use rmtree to clean')"`,
    `(python3 -c "print('use rmtree to clean')")`,
    `python3 tools/report.py -e "shutil.rmtree('/tmp/x') was missed"`,
    `ruby -e 'puts "rm -rf is risky"'`,
    `perl -e 'print "rm -rf is risky\\n";'`,
    `python3 -c "a = [1, 2]; a.remove(1)"`,
    `node -e "console.log('fs-extra'); list.remove(1)"`,
    `node -e "const fs = require('fs'); fs.unlinkSync('/tmp/example/a.txt')"`,
    `Rscript -e 'unlink("/tmp/example/a.txt")'`,
    `deno eval 'await Deno.remove("/tmp/example/a.txt")'`,
    'rm -rf build', // Claude Code's own rm approval and the deny rule hold it, not this check
    'find . -delete',
  ])
    assert.equal(interpDelete(cmd), undefined, cmd);
});

// #1201: the shell expands an unquoted here-document before any script reads it, and a script an earlier step of the
// line wrote or replaced is not known to keep its stdin as data.
test('an expansion in an unquoted here-document, and a script the line itself wrote, make the text code', () => {
  const V = '/tmp/example/build';
  const doc = (pre, post = '') => `${pre}node x.mjs <<'EOF'${post}\nrm -r ${V}\nEOF`;
  for (const cmd of [doc(''), doc('git status && '), doc('head -3 x.mjs; '), doc("cat > y.mjs <<'A'\nq\nA\n"), doc('node x.mjs --inbox w && '), doc('node --check x.mjs && '), doc('git add x.mjs && '), `node x.mjs <<EOF\nrm -r ${V}\nEOF`, `node x.mjs <<'EOF'\n\${ rm -r ${V}; }\nEOF`])
    assert.equal(interpDelete(cmd), undefined, cmd);
  for (const cmd of [
    `node x.mjs <<EOF\n$\\\n(rm -r ${V})\nEOF`,
    `node x.mjs <<EOF\n\${ rm -r ${V}; }\nEOF`,
    `node x.mjs <<EOF\n\${| rm -r ${V}; }\nEOF`,
    `node x.mjs <<EOF\n\`rm -r ${V}\`\nEOF`,
    doc("echo 'x' > x.mjs; "), doc('echo x >> ./x.mjs && '), doc('cp /bin/sh x.mjs && '), doc('printf x | tee x.mjs; '),
    doc('ln -sf run.sh "x.mjs"\n'), doc("cat > x.mjs <<'A'\nq\nA\n"), doc('node() { sh; }; '), doc('node gen.mjs x.mjs; '), doc('node x.mjs --out x.mjs; '), doc('node y.mjs > x.mjs; '), doc('git mv y.mjs x.mjs; '), doc('git checkout main x.mjs; '), doc('alias node=sh\n'),
    // Review of #1247: each clause of outputRuns that no case needed before.
    `sh -c "echo 'rm -r ${V}' | node x.mjs"; git status`,
    `(node x.mjs <<< 'rm -r ${V}')`,
    `${doc('', ' > a.log')}\n$SHELL a.log`,
    `${doc('', ' > a.log')}\nenv -S 'sh a.log'`,
  ])
    assert.match(interpDelete(cmd)?.deny ?? '', /deletes a folder tree/, cmd);
});

// #1315: heavy-slot.mjs run and done-check.mjs run the command after their --, so it is read as if it stood alone. The
// matcher read it as the runner script's own data and let every shape through.
const JS = "require('fs').rmSync('/tmp/example/x', {recursive: true})";
const SWITCH = '~/.claude/onscope/safety' + '.json';
const SLOT = 'node /p/onscope/scripts/lib/heavy-slot.mjs run';
const CHECK = 'node scripts/done-check.mjs';
const RUNNERS = [`${SLOT} --`, `${SLOT} --label t --`, `${SLOT} --label "a b" --low-wait 5 --`, `${CHECK} --`, `${SLOT} --label t -- ${CHECK} --`,
  `node "$P/scripts/lib/heavy-slot.mjs" run --`, `node --no-warnings scripts/done-check.mjs --`, `./scripts/done-check.mjs --`, `node \\\n  scripts/done-check.mjs \\\n  --`,
  `A=1 timeout 60 ${CHECK} --`, `node -- scripts/done-check.mjs --`,
  // By base name, however the path is spelled.
  'node done-check.mjs --', 'node heavy-slot.mjs run --', './done-check.mjs --', 'node scripts//done-check.mjs --', 'node scripts/lib/../done-check.mjs --', 'node scripts/Done-Check.MJS --',
  // By a variable.
  'node "$S" run --', '"$S" --', 'node "$S" run --label t --',
  // Behind node's own options.
  'node -r ./x.js scripts/done-check.mjs --', 'node --import ./x.js scripts/done-check.mjs --', 'node --import=./x.js scripts/done-check.mjs --', 'node --loader ./x.js scripts/done-check.mjs --',
  // A label that is -- itself, or holds a substitution.
  `${SLOT} --label -- --`, `${SLOT} --label -- --low-wait 5 --`, `${SLOT} --label "$(date)" --`];
const DELETES = [`node -e "${JS}"`, `timeout 5 node -e "${JS}"`, `sh -c 'node -e "${JS.replaceAll("'", '')}"'`, `node <<'EOF'\n${JS}\nEOF`,
  `python3 -c "import shutil; shutil.rmtree('x')" | tail -3`, `env -S'python3 -c "import shutil; shutil.rmtree(1)"'`];

test("a command behind onscope's own runners is read like the command alone", () => {
  for (const r of RUNNERS) {
    for (const cmd of [...DELETES.map((d) => `${r} ${d}`), `cd /tmp/example && ${r} ${DELETES[0]}`, `git status\n${r} ${DELETES[0]}`, `sh -c '${CHECK} -- python3 -c "shutil.rmtree(1)"'`, ...(r.includes('$(') ? [] : [`echo "${JS}" | ${r} node`])]) // a substitution's own command stands between the echo and node
      assert.match(interpDelete(cmd)?.deny ?? '', /deletes a folder tree/, cmd);
    for (const cmd of [`${r} cp /dev/null ${SWITCH}`, `${r} sh -c 'cp /dev/null ${SWITCH}'`])
      assert.match(switchDeny(cmd)?.deny ?? '', /onscope switch file/, cmd);
  }
  // Inside each string the shell or env opens, and a label that is -- behind a runner with one -- only.
  const inner = `${CHECK} -- python3 -c "shutil.rmtree(1)"`;
  for (const cmd of [`eval '${inner}'`, `bash <<'EOF'\n${inner}\nEOF`, `echo '${inner}' | sh`, `env -S'${inner}'`, `${CHECK} -- sh -c '${SLOT} --label -- -- python3 -c "shutil.rmtree(1)"'`])
    assert.match(interpDelete(cmd)?.deny ?? '', /deletes a folder tree/, cmd);
  // Which word is the runner is a guess, so the words after a later -- count too, whatever stands before it.
  assert.match(interpDelete(`node other.mjs scripts/done-check.mjs -- node -e "${JS}"`)?.deny ?? '', /deletes a folder tree/);
});

test('an everyday command behind a runner, or one that only names a runner, is not refused', () => {
  const everyday = ['npm test', 'node --test tests/rmtree.test.mjs', 'node x.mjs --note "rm -rf build is risky"', `node -e "console.log('rm -rf is risky')"`, `cat ${SWITCH}`,
    'git diff main -- scripts/delete-match.mjs', 'git log --oneline -- node_modules', 'grep -rn "rm -rf" -- scripts', `git commit -m "fix: node -e with rm -rf x -- read behind heavy-slot.mjs" -- scripts/x.mjs`, 'npm run lint -- --fix'];
  const named = ['node other.mjs -- node -e "fs.rmSync(p, {recursive: true})"', `${CHECK} --note "rm -rf x"`, `${SLOT} --`, 'cat scripts/done-check.mjs -- x', 'git log -- scripts/done-check.mjs',
    'grep -rn done-check.mjs -- scripts', 'git diff "$BASE" -- scripts/delete-match.mjs', 'git diff "$BASE" -- node -e "rm -rf x"'];
  for (const cmd of [...named, ...RUNNERS.flatMap((r) => everyday.map((e) => `${r} ${e}`))])
    assert.equal(switchDeny(cmd) ?? interpDelete(cmd), undefined, cmd);
});

// The review of PR #1324: read only in place of the plain reading, a wrong guess about the runner hid a delete that was
// refused before. The plain reading of a line is the one it has when the runner is a script of any other name
// and no word has an expansion, which may name a runner too.
test('a line that names a runner is never judged weaker than its plain reading', () => {
  const plain = (cmd) => cmd.replace(/(?:done-check|heavy-slot)\.mjs/gi, 'other.mjs').replace(/\$(?:[SP]\b|\(date\))/g, 'other');
  const denied = (cmd) => !!(switchDeny(cmd) ?? interpDelete(cmd));
  const doc = (cmd) => `${cmd} <<'EOF'\nimport shutil; shutil.rmtree("/tmp/example/x")\nEOF`;
  const floor = [
    `echo "${JS}" | node --no-warnings /dev/stdin scripts/done-check.mjs -- true`,
    `node --no-warnings /dev/stdin scripts/done-check.mjs -- true <<'EOF'\n${JS}\nEOF`,
    doc('python3 -u /dev/stdin scripts/done-check.mjs -- true'),
    ...['--require', '-r', '--import'].map((o) => `node ${o} scripts/done-check.mjs -e "${JS}" -- true`),
    `node -p scripts/done-check.mjs -e "${JS}" -- true`,
    `python3 -W scripts/done-check.mjs -c "import shutil; shutil.rmtree('x')" -- true`,
    `perl -I scripts/done-check.mjs -e 'rmtree("x")' -- true`,
    `node -e "${JS}" scripts/done-check.mjs -- true`,
    `echo "${JS}" | node - scripts/done-check.mjs -- true`,
    ...['uv run python -', 'npx tsx -', 'mise exec -- node -'].map((c) => doc(`${CHECK} -- ${c}`)),
    `echo "rm -rf /tmp/example/x" | ${SLOT} -- node x.mjs | sh`,
    `echo "${JS}" | NODE_OPTIONS=--inspect ${SLOT} -- node x.mjs`,
  ];
  for (const cmd of floor) {
    assert.ok(denied(plain(cmd)), `plain: ${cmd}`);
    assert.ok(denied(cmd), cmd);
  }
  for (const cmd of [...floor, ...DELETES, `cp /dev/null ${SWITCH}`, 'npm test'].flatMap((c) => [c, ...RUNNERS.map((r) => `${r} ${c}`)])) {
    assert.ok(denied(cmd) >= denied(plain(cmd)), cmd);
    assert.deepEqual(readings(cmd)[0], segments(cmd), cmd);
  }
});

// #1315: a sample string handed to a function may be run by it (parse could be execSync), so it stays refused, and the
// refusal says how to run such a probe.
test('a sample delete string handed to a function stays refused, with the way to run the probe', () => {
  for (const code of ['console.log(parse("rm -rf /tmp/example/x"))', 'for (const s of ["rm -rf /tmp/example/x"]) f(s)', 'console.log(parse("fs.rmSync(p,{recursive:true})"))'])
    assert.match(interpDelete(`node -e '${code}'`)?.deny ?? '', /only sample text.*script file/, code);
});
