// #822: the broker watch names a reviewer agent of the master whose transcript stopped moving.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import * as lib from '../scripts/lib/agent-stall.mjs';
import { finished, sessionPaths, sessionStart, stallLine, stalledReviewers } from '../scripts/lib/agent-stall.mjs';

const BROKER = join(ROOT, 'scripts', 'broker.mjs');
const MASTER = '2ad12f4c-0000-4000-8000-00000000c0de';
const MIN = 60_000;

// Entries in the shapes Claude Code 2.1.333 writes (made-up content): a step of a running agent and a finished one's end.
const user = (text = 'Review PR example/app#9.') => ({ type: 'user', isSidechain: true, message: { role: 'user', content: text } });
const toolUse = { type: 'assistant', message: { role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'Bash', input: { command: 'sleep 99999' } }] } };
const toolResult = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] } };
const request = { type: 'api-request', timestamp: '2026-12-02T03:59:57.452Z' };
const end = { type: 'assistant', message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'No findings.' }] } };
const jsonl = (entries) => entries.map((e) => JSON.stringify(e)).join('\n') + '\n';
// A task-notification's text as Claude Code writes it (2026-12-02; made-up paths and text). A killed agent's, measured once on a fork
// stopped with TaskStop: status killed, summary `Agent "<description>" was stopped by Claude`, then a note and a result.
const notice = (id, status = 'completed') =>
  `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>toolu_01Example</tool-use-id>\n<output-file>/tmp/example/tasks/${id}.output</output-file>\n<status>${status}</status>\n<summary>Agent "Lens review PR 9" ${status === 'killed' ? 'was stopped by Claude' : 'completed'}</summary>\n</task-notification>`;

// A config dir holding the master session's transcript and its subagents. agents: { id: { entries, idleMin, type, startedMin } }.
// extra: more parent entries, [minutes ago, (timestamp) => entry].
function master(agents, notified = [], extra = []) {
  const cfg = join(tempDir(), 'cfg');
  const proj = join(cfg, 'projects', '-work-master-session');
  const subagents = join(proj, MASTER, 'subagents');
  mkdirSync(subagents, { recursive: true });
  mkdirSync(join(cfg, 'projects', '-work-other'), { recursive: true });
  const now = Date.now();
  // Each notification as 2.1.333 writes it: a timestamped queue-operation at the agent's end (notified: [id, minutes
  // ago, status], or an id alone for its last change), and an untimed echo of it in an api-request-blob.
  const note = ([id, ago, status = 'completed']) => {
    const content = notice(id, status);
    const at = new Date(now - (ago ?? agents[id].idleMin) * MIN).toISOString();
    return [JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: at, content }), JSON.stringify({ type: 'api-request-blob', message: { content } })].join('\n');
  };
  const more = extra.map(([ago, entry]) => JSON.stringify(entry(new Date(now - ago * MIN).toISOString())));
  writeFileSync(join(proj, `${MASTER}.jsonl`), [...notified.map((n) => note(Array.isArray(n) ? n : [n])), ...more].join('\n'));
  for (const [id, a] of Object.entries(agents)) {
    const meta = join(subagents, `agent-${id}.meta.json`);
    const file = join(subagents, `agent-${id}.jsonl`);
    writeFileSync(meta, JSON.stringify({ agentType: a.type ?? 'onscope:review-lens', description: a.description ?? `Lens review PR 9 (${id})`, model: 'fable' }));
    writeFileSync(file, jsonl(a.entries));
    const started = (now - (a.startedMin ?? 60) * MIN) / 1000;
    utimesSync(meta, started, started);
    const moved = (now - a.idleMin * MIN) / 1000;
    utimesSync(file, moved, moved);
  }
  return { cfg, paths: sessionPaths(cfg, MASTER), now };
}

