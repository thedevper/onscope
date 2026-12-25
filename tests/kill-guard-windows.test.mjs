// #1366: the kill guard on Windows. What it reads from the words alone is checked on any machine (a child node that
// takes itself for Windows); the tests with real processes run on Windows only, through the hooks.json entry.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { endChild, ROOT, tempDir } from './helpers.mjs';
import { AS_WINDOWS } from './lib/windows-core.mjs';
import { msysRows, winNeverWhy, winPidsOf } from '../scripts/lib/kill-grant.mjs';
import { taskkillArgs } from '../scripts/kill-guard.mjs';

const WIN = process.platform === 'win32';
const onlyWin = { skip: !WIN && 'needs Windows' };

// The rule each line is refused under on Windows, or null.
function rules(lines) {
  const url = pathToFileURL(join(ROOT, 'scripts', 'kill-guard.mjs')).href;
  const code = `import { readFileSync } from 'node:fs'; const { checkWhy } = await import(${JSON.stringify(url)}); console.log(JSON.stringify(JSON.parse(readFileSync(0, 'utf8')).map((l) => checkWhy(l).rule ?? null)))`;
  const r = spawnSync(process.execPath, [...AS_WINDOWS, '--input-type=module', '-e', code], { input: JSON.stringify(lines), encoding: 'utf8', timeout: 30_000 });
  assert.equal(r.status, 0, r.stderr || String(r.error));
  return JSON.parse(r.stdout);
}

test('a kill by name, or in a language the guard does not read, is refused', () => {
  const lines = [
    'taskkill /IM claude.exe /F', 'taskkill //IM node.exe //F', 'taskkill -im node.exe', 'taskkill.exe //F //IM node.exe', 'TASKKILL //IM node.exe', "'C:/Windows/System32/taskkill.exe' //IM node.exe",
    'npm test; taskkill //F //IM node.exe', 'cd x &&\ntaskkill //F //IM node.exe', 'taskkill \\\n//F //IM node.exe', '"task"kill //IM node.exe', "sh -c 'taskkill //F //IM node.exe'", "bash.exe -c 'taskkill //F //IM node.exe'", 'sudo taskkill //IM node.exe', 'MSYS_NO_PATHCONV=1 taskkill /F /IM node.exe',
    'taskkill //FI "IMAGENAME eq node.exe"', 'taskkill //S host //PID 12', 'taskkill //PID $PID', 'taskkill //PID $(cat pid)', 'echo 12 | xargs taskkill //PID', "echo 'taskkill /IM node.exe' | cmd",
    'cmd //c taskkill //IM node.exe', 'cmd.exe /c "taskkill /IM node.exe"', 'start taskkill //IM node.exe', 'tskill node',
    'powershell -Command "Stop-Process -Name node"', 'powershell.exe -c "Get-Process node | spps"', 'pwsh -c "kill -Name node"', "powershell -c '(Get-Process node).Kill()'", "echo 'Stop-Process -Name node' | powershell -",
    'wmic process where "name=\'node.exe\'" delete', "wmic process where processid=12 call terminate", 'cmd //c "wmic process where processid=12 delete"',
    'pkill -f node', 'killall node',
    // a script handed over by a pipe, a here-document or in base64, and a shell's name in quotes (review of #1367)
    "echo 'kill -Name node' | powershell -", "echo 'kill -Name node' | powershell -Command -", 'powershell - <<EOF\nkill -Name node\nEOF', "echo '(Get-Process node).Kill()' | powershell -",
    "echo 'wmic process where processid=12 delete' | cmd", 'start kill 12', "p'o'wershell -c 'kill 12'", "c'm'd /c 'start kill 12'", 'powershell -enc AAAA', 'pwsh.exe -EncodedCommand AAAA', 'cd x &&\npowershell -ec AAAA', 'powershell //EncodedCommand AAAA', 'powershell //NoProfile -EncodedCommand AAAA',
    'cmd //c taskkill/F/IM node.exe', 'cmd //c "@taskkill /F /IM node.exe"', 'cmd //c "echo x & taskkill>nul /F /IM node.exe"', 'powershell -c "Microsoft.PowerShell.Management\\Stop-Process -Name node"',
    'powershell -c "$x=kill 12"', 'powershell -c "kill>x 12"', 'cmd //c "@kill 12"', 'wmic process where processid=12 delete/nointeractive', 'powershell -NoProfile -ExecutionPolicy Bypass -enc AAAA', 'powershell /e AAAA', "'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe' -enc AAAA",
    'powershell -c "Get-Process node | %{ kill $_ }"', 'powershell -c "1;kill 12"', "cmd //c 'C:\\Windows\\System32\\taskkill.exe /IM node.exe'", "X=powershell; $X -c 'kill 12'",
    // an encoded script behind another shell or launcher (review of #1367)
    'cmd //c powershell -EncodedCommand AAAA', 'start powershell -enc AAAA', 'cmd //c "powershell -enc AAAA"', "cmd /c 'dir&powershell.exe /ec AAAA'", 'start "" /wait pwsh -NoProfile -e AAAA', 'cmd //c start powershell -enc AAAA', "cmd //c '\"C:\\Program Files\\PowerShell\\7\\pwsh.exe\" -enc AAAA'",
    'cd x &&\ncmd //c \\\npowershell -enc AAAA', "sh -c 'cmd //c powershell -enc AAAA'", "cmd //c p'o'wershell -enc AAAA", 'echo powershell -enc AAAA | cmd', 'cmd <<EOF\npowershell -enc AAAA\nEOF', 'powershell -c "powershell -enc AAAA"', 'powershell -c "& { pwsh -ec AAAA }"', 'wmic process call create "powershell -enc AAAA"',
    'cmd //d //s //c "cd x && powershell -enc AAAA"', 'cmd //c "dir | pwsh -enc AAAA"', 'cmd //c "call powershell -enc AAAA"', 'cmd //c "@powershell -enc AAAA"', 'cmd //c "if exist x powershell -enc AAAA"', 'cmd //c "for %i in (1) do powershell -enc AAAA"', 'start "my title" //d "C:\\my dir" pwsh -enc AAAA', "cmd //c 'start \"\" \"C:\\Program Files\\PowerShell\\7\\pwsh.exe\" -enc AAAA'",
    "powershell -c \"& 'C:\\Program Files\\PowerShell\\7\\pwsh.exe' -enc AAAA\"", 'powershell -NoProfile "powershell -enc AAAA"', 'powershell -NoProfile -Command cmd /c powershell -enc AAAA', "cmd <<< 'powershell -enc AAAA'", "printf '%s' 'powershell -enc AAAA' | cmd", 'cmd //c cmd //c powershell -enc AAAA', 'cmd //c "powershell -ExecutionPolicy Bypass -WorkingDirectory \\"C:\\a (b)\\" -enc AAAA"',
    // an option's value in single quotes, with a space (review of #1373)
    `powershell -c "powershell -WorkingDirectory 'C:\\a b' -enc AAAA"`, `cmd //c "powershell -ExecutionPolicy 'Bypass' -WorkingDirectory 'C:\\a (b)' -enc AAAA"`,
    'pkill -f no-such-process-anywhere', // the by-name refusal itself: a match of nothing is refused too
  ];
  const got = rules(lines);
  lines.forEach((l, i) => assert.ok(got[i], `let through: ${l}`));
});

