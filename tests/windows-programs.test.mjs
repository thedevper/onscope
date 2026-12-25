// #1366, review of #1367: Windows finds a program with .exe on its name, by a path with \ and in any case. Each guard reads
// the name through one helper (progName in scripts/shell-words.mjs); one test per guard, on a node that takes itself for Windows.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { ROOT, tempDir } from './helpers.mjs';
import { AS_WINDOWS, WINDOWS_ENV } from './lib/windows-core.mjs';
import { sandbox } from './secret-scan-helpers.mjs';

const KEY = 'ghp' + '_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'; // built at run time, so this file never holds one
// `body` run over `lines` in a child node, with M the module and its result per line as JSON.
function each(script, body, lines, before = '') {
  const url = pathToFileURL(join(ROOT, 'scripts', script)).href;
  const code = `const out = console.log, argv = JSON.parse(process.argv[2]); ${before}; const M = await import(${JSON.stringify(url)}); out(JSON.stringify(argv.map((l) => ${body})))`;
  const r = spawnSync(process.execPath, [...AS_WINDOWS, '--input-type=module', '-e', code, '', JSON.stringify(lines)], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('a program is named by its last path part, in lower case and without .exe', () => {
  const lines = ['git', 'git.exe', '/usr/bin/git.exe', 'C:/Program Files/Git/cmd/git.exe', 'C:\\Program Files\\Git\\cmd\\GIT.EXE', 'git.cmd'];
  assert.deepEqual(each('shell-words.mjs', 'M.progName(l)', lines), lines.map(() => 'git'));
});

test('env.exe is a wrapper, in a mod with no process too', () => {
  const body = "M.skipWrapper([{ t: 'env.exe', src: 'env.exe' }, { t: 'x', src: 'x' }], () => true).w.map((w) => w.t).join()";
  for (const before of ['', 'globalThis.process = undefined']) assert.deepEqual(each('shell-words.mjs', body, ['-'], before), ['x'], before);
});

test('the secret scan reads git.exe as git', () => {
  const commits = ['git commit -m x', 'git.exe commit -m x', '/usr/bin/git.exe commit -m x', '"C:/Program Files/Git/cmd/git.exe" commit -m x', "'C:\\Program Files\\Git\\cmd\\git.exe' commit -m x", 'cd . &&\nGIT.EXE commit -m x', 'env.exe git.exe commit -m x', "bash.exe -c 'git.exe commit -m x'", ];
  // Handed to another shell, it is a hidden git step: the repo is scanned as it is.
  const hidden = ['cmd //c git.exe commit -m x', 'powershell -c "git commit -m x"', 'echo x | xargs git.exe commit -m'];
  const kinds = each('secret-scan.mjs', 'M.gitActions(l, process.cwd()).map((a) => a.kind).join()', [...commits, ...hidden, 'git.exe push', 'git.exe status']);
  assert.deepEqual(kinds, [...commits.map(() => 'commit'), ...hidden.map(() => 'any'), 'push', '']);
  // Through the hook on a real Windows: its data folder has a drive, which no other system can give it.
  if (process.platform !== 'win32') return;
  const { stage, scan } = sandbox();
  stage('k.txt', `${KEY}\n`);
  for (const c of [...commits, ...hidden]) assert.match(scan(c).reason, /k\.txt/, c);
});

const DELETES = ['python.exe -c "import shutil; shutil.rmtree(\'x\')"', 'node.exe -e "fs.rmSync(\'x\', { recursive: true })"', 'cd x &&\nPYTHON.EXE -c "shutil.rmtree(\'x\')"', 'env.exe python.exe -c "shutil.rmtree(\'x\')"', 'cmd //c rmdir /s /q x', 'cmd.exe /c "rd /s /q x"', 'powershell -c "Remove-Item -Recurse -Force x"', 'powershell.exe -Command Remove-Item x -r', 'echo "Remove-Item -Recurse x" | powershell -', 'cmd <<EOF\nrmdir /s x\nEOF', 'echo rmdir /s /q x | cmd', 'echo.exe Remove-Item x -Recurse | powershell -', "'C:\\Python312\\python.exe' -c \"shutil.rmtree('x')\""];
const KEEPS = ['python.exe -c "print(1)"', 'cmd //c dir /s', 'cmd //c "del x.txt"', 'powershell -c "Remove-Item x.txt"', 'powershell -c "Get-ChildItem -Recurse"', 'git.exe commit -m "rmdir /s"'];
test('the delete matcher reads python.exe, and a tree deleted by cmd or PowerShell', () => {
  const body = '!!M.interpDelete(l)';
  assert.deepEqual(each('delete-match.mjs', body, [...DELETES, 'pwsh -c "rm -r x"']), [...DELETES, 1].map(() => true));
  assert.deepEqual(each('delete-match.mjs', body, KEEPS), KEEPS.map(() => false));
  // The safety-guard mod runs it with no process to tell the system by; pwsh, which other systems have too, is left out there.
  const noProcess = 'globalThis.process = undefined';
  assert.deepEqual(each('delete-match.mjs', body, [...DELETES, 'pwsh -c "rm -r x"'], noProcess), [...DELETES.map(() => true), false]);
  assert.deepEqual(each('delete-match.mjs', body, KEEPS, noProcess), KEEPS.map(() => false));
});

// A switch file named by its Windows path, or written by a program with .exe.
const S = 'safety' + '.json';
const WRITES = ['cp.exe x ~/.claude/onscope/' + S, 'mv.exe x ~/.claude/onscope/' + S, 'echo x | tee.exe ~/.claude/onscope/' + S, 'dd.exe if=x of=/c/Users/x/.claude/onscope/' + S, 'cp x "C:\\Users\\x\\.claude\\onscope\\' + S + '"', "echo x > 'C:\\Users\\x\\.claude\\onscope\\" + S + "'", "dd if=x 'of=C:\\Users\\x\\.claude\\onscope\\" + S + "'", 'mv ' + S + " 'C:\\Users\\x\\.claude\\onscope\\'"];
const READS = ['cat.exe ~/.claude/onscope/' + S, "cp 'C:\\Users\\x\\.claude\\onscope\\" + S + "' x", 'cp.exe x ~/other/' + S];
test('a write to a switch file is refused by any name of the program and any spelling of the path', () => {
  for (const before of ['', 'globalThis.process = undefined']) {
    assert.deepEqual(each('delete-match.mjs', '!!M.switchDeny(l)', WRITES, before), WRITES.map(() => true), before);
    assert.deepEqual(each('delete-match.mjs', '!!M.switchDeny(l)', READS, before), READS.map(() => false), before);
  }
});

test('the refusal of a tree delete names a way that works on Windows, and that way is not refused', () => {
  const [{ deny }] = each('delete-match.mjs', 'M.interpDelete(l)', ['cmd //c rmdir /s x']);
  const way = /on Windows, .*?`(powershell .*?)`/.exec(deny)?.[1];
  assert.match(way, /SendToRecycleBin/);
  assert.deepEqual(each('delete-match.mjs', 'M.interpDelete(l) ?? null', [way]), [null]);
  if (process.platform !== 'win32') return;
  const dir = join(tempDir(), 'gone');
  mkdirSync(dir);
  const r = spawnSync('bash', ['-c', way.replace('C:\\full\\path', dir)], { encoding: 'utf8' });
  assert.equal(existsSync(dir), false, r.stderr);
});

const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
const skill = hooks.PreSkillShellCommand.flatMap((g) => g.hooks)[0];
const input = (command) => JSON.stringify({ session_id: 's1', hook_event_name: 'PreSkillShellCommand', tool_name: 'Bash', tool_input: { command } });
test("the skill shell guard hands Windows' kill commands to the kill guard", () => {
  const args = skill.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', ROOT));
  const go = (c) => spawnSync(skill.command, args, { input: input(c), encoding: 'utf8', env: { ...process.env, ...WINDOWS_ENV, HOME: tempDir(), CLAUDE_CONFIG_DIR: tempDir() } });
  for (const c of ['taskkill //IM node.exe', 'powershell -c "Stop-Process -Name node"', 'powershell -enc AAAA', 'wmic process where processid=12 delete']) {
    const r = go(c);
    assert.match(JSON.parse(r.stdout || '{}').hookSpecificOutput?.permissionDecisionReason ?? '', /never by name/, `${c}: ${r.stderr}`);
  }
  assert.equal(go('ls').stdout, '');
});

test("with no node, a skill's kill command of Windows is refused by the wrapper alone", () => {
  // no-such-node stands for a missing node: Git Bash finds no sh on a PATH cut to nothing.
  const text = skill.args[1].replaceAll('node "$1"', 'no-such-node "$1"').replaceAll('command -v node', 'command -v no-such-node');
  const go = (c, env) => spawnSync('sh', ['-c', text, 'x', join(ROOT, 'package.json')], { input: input(c), encoding: 'utf8', env: { ...process.env, OS: '', ...env } }).status;
  for (const c of ['taskkill //IM node.exe', 'tskill node', 'wmic process where processid=12 delete', 'powershell -enc AAAA', 'pwsh -c x', 'cmd //c "start kill 12"', 'kill.exe 12']) {
    assert.equal(go(c, { OS: 'Windows_NT' }), 2, c);
    assert.equal(go(c, {}), 0, `elsewhere: ${c}`);
  }
  assert.equal(go('ls', { OS: 'Windows_NT' }), 0);
});
