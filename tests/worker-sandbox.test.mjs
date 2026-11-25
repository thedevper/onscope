import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { denialHooks, machinePaths, workerSandbox } from '../skills/master/scripts/lib/sandbox.mjs';

const LOG = join(ROOT, 'skills', 'master', 'scripts', 'lib', 'sandbox-log.mjs');

test('the sandbox block: no unsandboxed retry, strict hosts, gh and claude outside, writes only where listed', () => {
  const s = workerSandbox({ data: '/c/onscope', npmCache: ['/v/npm'], agentSocket: ['/h/.gnupg/S.gpg-agent.ssh'] });
  assert.deepEqual(s, {
    sandbox: {
      enabled: true,
      allowUnsandboxedCommands: false,
      excludedCommands: ['gh', 'gh *', 'claude', 'claude *'],
      // Only npm's hash-checked store and its logs: never <cache>/_npx, whose installed trees npx runs again unchecked
      // (outside the sandbox too, for the owner's own npx calls and MCP servers).
      filesystem: { allowWrite: ['/tmp', '/private/tmp', '/v/npm/_cacache', '/v/npm/_logs', '/c/onscope/domains', '/c/onscope/inbox'] },
      network: { allowedDomains: ['github.com', 'api.github.com', 'registry.npmjs.org'], strictAllowlist: true, allowUnixSockets: ['/h/.gnupg/S.gpg-agent.ssh'] },
    },
    permissions: { blockWritesOutsideWorkingDirectories: true },
  });
  // No agent socket on this machine: no socket key at all, never an empty list.
  assert.equal('allowUnixSockets' in workerSandbox({ data: '/c/onscope' }).sandbox.network, false);
});

// #628: a worker named writes only its own inbox and the master's (and their lock files), so it can never mark another
// worker's message read. A probe on a real sandbox (macOS, Claude Code 2.1.332) wrote a.jsonl and a.jsonl.lock.<x>.new
// under the rules a.jsonl and a.jsonl.lock*, and was refused b.jsonl.
test('a named worker may write only its own inbox and the master\'s, each with its lock files', () => {
  const w = workerSandbox({ data: '/c/onscope', worker: 'api-x' }).sandbox.filesystem.allowWrite.filter((p) => p.startsWith('/c/onscope/inbox'));
  assert.deepEqual(w, ['/c/onscope/inbox/api-x.jsonl', '/c/onscope/inbox/api-x.jsonl.lock*', '/c/onscope/inbox/.master.jsonl', '/c/onscope/inbox/.master.jsonl.lock*']);
  assert.ok(!w.some((p) => p.includes('api-y') || p === '/c/onscope/inbox'), 'never another worker\'s inbox, never the folder');
});

test('machine paths: the npm cache from the environment, else npm, else ~/.npm; the agent socket; only absolute one-line values', () => {
  const home = tempDir();
  assert.deepEqual(machinePaths({ env: { npm_config_cache: '/v/npm', SSH_AUTH_SOCK: '/s/agent' }, home }), { npmCache: ['/v/npm'], agentSocket: ['/s/agent'] });
  const npm = join(home, 'npm');
  writeFileSync(npm, '#!/bin/sh\n[ "$1 $2 $3" = "config get cache" ] && echo "$(pwd -P)/from-npm"\n');
  chmodSync(npm, 0o755);
  // Run from home, so a repo's own .npmrc in the master's folder never picks the writable cache.
  assert.deepEqual(machinePaths({ env: {}, home, npm }).npmCache, [join(realpathSync(home), 'from-npm')]);
  // npm missing or failing: npm's own default, under home, as given and by its real path (it need not exist yet).
  const dotNpm = [...new Set([join(home, '.npm'), join(realpathSync(home), '.npm')])];
  assert.deepEqual(machinePaths({ env: {}, home, npm: join(home, 'no-npm') }).npmCache, dotNpm);
  // A relative or multi-line value never reaches the settings file.
  const bad = machinePaths({ env: { npm_config_cache: 'npm-cache', SSH_AUTH_SOCK: '/s/a\n/etc' }, home, npm: join(home, 'no-npm') });
  assert.deepEqual(bad, { npmCache: dotNpm, agentSocket: [] });
  // The root folder would open the whole disk to writes.
  assert.deepEqual(machinePaths({ env: { npm_config_cache: ' / ', SSH_AUTH_SOCK: '/' }, home }), { npmCache: dotNpm, agentSocket: [] });
  // A symlinked socket folder: the path as given and its real path (the sandbox checks the real one).
  const link = join(home, 'link');
  spawnSync('ln', ['-s', home, link]);
  writeFileSync(join(home, 'sock'), '');
  assert.deepEqual(machinePaths({ env: { SSH_AUTH_SOCK: join(link, 'sock'), npm_config_cache: '/v' }, home }).agentSocket, [join(link, 'sock'), join(spawnSync('realpath', [home], { encoding: 'utf8' }).stdout.trim(), 'sock')]);
});