test('finished: only a final assistant message ends an agent; a hung tool call, a tool result or a request does not', () => {
  assert.equal(finished(jsonl([user(), toolUse, toolResult, request, end])), true);
  assert.equal(finished(jsonl([user(), toolUse])), false, 'a Bash call that never returned');
  assert.equal(finished(jsonl([user(), toolUse, toolResult])), false);
  assert.equal(finished(jsonl([user(), toolUse, toolResult, request])), false, 'a model request after a result');
  assert.equal(finished(jsonl([user(), end, user('one more thing')])), false, 'a message after the end');
  assert.equal(finished('{"type":"assistant","message":{"stop_reason":"end_turn"'), false, 'a cut line is no end');
  assert.equal(finished(''), false);
});

test('a running reviewer whose transcript has not moved for stallMinutes is stalled; finished, notified, young and other agents are not', () => {
  const m = master({
    hung: { entries: [user(), toolUse], idleMin: 40 },
    hung2: { entries: [user(), toolUse, toolResult, request], idleMin: 20, description: 'Second reviewer PR 9' },
    done: { entries: [user(), toolUse, toolResult, end], idleMin: 300 },
    told: { entries: [user(), toolUse], idleMin: 300 }, // TaskStop'd: its killed notification is in the master transcript
    busy: { entries: [user(), toolUse], idleMin: 5 },
    explore: { entries: [user(), toolUse], idleMin: 300, type: 'Explore' },
    before: { entries: [user(), toolUse], idleMin: 600, startedMin: 700 }, // started before the master's process: gone with it
    continued: { entries: [user(), end, user('one more file'), toolUse], idleMin: 30 }, // ended at 50 min, continued by SendMessage, hung
  }, ['told', ['continued', 50]]);
  const since = m.now - 120 * MIN;
  const got = stalledReviewers({ ...m.paths, stallMs: 15 * MIN, since, now: m.now });
  assert.deepEqual(got.map((a) => [a.id, Math.round(a.idleMs / MIN)]), [['hung', 40], ['continued', 30], ['hung2', 20]], 'oldest first');
  assert.deepEqual(stalledReviewers({ ...m.paths, stallMs: 31 * MIN, since, now: m.now }).map((a) => a.id), ['hung']);
  assert.deepEqual(stalledReviewers({ ...m.paths, stallMs: 15 * MIN, now: m.now }).map((a) => a.id), ['before', 'hung', 'continued', 'hung2'], 'no known start leaves none out for its age');
  assert.deepEqual(stalledReviewers({ ...m.paths, transcript: join(m.cfg, 'gone.jsonl'), stallMs: 15 * MIN, since, now: m.now }), [], 'an unread master transcript cannot tell ended from stalled: no line');
  assert.match(stallLine(got[0]), /^reviewer agent hung \("Lens review PR 9 \(hung\)", onscope:review-lens, model fable\) has not moved for 40 min: stop it with TaskStop hung and start it once more /);
});

test('sessionPaths finds the session under any project folder, and refuses an id that is not one', () => {
  const m = master({});
  assert.match(m.paths.subagents, /-work-master-session\/2ad12f4c-0000-4000-8000-00000000c0de\/subagents$/);
  assert.match(m.paths.transcript, /-work-master-session\/2ad12f4c-0000-4000-8000-00000000c0de\.jsonl$/);
  assert.equal(sessionPaths(m.cfg, 'not-here'), null);
  assert.equal(sessionPaths(m.cfg, '../projects'), null);
  assert.equal(sessionPaths(m.cfg, undefined), null);
  assert.deepEqual(stalledReviewers({ subagents: join(m.cfg, 'none'), transcript: join(m.cfg, 'none.jsonl'), stallMs: 1 }), []);
});

