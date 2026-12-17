import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { contextOf, contextWatch } from '../skills/master/scripts/cost.mjs';
import { ROOT, tempDir } from './helpers.mjs';

// #1167: 55-70% of worker reports were sent past 150k; the broker watch names a worker past the limit once.
const S1 = '11111111-0000-4000-8000-000000000001';
const S2 = '11111111-0000-4000-8000-000000000002';
function data(workers) {
  const D = tempDir();
  writeFileSync(join(D, 'workers.json'), JSON.stringify({ version: 1, workers }));
  return D;
}
const bg = (name, session) => ({ name, kind: 'bg', session, worktree: `/tmp/example-app/${name}` });

test('contextWatch: a worker past the limit is a line keyed by its session; one under it, or with no usage read yet, is not', () => {
  const D = data([bg('alpha', S1), bg('beta', S2), bg('gamma', 'g-3')]);
  const ctx = { [S1]: 163_400, [S2]: 149_999, 'g-3': null };
  const lines = contextWatch({ D, read: (id) => ctx[id] });
  assert.deepEqual(lines, [[`context:alpha:${S1}`, 'alpha context 163k past 150k: ask it to write its handoff and report restart me fresh, then worker.mjs --fresh alpha']]);
});

test('contextWatch: contextLimitTokens sets the threshold; a value that is not a positive number gives 150000', () => {
  const D = data([bg('alpha', S1)]);
  assert.match(contextWatch({ D, limit: 100_000, read: () => 120_000 })[0][1], /^alpha context 120k past 100k: /);
  // #1122: only a positive number counts; true read as Number(true), 1 token, and named every worker.
  for (const limit of [undefined, 'x', -5, 0, true, '100000', [100_000], NaN, Infinity]) assert.deepEqual(contextWatch({ D, limit, read: () => 120_000 }), [], String(limit));
});

test('#1122: a failed read keeps the lines the last read named, so a worker named once is not named again after it', () => {
  const D = data([bg('alpha', S1), bg('beta', S2)]);
  const prev = contextWatch({ D, read: () => 200_000 });
  assert.deepEqual(prev.map(([k]) => k), [`context:alpha:${S1}`, `context:beta:${S2}`]);
  // One worker's read fails: its line stays beside the failure, the other is read again.
  const one = contextWatch({ D, prev, read: (id) => { if (id === S1) throw new Error('busy'); return 200_000; } });
  assert.deepEqual(one.map(([k]) => k), [`context-read-failed:alpha:${S1}`, `context:alpha:${S1}`, `context:beta:${S2}`]);
  // The registry fails: every line stays.
  const bad = tempDir();
  writeFileSync(join(bad, 'workers.json'), '{');
  assert.deepEqual(contextWatch({ D: bad, prev, read: () => 0 }).map(([k]) => k), ['context-read-failed', `context:alpha:${S1}`, `context:beta:${S2}`]);
  // A read that works says only what it reads now: a line it no longer names goes.
  assert.deepEqual(contextWatch({ D, prev, read: () => 1 }), []);
});

test('contextWatch: a read that fails is its own line, never silence, and the other workers are still read', () => {
  const D = data([bg('alpha', S1), bg('beta', S2)]);
  const lines = contextWatch({ D, read: (id) => { if (id === S1) throw new Error(`no transcript of session ${id}`); return 200_000; } });
  assert.deepEqual(lines.map(([k]) => k), [`context-read-failed:alpha:${S1}`, `context:beta:${S2}`]);
  assert.match(lines[0][1], /^alpha's context could not be read \(no transcript of session .+\): it is not checked against 150k/);
  // A damaged registry is a failed read too.
  const bad = tempDir();
  writeFileSync(join(bad, 'workers.json'), '{');
  assert.deepEqual(contextWatch({ D: bad, read: () => 0 }).map(([k]) => k), ['context-read-failed']);
});

test('contextWatch: a worker just started, with no session yet or no transcript of it yet, is under the limit, no line', () => {
  // worker.mjs registers a worker with session: null; its transcript appears with its first turn.
  const D = data([{ ...bg('alpha', null) }, bg('beta', S2)]);
  const config = tempDir(); // no projects folder: contextOf finds no transcript of beta
  assert.deepEqual(contextWatch({ D, read: (id) => { if (!id) throw new Error('read with no session'); return contextOf(id, { config }); } }), []);
});

// The watch end to end: a made-up transcript under the config dir, as contextOf reads it.
const BROKER = join(ROOT, 'scripts', 'broker.mjs');
function setup(tokens) {
  const cfg = join(tempDir(), 'cfg');
  const D = join(cfg, 'onscope');
  mkdirSync(D, { recursive: true });
  mkdirSync(join(cfg, 'projects', '-tmp-example-app'), { recursive: true });
  writeFileSync(join(D, 'workers.json'), JSON.stringify({ version: 1, workers: [bg('alpha', S1)] }));
  writeFileSync(join(D, 'broker.json'), JSON.stringify({ version: 1, prWatch: false, contextPollMs: 10_000 }));
  const usage = (n) => `${JSON.stringify({ type: 'assistant', message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: n - 1, output_tokens: 5 } } })}\n`;
  const transcript = join(cfg, 'projects', '-tmp-example-app', `${S1}.jsonl`);
  const set = (n) => writeFileSync(transcript, usage(n));
  set(tokens);
  return { set, env: { PATH: process.env.PATH, HOME: cfg, CLAUDE_CONFIG_DIR: cfg, CLAUDE_CODE_SESSION_ID: '2ad12f4c-0000-4000-8000-0000000000aa' } };
}
const watch = (env, secs) =>
  new Promise((res) => {
    const c = spawn(process.execPath, [BROKER, '--watch', '--once', '--for', String(secs)], { env });
    let out = '';
    c.stdout.on('data', (d) => (out += d));
    c.on('close', () => res(out.split('\n').filter((l) => l.startsWith('alpha ')))); // only the context lines
  });

test('broker --watch --once names a worker past the limit once per crossing', async () => {
  const s = setup(180_000);
  assert.deepEqual(await watch(s.env, 10), ['alpha context 180k past 150k: ask it to write its handoff and report restart me fresh, then worker.mjs --fresh alpha']);
  assert.deepEqual(await watch(s.env, 2), [], 'a re-armed watch does not name it again');
  s.set(90_000); // under the limit (a compaction, or the handoff read fresh): the key drops
  assert.deepEqual(await watch(s.env, 2), []);
  s.set(155_000);
  assert.deepEqual(await watch(s.env, 10), ['alpha context 155k past 150k: ask it to write its handoff and report restart me fresh, then worker.mjs --fresh alpha'], 'a new crossing is named again');
});
