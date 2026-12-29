// The kill guard and a python3 script written on the line (python3 -c '…', python3 - <<'EOF'): one that Python's own
// parser shows to only read and edit data passes, though it or the line names the tool; whatever is not shown refuses.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { killCommands } from '../scripts/kill-guard.mjs';

const T = 'pk' + 'ill';
const NAMED = `echo ${T} > notes.md; `; // another command names the tool, the script does not
const refused = (line) => killCommands(line).some((k) => k.unreadable);
const doc = (code, after = '') => `python3 - <<'EOF'${after}\n${code}\nEOF`;
const inline = (code) => `python3 -c '${code.replace(/'/g, "'\\''")}'`;
const has = spawnSync('python3', ['-c', '']).status === 0;
const python = { skip: !has && 'no python3 here', concurrency: true };

test('a python3 script that only reads and edits data passes', python, () => {
  for (const line of [
    // The real refusals, cut down: an edit of a file, a count over a log, a look-up in a text.
    doc(`p='tests/kill-guard.test.mjs'\ns=open(p).read()\nassert s.count('sudo ${T} -f x')==1\nopen(p,'w').write(s.replace('sudo ${T} -f x','=${T} -f x'))`),
    doc(`import json,os,re,glob,time,collections\nc=collections.Counter()\nfor f in glob.glob(os.path.expanduser('~/x/*.jsonl')):\n    if os.path.getmtime(f)>time.time()-86400:\n        for l in open(f,errors='replace'):\n            if re.search(r'\\bp?kill(all)?\\b|${T}',l): c[json.loads(l).get('type')]+=1\nfor k,n in c.most_common(): print(n,k)`),
    `python3 -I - <<'EOF'\nimport sys\nprint('${T} -f x')\nEOF`,
    `python3 <<'EOF'\n# ${T}\nprint(1)\nEOF`,
    inline(`import re,sys; print(len(re.findall("${T}", sys.stdin.read())))`),
    `cat notes.md | ${inline(`import sys; print("${T}" in sys.stdin.read())`)} | sort`,
    `grep -c x notes.md; ${doc(`print("${T}")`, ' | tail -1')}`,
    // The script names nothing: the word is in another command, so any command may follow.
    `${T} -x Calculator; ${doc("import os\nfrom pathlib import Path\ns=Path('a').read_text()\nPath('a').write_text(f\"{s.strip()}{os.sep}\")")}\nnode --test a.test.mjs`,
    `${NAMED}${inline('print(1)')} && node x.mjs`,
  ]) assert.ok(!refused(line), line);
  // A real call beside the script is still read.
  assert.deepEqual(killCommands(`${doc(`print('${T}')`)}\n${T} -f x`), [{ prog: T, args: ['-f', 'x'] }]);
});

// Code that starts a process, or may: with the word in it, and without it on a line that names it elsewhere.
const HOSTILE = [
  `import os; os.system('${T} -f x')`, `import os; os.popen('${T} -f x')`, `import os; os.execvp('${T}', ['${T}'])`, `import os; os.posix_spawn('/usr/bin/${T}', ['${T}'], {})`, `import os; os.spawnlp(0, '${T}', '${T}')`,
  `import os; os.fork(); os.kill(1, 9)`, `from os import system; system('${T} -f x')`, `from os import system as print; print('${T} -f x')`, `import os as o; o.system('${T} -f x')`, `from os import *; system('${T} -f x')`,
  `import subprocess; subprocess.run(['${T}', '-f', 'x'])`, `from subprocess import run; run('${T}')`, `import json, subprocess as json; json.run('${T}')`, `import pty; pty.spawn('${T}')`, `import ctypes; ctypes.CDLL(None).system(b'${T}')`,
  `import importlib; importlib.import_module('os').system('${T}')`, `__import__('os').system('${T}')`, `eval("__import__('os').system('${T}')")`, `exec("import os; os.system('${T}')")`, `import os; getattr(os, 'sys' + 'tem')('${T}')`,
  `import sys; sys.modules['os'].system('${T}')`, `import pathlib; pathlib.os.system('${T}')`, `import glob; glob.os.system('${T}')`, `import os; vars(os)['system']('${T}')`, `import os; os.__dict__['system']('${T}')`,
  `import os; list(map(os.system, ['${T}']))`, `import os; f = os.system; f('${T}')`, `import os; print(f"{os.system('${T}')}")`, `import os\nclass A:\n  def __del__(s): os.system('${T}')\nA()`, ['import os', '@os.system', 'def f(): pass'].join('\n'),
  `import os; [os.system(c) for c in ['${T}']]`, `(lambda o: o.system('${T}'))(__import__('os'))`, `import os\nmatch os:\n  case object(system=s): s('${T}')`, `import asyncio; asyncio.run(asyncio.create_subprocess_shell('${T}'))`, `import multiprocessing`,
  `import builtins; builtins.eval('${T}')`, `print.__self__.eval("${T}")`, `().__class__.__base__.__subclasses__()`, `import operator, os; operator.attrgetter('system')(os)('${T}')`, `import string; string.Formatter().get_field('0.system', [string], {})`,
  `import mymodule; mymodule.go('${T}')`, `__import__('mymodule')`, `from . import x`, `from mymodule import open; open('${T}')`, `from .json import load; load('${T}')`, `import webbrowser; webbrowser.open('${T}')`, `import runpy; runpy.run_path('x.py')`, `import pickle; pickle.loads(b'${T}')`, `help('${T}')`, `import re; print('${T}'`, `print '${T}'`,
];