test('a kill by pid is read inside a shell named with .exe', () => {
  const url = pathToFileURL(join(ROOT, 'scripts', 'kill-guard.mjs')).href;
  const code = `const { killPids } = await import(${JSON.stringify(url)}); console.log(JSON.stringify(JSON.parse(process.argv[1]).map((l) => killPids(l))))`;
  const lines = ['kill 12', 'kill.exe -f 12', "bash.exe -c 'kill 12'", 'sh.exe <<EOF\nkill 12\nEOF', 'cd x &&\n/usr/bin/kill.exe -9 12'];
  const r = spawnSync(process.execPath, [...AS_WINDOWS, '--input-type=module', '-e', code, JSON.stringify(lines)], { encoding: 'utf8' });
  assert.equal(r.stdout.trim(), JSON.stringify(lines.map(() => [12])), r.stderr);
});

test('a line that ends no process runs', () => {
  const lines = ['git commit -m "stop using taskkill /IM"', 'grep -rn taskkill scripts', 'echo Stop-Process', 'powershell -c "Get-Process node"', 'cmd //c dir', 'wmic process get name', 'tasklist //FI "IMAGENAME eq node.exe"', 'npm start', 'npm start; kill 12', 'powershell -c Get-Content log.txt -Encoding UTF8', 'powershell -c docker run -e FOO=1 img', 'pwsh -c dotnet test -e X=1', 'powershell -c docker -e FOO=1', 'powershell -File x.ps1 -e a','powershell -c robocopy a b /e', 'cmd //c robocopy a b /e',
    'cmd //c powershell -c Get-Content log.txt -Encoding UTF8', 'start powershell -NoExit -File x.ps1 -e a', 'cmd //c "powershell -ep Bypass -File x.ps1"', 'cmd //c where powershell', 'powershell -c "Get-Command powershell -ErrorAction SilentlyContinue"', 'cmd //c node powershell.test.mjs -e x', 'git commit -m "cmd //c powershell -enc AAAA"', 'cmd //c dir; echo powershell -enc AAAA',
    // a powershell that is only an argument (review of #1373)
    'cmd //c winget install powershell -e', 'cmd //c xcopy powershell /e /i dest', 'git log --grep powershell -E | cmd //c more', `cmd //c "gh pr comment 1 --body 'powershell -enc is refused'"`, 'cmd //c "choco install powershell -e & dir"', 'start notepad powershell -e', 'powershell -c "winget install powershell -e"', 'cmd //c "echo powershell -enc AAAA"', 'cmd //c "if exist powershell xcopy a b /e"',
    `powershell -c "powershell -WorkingDirectory 'C:\\a b' -File x.ps1 -e a"`, `powershell -c "powershell -WorkingDirectory 'C:\\a -enc b' -File x.ps1"`,
    'cmd //c npm run kill-port', 'powershell -c "npm run kill-port"', 'powershell -File scripts/kill-port.ps1', 'powershell -ep Bypass -File x.ps1 -Encoding a', 'start http://localhost:3000/kill', 'cmd //c "type docs\\kill"', '"$NODE" x.js & start http://localhost:3000; kill 12', 'wmic process get name; echo delete',
    'echo hi | powershell -', 'powershell -ExecutionPolicy Bypass -File x.ps1', 'cmd //c dir; kill 12', 'node --test tests/taskkill.test.mjs', 'ls skills/kill'];
  assert.deepEqual(rules(lines), lines.map(() => null));
});

