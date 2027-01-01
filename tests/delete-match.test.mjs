// scripts/delete-match.mjs, the line reader of the safety-guard mod: case patterns are no commands, and a Bash write
// to a switch file is refused. A plain rm is no longer read here: Claude Code's own rm approval and /setup's Bash(rm *) deny rule hold it (#702).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inPlace, readings, segments, switchDeny } from '../scripts/delete-match.mjs';

// mods/lib/requests.ts reads each segment's program name: a pattern read as a command would look like an rm to it.
test('a case pattern is no segment; the command in its arm is', () => {
  const names = (line) => segments(line).map((c) => c.w[0]?.t);
  assert.deepEqual(names('case $x in rm) echo y;; esac'), ['case', 'echo', 'esac']);
  assert.deepEqual(names('case $x in a|rm|unlink) echo y;; b) ls;; esac'), ['case', 'echo', 'ls', 'esac']);
  assert.deepEqual(names('case $x in *a*|*b*) python3 -c "print(1)";; esac'), ['case', 'python3', 'esac']);
});

test('a Bash write to a switch file is refused; reading one, or a file of that name elsewhere, runs', () => {
  const SW = 'safety' + '.json';
  for (const cmd of [`mv /dev/null ~/x/.claude/onscope/${SW}`, `cp /dev/null ~/x/.claude/onscope/${SW}`, `: > ~/x/.claude/onscope/${SW}`,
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
    `python3 -c "import os; open(os.path.join(os.environ['CLAUDE_CONFIG_DIR'], 'onscope', '${SW}'), 'w')"`, `python3 -c "open('/x/.claude/onscope/workers.json','w')"`, `cd ~/.claude && python3 -c "open('onscope/${SW}','w')"`,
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

test('only the real data folder is held: another folder named onscope takes a switch file name', () => {
  const SW = 'safety' + '.json';
  const OWN = '/srv/my.cfg/onscope';
  const V = '$CLAUDE_CONFIG_DIR/onscope';
  for (const cmd of [
    `cp x "${V}/${SW}"`, 'echo x > "$' + `{CLAUDE_CONFIG_DIR}/onscope/${SW}"`, 'echo x > "$' + `{CLAUDE_CONFIG_DIR:-$HOME/.claude}/onscope/${SW}"`, 'echo x > "$' + `{CLAUDE_CONFIG_DIR:-/x/y}"/onscope/${SW}`,
    `cd "$CLAUDE_CONFIG_DIR" && cp x onscope/${SW}`, `mv /tmp/${SW} ${V}/`, `python3 -c "open('${V}/${SW}','w')"`, `echo x > onscope/${SW}`, `cd - && echo x > ./onscope/${SW}`, `cd onscope && echo x > ${SW}`,
    // Glued to a short flag, alone or after others.
    ...['python3 -c', 'python3 -Bc'].map((p) => `${p}"open('~/.claude/onscope/${SW}','w')"`), `perl -we"unlink('~/.claude/onscope/${SW}')"`,
  ]) assert.ok(switchDeny(cmd), cmd);
  // This session's own folder elsewhere: by its literal path, and only when it is given.
  for (const cmd of [
    `echo x > ${OWN}/${SW}`, `mv ${OWN}/workers.json /tmp/`, `cp /tmp/${SW} ${OWN}`, `cd /srv/my.cfg && echo x > onscope/${SW}`, `cd ${OWN}/domains && echo x > ../${SW}`, `python3 -c "open('${OWN}/${SW}','w')"`,
    `node -e "const d = path.join('/srv/my.cfg', 'onscope'); fs.writeFileSync(path.join(d, '${SW}'), '')"`, `cd /srv/my.cfg && python3 -c "open('onscope/${SW}','w')"`,
  ]) assert.deepEqual([!!switchDeny(cmd, OWN), switchDeny(cmd), switchDeny(cmd, '/srv/other/onscope')], [true, undefined, undefined], cmd);
  for (const p of ['C:/cfg/onscope', '/c/cfg/onscope']) for (const data of ['C:/cfg/onscope', 'C:\\cfg\\onscope']) assert.ok(switchDeny(`echo x > ${p}/${SW}`, data), `${p} ${data}`);
  // Under the home folder it is typed from ~ or $HOME too; under another home it is not that folder.
  for (const cmd of [
    `echo x > ~/.claude-work/onscope/${SW}`, `echo x > "$HOME/.claude-work/onscope/${SW}"`, 'echo x > "$' + `{HOME}/.claude-work/onscope/${SW}"`, `cd ~/.claude-work && echo x > onscope/${SW}`, `cd ~ && echo x > .claude-work/onscope/${SW}`,
    `cd && cp /tmp/${SW} .claude-work/onscope/`, `python3 -c "open(os.path.expanduser('~/.claude-work/onscope/${SW}'),'w')"`, `cd ~ && python3 -c "open('.claude-work/onscope/${SW}','w')"`,
  ]) {
    for (const [data, home] of [['/home/ex/.claude-work/onscope', '/home/ex'], ['/home/ex/.claude-work/onscope', '/home/ex/'], ['C:/Users/x/.claude-work/onscope', 'C:\\Users\\x'], ['C:/Users/x/.claude-work/onscope', '/c/users/x']]) assert.ok(switchDeny(cmd, data, home), `${cmd} ${home}`);
    // Another session's own folder: a .claude-<name> directly in the home folder is a real one too, when the home is told.
    for (const home of ['/home/e', '/srv']) assert.ok(switchDeny(cmd, '/home/ex/.claude/onscope', home), `${cmd} ${home}`);
    assert.equal(switchDeny(cmd, '/home/ex/.claude-work/onscope'), undefined, cmd);
  }
  const other = (p) => [
    `echo x > ${p}/onscope/${SW}`, `cd ${p} && echo x > onscope/${SW}`, `python3 -c "open(os.path.expanduser('${p}/onscope/${SW}'),'w')"`,
    `python3 -c "d='${p}/onscope'; open(d+'/${SW}','w')"`, `python3 -c "c=Path('${p}'); (c/'onscope'/'${SW}').write_text('')"`,
  ];
  for (const h of ['~', '$HOME', '$' + '{HOME}', '/home/ex']) for (const cmd of other(`${h}/.claude-work`)) assert.ok(switchDeny(cmd, '/home/ex/.claude/onscope', '/home/ex'), cmd);
  for (const p of ['/tmp/t/.claude-work', '$T/.claude-work', 'tmp/.claude-work', '~/x/.claude-work', '/home/ex2/.claude-work', '/tmp/home/ex/.claude-work']) {
    for (const cmd of other(p)) assert.equal(switchDeny(cmd, '/home/ex/.claude/onscope', '/home/ex'), undefined, cmd);
  }
  for (const cmd of [`echo x > ~/.claude-myonscope/${SW}`, `python3 -c "open('~/.claude-myonscope/${SW}','w')"`]) assert.equal(switchDeny(cmd, '/home/ex/.claude/onscope', '/home/ex'), undefined, cmd);
  assert.ok(switchDeny(`echo x > ~/.claude-work/onscope/${SW}`, '/home/onscope/.claude-work/onscope', '/home/onscope'));
  for (const cmd of [`echo x > ~/onscope/${SW}`, `cd && echo x > onscope/${SW}`, `python3 -c "open('~/onscope/${SW}','w')"`]) assert.ok(switchDeny(cmd, '/home/ex/onscope', '/home/ex'), cmd);
  // A quote in the folder's name.
  for (const cmd of [`echo x > "/srv/o'brien/onscope/${SW}"`, `echo x > /srv/o\\'brien/onscope/${SW}`, `python3 <<'E'\nopen("/srv/o'brien/onscope/${SW}", 'w')\nE`]) assert.ok(switchDeny(cmd, "/srv/o'brien/onscope"), cmd);
  // . and .. in an inline path, and a bare one.
  for (const p of ['~/.claude/./onscope', '~/.claude/x/../onscope', 'onscope', './onscope']) assert.ok(switchDeny(`python3 -c "open('${p}/${SW}','w')"`), p);
  // Leading .. parts: the session may stand in a folder under the config folder. After a known other place they are that place's.
  for (const cmd of [
    `echo x > ../onscope/${SW}`, `cd .. && echo x > onscope/${SW}`, 'cp /tmp/a ../../onscope/workers.json', `python3 -c "open('../onscope/${SW}','w')"`,
    `cp /tmp/${SW} ../onscope`, `cd - && echo x > ../../onscope/${SW}`, `cd .. && python3 -c "open('onscope/${SW}','w')"`,
  ]) assert.ok(switchDeny(cmd, OWN), cmd);
  for (const cmd of [
    `echo x > /tmp/x/../onscope/${SW}`, `echo x > $T/../onscope/${SW}`, `cd /tmp/x && echo x > ../onscope/${SW}`, `python3 -c "open('/tmp/x/../onscope/${SW}','w')"`,
    `echo x > ../x/onscope/${SW}`, `echo x > ../my-onscope/${SW}`, `cp ../onscope/${SW} /tmp/`, `python3 -c "open('../onscope/${SW}').read()"`,
  ]) assert.equal(switchDeny(cmd, OWN), undefined, cmd);
  // A relocated config folder by its own last name, from beside it.
  const WORK = '/home/ex/.claude-work/onscope';
  for (const p of ['../.claude-work', '.claude-work', '../../.claude-work']) for (const cmd of [`echo x > ${p}/onscope/${SW}`, `python3 -c "open('${p}/onscope/${SW}','w')"`]) {
    assert.deepEqual([!!switchDeny(cmd, WORK, '/home/ex'), !!switchDeny(cmd), !!switchDeny(cmd, OWN)], [true, true, true], cmd);
  }
  for (const p of ['tmp/.claude-work', '/tmp/.claude-work', '$T/.claude-work', '../x.claude-work']) assert.equal(switchDeny(`echo x > ${p}/onscope/${SW}`, WORK, '/home/ex'), undefined, p);
  // Inline code that names the folder first, or joins the file to it.
  const named = (d) => [
    `python3 -c "d='${d}'; open(d+'/${SW}','w')"`, `python3 -c "d=Path('${d}'); (d/'${SW}').write_text('')"`, `node -e "const d = '${d}'; fs.writeFileSync(path.join(d, '${SW}'), '')"`,
    `node -e "fs.writeFileSync(path.join('${d}', '${SW}'), '')"`, `python3 -c "from pathlib import Path; (Path('${d}')/'${SW}').write_text('x')"`,
  ];
  for (const d of ['../onscope', './onscope', 'onscope', '../../onscope']) for (const cmd of named(d)) assert.ok(switchDeny(cmd, OWN), cmd);
  for (const d of ['/tmp/x/onscope', 'tmp/cfg/onscope', '../x/onscope']) for (const cmd of named(d)) assert.equal(switchDeny(cmd, OWN), undefined, cmd);
  assert.equal(switchDeny(`cd /tmp/x && python3 -c "d='onscope'; open(d+'/${SW}','w')"`, OWN), undefined);
  assert.equal(switchDeny(`python3 -c "d='../onscope'; open(d+'/${SW}').read()"`, OWN), undefined);
  for (const cmd of [
    `echo x > /tmp/x/onscope/${SW}`, `cp ~/.claude/onscope/workers.json $T/onscope/`, `echo x > $T/onscope/workers.json`, `printf '{}' > tmp/cfg/onscope/workers.json`, `mv /tmp/x/onscope/${SW} /tmp/`, `cd ~/work/onscope && echo x > ${SW}`,
    `cd /tmp/x && echo x > onscope/${SW}`, `sed -i 's/a/b/' ./tmp/onscope/${SW}`, `echo x > /tmp${OWN}/${SW}`, `echo x > /srv/myxcfg/onscope/${SW}`, `echo x > $CLAUDE_CONFIG_DIR_OLD/onscope/${SW}`,
    `python3 -c "open('/tmp/x/onscope/${SW}','w')"`, `python3 -c "open('/tmp${OWN}/${SW}','w')"`, `node -e "const d = '/tmp/x/onscope'; fs.writeFileSync(d + '/${SW}', '')"`, `cd /tmp/x/onscope && python3 -c "open('${SW}','w')"`, `node -e "fs.copyFileSync('~/.claude/onscope/${SW}', 'tmp/onscope/${SW}')"`,
  ]) assert.equal(switchDeny(cmd, OWN), undefined, cmd);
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

// The interpreter's code words in each spelling codeWords() knows.
test('inline code is read in every spelling of its flag', () => {
  const V = '/home/example/.claude/onscope/safety' + '.json';
  const js = `fs.writeFileSync('${V}', '{}')`;
  const py = `open('${V}', 'w')`;
  for (const cmd of [
    `node --eval="${js}"`, `node -p"${js}"`, `node --require ./setup.js -e "${js}"`, `node --import "data:text/javascript,${js}"`, `bun -e "${js}"`,
    `deno eval "Deno.writeTextFileSync('${V}', '{}')"`, `deno eval --ext js "${js}"`, `python3 -I -c "${py}"`, `python3 -Bc "${py}"`, `python3 -W ignore -c "${py}"`, `python3 -m timeit "${py}"`,
    `perl -e 'unlink("${V}")'`, `perl -le 'unlink("${V}")'`, `php -R 'unlink("${V}");'`, `php -B 'unlink("${V}");'`, `R -e 'unlink("${V}")'`, `Rscript -e 'unlink("${V}")'`, `p''ython3 -c "${py}"`, `timeout 5 python3 -c "${py}"`,
  ])
    assert.ok(switchDeny(cmd), cmd);
});

// #1244: stdin is code only where the interpreter reads its program from it; for a script file it is the script's data.
test('text piped or fed to an interpreter is code unless the interpreter runs a script file', () => {
  const V = '/home/example/.claude/onscope/safety' + '.json';
  const w = `writeFileSync(${V}, x)`; // no quotes, so it stands in any string
  const js = `require("fs").writeFileSync("${V}", "{}")`;
  const py = `open("${V}", "w").write("{}")`;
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
    `echo 'unlink("${V}")' | R --no-save`,
    `echo 'unlink("${V}")' | R scripts/x.R`, // R runs no file named so
    `echo "node -e '${js.replaceAll('"', '\\"')}'" | bash -s`,
    `echo '${js}' | node scripts/x.mjs; echo '${js}' | node`,
    `node -e '${js}' scripts/x.mjs`,
    // A script that runs its own stdin as code: a framework's shell, a REPL or runner, or one told to read stdin (-).
    `python manage.py shell <<'EOF'\n${py}\nEOF`,
    `echo '${py}' | sudo -u app env A=1 python3 manage.py shell_plus`,
    `echo 'File.write("${V}", "{}")' | ruby bin/rails runner -`,
    `echo 'File.write("${V}", "{}")' | ruby script/rails.rb console`,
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
    `echo '${w}' | node pass.js | sudo bash`,
    `echo '${py}' | python3 cat.py | python3`,
    `echo '${js}' | node pass.js | tee /tmp/example/a.log | node -`,
    `echo '${w}' | node pass.js | node pass.js | sh`,
    `echo '${w}' | node pass.js | source /dev/stdin`,
    `python3 cat.py <<'EOF' | python3\n${py}\nEOF`,
    `bash <(echo '${w}' | node pass.js)`,
    `echo '${w}' | node pass.js > /tmp/example/run.sh`,
    // The script is no plain top-level stage: a group, a loop, a nested shell or a function whose output goes on.
    `{ echo '${js}' | node x.mjs; } | node`,
    `(echo '${js}' | node x.mjs) | node`,
    `(echo '${w}' | node x.mjs) > /tmp/example/run.sh`,
    `{ echo '${w}' | node x.mjs; } > /tmp/example/run.sh`,
    `for i in 1; do echo '${py}' | python3 x.py; done | python3`,
    `if true; then echo '${py}' | python3 x.py; fi | python3`,
    `sh -c "echo '${w}' | node x.mjs" | sh`,
    `sh -c "echo '${w}' | node scripts/x.mjs"`,
    // A process substitution, a loop, a file or a program that runs what it reads, later on the line.
    `echo '${py}' | python3 x.py | tee >(python3)`,
    `exec > >(python3); echo '${py}' | python3 x.py`,
    `echo '${py}' | python3 x.py | while read l; do python3 -c "$l"; done`,
    `echo '${w}' | node x.mjs | cat > /tmp/example/run.sh`,
    `echo '${w}' | node x.mjs | tee /tmp/example/run.sh`,
    `echo '${w}' | node x.mjs | xargs -I{} sh -c '{}'`,
    `echo '${w}' | node x.mjs | parallel`,
    `echo '${w}' | node x.mjs | ssh build.example.com`,
    `echo '${w}' | node x.mjs > /tmp/example/a.log; sh /tmp/example/a.log`,
    `echo '${w}' | node x.mjs > /tmp/example/a.log\nsource /tmp/example/a.log`,
    `echo '${w}' | node x.mjs > /tmp/example/a.log && eval "$(cat /tmp/example/a.log)"`,
    `echo '${w}' | node x.mjs > /tmp/example/a.log && chmod +x /tmp/example/a.log && /tmp/example/a.log`,
    // The environment may make the interpreter read stdin after all.
    `echo '${py}' | PYTHONINSPECT=1 python3 x.py`,
    `echo '${js}' | NODE_OPTIONS='--require ./run-stdin.js' node x.mjs`,
    `echo '${py}' | env PYTHONINSPECT=1 python3 x.py`,
    `export PYTHONINSPECT=1; echo '${py}' | python3 x.py`,
    // The shell runs a substitution in an unquoted here-document itself.
    `node x.js <<EOF\n$(python3 -c '${py}')\nEOF`,
    `node x.js <<EOF\n\`python3 -c '${py}'\`\nEOF`,
  ])
    assert.ok(switchDeny(cmd), cmd);
  for (const cmd of [
    `echo '[{"finding":"fs.writeFileSync(${V}, x) was missed"}]' | node ~/work/example-app/scripts/log.mjs add --depth 2`,
    `echo '${js}' | node scripts/x.mjs`,
    `printf '%s\\n' '${py}' | python3 tools/report.py`,
    `echo '${py}' | python3 -u tools/report.py`,
    `echo '${js}' | node --no-warnings scripts/x.mjs`,
    `cd /tmp/example && echo '${js}' | node scripts/x.mjs`,
    `node scripts/x.mjs <<'EOF'\n${js}\nEOF`,
    `python3 tools/report.py <<< '${w}'`,
    `echo '${w}' | ruby tools/report.rb`,
    `echo '${w}' | node scripts/log.mjs add | tail -3`,
    `echo '${w}' | node scripts/log.mjs add | python3 tools/report.py`,
    `echo '${w}' | node scripts/log.mjs add > /tmp/example/a.log 2>&1`,
    `echo '${w}' | node scripts/log.mjs add && git status`,
    `echo '${w}' | node scripts/log.mjs add | tee -a /tmp/example/a.log | grep -c ok`,
    `node x.js <<'EOF'\n$(python3 -c '${py}')\nEOF`,
    `node x.js <<EOF\n${js}\nEOF`,
  ])
    assert.equal(switchDeny(cmd), undefined, cmd);
});

// #1460: cat hands its here-document on whole, so an interpreter or a shell behind the pipe runs it as code.
test('a here-document that cat pipes into an interpreter is code; one it writes to a file or a reader is not', () => {
  const V = '/home/example/.claude/onscope/safety' + '.json';
  const w = `writeFileSync(${V}, x)`; // no quotes, so it stands in any string
  const js = `require('fs').writeFileSync('${V}', '{}')`;
  const py = `open('${V}', 'w').write('{}')`;
  const doc = (first, rest, text = js) => `${first} <<'X'${rest}\n${text}\nX`;
  for (const cmd of [
    doc('cat', ' | node'), doc('cat', ' | python3', py), doc('cat', ' | sh', `node -e "${js}"`), doc('cat', ' | bash -s', `python3 -c "${py}"`),
    doc('cat -', ' | node -'), doc('cat', ' |& node'), `cat <<< "${js}" | node`, `cat <<X | node\n${js}\nX`,
    // Through stages that pass the text on whole, and an echo through them.
    doc('cat', ' | cat | node'), doc('cat', ' | tee /tmp/example/a.log | node'), doc('cat', ' | cat - | tee -a a.log | cat | node'),
    doc('tee a.log', ' | node'), doc('cat head.js -', ' | node'), `echo "${js}" | cat | node`, doc('cat', ' | cat | sh', `node -e "${js}"`),
    // In other places of a line: after a command, over a line break, wrapped, in sh -c, and a script file whose output runs.
    doc('git status\ncat', ' | node'), doc('cd /tmp/example && cat', ' \\\n  | node'), doc('command cat', ' | sudo env A=1 node'), `sh -c "cat <<X | python3\n${py}\nX"`,
    `${doc('cat', ' | node')}\necho done`, doc('cat', ' | node x.mjs | sh', w), doc('cat', ' 2>/dev/null | node'),
  ])
    assert.ok(switchDeny(cmd), cmd);
  for (const cmd of [
    doc('cat > /tmp/example/probe.mjs', ''), doc('cat', ' > /tmp/example/probe.mjs'), doc('cat', ''), `${doc('cat > probe.mjs', '')}\nnode probe.mjs`,
    doc('cat', ' | grep writeFileSync'), doc('cat', ' | wc -l'), doc('cat', ' | tee notes.md'), doc('cat', ' | cat | head -3'), doc('cat', ' | git commit -F -'),
    'cat probe.mjs | node', `${doc('cat', ' | grep rm')}\ncat probe.mjs | node`, doc('cat', ' && node'), doc('cat', '; echo 1 | node'), doc('cat probe.mjs', ' | node'),
    doc('cat', ' | node scripts/x.mjs'), doc('cat', ' | cat | python3 tools/report.py', py), doc('cat', ' | node scripts/log.mjs add | tail -3'),
    doc('cat', ' | grep -c rm | node'), doc('cat', ' | node', "fs.writeFileSync('/home/example/.claude/onscope/notes.json', '')"),
  ])
    assert.equal(switchDeny(cmd), undefined, cmd);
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
  const js = "require('fs').writeFileSync('/home/example/.claude/onscope/safety" + ".json', '{}')";
  const doc = (rest, text = js) => `cat <<'X'${rest}\n${text}\nX`;
  const run = `node -e "${js}"`;
  for (const cmd of ['| sh', '| node', 'bash -c "| sh"', 'echo "| bash" | sh', "bash <<'X'\n| bash\nX", doc(' | sh', '| bash'), "sh -c '| cat | node'"]) {
    assert.equal(switchDeny(`${cmd} # onscope`), undefined, cmd); // a line without the word is not read at all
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
    assert.ok(switchDeny(cmd), cmd);
  for (const cmd of [
    ...['bash ./run.sh', 'bash -eu ./run.sh', 'bash -e -x run.sh --all', 'bash -- run.sh', 'bash -n', 'bash -en', 'sudo bash run.sh'].map(sh => doc(` | ${sh}`, run)),
    `bash run.sh <<'X'\n${run}\nX`,
    // The echo runs inside bash -c and writes a file: it is no stage of the outer pipe.
    `bash -c 'echo "${js.replaceAll("'", '')}" > /tmp/example/a.txt' | node`, doc(' | grep "$(whoami)" | node'), `cat <<'X' > a.txt; date | node - "$(pwd)"\n${js}\nX`,
  ])
    assert.equal(switchDeny(cmd), undefined, cmd);
  const sw = 'cp /dev/null ~/.claude/onscope/safety.json';
  assert.ok(switchDeny(doc(' | tee "$(date).log" | bash -s "$(pwd)"', sw)));
  assert.equal(switchDeny(doc(' | bash run.sh', sw)), undefined);
  for (const cmd of [`echo '${sw}' | fish -C 'set x 1'`, `echo '${sw}' | fish -N -d 3`, `echo '${sw}' | zsh --emulate sh`, `sh 0<<'X'\n${sw}\nX`]) assert.ok(switchDeny(cmd), cmd);
});

// #1258: worker.mjs --report <name> - keeps its stdin as the report's text, so a report may name a switch write. Only that
// call of onscope's own script, by its full path; any other script, path, option or shape is read as before.
test("the report text onscope's own worker.mjs reads from stdin is data", () => {
  const V = '/home/example/.claude/onscope/safety' + '.json';
  const w = `writeFileSync(${V}, x)`; // no quotes, so it stands in any string
  const own = '/home/example/.claude/onscope/bin/worker.mjs';
  const text = `A worker that runs ${w} would ask first.`;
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
    `node ${own} --report demo - <<'EOF'\nIt ran $(date), then ${w}\nEOF`, // quoted: nothing in it is expanded
    `node ${own} --report demo - <<EOF\n${text}\nEOF`,
  ])
    assert.equal(switchDeny(cmd), undefined, cmd);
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
    `node ${own} --report demo - <<EOF\n$(${w})\nEOF`,
    `node ${own} --report demo - <<EOF\n\`${w}\`\nEOF`,
    `node ${own} --report demo - <<EOF\n$\\\n(${w})\nEOF`,
    `node ${own} --report demo - <<EOF\n\${ ${w}; }\nEOF`,
    `node ${own} --report demo - <<EOF\n\${| ${w}; }\nEOF`,
    doc('node /home/*/onscope/bin/worker.mjs --report demo -'),
    doc('node /home/{a,b}/onscope/bin/worker.mjs --report demo -'),
    doc(`node ${own} --report -x -`),
    doc(`node ${own} --report demo shell`), // a last word that is no -
    `${doc(`node ${own} --report demo -`)}\necho '${text}' | node`,
  ])
    assert.ok(switchDeny(cmd), cmd);
});

// #1201: the shell expands an unquoted here-document before any script reads it, and a script an earlier step of the
// line wrote or replaced is not known to keep its stdin as data.
test('an expansion in an unquoted here-document, and a script the line itself wrote, make the text code', () => {
  const V = '/home/example/.claude/onscope/safety' + '.json';
  const w = `writeFileSync(${V}, x)`; // no quotes, so it stands in any string
  const doc = (pre, post = '') => `${pre}node x.mjs <<'EOF'${post}\n${w}\nEOF`;
  for (const cmd of [doc(''), doc('git status && '), doc('head -3 x.mjs; '), doc("cat > y.mjs <<'A'\nq\nA\n"), doc('node x.mjs --inbox w && '), doc('node --check x.mjs && '), doc('git add x.mjs && '), `node x.mjs <<EOF\n${w}\nEOF`, `node x.mjs <<'EOF'\n\${ ${w}; }\nEOF`])
    assert.equal(switchDeny(cmd), undefined, cmd);
  for (const cmd of [
    `node x.mjs <<EOF\n$\\\n(${w})\nEOF`,
    `node x.mjs <<EOF\n\${ ${w}; }\nEOF`,
    `node x.mjs <<EOF\n\${| ${w}; }\nEOF`,
    `node x.mjs <<EOF\n\`${w}\`\nEOF`,
    doc("echo 'x' > x.mjs; "), doc('echo x >> ./x.mjs && '), doc('cp /bin/sh x.mjs && '), doc('printf x | tee x.mjs; '),
    doc('ln -sf run.sh "x.mjs"\n'), doc("cat > x.mjs <<'A'\nq\nA\n"), doc('node() { sh; }; '), doc('node gen.mjs x.mjs; '), doc('node x.mjs --out x.mjs; '), doc('node y.mjs > x.mjs; '), doc('git mv y.mjs x.mjs; '), doc('git checkout main x.mjs; '), doc('alias node=sh\n'),
    // Review of #1247: each clause of outputRuns that no case needed before.
    `sh -c "echo '${w}' | node x.mjs"; git status`,
    `(node x.mjs <<< '${w}')`,
    `${doc('', ' > a.log')}\n$SHELL a.log`,
    `${doc('', ' > a.log')}\nenv -S 'sh a.log'`,
  ])
    assert.ok(switchDeny(cmd), cmd);
});

// #1315: heavy-slot.mjs run and done-check.mjs run the command after their --, so it is read as if it stood alone. The
// matcher read it as the runner script's own data and let every shape through.
const SWITCH = '~/.claude/onscope/safety' + '.json';
const JS = `require('fs').writeFileSync('${SWITCH}', '{}')`;
const PY = `os.remove('${SWITCH}')`;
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
const WRITES = [`node -e "${JS}"`, `timeout 5 node -e "${JS}"`, `sh -c 'node -e "${JS.replaceAll("'", '')}"'`, `node <<'EOF'\n${JS}\nEOF`,
  `python3 -c "${PY}" | tail -3`, `env -S'python3 -c "${PY.replaceAll("'", '')}"'`];

test("a command behind onscope's own runners is read like the command alone", () => {
  for (const r of RUNNERS) {
    for (const cmd of [...WRITES.map((d) => `${r} ${d}`), `cd /tmp/example && ${r} ${WRITES[0]}`, `git status\n${r} ${WRITES[0]}`, `sh -c '${CHECK} -- python3 -c "${PY.replaceAll("'", '')}"'`, ...(r.includes('$(') ? [] : [`echo "${JS}" | ${r} node`])]) // a substitution's own command stands between the echo and node
      assert.ok(switchDeny(cmd), cmd);
    for (const cmd of [`${r} cp /dev/null ${SWITCH}`, `${r} sh -c 'cp /dev/null ${SWITCH}'`])
      assert.match(switchDeny(cmd)?.deny ?? '', /onscope switch file/, cmd);
  }
  // Inside each string the shell or env opens, and a label that is -- behind a runner with one -- only.
  const inner = `${CHECK} -- python3 -c "${PY.replaceAll("'", '')}"`;
  for (const cmd of [`eval '${inner}'`, `bash <<'EOF'\n${inner}\nEOF`, `echo '${inner}' | sh`, `env -S'${inner}'`, `${CHECK} -- sh -c '${SLOT} --label -- -- python3 -c "${PY.replaceAll("'", '')}"'`])
    assert.ok(switchDeny(cmd), cmd);
  // Which word is the runner is a guess, so the words after a later -- count too, whatever stands before it.
  assert.ok(switchDeny(`node other.mjs scripts/done-check.mjs -- node -e "${JS}"`));
});

test('an everyday command behind a runner, or one that only names a runner, is not refused', () => {
  const everyday = ['npm test', 'node --test tests/x.test.mjs', `node x.mjs --note "${JS} is risky"`, `node -e "console.log(1)" # ${SWITCH}`, `cat ${SWITCH}`,
    'git diff main -- scripts/delete-match.mjs', 'git log --oneline -- node_modules', `grep -rn "${JS}" -- scripts`, `git commit -m "fix: node -e with ${JS} -- read behind heavy-slot.mjs" -- scripts/x.mjs`, 'npm run lint -- --fix'];
  const named = [`node other.mjs -- node -e "${JS}"`, `${CHECK} --note "${JS}"`, `${SLOT} --`, 'cat scripts/done-check.mjs -- x', 'git log -- scripts/done-check.mjs',
    'grep -rn done-check.mjs -- scripts', 'git diff "$BASE" -- scripts/delete-match.mjs', `git diff "$BASE" -- node -e "${JS}"`];
  for (const cmd of [...named, ...RUNNERS.flatMap((r) => everyday.map((e) => `${r} ${e}`))])
    assert.equal(switchDeny(cmd), undefined, cmd);
});

// The review of PR #1324: read only in place of the plain reading, a wrong guess about the runner hid a write that was
// refused before. The plain reading of a line is the one it has when the runner is a script of any other name
// and no word has an expansion, which may name a runner too.
test('a line that names a runner is never judged weaker than its plain reading', () => {
  const plain = (cmd) => cmd.replace(/(?:done-check|heavy-slot)\.mjs/gi, 'other.mjs').replace(/\$(?:[SP]\b|\(date\))/g, 'other');
  const denied = (cmd) => !!(switchDeny(cmd));
  const doc = (cmd) => `${cmd} <<'EOF'\n${PY}\nEOF`;
  const floor = [
    `echo "${JS}" | node --no-warnings /dev/stdin scripts/done-check.mjs -- true`,
    `node --no-warnings /dev/stdin scripts/done-check.mjs -- true <<'EOF'\n${JS}\nEOF`,
    doc('python3 -u /dev/stdin scripts/done-check.mjs -- true'),
    ...['--require', '-r', '--import'].map((o) => `node ${o} scripts/done-check.mjs -e "${JS}" -- true`),
    `node -p scripts/done-check.mjs -e "${JS}" -- true`,
    `python3 -W scripts/done-check.mjs -c "${PY}" -- true`,
    `perl -I scripts/done-check.mjs -e 'unlink("${SWITCH}")' -- true`,
    `node -e "${JS}" scripts/done-check.mjs -- true`,
    `echo "${JS}" | node - scripts/done-check.mjs -- true`,
    ...['uv run python -', 'npx tsx -', 'mise exec -- node -'].map((c) => doc(`${CHECK} -- ${c}`)),
    `echo "${JS}" | ${SLOT} -- node x.mjs | sh`,
    `echo "${JS}" | NODE_OPTIONS=--inspect ${SLOT} -- node x.mjs`,
  ];
  for (const cmd of floor) {
    assert.ok(denied(plain(cmd)), `plain: ${cmd}`);
    assert.ok(denied(cmd), cmd);
  }
  for (const cmd of [...floor, ...WRITES, `cp /dev/null ${SWITCH}`, 'npm test'].flatMap((c) => [c, ...RUNNERS.map((r) => `${r} ${c}`)])) {
    assert.ok(denied(cmd) >= denied(plain(cmd)), cmd);
    assert.deepEqual(readings(cmd)[0], segments(cmd), cmd);
  }
});