test('sessionStart reads startedAt from Claude Code\'s sessions/<pid>.json when it names the session, else 0', () => {
  const cfg = join(tempDir(), 'cfg');
  mkdirSync(join(cfg, 'sessions'), { recursive: true });
  writeFileSync(join(cfg, 'sessions', '35544.json'), JSON.stringify({ pid: 35544, sessionId: MASTER, startedAt: 1796152520758, procStart: 'Tue Dec  1 19:15:16 2026', kind: 'interactive' }));
  writeFileSync(join(cfg, 'sessions', '777.json'), '{"pid":777,');
  assert.equal(sessionStart(cfg, 35544, MASTER), 1796152520758);
  assert.equal(sessionStart(cfg, '35544', MASTER), 1796152520758, 'as CLAUDE_PID gives it');
  assert.equal(sessionStart(cfg, 35544, 'another-session'), 0, 'the pid given out again to another session');
  assert.equal(sessionStart(cfg, 777, MASTER), 0, 'a file that is not JSON');
  assert.equal(sessionStart(cfg, 9, MASTER), 0, 'no file');
  assert.equal(sessionStart(cfg, '../sessions/35544', MASTER), 0, 'not a pid');
  assert.equal(sessionStart(cfg, undefined, MASTER), 0);
});

// The broker's data folder in a test config dir: no workers, the PR watch off, broker.json's other settings from `more`.
function brokerData(cfg, more = {}) {
  const data = join(cfg, 'onscope');
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, 'workers.json'), JSON.stringify({ version: 1, workers: [] }));
  writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, prWatch: false, ...more }));
  return data;
}

function watch(env, args) {
  const child = spawn(process.execPath, [BROKER, '--watch', ...args], { env: { ONSCOPE_MASTER: '1', ...env } });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => (stdout += d));
  child.stderr.on('data', (d) => (stderr += d));
  return new Promise((res) => child.on('close', (code) => res({ code, stdout, stderr })));
}

test('broker --watch --once wakes the master on its stalled reviewer agent, once; stallMinutes comes from broker.json', async () => {
  const m = master({ hung: { entries: [user(), toolUse], idleMin: 20 } });
  const data = brokerData(m.cfg, { stallMinutes: 30 });
  started(m.cfg, 4242, MASTER, m.now - 120 * MIN); // the master's start, before its agents: none is left out for its age
  const env = { PATH: process.env.PATH, HOME: join(m.cfg, '..'), CLAUDE_CONFIG_DIR: m.cfg, CLAUDE_CODE_SESSION_ID: MASTER, CLAUDE_PID: '4242' };
  const quiet = await watch(env, ['--once', '--for', '2']);
  assert.equal(quiet.stdout, 'onscope broker: watch stopped after 2 s; start it again to keep watching\n', '20 min is under 30');
  writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, prWatch: false, stallMinutes: 15 }));
  const o = await watch(env, ['--once', '--for', '20']);
  assert.equal(o.code, 0, o.stderr);
  assert.match(o.stdout, /^reviewer agent hung \(.*\) has not moved for 20 min: stop it with TaskStop hung /);
  const again = await watch(env, ['--once', '--for', '2']);
  assert.match(again.stdout, /watch stopped/, 'a re-armed --once does not wake on the same agent again');
  // A watch started before the master's first agent: the subagents folder appears later and is found then.
  const late = master({});
  brokerData(late.cfg);
  const lateSubagents = late.paths.subagents;
  const { renameSync } = await import('node:fs');
  renameSync(lateSubagents, `${lateSubagents}-not-yet`);
  const pending = watch({ ...env, CLAUDE_CONFIG_DIR: late.cfg, HOME: join(late.cfg, '..') }, ['--once', '--fresh', '--for', '30']);
  await new Promise((res) => setTimeout(res, 1500));
  const meta = join(`${lateSubagents}-not-yet`, 'agent-hung.meta.json');
  writeFileSync(meta, JSON.stringify({ agentType: 'onscope:review-lens', description: 'Lens review PR 9', model: 'fable' }));
  writeFileSync(join(`${lateSubagents}-not-yet`, 'agent-hung.jsonl'), jsonl([user(), toolUse]));
  const old = (Date.now() - 20 * MIN) / 1000;
  utimesSync(join(`${lateSubagents}-not-yet`, 'agent-hung.jsonl'), old, old);
  renameSync(`${lateSubagents}-not-yet`, lateSubagents);
  const found = await pending;
  assert.match(found.stdout, /^reviewer agent hung \("Lens review PR 9", onscope:review-lens, model fable\) has not moved for 20 min/, found.stdout + found.stderr);
  const other = await watch({ ...env, CLAUDE_CODE_SESSION_ID: 'another-session' }, ['--once', '--fresh', '--for', '2']);
  assert.match(other.stdout, /watch stopped/, 'another session\'s agents are not its own');
});

