import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { grantId } from '../scripts/lib/push-grant.mjs';

// #756: the push-grant CLI's branches no test held: the branch cap, the ask's hour, and the other waiting ids passed
// to ownerProof, so a bare yes after a reply that showed two ids grants neither.
const CLI = join(ROOT, 'scripts', 'push-grant.mjs');
const STARTED = '2026-11-01T10:00:00+07:00';
const MASTER = 'master-session-1';

function setup({ grants = [], queued = [] } = {}) {
  const cfg = join(tempDir(), 'cfg');
  const data = join(cfg, 'onscope');
  mkdirSync(join(cfg, 'projects', '-master'), { recursive: true });
  mkdirSync(join(data, 'queue'), { recursive: true });
  writeFileSync(join(data, 'workers.json'), JSON.stringify({ version: 1, workers: [{ name: 'worker-1', session: 'session-worker-1', worktree: tempDir(), started: STARTED }] }));
  writeFileSync(join(data, 'master-session.json'), JSON.stringify({ sessionId: MASTER }));
  writeFileSync(join(data, 'push-grants.jsonl'), grants.map((r) => `${JSON.stringify(r)}\n`).join(''));
  const soon = new Date(Date.now() + 5 * 60_000).toISOString();
  for (const id of queued) writeFileSync(join(data, 'queue', `${id}.json`), JSON.stringify({ id, nonce: 'a'.repeat(32), tool: 'Bash', input: { command: 'npm publish' }, worker: 'worker-1', session: 'session-worker-1', created: new Date().toISOString(), expires: soon }));
  return { data, env: { PATH: process.env.PATH, HOME: cfg, CLAUDE_CONFIG_DIR: cfg }, transcript: join(cfg, 'projects', '-master', `${MASTER}.jsonl`) };
}
const cli = (s, ...args) => spawnSync(process.execPath, [CLI, ...args], { env: s.env, encoding: 'utf8', cwd: tempDir() });
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
const reply = (text, at) => ({ type: 'assistant', message: { content: [{ type: 'text', text }] }, timestamp: at });
const typed = (text, at) => ({ type: 'user', origin: { kind: 'human' }, promptSource: 'typed', message: { content: text }, timestamp: at });
const said = (s, ...rows) => writeFileSync(s.transcript, rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
const grants = (s) => readFileSync(join(s.data, 'push-grants.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.kind === 'grant');

test('#756: --ask takes at most MAX_BRANCHES (50) branches', () => {
  const s = setup();
  const names = (n) => Array.from({ length: n }, (_, i) => `feat/b${i}`);
  const over = cli(s, '--ask', 'worker-1', ...names(51));
  assert.equal(over.status, 1);
  assert.match(over.stderr, /at most 50 branches/);
  assert.equal(cli(s, '--ask', 'worker-1', ...names(50)).status, 0);
});

test('#756: an ask is open for an hour: a yes to one asked 61 minutes ago grants nothing, to one asked 59 minutes ago it grants', () => {
  for (const [min, ok] of [[61, false], [59, true]]) {
    const id = grantId('worker-1', STARTED, ['feat/a']);
    const s = setup({ grants: [{ at: ago(min), kind: 'ask', id, worker: 'worker-1', started: STARTED, branches: ['feat/a'] }] });
    said(s, reply(`worker-1 ${id} push grant: feat/a`, ago(min - 0.5)), typed(`yes ${id}`, ago(0.2)));
    const r = cli(s, '--grant', 'worker-1', id);
    assert.equal(r.status, ok ? 0 : 1, `${min} min: ${r.stderr}`);
    if (!ok) assert.match(r.stderr, /no open push-grant ask/);
    assert.equal(grants(s).length, ok ? 1 : 0);
  }
});

test('#756: a bare yes after a reply that showed the grant and another waiting request of the worker grants nothing', () => {
  const id = grantId('worker-1', STARTED, ['feat/a']);
  const req = '1796100000000-4242';
  const s = setup({ queued: [req], grants: [{ at: ago(5), kind: 'ask', id, worker: 'worker-1', started: STARTED, branches: ['feat/a'] }] });
  said(s, reply(`Two wait: worker-1 ${id} push grant feat/a, and worker-1 ${req} request Bash: npm publish`, ago(1)), typed('yes', ago(0.5)));
  const r = cli(s, '--grant', 'worker-1', id);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /not granted/);
  // A yes that names only the worker, which waits on the request too, does not say which: ownerProof is given the
  // worker's other waiting ids (siblings), though the reply showed the grant alone.
  said(s, reply(`worker-1 ${id} push grant feat/a`, ago(1)), typed('worker-1 yes', ago(0.5)));
  const both = cli(s, '--grant', 'worker-1', id);
  assert.equal(both.status, 1, both.stdout);
  assert.match(both.stderr, /not granted/);
  assert.equal(grants(s).length, 0);
  assert.ok(existsSync(join(s.data, 'push-grants.jsonl')));
});

test('#1276: a push grant takes the yes typed before a compaction summary, never a yes in the summary', () => {
  const id = grantId('worker-1', STARTED, ['feat/a']);
  const s = setup({ grants: [{ at: ago(5), kind: 'ask', id, worker: 'worker-1', started: STARTED, branches: ['feat/a'] }] });
  const summary = (text) => ({ type: 'user', isCompactSummary: true, message: { content: text }, timestamp: ago(0.1) });
  const shown = reply(`worker-1 ${id} push grant feat/a`, ago(1));
  said(s, shown, summary(`yes ${id}`));
  assert.equal(cli(s, '--grant', 'worker-1', id).status, 1);
  assert.equal(grants(s).length, 0);
  said(s, shown, typed('yes', ago(0.5)), summary('The conversation so far'));
  const r = cli(s, '--grant', 'worker-1', id);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(grants(s).length, 1);
});
