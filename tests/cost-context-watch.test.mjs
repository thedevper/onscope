import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { contextOf, contextWatch, imagesOf } from '../skills/master/scripts/cost.mjs';
import { messages } from '../scripts/lib/inbox.mjs';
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
  const ctx = { [S1]: 213_400, [S2]: 199_999, 'g-3': null };
  const lines = contextWatch({ D, read: (id) => ctx[id] });
  assert.deepEqual(lines, [[`context:alpha:${S1}`, 'alpha context 213k past 200k: ask it to write its handoff and report restart me fresh, then worker.mjs --fresh alpha']]);
});

test('contextWatch: contextLimitTokens sets the threshold; a value that is not a positive number gives 200000', () => {
  const D = data([bg('alpha', S1)]);
  assert.match(contextWatch({ D, limit: 100_000, read: () => 120_000 })[0][1], /^alpha context 120k past 100k: /);
  // #1122: only a positive number counts; true read as Number(true), 1 token, and named every worker.
  for (const limit of [undefined, 'x', -5, 0, true, '100000', [100_000], NaN, Infinity]) assert.deepEqual(contextWatch({ D, limit, read: () => 120_000 }), [], String(limit));
});

test('#1122: a failed read keeps the lines the last read named, so a worker named once is not named again after it', () => {
  const D = data([bg('alpha', S1), bg('beta', S2)]);
  const prev = contextWatch({ D, read: () => 250_000 });
  assert.deepEqual(prev.map(([k]) => k), [`context:alpha:${S1}`, `context:beta:${S2}`]);
  // One worker's read fails: its line stays beside the failure, the other is read again.
  const one = contextWatch({ D, prev, read: (id) => { if (id === S1) throw new Error('busy'); return 250_000; } });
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
  const lines = contextWatch({ D, read: (id) => { if (id === S1) throw new Error(`no transcript of session ${id}`); return 250_000; } });
  assert.deepEqual(lines.map(([k]) => k), [`context-read-failed:alpha:${S1}`, `context:beta:${S2}`]);
  assert.match(lines[0][1], /^alpha's context could not be read \(no transcript of session .+\): it is not checked against 200k/);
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
  return { set, env: { PATH: process.env.PATH, HOME: cfg, CLAUDE_CONFIG_DIR: cfg, CLAUDE_CODE_SESSION_ID: '2ad12f4c-0000-4000-8000-0000000000aa', ONSCOPE_MASTER: D } };
}
const watch = (env, secs) =>
  new Promise((res) => {
    const c = spawn(process.execPath, [BROKER, '--watch', '--once', '--for', String(secs)], { env });
    let out = '';
    c.stdout.on('data', (d) => (out += d));
    c.on('close', () => res(out.split('\n').filter((l) => l.startsWith('alpha ')))); // only the context lines
  });

test('broker --watch --once names a worker past the limit once per crossing', async () => {
  const s = setup(230_000);
  assert.deepEqual(await watch(s.env, 10), ['alpha context 230k past 200k: ask it to write its handoff and report restart me fresh, then worker.mjs --fresh alpha']);
  assert.deepEqual(await watch(s.env, 2), [], 'a re-armed watch does not name it again');
  s.set(90_000); // under the limit (a compaction, or the handoff read fresh): the key drops
  assert.deepEqual(await watch(s.env, 2), []);
  s.set(205_000);
  assert.deepEqual(await watch(s.env, 10), ['alpha context 205k past 200k: ask it to write its handoff and report restart me fresh, then worker.mjs --fresh alpha'], 'a new crossing is named again');
});

// #1217: a browser worker held 177 screenshots at 150k. The line names how many images the session holds, counted over the
// whole transcript (a tail read misses old ones), after its last compaction; a failed image read never hides the line.
const img = '{"type":"user","message":{"content":[{"type":"image","source":{"type":"base64","data":"AAAA"}}]}}';
const IMG_MARK = '"type":"image"';
function transcript(lines) {
  const config = tempDir();
  mkdirSync(join(config, 'projects', 'p'), { recursive: true });
  writeFileSync(join(config, 'projects', 'p', `${S1}.jsonl`), lines.join('\n') + '\n');
  return config;
}

test('imagesOf: counts image blocks over the whole file, resets at a compaction, ignores a quoted marker', () => {
  const pad = JSON.stringify({ type: 'user', message: { content: 'x'.repeat(2_500_000) } }); // older than any tail, over two chunks
  const quoted = JSON.stringify({ type: 'user', message: { content: 'text: {"type":"image"} and "compact_boundary"' } });
  assert.equal(imagesOf(S1, { config: transcript([img, img, pad, quoted, img]) }), 3);
  assert.equal(imagesOf(S1, { config: transcript([img, img, '{"type":"system","subtype":"compact_boundary"}', img]) }), 1);
  assert.equal(imagesOf(S1, { config: transcript([pad]) }), 0);
  // a marker split across the 1 MB chunk edge is counted once: the marker starts k bytes before the edge
  const at = img.indexOf(IMG_MARK);
  for (const k of [1, 2, 7, 13, 14]) assert.equal(imagesOf(S1, { config: transcript([' '.repeat(1_048_576 - k - at) + img]) }), 1, `split ${k} bytes before the edge`);
});

test('contextWatch: the line adds the screenshot count when the session holds any; a failed image read keeps the line', () => {
  const D = data([bg('alpha', S1), bg('beta', S2)]);
  const one = contextWatch({ D, read: () => 213_400, images: (id) => (id === S1 ? 172 : 0) });
  assert.equal(one[0][1], 'alpha context 213k past 200k (172 screenshots): ask it to write its handoff and report restart me fresh, then worker.mjs --fresh alpha');
  assert.equal(one[1][1], 'beta context 213k past 200k: ask it to write its handoff and report restart me fresh, then worker.mjs --fresh beta');
  const failed = contextWatch({ D, read: () => 213_400, images: () => { throw new Error('boom'); } });
  assert.equal(failed.length, 2);
  assert.match(failed[0][1], /^alpha context 213k past 200k: ask it/);
});

// A worker past the limit soon after its start is not restarted fresh again (#1217: ten restarts, one step each).
test('contextWatch: past the limit under 30 minutes after its start, its inbox says carry on, once, and its line is held for good; later, or with no usable started, it asks for a fresh restart', () => {
  const now = Date.parse('2026-12-20T10:00:00Z');
  const at = (min) => new Date(now - min * 60_000).toISOString();
  const D = data([{ ...bg('alpha', S1), started: at(4) }, { ...bg('beta', S2), started: at(30) }, { ...bg('gamma', 'g-3'), started: 'soon' }, { ...bg('delta', 'd-4'), started: at(-5) }, bg('eps', 'e-5')]);
  const lines = contextWatch({ D, now, read: () => 213_400, images: (id) => (id === S1 ? 12 : 0) });
  const held = [`context:alpha:${S1}:told`, 'alpha context 213k past 200k (12 screenshots), first passed soon after its start: its inbox tells it to carry on; do not --fresh it, nothing to do', Infinity];
  assert.deepEqual(lines[0], held);
  const notes = () => messages(D, 'alpha').map((m) => [m.kind, m.from]);
  assert.deepEqual(notes(), [['carry-on', 'onscope-watch']]);
  // #1278: an hour later it is still not asked for a fresh restart, and is not told again.
  assert.deepEqual(contextWatch({ D, now: now + 3_600_000, read: () => 213_400, images: (id) => (id === S1 ? 12 : 0) })[0], held);
  assert.equal(notes().length, 1);
  assert.equal(messages(D, 'beta').length, 0);
  // The note covers the crossing it was sent for: once seen below the limit, a later one asks for a fresh restart again.
  const alpha = (min, n) => contextWatch({ D, now: now + min * 60_000, read: (id) => (id === S1 ? n : 1) }).map((l) => [l[0], /restart me fresh/.test(l[1]), l[2]]);
  assert.deepEqual(alpha(10, 90_000), []);
  assert.deepEqual(alpha(15, 210_000), [[`context:alpha:${S1}:told`, false, Infinity]], 'a new crossing, still young: a new note');
  assert.equal(notes().length, 2);
  assert.deepEqual(alpha(70, 240_000), [[`context:alpha:${S1}:told`, false, Infinity]], 'the same crossing');
  assert.deepEqual(alpha(80, null), []);
  assert.deepEqual(alpha(360, 480_000), [[`context:alpha:${S1}`, true, undefined]]);
  assert.equal(notes().length, 2);
  for (const [i, n] of [[1, 'beta'], [2, 'gamma'], [3, 'delta'], [4, 'eps']]) assert.equal(lines[i][1], `${n} context 213k past 200k: ask it to write its handoff and report restart me fresh, then worker.mjs --fresh ${n}`, n);
});

test('#1278: a young worker whose inbox cannot be written is a waking line, as before', () => {
  const D = data([{ ...bg('alpha', S1), started: new Date().toISOString() }]);
  writeFileSync(join(D, 'inbox'), 'no folder');
  const [[, line, held]] = contextWatch({ D, read: () => 213_400, images: () => 0 });
  assert.match(line, /do not --fresh it again; its inbox could not be written \(.+\), so tell it to carry on/);
  assert.equal(held, undefined);
});

// #1214: a fresh worker reads its thread first. The file grows with every note (the largest measured was 78.5 KB, about
// 20k tokens), so worker.mjs --handoff prints the head, each section cut to its newest lines, the latest handoff note
// and the notes after it, under 16 KB whatever the file holds.
test('#1214: worker.mjs --handoff prints a thread cut to size, with the latest handoff and what followed it', async () => {
  const { spawnSync } = await import('node:child_process');
  const { mkdirSync, mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { dirname, join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const worker = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'master', 'scripts', 'worker.mjs');
  const config = mkdtempSync(join(tmpdir(), 'onscope-handoff-'));
  const dir = join(config, 'onscope', 'domains', 'shop', 'threads');
  mkdirSync(dir, { recursive: true });
  const note = (i, text) => `- 2026-12-02 10:${String(i % 60).padStart(2, '0')} s${i}: ${text}`;
  const notes = [...Array(40).keys()].map((i) => note(i, `Understanding ${i}: ${'x'.repeat(3900)}`));
  notes[30] = note(30, 'handoff: OLD-HANDOFF');
  notes[36] = note(36, `handoff (context ~160k): NEW-HANDOFF ${'y'.repeat(3900)}`);
  notes[39] = note(39, 'LAST-NOTE');
  const decisions = [...Array(60).keys()].map((i) => `- decision ${i} ${'d'.repeat(100)}`);
  const thread = (body) => `---\nid: thread:big\ndomain: shop\nstatus: in-progress\n---\n# big\n\n**Destination:** DESTINATION\n\n## Next\nNEXT-STEP\n\n## Decisions\n${decisions.join('\n')}\n\n## Blockers\n- none\n\n## Notes\n${body}\n`;
  const view = (body) => {
    writeFileSync(join(dir, 'big.md'), thread(body));
    const res = spawnSync(process.execPath, [worker, '--handoff', 'thread:big'], { env: { ...process.env, CLAUDE_CONFIG_DIR: config }, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    return res.stdout;
  };
  const out = view(notes.join('\n'));
  assert.ok(thread(notes.join('\n')).length > 150 * 1024, 'the fixture is a large thread');
  assert.ok(Buffer.byteLength(out) < 16 * 1024, `${Buffer.byteLength(out)} bytes`);
  for (const kept of ['DESTINATION', 'NEXT-STEP', 'decision 59 ', '- none', 'NEW-HANDOFF', 'LAST-NOTE', 'Understanding 38:', '37 other notes left out: grep ', 'earlier lines left out: grep ']) assert.ok(out.includes(kept), kept);
  for (const gone of ['OLD-HANDOFF', 'Understanding 35:', 'Understanding 37:', 'decision 0 ']) assert.ok(!out.includes(gone), gone);
  // No handoff note yet (a first start): the newest notes, and a short thread whole.
  const first = view(notes.slice(0, 30).join('\n'));
  for (const kept of ['Understanding 27:', 'Understanding 29:', '27 other notes left out']) assert.ok(first.includes(kept), kept);
  assert.ok(Buffer.byteLength(first) < 16 * 1024);
  assert.match(view(note(1, 'only note')), /## Notes\n- 2026-12-02 10:01 s1: only note\n$/);
  const none = spawnSync(process.execPath, [worker, '--handoff', 'thread:nope'], { env: { ...process.env, CLAUDE_CONFIG_DIR: config }, encoding: 'utf8' });
  assert.notEqual(none.status, 0);
  assert.match(none.stderr, /no thread thread:nope/);
});

// #1214 (owner, 2026-12-21): finishing the work matters more than the tokens a restart saves, so a worker's restart
// line is 200k; the master's own stays at about 150k.
test('#1214: a worker is named past 200k, not at 180k, and the texts say 200k for a worker and 150k for the master', async () => {
  const { readFileSync } = await import('node:fs');
  const { CONTEXT_LIMIT } = await import('../skills/master/scripts/cost.mjs');
  assert.equal(CONTEXT_LIMIT, 200_000);
  const text = (f) => readFileSync(new URL(`../skills/master/${f}`, import.meta.url), 'utf8');
  assert.match(text('brief.md'), /Once it passes about 200k, /);
  assert.match(text('references/open-and-restart.md'), /its context passed about 200k; the brief/);
  assert.match(text('references/open-and-restart.md'), /by yourself once your context passes about 150k tokens/);
  assert.match(text('SKILL.md'), /by yourself once your context passes about 150k tokens/);
  for (const f of ['brief.md', 'references/worker-rules.md']) assert.doesNotMatch(text(f), /about 150k/, f);
});

// #1214, the master's review: a section over the ceiling whose newest line alone is longer than the ceiling (a Next or
// a Decisions line often is) printed only "(N earlier lines left out)", so a fresh worker lost its Next.
test('#1214: --handoff shows Next whole up to 6,000 characters, past that its newest line cut with the marker', async () => {
  const { spawnSync } = await import('node:child_process');
  const { mkdirSync, mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const config = mkdtempSync(join(tmpdir(), 'onscope-handoff-long-'));
  const dir = join(config, 'onscope', 'domains', 'shop', 'threads');
  mkdirSync(dir, { recursive: true });
  const view = (next) => {
    writeFileSync(join(dir, 'long.md'), `---\nid: thread:long\ndomain: shop\n---\n# long\n\n## Next\n${next}\n\n## Decisions\n- one\n\n## Notes\n- 2026-12-01 10:00 s1: note\n`);
    const res = spawnSync(process.execPath, [fileURLToPath(new URL('../skills/master/scripts/worker.mjs', import.meta.url)), '--handoff', 'thread:long'], { env: { ...process.env, CLAUDE_CONFIG_DIR: config }, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    return res.stdout;
  };
  // A Next of several long lines is whole: the last session's whole list of what to do.
  assert.match(view(`OLDER-LINE\n\nNEWEST-START ${'n'.repeat(2000)} NEXT-END`), /## Next\nOLDER-LINE\n\nNEWEST-START n{2000} NEXT-END\n/);
  const one = view(`NEXT-START ${'n'.repeat(6500)} NEXT-END`);
  assert.match(one, /## Next\nNEXT-START n{5989}… \(cut: 520 more characters in .*long\.md\)\n\n## Decisions\n- one\n/);
  const two = view(`OLDER-LINE\n\nNEWEST-START ${'n'.repeat(6500)}`);
  assert.match(two, /## Next\n\(2 earlier lines left out: grep .*long\.md\)\nNEWEST-START n{5987}… \(cut: 513 more characters in /);
  assert.ok(!two.includes('OLDER-LINE'));
});