// Claude Code's sessions/<pid>.json for the master's process, started `at` (ms).
function started(cfg, pid, session, at) {
  mkdirSync(join(cfg, 'sessions'), { recursive: true });
  writeFileSync(join(cfg, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId: session, startedAt: at, kind: 'interactive' }));
}
const ids = (m, more = {}) => stalledReviewers({ ...m.paths, stallMs: 15 * MIN, since: m.now - 120 * MIN, now: m.now, ...more }).map((a) => a.id);

test('#844 item 8: only a notification enqueue at or after the last change ends an agent; a late remove, delivery or quote does not', () => {
  const quote = (id) => (ts) => ({ type: 'user', timestamp: ts, message: { role: 'user', content: [{ type: 'tool_result', content: `grep found <task-id>${id}</task-id> in the log` }] } });
  const m = master({
    // ended 50 min ago, continued by SendMessage and hung 30 min ago; its first notice removed from the queue 20 min ago
    continued: { entries: [user(), end, user('one more file'), toolUse], idleMin: 30 },
    quoted: { entries: [user(), toolUse], idleMin: 30 }, // never ended; a tool result 10 min ago quotes its id
    killed: { entries: [user(), toolUse], idleMin: 40 }, // stopped with TaskStop mid tool call: its killed notice ends it
  }, [['continued', 50], ['killed', 40, 'killed']], [
    [20, (ts) => ({ type: 'queue-operation', operation: 'remove', timestamp: ts, content: notice('continued') })],
    [15, (ts) => ({ type: 'attachment', timestamp: ts, attachment: { type: 'queued_command', prompt: notice('continued') } })],
    [15, (ts) => ({ type: 'user', timestamp: ts, message: { role: 'user', content: notice('continued') } })],
    [10, (ts) => ({ type: 'attachment', timestamp: ts, attachment: { type: 'hook_success', stdout: notice('continued') } })],
    [10, quote('quoted')],
  ]);
  assert.deepEqual(ids(m), ['continued', 'quoted']);
  assert.equal(lib.endedAt(readFileSync(join(m.paths.transcript), 'utf8'), 'continued'), m.now - 50 * MIN, 'its own notice, not the later entries');
});

test('#844 item 10: the notice slack, the tail and the reviewer type', () => {
  const big = { type: 'assistant', message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Finding: '.repeat(600) }] } };
  const m = master({
    slow: { entries: [user(), toolUse], idleMin: 30 }, // its notice 1 s before its last change: a slow write, ended
    moved: { entries: [user(), toolUse], idleMin: 30 }, // its notice 5 s before: it moved after the end, so it runs
    report: { entries: [user(), toolUse, toolResult, big], idleMin: 300 }, // a final report of about 5 KB
    locked: { entries: [user(), toolUse], idleMin: 40 }, // a transcript that cannot be read
    bare: { entries: [user(), toolUse], idleMin: 25, type: 'review-lens' },
    other: { entries: [user(), toolUse], idleMin: 300, type: 'other:review-lens' },
    longer: { entries: [user(), toolUse], idleMin: 300, type: 'review-lens-x' },
    prefix: { entries: [user(), toolUse], idleMin: 300, type: 'xreview-lens' },
  }, [['slow', 30 + 1 / 60], ['moved', 30 + 5 / 60]]);
  const locked = join(m.paths.subagents, 'agent-locked.jsonl');
  chmodSync(locked, 0);
  try {
    const skipLocked = process.getuid?.() === 0; // root reads a file with no permissions
    assert.deepEqual(ids(m).filter((id) => !skipLocked || id !== 'locked'), ['moved', 'bare']);
  } finally {
    chmodSync(locked, 0o644);
  }
});

test('#844 item 10: a tail\'s first, cut line is never read as an entry', () => {
  // A hung agent's transcript whose last line, junk and then an end entry, is cut just where that entry starts: the
  // last TAIL_BYTES bytes are the entry and its newline.
  const entry = (n) => JSON.stringify({ type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'x'.repeat(n) }] } });
  const m = master({ cut: { entries: [user(), toolUse], idleMin: 40 } });
  const file = join(m.paths.subagents, 'agent-cut.jsonl');
  writeFileSync(file, `${jsonl([user(), toolUse])}junk ${entry(lib.TAIL_BYTES - entry(0).length - 1)}\n`);
  const moved = (m.now - 40 * MIN) / 1000;
  utimesSync(file, moved, moved);
  assert.deepEqual(ids(m), ['cut']);
});

