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

test('argv', () => {
  const texts = {
    plain: 'a b', dq: 'a "b" c', bs: 'a \\n b', bsdot: 'a \\. b', bs2: 'a \\\\ b', bsdq: 'a \\" b', bs2dq: 'a \\\\" b', bs3dq: 'a \\\\\\" b',
    cls: '[^"\\\\]', cls2: '[^\\\\"]', sqdq: "'\"'\"'", dqend: 'a b"', bsend: 'a b\\', sq: "a 'b c' d", sqbs: "a '\\' d", nl: 'a\nb "c"\nd', star: 'a * ? [a] {b,c} ~ @x', bt: 'a `b` $c', bsbt: 'a \\` b', bsnl: 'a \\\n b', dqdq: 'a "" b', mixed: 'x "a\\1b" y', oct: "tr -d '\\134\\042\\047'",
  };
  for (const [k, t] of Object.entries(texts)) {
    const r = spawnSync('sh', ['-c', 'for a; do printf "<%s>" "$a"; done', 'x', t, 'next'], { encoding: 'utf8' });
    say('argv', k, r.stdout === `<${t}><next>` ? 'same' : 'CHANGED', { sent: t, got: r.stdout, err: r.error?.code ?? r.stderr });
  }
  for (const h of Object.values(hooks).flat().flatMap((g) => g.hooks).filter((h) => h.command === 'sh')) {
    const r = spawnSync('sh', ['-c', 'printf %s "$1"', 'x', h.args[1]], { encoding: 'utf8' });
    say('wrapper', h.args[2], r.stdout === h.args[1] ? 'same' : 'CHANGED');
  }
  say('sh', spawnSync('sh', ['-c', 'command -v sh cat sed tr node ps; echo "$OS"; ps; ps -W | head -5; sleep 5 & cat /proc/$!/winpid; echo "$!"'], { encoding: 'utf8' }));
});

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
  const runs = [
    ['bash, full PATH', 'Bash', 'echo hi', process.env.PATH, 'bypassPermissions'],
    ['bash, git status, full PATH', 'Bash', 'git status', process.env.PATH, 'bypassPermissions'],
    ['bash, Git cmd only', 'Bash', 'echo hi', win ? cut : process.env.PATH, 'bypassPermissions'],
    ['powershell', 'PowerShell', 'Write-Output hi', win ? cut : process.env.PATH, 'bypassPermissions'],
  ];
  for (const [what, tool, command, PATH, mode] of runs) {
    const { server, seen, url } = await api(tool, command);
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(path|claude.*|anthropic.*|node_test_context)$/i.test(k)));
    const cfg = mkdtempSync(join(base, 'cfg-'));
    Object.assign(env, { PATH, CLAUDE_CONFIG_DIR: cfg, ANTHROPIC_BASE_URL: url, ANTHROPIC_API_KEY: 'sk-stand-in', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_USE_POWERSHELL_TOOL: '1' });
    const child = spawn(bin, ['-p', 'go', '--permission-mode', mode, '--plugin-dir', ROOT, '--plugin-dir', plug, '--output-format', 'stream-json', '--verbose', '--debug-file', join(cfg, 'debug.txt')], { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    child.stdout.on('data', (d) => (text += d));
    child.stderr.on('data', (d) => (text += d));
    const timer = setTimeout(() => child.kill(), 90e3);
    const code = await new Promise((done) => child.on('close', done).on('error', (e) => done(String(e))));
    clearTimeout(timer);
    server.close();
    say('run', what, { code, tools: seen.tools.filter((t) => /Bash|PowerShell/.test(t)), results: seen.results });
    if (!seen.results.length) say('output', text.slice(-1500));
    let debug = '';
    try { debug = readFileSync(join(cfg, 'debug.txt'), 'utf8'); } catch {}
    for (const l of debug.split('\n').filter((x) => /ENOENT|PreToolUse.*(fail|error)|failed; blocking|git-bash|bash path/i.test(x) && !/SessionStart/.test(x)).slice(0, 6)) say('debug', l.slice(0, 500));
  }
  try { for (const l of readFileSync(out, 'utf8').trim().split('\n')) say('dump', l.slice(0, 1800)); } catch (e) { say('dump', String(e)); }
});