// Each powershell in a text was once read to the end of it: 5,000 lines took over a minute, past the hook's 15 s.
test('a long text that names powershell on every line is read in time', () => {
  const many = (l) => `cmd <<EOF\n${`${l}\n`.repeat(2500)}EOF\ngit log -E`;
  assert.deepEqual(rules(['echo powershell a |', 'if powershell a', 'powershell a', 'cmd /c start powershell a'].map(many)), [null, null, null, null]);
});

test('taskkill words: only /PID, /F and /T are read', () => {
  assert.deepEqual(taskkillArgs(['//F', '/pid', '12', '-PID', '13', '/T']), { pids: [12, 13], tree: true });
  for (const a of [['/IM', 'x'], ['/PID'], ['/PID', '1*'], ['12'], ['/PID:12'], ['/F', '/FI', 'PID gt 0']]) assert.ok(taskkillArgs(a).error, a.join(' '));
});

test("a pid is read each way Git Bash's kill may mean it", () => {
  const rows = msysRows('      PID    PPID    PGID     WINPID   TTY         UID    STIME COMMAND\r\n     1021    1020    1021      14556  ?         197609 20:01:02 /usr/bin/bash\r\nS    1030    1021    1021       9000  pty0      197609 20:01:03 /usr/bin/sleep\r\n');
  assert.deepEqual(rows, [{ pid: 1021, pgid: 1021, win: 14556 }, { pid: 1030, pgid: 1021, win: 9000 }]);
  assert.deepEqual(winPidsOf(1030, rows), [1030, 9000]);
  assert.deepEqual(winPidsOf(-1021, rows), [14556, 9000]);
  assert.deepEqual(winPidsOf(4194304 + 77, rows), [4194304 + 77, 77]);
});

test('a claude, a tree that holds one, and a process of another or an unknown owner are never killed', () => {
  const p = (pid, ppid, name, more) => ({ pid, ppid, name, exe: null, command: null, sid: 'me', ...more });
  const procs = [
    p(10, 1, 'bash.exe'), p(11, 10, 'cmd.exe'), p(12, 11, 'claude.exe'), p(13, 1, 'node.exe'), p(14, 1, 'svchost.exe', { sid: 'system' }), p(15, 1, 'csrss.exe', { sid: null }),
    p(16, 1, 'node.exe', { command: 'node "C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js"' }), p(17, 1, '2.1.358', { exe: 'C:\\Users\\x\\.local\\share\\claude\\versions\\2.1.358' }), p(18, 1, 'Claude.exe'),
  ];
  const why = (pids, tree) => winNeverWhy(pids, { me: 'me', procs }, tree);
  assert.equal(why([10, 13, 999]), '');
  assert.match(why([10], true), /12 is a claude/);
  for (const n of [12, 16, 17, 18]) assert.match(why([13, n]), /is a claude process/, String(n));
  assert.match(why([14]), /another user/);
  assert.match(why([15]), /owner cannot be read/);
});

