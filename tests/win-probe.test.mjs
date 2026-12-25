// TEMPORARY probe, not for merge: what Git's sh makes of an argument, and what a claude -p run against a stand-in API
// shows when its hooks start on Windows.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const say = (...a) => process.stderr.write(`PROBE ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`);
const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));

// A stand-in for the API: the first turn that has tools gets one tool call, the turn with its result gets the end.
function api(tool, command) {
  const seen = { tools: [], results: [] };
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      let b = {};
      try { b = JSON.parse(body); } catch {}
      if (!req.url.includes('/messages') || req.url.includes('count_tokens')) return res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":1}');
      const results = (b.messages ?? []).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((c) => c.type === 'tool_result');
      if (b.tools?.length) seen.tools = b.tools.map((t) => t.name);
      if (results.length) seen.results = results.map((r) => ({ error: r.is_error, text: JSON.stringify(r.content).slice(0, 2500) }));
      const call = b.tools?.some((t) => t.name === tool) && !results.length;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const ev = (type, x) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...x })}\n\n`);
      ev('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: b.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
      ev('content_block_start', { index: 0, content_block: call ? { type: 'tool_use', id: 'toolu_1', name: tool, input: {} } : { type: 'text', text: '' } });
      ev('content_block_delta', { index: 0, delta: call ? { type: 'input_json_delta', partial_json: JSON.stringify({ command, description: 'x' }) } : { type: 'text_delta', text: 'done' } });
      ev('content_block_stop', { index: 0 });
      ev('message_delta', { delta: { stop_reason: call ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } });
      ev('message_stop', {});
      res.end();
    });
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done({ server, seen, url: `http://127.0.0.1:${server.address().port}` })));
}