test('#844 item 10: stallMinutes is a number from 1 to 1440, else 15', () => {
  for (const [sm, want] of [[undefined, 15], [0, 15], [0.5, 15], [1, 1], [30, 30], [1440, 1440], [1441, 15], ['20', 15], [Number.NaN, 15], [null, 15]]) {
    assert.equal(lib.stallLimitMs(sm), want * MIN, String(sm));
  }
});

test('#844 item 2: with no CLAUDE_CODE_SESSION_ID the watch says once that it is off, and why', () => {
  const read = lib.stallWatch({ configDir: join(tempDir(), 'cfg'), session: undefined, pid: '4242' });
  const first = read();
  assert.equal(first.length, 1);
  assert.equal(first[0][0], 'agent-stall-off');
  assert.match(first[0][1], /reviewer stall watch is off: CLAUDE_CODE_SESSION_ID is not set/);
  assert.deepEqual(read(), first, 'the same key on every read: the watch prints it once');
});

test('#844 items 4 and 9: with no known start the watch\'s own start is the age limit; a readable sessions file gives startedAt', () => {
  const m = master({ hung: { entries: [user(), toolUse], idleMin: 20 } }); // its meta written 60 min ago
  const clock = { t: m.now };
  const now = () => clock.t;
  for (const pid of [undefined, '', 'not-a-pid', '9']) {
    assert.deepEqual(lib.stallWatch({ configDir: m.cfg, session: MASTER, pid, now })(), [], `pid ${pid}: no start known`);
  }
  started(m.cfg, 9, 'another-session', m.now - 120 * MIN);
  assert.deepEqual(lib.stallWatch({ configDir: m.cfg, session: MASTER, pid: 9, now })(), [], 'a sessions file of another session');
  started(m.cfg, 4242, MASTER, m.now - 120 * MIN);
  const got = lib.stallWatch({ configDir: m.cfg, session: MASTER, pid: '4242', now })();
  assert.equal(got.length, 1);
  assert.match(got[0][1], /^reviewer agent hung .* has not moved for 20 min/);
  started(m.cfg, 4243, MASTER, m.now - 30 * MIN);
  assert.deepEqual(lib.stallWatch({ configDir: m.cfg, session: MASTER, pid: 4243, now })(), [], 'started 30 min ago: the 60-min-old agent ended with the last process');
});

test('#844 item 3: the key carries the stall\'s start, so a re-stall of the same agent prints again', () => {
  const m = master({ hung: { entries: [user(), toolUse], idleMin: 20 } });
  started(m.cfg, 4242, MASTER, m.now - 120 * MIN);
  const clock = { t: m.now };
  const read = lib.stallWatch({ configDir: m.cfg, session: MASTER, pid: 4242, stallMinutes: 15, now: () => clock.t });
  const [[key]] = read();
  assert.match(key, /^agent-stall:hung:\d+$/);
  // continued by SendMessage 5 min later, hung again: 20 min after that it is a new stall
  const file = join(m.paths.subagents, 'agent-hung.jsonl');
  const moved = (m.now - 15 * MIN) / 1000;
  utimesSync(file, moved, moved);
  clock.t = m.now + 5 * MIN;
  const [[again]] = read();
  assert.notEqual(again, key);
  assert.match(again, /^agent-stall:hung:\d+$/);
});