// Real processes, through the hooks.json entry as Claude Code runs it.
const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
const entry = hooks.PreToolUse.flatMap((g) => g.hooks).find((h) => h.args?.some((a) => a.endsWith('/kill-guard.mjs')));
function reason(command, cwd) {
  const args = entry.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', ROOT));
  const r = spawnSync(entry.command, args, { input: JSON.stringify({ session_id: 's1', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }), encoding: 'utf8', cwd, timeout: entry.timeout * 1000, env: { ...process.env, CLAUDE_CONFIG_DIR: tempDir() } });
  assert.equal(r.status, 0, `${command}: ${r.error ?? r.stderr}`);
  return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason : '';
}
const keep = "process.stdin.on('end', () => process.exit()).resume()";

test('on Windows a claude is refused by pid and in a tree, an own process is not', onlyWin, async () => {
  const dir = join(tempDir(), 'bin');
  mkdirSync(dir);
  const exe = join(dir, 'claude.exe');
  copyFileSync(process.execPath, exe);
  const claude = spawn(exe, ['-e', keep], { stdio: ['pipe', 'ignore', 'ignore'] });
  const own = spawn(process.execPath, ['-e', keep], { stdio: ['pipe', 'ignore', 'ignore'] });
  const parent = spawn(process.execPath, ['-e', `const c = require('child_process').spawn(${JSON.stringify(exe)}, ['-e', ${JSON.stringify(keep)}], { stdio: ['pipe', 'ignore', 'ignore'] }); c.on('spawn', () => console.log(c.pid)); ${keep}`], { stdio: ['pipe', 'pipe', 'ignore'] });
  try {
    await new Promise((done) => parent.stdout.once('data', done));
    // The first read of the process list on a machine just started took more than the guard's 9 s on 2 of 6 busy runners:
    // the guard then refuses, with another reason than the one tested here. So that first read is done before.
    assert.equal(spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | Out-Null'], { stdio: 'ignore' }).status, 0);
    for (const c of [`taskkill //F //PID ${claude.pid}`, `taskkill.exe /pid ${own.pid} /pid ${claude.pid}`, `kill -f ${claude.pid}`, `/usr/bin/kill.exe -f ${claude.pid}`, `kill ${claude.pid + 4194304}`, `taskkill //T //PID ${parent.pid}`]) {
      const why = reason(c);
      assert.match(why, /is a claude process/, `${c}: ${why || 'let through'}`);
    }
    assert.match(reason('taskkill //F //PID 4'), /owner cannot be read|another user/);
    assert.match(reason('taskkill //IM node.exe'), /never by name/);
    assert.match(reason('powershell -c "Stop-Process -Name node"'), /cannot read/);
    for (const c of [`taskkill //F //T //PID ${own.pid}`, `kill -f ${own.pid}`, `taskkill //PID ${parent.pid}`, `taskkill //PID ${own.pid}; kill -f ${own.pid}`]) assert.equal(reason(c), '', c);
    // A ps.exe planted in the working folder is not the one that runs: this one, a node, would fail on -a.
    copyFileSync(process.execPath, join(dir, 'ps.exe'));
    assert.equal(reason(`kill -f ${own.pid}`, dir), '');
  } finally {
    for (const k of [claude, own, parent]) await endChild(k);
  }
});

test("on Windows Git Bash's own pid of a claude, and its group, are refused", onlyWin, () => {
  const dir = tempDir();
  const exe = join(dir, 'claude.exe');
  copyFileSync(process.execPath, exe);
  // The shell starts it, so it has an msys pid; the hook runs while it lives.
  const sh = spawnSync('bash', ['-c', `"$1" -e 'setTimeout(() => {}, 60000)' & p=$!; sleep 1; printf '{"tool_input":{"command":"kill %s"}}' "$p" | sh -c "$2" x "$3"; echo; g=$(ps -a | awk -v p="$p" '$1 == p { print $3 }'); printf '{"tool_input":{"command":"kill -- -%s"}}' "$g" | sh -c "$2" x "$3"; kill -9 "$p"`, 'x', exe, entry.args[1], join(ROOT, 'scripts', 'kill-guard.mjs')], { encoding: 'utf8', timeout: 60_000, env: { ...process.env, CLAUDE_CONFIG_DIR: tempDir() } });
  const out = sh.stdout.split('\n').filter((l) => l.startsWith('{'));
  assert.equal(out.length, 2, `${sh.stdout}\n${sh.stderr}`);
  for (const l of out) assert.match(JSON.parse(l).hookSpecificOutput.permissionDecisionReason, /is a claude process/);
});