test('claude -p', { timeout: 500e3 }, async () => {
  const base = mkdtempSync(join(realpathSync.native(tmpdir()), 'probe-'));
  const win = process.platform === 'win32';
  let bin = process.env.PROBE_CLAUDE;
  if (!bin) {
    const r = spawnSync('npm install --no-audit --no-fund --prefix . @anthropic-ai/claude-code@latest', { cwd: base, shell: true, encoding: 'utf8' });
    say('install', r.status, r.stderr.slice(-300));
    bin = join(base, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
  }
  const cut = [dirname(process.execPath), 'C:\\Program Files\\Git\\cmd', 'C:\\Windows\\System32', 'C:\\Windows', 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0'].join(delimiter);
  const repo = join(base, 'repo');
  mkdirSync(repo);
  spawnSync('git', ['init', '-q'], { cwd: repo });
  const dump = join(base, 'dump.mjs');
  const plug = join(base, 'plug');
  mkdirSync(join(plug, 'hooks'), { recursive: true });
  mkdirSync(join(plug, '.claude-plugin'));
  writeFileSync(join(plug, '.claude-plugin', 'plugin.json'), '{"name":"probe","version":"0.0.1","description":"probe"}');
  writeFileSync(dump, "import { appendFileSync } from 'node:fs'; let s=''; process.stdin.on('data',(d)=>s+=d).on('end',()=>{appendFileSync(process.argv[2], JSON.stringify({input:JSON.parse(s),path:process.env.PATH??process.env.Path,OS:process.env.OS})+'\\n')});");
  const out = join(base, 'dump.txt');
  writeFileSync(join(plug, 'hooks', 'hooks.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command: 'node', args: [dump, out] }] }] } }));
  const F = process.env.PATH;
  const key = 'ghp' + '_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
  writeFileSync(join(repo, 'k.txt'), key + '\n');
  spawnSync('git', ['add', 'k.txt'], { cwd: repo });
  const runs = [
    ['bash hi', 'Bash', 'echo hi', F, 'bypassPermissions'],
    ['bash secret commit', 'Bash', 'g\\it commit -m x', F, 'bypassPermissions'],
    ['bash taskkill by name', 'Bash', 'taskkill //F //IM no-such-program.exe', F, 'bypassPermissions'],
    ['bash taskkill system pid', 'Bash', 'taskkill //F //PID 4', F, 'bypassPermissions'],
    ['bash no sh on PATH', 'Bash', 'echo hi', win ? cut : F, 'bypassPermissions'],
    ['powershell bypass', 'PowerShell', 'Write-Output hi', F, 'bypassPermissions'],
    ['powershell default', 'PowerShell', 'Write-Output hi', F, 'default'],
    ['powershell no sh on PATH', 'PowerShell', 'Write-Output hi', win ? cut : F, 'bypassPermissions'],
    ['git.exe commit', 'Bash', 'git.exe commit -m x', F, 'bypassPermissions'],
    ['git.exe by path', 'Bash', '"C:/Program Files/Git/cmd/git.exe" commit -m x', F, 'bypassPermissions'],
    ['kill words by a pipe', 'Bash', "echo 'kill -Name no-such' | powershell -", F, 'bypassPermissions'],
    ['encoded', 'Bash', 'powershell -enc AAAA', F, 'bypassPermissions'],
    ['mod: python.exe rmtree', 'Bash', 'python.exe -c "import shutil; shutil.rmtree(\'no-such-dir\')"', F, 'bypassPermissions'],
    ['mod: cmd rmdir', 'Bash', 'cmd //c rmdir /s /q no-such-dir', F, 'bypassPermissions'],
    ['ordinary PowerShell from Bash', 'Bash', 'powershell -c Write-Output hi -Encoding UTF8', F, 'bypassPermissions'],
    ['mod: switch file by cp.exe', 'Bash', 'cp.exe k.txt "C:\\\\no-such\\\\onscope\\\\safety' + '.json"', F, 'bypassPermissions'],
    ['skill with shell: powershell', 'Bash', 'echo hi', F, 'bypassPermissions', 'sk'],
    ['hook past its timeout', 'Bash', 'echo hi', F, 'bypassPermissions', 'slow'],
  ];
  const slow = join(base, 'slow');
  mkdirSync(join(slow, 'hooks'), { recursive: true });
  mkdirSync(join(slow, '.claude-plugin'));
  writeFileSync(join(slow, '.claude-plugin', 'plugin.json'), '{"name":"slow","version":"0.0.1","description":"slow"}');
  writeFileSync(join(slow, 'hooks', 'hooks.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node', args: ['-e', 'setTimeout(() => {}, 20000)'], timeout: 2, onFailure: 'block' }] }] } }));
  const sk = join(base, 'sk');
  for (const d of ['hooks', '.claude-plugin', 'skills/ps']) mkdirSync(join(sk, d), { recursive: true });
  writeFileSync(join(sk, '.claude-plugin', 'plugin.json'), '{"name":"sk","version":"0.0.1","description":"sk"}');
  writeFileSync(join(sk, 'skills', 'ps', 'SKILL.md'), '---\nname: ps\ndescription: probe\nshell: powershell\n---\nOutput: !`Write-Output SKILLRAN`\n');
  const skout = join(base, 'sk.txt');
  writeFileSync(join(sk, 'hooks', 'hooks.json'), JSON.stringify({ hooks: { PreSkillShellCommand: [{ hooks: [{ type: 'command', command: 'node', args: [dump, skout] }] }] } }));
  for (const [what, tool, command, PATH, mode, extra] of runs) {
    const { server, seen, url } = await api(tool, command);
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(path|claude.*|anthropic.*|node_test_context)$/i.test(k)));
    const cfg = mkdtempSync(join(base, 'cfg-'));
    Object.assign(env, { PATH, CLAUDE_CONFIG_DIR: cfg, ANTHROPIC_BASE_URL: url, ANTHROPIC_API_KEY: 'sk-stand-in', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_USE_POWERSHELL_TOOL: '1' });
    const child = spawn(bin, ['-p', extra === 'sk' ? '/sk:ps' : 'go', '--permission-mode', mode, '--plugin-dir', ROOT, '--plugin-dir', extra === 'sk' ? sk : extra ? slow : plug, '--output-format', 'stream-json', '--verbose', '--debug-file', join(cfg, 'debug.txt')], { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    child.stdout.on('data', (d) => (text += d));
    child.stderr.on('data', (d) => (text += d));
    const timer = setTimeout(() => child.kill(), 90e3);
    const code = await new Promise((done) => child.on('close', done).on('error', (e) => done(String(e))));
    clearTimeout(timer);
    server.close();
    say('run', what, { code, tools: seen.tools.filter((t) => /Bash|PowerShell/.test(t)), results: seen.results });
    if (extra === 'sk') {
      try { const d = JSON.parse(readFileSync(skout, 'utf8').trim().split('\n')[0]); say('skill hook input', { event: d.input.hook_event_name, tool: d.input.tool_name, command: d.input.tool_input?.command }); } catch (e) { say('skill hook input', String(e)); }
      say('skill output', { ran: text.includes('SKILLRAN') && !/cannot read PowerShell/.test(text), refused: /cannot read PowerShell[^"]{0,160}/.exec(text)?.[0] });
    }
    if (!seen.results.length) say('output', text.slice(-1500));
    let debug = '';
    try { debug = readFileSync(join(cfg, 'debug.txt'), 'utf8'); } catch {}
    for (const l of debug.split('\n').filter((x) => /ENOENT|PreToolUse.*(fail|error)|failed; blocking|git-bash|bash path/i.test(x) && !/SessionStart/.test(x)).slice(0, 1)) say('debug', l.slice(0, 500));
  }

});

test('undone: ps from the working folder', () => {
  const f = join(ROOT, 'scripts', 'lib', 'kill-grant.mjs');
  const src = readFileSync(f, 'utf8');
  const go = () => { const r = spawnSync(process.execPath, ['--test', join(ROOT, 'tests', 'kill-guard-windows.test.mjs')], { encoding: 'utf8', env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_TEST_CONTEXT')) }); return { status: r.status, bad: r.stdout.split('\n').filter((l) => /^✖ |^not ok|Error/.test(l)).slice(0, 4) }; };
  say('planted ps, as is', go());
  writeFileSync(f, src.replace('timeout: 2000, cwd: root', 'timeout: 2000'));
  say('planted ps, cwd undone', go());
  writeFileSync(f, src);
});
