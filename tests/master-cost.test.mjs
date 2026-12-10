import assert from 'node:assert/strict';
import { mkdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { briefName, collect, contextLine, contextOf, hitRate, render, totals, usageOf } from '../skills/master/scripts/cost.mjs';
import { transcriptFile } from '../scripts/lib/wake.mjs';
import { run, tempDir } from './helpers.mjs';

// Made-up transcripts: one assistant line per content block, the same message id and usage on each.
const call = (id, at, [input, cacheWrite, cacheRead, output], model = 'claude-opus-5-5') => ({
  type: 'assistant', timestamp: at, requestId: `req_${id}`,
  message: { id, model, role: 'assistant', usage: { input_tokens: input, cache_creation_input_tokens: cacheWrite, cache_read_input_tokens: cacheRead, output_tokens: output } },
});
const prompt = (text) => ({ type: 'user', message: { role: 'user', content: text } });
const jsonl = (records) => `${records.map((r) => JSON.stringify(r)).join('\n')}\n`;

test('usageOf: a message id counts once (its last line), synthetic and pre-since calls drop, the first call is the fixed prompt', () => {
  const text = jsonl([
    { type: 'attachment', attachment: { type: 'hook_success' } },
    call('m1', '2026-11-20T10:00:00Z', [2, 30000, 20000, 10]),
    call('m1', '2026-11-20T10:00:00Z', [2, 30000, 20000, 150]),
    call('m2', '2026-11-20T10:01:00Z', [1, 500, 50000, 40]),
    call('s', '2026-11-20T10:02:00Z', [0, 0, 0, 0], '<synthetic>'),
  ]) + '{"type":"assistant","message":{"id":"cut'; // a line cut off mid-write
  const u = usageOf(text);
  assert.deepEqual(u, { calls: 2, input: 3, cacheWrite: 30500, cacheRead: 70000, output: 190, misses: 0, compactions: 0, first: 50002, models: { 'claude-opus-5-5': 2 } });
  assert.equal(hitRate(u), 70000 / 100503);
  const late = usageOf(text, Date.parse('2026-11-20T10:00:30Z'));
  assert.equal(late.calls, 1);
  assert.equal(late.first, null, 'the session began before --since, so its first call is not in the window');
  assert.equal(late.misses, 0);
  assert.equal(hitRate(usageOf('')), 0);
  // A later call that reads under half its prompt from the cache is a miss; the first call never is.
  const broke = jsonl([call('k1', '2026-11-20T10:00:00Z', [2, 50000, 0, 1]), call('k2', '2026-11-20T11:30:00Z', [2, 50100, 0, 1]), call('k3', '2026-11-20T11:31:00Z', [2, 100, 50100, 1])]);
  assert.equal(usageOf(broke).misses, 1);
  // The same rewrite right after a compaction is a compaction, not a miss; a later line of that call's id keeps it so.
  const compact = { type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', timestamp: '2026-11-20T10:01:00Z' };
  const summary = { type: 'user', isCompactSummary: true, message: { role: 'user', content: 'made-up summary' } };
  const shrunk = jsonl([call('p1', '2026-11-20T10:00:00Z', [2, 90000, 70000, 1]), compact, summary, call('p2', '2026-11-20T10:01:30Z', [2, 40000, 0, 1]), call('p2', '2026-11-20T10:01:30Z', [2, 40000, 0, 9]), call('p3', '2026-11-20T10:02:00Z', [2, 100, 40000, 1]), call('p4', '2026-11-20T10:03:00Z', [2, 40000, 100, 1])]);
  const c = usageOf(shrunk);
  assert.deepEqual([c.calls, c.compactions, c.misses], [4, 1, 1], 'p2 follows the compaction; p4 is a plain miss');
});

test('briefName: only a first typed prompt that reads a brief from this data dir names a worker', () => {
  const D = '/made/up/.claude/onscope';
  const brief = (dir, name) => `Read your onscope worker brief at ${dir}/briefs/${name}.md and start.`;
  assert.equal(briefName(jsonl([{ type: 'user', message: { content: [{ type: 'tool_result' }] } }, prompt(brief(D, 'fix-login'))]), D), 'fix-login');
  assert.equal(briefName(jsonl([prompt(brief('/other/onscope', 'fix-login'))]), D), null);
  assert.equal(briefName(jsonl([prompt('hello'), prompt(brief(D, 'later'))]), D), null);
});

// A config dir with a master (registry file and its project folder), a live worker, an ended worker found by its
// brief, its subagent, an owner session that is none of these, and an old transcript --since leaves out.
function fixture() {
  const config = tempDir();
  const D = join(config, 'onscope');
  const projects = join(config, 'projects');
  const masterCwd = '/made/up/master-home';
  const masterFolder = basename(dirname(transcriptFile(config, 'x', masterCwd)));
  const write = (folder, name, records) => {
    mkdirSync(join(projects, folder), { recursive: true });
    writeFileSync(join(projects, folder, name), jsonl(records));
    return join(projects, folder, name);
  };
  mkdirSync(D, { recursive: true });
  writeFileSync(join(D, 'master-session.json'), JSON.stringify({ sessionId: 'aaaa0001' }));
  writeFileSync(join(D, 'master-settings.json'), JSON.stringify({ env: { ONSCOPE_CWD: masterCwd } }));
  writeFileSync(join(D, 'workers.json'), JSON.stringify({ workers: [{ name: 'live-one', session: 'bbbb0001' }, { name: 'not-started', session: null }] }));
  const at = '2026-11-20T10:00:00Z';
  write(masterFolder, 'aaaa0001.jsonl', [call('a1', at, [2, 40000, 10000, 100]), call('a2', at, [1, 1000, 50000, 200])]);
  const named = { type: 'agent-name', agentName: 'onscope-master' };
  write(masterFolder, 'aaaa0002.jsonl', [named, call('a3', at, [2, 45000, 0, 50])]); // a past master
  write(masterFolder, 'aaaa0003.jsonl', [prompt('owner work'), call('a4', at, [7, 7000, 7000, 7])]); // the owner's own session there
  write('-made-up-wt-live-one', 'bbbb0001.jsonl', [call('b1', at, [3, 30000, 20000, 300])]);
  symlinkSync(join(config, 'gone.jsonl'), join(projects, '-made-up-wt-live-one', 'ffff0001.jsonl')); // vanished mid-scan
  write('-made-up-wt-ended', 'cccc0001.jsonl', [prompt(`Read your onscope worker brief at ${D}/briefs/ended-one.md and start.`), call('c1', at, [1, 25000, 25000, 400])]);
  write('-made-up-wt-ended/cccc0001/subagents', 'agent-x.jsonl', [call('x1', at, [5, 8000, 2000, 60], 'claude-sonnet-5-5')]);
  write('-made-up-owner-app', 'dddd0001.jsonl', [prompt('fix my app'), call('d1', at, [9, 9000, 9000, 9])]);
  const old = write('-made-up-wt-old', 'eeee0001.jsonl', [prompt(`Read your onscope worker brief at ${D}/briefs/old-one.md and start.`), call('e1', '2026-11-20T10:00:00Z', [1, 1, 1, 1])]);
  // Last written before --since, so it is never read, even with a call stamped after it.
  utimesSync(old, new Date('2026-10-01T10:00:00Z'), new Date('2026-10-01T10:00:00Z'));
  return { config, D };
}

test('collect: the master (both sessions), registry and brief workers with their subagents; never an owner session or an old one', () => {
  const { config, D } = fixture();
  const { rows, skipped } = collect({ config, D, since: Date.parse('2026-11-16T00:00:00Z') });
  assert.deepEqual(skipped, ['ffff0001: ENOENT']);
  assert.deepEqual(rows.map((r) => [r.name, r.session]), [['master', 'aaaa0001'], ['master', 'aaaa0002'], ['ended-one', 'cccc0001'], ['live-one', 'bbbb0001']]);
  const ended = rows.find((r) => r.name === 'ended-one');
  assert.equal(ended.subagents.count, 1);
  assert.equal(ended.subagents.cacheWrite, 8000);
  assert.deepEqual(ended.subagents.models, { 'claude-sonnet-5-5': 1 });
  const t = totals(rows);
  assert.equal(t.sessions, 4);
  assert.equal(t.main.cacheWrite, 40000 + 1000 + 45000 + 30000 + 25000);
  assert.equal(t.firstPrompt, 50002 + 45002 + 50003 + 50001);
  assert.equal(collect({ config, D }).rows.length, 5, 'without --since the old worker counts too');
  const text = render(rows, new Date(2026, 10, 16).getTime(), skipped);
  assert.match(text, /\n1 transcript\(s\) could not be read and are not counted: ffff0001: ENOENT$/);
  assert.match(text, /^onscope cost since 2026-11-16/);
  assert.match(text, /ended-one subagents \(1\)\s+claude-sonnet-5-5\s+1\s+5\s+8,000\s+2,000\s+60\s+20\.0%\s+0\s+0\s+-/);
  assert.match(text, /total main \(4 sessions\).*\s195,008$/m);
});

test('cost.mjs CLI: --json prints rows and totals; a bad --since or a missing transcripts folder fails with a reason', () => {
  const { config } = fixture();
  const env = { HOME: config, CLAUDE_CONFIG_DIR: config };
  const ok = run('skills/master/scripts/cost.mjs', { args: ['--since', '2026-11-16', '--json'], env });
  assert.equal(ok.code, 0, ok.stderr);
  const out = JSON.parse(ok.stdout);
  assert.equal(out.rows.length, 4);
  assert.equal(out.totals.subagents.count, 1);
  const bad = run('skills/master/scripts/cost.mjs', { args: ['--since', 'last week'], env });
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /--since last week is not a date/);
  const none = tempDir();
  const missing = run('skills/master/scripts/cost.mjs', { env: { HOME: none, CLAUDE_CONFIG_DIR: none } });
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /no transcripts folder/);
});