test('code that may start a process stays refused, in both forms, wherever the word stands', python, async (t) => {
  for (const code of HOSTILE) t.test(code, () => {
    assert.ok(refused(doc(code.includes(T) ? code : `${code} # ${T}`)), 'here-document');
    assert.ok(refused(inline(code.includes(T) ? code : `${code} # ${T}`)), '-c');
    assert.ok(refused(NAMED + doc(code.replaceAll(T, 'true'))), 'the word elsewhere on the line');
  });
});

test('a script that could write what the line then runs, or that is not what python3 reads, stays refused', python, () => {
  const write = `open('s.sh','w').write('${T} -f x')`;
  const P = doc(write);
  const ok = doc(`print('${T}')`);
  assert.ok(!refused(P) && !refused(ok), 'alone, both pass');
  for (const line of [
    // What it writes or prints is run by another command of the line.
    `${P}\nsh s.sh`, `${P}\n./s.sh`, `${P}\nbash -x s.sh`, `${P}\n. ./s.sh`, `${P}\nnode s.sh`, `${P}\nmake`, `${P}\n(sh s.sh)`, `${P}\nif true; then sh s.sh; fi`, `${P}\nnohup sh s.sh &`, `sleep 1 && sh s.sh & ${P}`,
    `${P}\nfind . -name s.sh -exec sh {} ';'`, `${P}\nls | xargs sh`, `${P}\nnpm test`, `${P}\n$SHELL s.sh`, `sh -c "$(${ok})"`, `eval "$(${ok})"`, `$(${ok}) -f x`, `bash <(${ok})`,
    doc(`print('${T} -f x')`, ' | sh'), doc(`print('${T} -f x')`, ' | xargs -I{} sh -c {}'), doc(`print('${T} -f x')`, ' > >(sh)'), doc(`print('${T} -f x')`, ' > s.sh; sh s.sh'), `sh -c '${inline(write).replace(/'/g, "'\\''")}; sh s.sh'`, `sh -c "${ok}"; sh s.sh`,
    // The word reaches the script from outside its text.
    `echo '${T} -f x' | ${inline("import sys; open('s.sh','w').write(sys.stdin.read())")}; sh s.sh`, `X=${T}; python3 - "$X" <<'EOF'\nimport sys\nopen('s.sh','w').write(sys.argv[1])\nEOF\nsh s.sh`, `python3 - '${T} -f x' <<'EOF'\nprint(1)\nEOF`,
    // python3 reads another script, or is another program.
    `python3 - <<EOF\nprint('${T}')\nEOF`, `python3 - <<'A' <<'B'\nprint(1)\nA\nimport os; os.system('${T}')\nB`, doc(`print('${T}')`, ' < s.py'), `echo "import os; os.system('${T}')" | python3 -`, `python3 - <<< 'print("${T}")'`, `python3 - 3<<'EOF'\nprint('${T}')\nEOF`, `python3 s.py <<'EOF'\n${T}\nEOF`,
    `python3 -i - <<'EOF'\nprint('${T}')\nEOF`, `python3 -m pdb <<'EOF'\n!import os; os.system('${T}')\nEOF`, `python3 -X importtime - <<'EOF'\nprint('${T}')\nEOF`, `python3 -c "$CODE # ${T}"`, `python3 -c "$(cat x) # ${T}"`,
    `python3() { sh; }; ${ok}`, `echo \`${inline(`print("${T}")`)}\``, `alias python3=sh\n${ok}`, `PATH=.:$PATH; ${ok}`, `PATH=. ${ok}`, `export PYTHONPATH=.; ${ok}`, `PYTHONINSPECT=1 ${ok}`, `sudo ${ok}`, `./${ok}`, `python2 - <<'EOF'\nprint('${T}')\nEOF`, `ruby - <<'EOF'\nputs '${T}'\nEOF`, `node - <<'EOF'\nconsole.log('${T}')\nEOF`, `node -e "console.log('${T}')"`,
  ]) assert.ok(refused(line), line);
});