test('the denial hooks run the copy in D by bare node, async, after every Bash call failed or not', () => {
  const h = denialHooks('/c/onscope');
  assert.deepEqual(Object.keys(h), ['PostToolUse', 'PostToolUseFailure']);
  for (const [entry] of Object.values(h)) assert.deepEqual(entry, { matcher: 'Bash', hooks: [{ type: 'command', command: 'node', args: ['/c/onscope/sandbox-log.mjs'], async: true, timeout: 10 }] });
});

// Hook inputs as Claude Code 2.1.323 gave them to a sandboxed haiku session's settings hooks (2026-11-13 probe).
const BASE = { session_id: 's-1', transcript_path: '/x.jsonl', cwd: '/w/repo/.claude/worktrees/sbx', permission_mode: 'default', tool_name: 'Bash', tool_use_id: 't-1' };
const NETWORK = { ...BASE, hook_event_name: 'PostToolUseFailure', tool_input: { command: "curl -sS -o /dev/null -w '%{http_code}' https://example.com/" }, error: 'Exit code 56\ncurl: (56) CONNECT tunnel failed, response 403\n000\n<sandbox_violations>\ndeny network-outbound example.com:443 (host is not on the allow list)\n</sandbox_violations>', is_interrupt: false };
const FILE = { ...BASE, hook_event_name: 'PostToolUseFailure', tool_input: { command: ': >> ~/.claude/onscope/safety.json && echo ok' }, error: 'Exit code 1\n(eval):1: operation not permitted: /Users/x/.claude/onscope/safety.json', is_interrupt: false };
const PASSED = { ...BASE, hook_event_name: 'PostToolUse', tool_input: { command: 'touch probe-cwd.txt && echo ok' }, tool_response: { stdout: 'ok', stderr: '', interrupted: false, isImage: false, noOutputExpected: false } };
// A call that exits 0 but met a denial on the way (a `|| true`): the output holds the block.
// A clean call whose output only mentions the words (a grep of code that handles EPERM): not a denial.
const PASSED_GREP = { ...PASSED, tool_input: { command: 'grep -n EPERM scripts/safety.mjs' }, tool_response: { ...PASSED.tool_response, stdout: "494:    if (e.code === 'EPERM') return; // Operation not permitted" } };
// A clean call that prints a file quoting the block (a cat of this test): the block is not at the end of the output.
const PASSED_QUOTE = { ...PASSED, tool_input: { command: 'cat tests/worker-sandbox.test.mjs' }, tool_response: { ...PASSED.tool_response, stdout: "const X = '<sandbox_violations>\\ndeny network-outbound example.com:443\\n</sandbox_violations>';\nconst Y = 1;" } };
const PASSED_DENIED = { ...PASSED, tool_input: { command: 'curl -s https://example.com/ || true' }, tool_response: { ...PASSED.tool_response, stdout: '', stderr: '<sandbox_violations>\ndeny network-outbound example.com:443 (host is not on the allow list)\n</sandbox_violations>' } };

test('the denial log: one line per call that met a denial, from the copy in D; nothing for a clean call or a bad input', () => {
  const D = tempDir();
  copyFileSync(LOG, join(D, 'sandbox-log.mjs'));
  const hook = (input) => spawnSync('node', [join(D, 'sandbox-log.mjs')], { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', env: { PATH: process.env.PATH } });
  for (const input of [PASSED, PASSED_GREP, PASSED_QUOTE, NETWORK, FILE, PASSED_DENIED, 'not json', { ...NETWORK, tool_name: 'Read' }]) {
    const r = hook(input);
    assert.deepEqual([r.status, r.stdout], [0, ''], 'never answers, never fails the call');
  }
  const lines = readFileSync(join(D, 'sandbox-denials.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(lines.map(({ kind, detail, command, session, cwd }) => ({ kind, detail, command, session, cwd })), [
    { kind: 'sandbox', detail: ['deny network-outbound example.com:443 (host is not on the allow list)'], command: NETWORK.tool_input.command, session: 's-1', cwd: BASE.cwd },
    { kind: 'file', detail: ['(eval):1: operation not permitted: /Users/x/.claude/onscope/safety.json'], command: FILE.tool_input.command, session: 's-1', cwd: BASE.cwd },
    { kind: 'sandbox', detail: ['deny network-outbound example.com:443 (host is not on the allow list)'], command: PASSED_DENIED.tool_input.command, session: 's-1', cwd: BASE.cwd },
  ]);
  for (const l of lines) assert.ok(!Number.isNaN(Date.parse(l.at)));
  // A long command is cut, so one call never writes a huge line.
  hook({ ...NETWORK, tool_input: { command: 'x'.repeat(5000) } });
  assert.ok(readFileSync(join(D, 'sandbox-denials.jsonl'), 'utf8').trim().split('\n').at(-1).length < 1000);
});
