// #822: the broker watch names a reviewer agent of the master whose transcript stopped moving.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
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

// A config dir holding the master session's transcript and its subagents. agents: { id: { entries, idleMin, type, startedMin } }.
function master(agents, notified = []) {
  const cfg = join(tempDir(), 'cfg');
  const proj = join(cfg, 'projects', '-work-master-session');
  const subagents = join(proj, MASTER, 'subagents');
  mkdirSync(subagents, { recursive: true });
  mkdirSync(join(cfg, 'projects', '-work-other'), { recursive: true });
  const now = Date.now();
  // Each notification as 2.1.333 writes it: a timestamped queue-operation at the agent's end (notified: [id, minutes
  // ago], or an id alone for its last change), and an untimed echo of it in an api-request-blob.
  const note = ([id, ago]) => {
    const content = `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>`;
    const at = new Date(now - (ago ?? agents[id].idleMin) * MIN).toISOString();
    return [JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: at, content }), JSON.stringify({ type: 'api-request-blob', message: { content } })].join('\n');
  };
  writeFileSync(join(proj, `${MASTER}.jsonl`), notified.map((n) => note(Array.isArray(n) ? n : [n])).join('\n'));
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

function watch(env, args) {
  const child = spawn(process.execPath, [BROKER, '--watch', ...args], { env });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => (stdout += d));
  child.stderr.on('data', (d) => (stderr += d));
  return new Promise((res) => child.on('close', (code) => res({ code, stdout, stderr })));
}

test('broker --watch --once wakes the master on its stalled reviewer agent, once; stallMinutes comes from broker.json', async () => {
  const m = master({ hung: { entries: [user(), toolUse], idleMin: 20 } });
  const data = join(m.cfg, 'onscope');
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, 'workers.json'), JSON.stringify({ version: 1, workers: [] }));
  writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, prWatch: false, stallMinutes: 30 }));
  const env = { PATH: process.env.PATH, HOME: join(m.cfg, '..'), CLAUDE_CONFIG_DIR: m.cfg, CLAUDE_CODE_SESSION_ID: MASTER };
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
  const lateData = join(late.cfg, 'onscope');
  mkdirSync(lateData, { recursive: true });
  writeFileSync(join(lateData, 'workers.json'), JSON.stringify({ version: 1, workers: [] }));
  writeFileSync(join(lateData, 'broker.json'), JSON.stringify({ version: 1, prWatch: false }));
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