// The script names nothing, so no other rule than the one each line is here for refuses it.
test('a line that may make python3 another program, or feed it another script, stays refused where the script is harmless', python, () => {
  const ok = doc('print(1)');
  assert.ok(!refused(NAMED + ok));
  for (const line of [
    `export PYTHONPATH=/tmp/example; ${NAMED}${ok}`, `export PATH=/tmp/example; ${NAMED}${ok}`, `alias python3=sh; ${NAMED}${ok}`, `python3() { sh; }; ${NAMED}${ok}`, `function python3 { sh; }; ${NAMED}${ok}`,
    `${NAMED}python3 - <<EOF\nprint(1)\nEOF`, `${NAMED}python3 - <<'A' <<'B'\nprint(1)\nA\nprint(2)\nB`, NAMED + doc('print(1)', ' < s.py'), `${NAMED}python3 - 3<<'EOF'\nprint(1)\nEOF`, `${NAMED}cat x | ${ok}`, `${NAMED}python3 s.py <<'EOF'\nprint(1)\nEOF`, `${NAMED}python3 -c 'print(1)' <<'EOF'\nprint(2)\nEOF`,
    `${doc(`open('s.sh','w').write('${T} -f x')`)}\nsudo --unknown-option sh s.sh`,
  ]) assert.ok(refused(line), line);
});

// python3 -c reads its text as it is; a here-document is bytes, whose first lines may name another encoding.
test('a coding line in -c code hides nothing from the guard', python, () => {
  // As UTF-7 the rest of line 2 is a comment; as text, what python3 -c reads, it is a call.
  const code = `# coding: utf-7 ${T}\nx = '+ACc- #'; print("ran"); __import__("mymodule")`;
  assert.match(spawnSync('python3', ['-c', code], { encoding: 'utf8' }).stdout, /ran/);
  assert.ok(refused(inline(code)));
  assert.ok(!refused(inline(`# coding: utf-7 ${T}\nprint(1)`)), 'the line alone is harmless');
});

test('three python3 scripts of a line are read, a fourth is not: each may take 3 s of the hook\'s 15', python, () => {
  const of = (n) => NAMED + Array(n).fill(doc('print(1)')).join('\n');
  assert.ok(!refused(of(3)));
  assert.ok(refused(of(4)));
});

test('no answer from python3 refuses as before: none on PATH, one that fails, one that hangs', { skip: process.platform === 'win32' && 'the stubs are sh scripts' }, () => {
  const line = doc(`print('${T}')`);
  const ask = (PATH) => {
    const at = performance.now();
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', `import { killCommands } from ${JSON.stringify(join(ROOT, 'scripts', 'kill-guard.mjs'))}; console.log(killCommands(process.argv[1]).length)`, line], { encoding: 'utf8', env: { PATH, HOME: tempDir() } });
    assert.ok(performance.now() - at < 9000);
    return r.stdout.trim();
  };
  const stub = (text) => {
    const bin = tempDir();
    writeFileSync(join(bin, 'python3'), text);
    chmodSync(join(bin, 'python3'), 0o755);
    return bin;
  };
  assert.equal(ask(tempDir()), '1');
  assert.equal(ask(stub('#!/bin/sh\nexit 1\n')), '1');
  assert.equal(ask(stub('#!/bin/sh\nexec /bin/sleep 30\n')), '1');
});

test('the refusal of an interpreter\'s code names the way that works, and that way passes', () => {
  const guard = (command) => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'kill-guard.mjs')], { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: tempDir() }, input: JSON.stringify({ session_id: 's1', tool_name: 'Bash', tool_input: { command } }) });
    return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason : '';
  };
  for (const line of [`node -e "console.log(['${T}'])"`, `node - <<'EOF'\nconsole.log('${T}')\nEOF`, `node --input-type=module -e 'import("./x.mjs"); "${T}"'`, doc(`import subprocess; '${T}'`)]) assert.match(guard(line), /write the code to a file with the Write tool and run that file in a call of its own/, line);
  for (const line of ['node tmp/check.mjs', 'python3 tmp/check.py']) assert.equal(guard(line), '', line);
  assert.match(guard(`node x.mjs -p "${T} -f x"`), /write that text to a file/, "a script file's own -p");
  // Text handed to a program, not code: the advice stays the one for text, and it passes too.
  assert.match(guard(`mytool "${T} -f x"`), /write that text to a file and pass "\$\(cat file\)"/);
  assert.equal(guard('mytool "$(cat tmp/text.txt)"'), '');
});

test('git patch-id only reads the diff it is fed', () => {
  assert.deepEqual(killCommands(`git diff a b -- ${T}.mjs | git patch-id --stable | cut -d' ' -f1; echo ${T}`), []);
  for (const line of [`git -c alias.patch-id='!${T} -f x' patch-id`, `git diff | git patch-id | sh; echo ${T}`, `git diff | git patch-i; echo ${T}`, `git diff | git patch-id --exec=${T}`]) assert.ok(refused(line), line);
});