// #844: broker.mjs reads its stalls through the lib's stallWatch, so the watch itself keeps items 2, 3 and 4.
test('#844: broker --watch uses stallWatch: the off line once, the stall key with its mtime, the watch start without a pid', async () => {
  const m = master({ hung: { entries: [user(), toolUse], idleMin: 20 } }); // its meta written 60 min ago
  const data = brokerData(m.cfg);
  const base = { PATH: process.env.PATH, HOME: join(m.cfg, '..'), CLAUDE_CONFIG_DIR: m.cfg };
  // item 2: no session id prints the off line on the first --once, never again
  const off = await watch(base, ['--once', '--fresh', '--for', '5']);
  assert.match(off.stdout, /^onscope broker: the reviewer stall watch is off: CLAUDE_CODE_SESSION_ID is not set/, off.stdout + off.stderr);
  const offAgain = await watch(base, ['--once', '--for', '1']);
  assert.match(offAgain.stdout, /^onscope broker: watch stopped/, 'the off line prints once');
  // item 4: no CLAUDE_PID: the agent whose meta predates the watch is not named
  const env = { ...base, CLAUDE_CODE_SESSION_ID: MASTER };
  const nopid = await watch(env, ['--once', '--fresh', '--for', '1']);
  assert.match(nopid.stdout, /^onscope broker: watch stopped/, nopid.stdout + nopid.stderr);
  // item 3: with a known start the stall prints, keyed by its transcript mtime
  started(m.cfg, 4242, MASTER, m.now - 120 * MIN);
  const o = await watch({ ...env, CLAUDE_PID: '4242' }, ['--once', '--fresh', '--for', '10']);
  assert.match(o.stdout, /^reviewer agent hung /, o.stdout + o.stderr);
  const seen = JSON.parse(readFileSync(join(data, 'watch-seen.json'), 'utf8'));
  assert.ok(seen.some((k) => /^agent-stall:hung:\d+$/.test(k)), JSON.stringify(seen));
});

test('#844: without a pid an agent started after the watch is still named; a sessions file written later is read then', () => {
  const m = master({ hung: { entries: [user(), toolUse], idleMin: 20 } }); // its meta written 60 min ago
  const clock = { t: m.now - 90 * MIN };
  const read = lib.stallWatch({ configDir: m.cfg, session: MASTER, pid: undefined, now: () => clock.t });
  clock.t = m.now;
  assert.match(read()[0]?.[1] ?? '', /^reviewer agent hung /, 'the watch started before the agent, no pid');
  // a pid whose sessions file is not there at the first read: the watch's start stands in until it can be read
  clock.t = m.now - 30 * MIN;
  const later = lib.stallWatch({ configDir: m.cfg, session: MASTER, pid: 4242, now: () => clock.t });
  clock.t = m.now;
  assert.deepEqual(later(), [], 'no start known yet: the 60-min-old agent predates the watch');
  started(m.cfg, 4242, MASTER, m.now - 120 * MIN);
  clock.t = m.now + 61_000;
  assert.match(later()[0]?.[1] ?? '', /^reviewer agent hung /, 'the start read on a later pass');
});

test('#844: the off line alone does not end a --once (no wake loop when the seen file cannot be saved)', async () => {
  const m = master({});
  brokerData(m.cfg);
  const base = { PATH: process.env.PATH, HOME: join(m.cfg, '..'), CLAUDE_CONFIG_DIR: m.cfg };
  const t0 = Date.now();
  const o = await watch(base, ['--once', '--fresh', '--for', '3']);
  assert.ok(Date.now() - t0 >= 2500, 'it kept watching until --for ran out');
  assert.match(o.stdout, /^onscope broker: the reviewer stall watch is off: .*\nonscope broker: watch stopped after 3 s/, o.stdout + o.stderr);
});