// #964: the context reader the master's restart step and the brief's "Keep your context small" call, in place of a
// pasted tail | node one-liner: the last real call's prompt (input + cache write + cache read).
test('contextOf: the last non-synthetic call of a session, found by id or by its cwd; none reads unknown', () => {
  const config = tempDir();
  const cwd = '/Users/owner/work/example-app';
  const id = '0a1b2c3d-0000-4000-8000-000000000964';
  const file = transcriptFile(config, id, cwd);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, jsonl([call('m1', '2026-12-05T10:00:00Z', [1, 2000, 90000, 5]), call('m2', '2026-12-05T10:01:00Z', [3, 1000, 120000, 7]), call('s', '2026-12-05T10:02:00Z', [0, 0, 0, 0], '<synthetic>')]) + '{"type":"assistant","message":{"usage":');
  assert.equal(contextOf(id, { config }), 121003);
  assert.equal(contextOf(id, { config, cwd }), 121003);
  assert.equal(contextLine(contextOf(id, { config })), 'context 121003');
  // A stale copy of the same id in a folder that lists first: with no cwd, the newest file is the session now.
  const stale = transcriptFile(config, id, '/Users/a-old/example');
  mkdirSync(dirname(stale), { recursive: true });
  writeFileSync(stale, jsonl([call('m0', '2026-12-04T10:00:00Z', [1, 1000, 4000, 5])]));
  utimesSync(stale, new Date('2026-12-04T10:00:00Z'), new Date('2026-12-04T10:00:00Z'));
  assert.equal(contextOf(id, { config }), 121003);
  utimesSync(file, new Date('2026-12-03T10:00:00Z'), new Date('2026-12-03T10:00:00Z'));
  assert.equal(contextOf(id, { config }), 5001);
  rmSync(dirname(stale), { recursive: true });
  writeFileSync(file, jsonl([prompt('hello')]));
  assert.equal(contextLine(contextOf(id, { config })), 'context unknown: no usage line read');
  assert.throws(() => contextOf(id, { config, cwd: '/Users/owner/work/other' }), /no transcript of session/);
  assert.throws(() => contextOf('../x', { config }), /takes a session id/);
  // Only the tail is read: a usage line before the last 400,000 bytes is not the context now.
  writeFileSync(file, jsonl([call('old', '2026-12-05T09:00:00Z', [1, 1, 1, 1]), { type: 'user', message: { role: 'user', content: 'x'.repeat(400_100) } }]));
  assert.equal(contextOf(id, { config }), null);
  const cli = run('skills/master/scripts/cost.mjs', { args: ['--context', id], env: { HOME: config, CLAUDE_CONFIG_DIR: config } });
  assert.equal(cli.code, 0, cli.stderr);
  assert.equal(cli.stdout, 'context unknown: no usage line read\n');
  assert.match(run('skills/master/scripts/cost.mjs', { args: ['--cwd', cwd], env: { HOME: config, CLAUDE_CONFIG_DIR: config } }).stderr, /--cwd goes with --context/);
  // #1033: --context reads one session; --since and --json belong to the cost table and are refused beside it.
  for (const extra of [['--since', '2026-12-01'], ['--json']]) {
    const r = run('skills/master/scripts/cost.mjs', { args: ['--context', id, ...extra], env: { HOME: config, CLAUDE_CONFIG_DIR: config } });
    assert.equal(r.code, 1, extra.join(' '));
    assert.equal(r.stderr, 'onscope cost: --context takes only --cwd\n', extra.join(' '));
    assert.equal(r.stdout, '', extra.join(' '));
  }
});

// #1033: a compaction after the last usage line leaves only its summary in the context, so that line (the context
// before it) is no longer the context now: unknown until the next call reports one. A call after the boundary counts.
test('contextOf: a compact_boundary after the last usage line reads unknown, a call after it reads that call', () => {
  const config = tempDir();
  const id = '0a1b2c3d-0000-4000-8000-000000001033';
  const file = transcriptFile(config, id, '/Users/owner/work/example-app');
  mkdirSync(dirname(file), { recursive: true });
  const boundary = { type: 'system', subtype: 'compact_boundary', timestamp: '2026-12-05T10:02:00Z' };
  writeFileSync(file, jsonl([call('m1', '2026-12-05T10:01:00Z', [3, 1000, 160000, 7]), boundary]));
  assert.equal(contextOf(id, { config }), null);
  writeFileSync(file, jsonl([call('m1', '2026-12-05T10:01:00Z', [3, 1000, 160000, 7]), boundary, prompt('go on'), call('m2', '2026-12-05T10:03:00Z', [2, 9000, 12000, 5])]));
  assert.equal(contextOf(id, { config }), 21002);
});
