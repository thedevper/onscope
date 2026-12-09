// #1048, measure only: each worker report the master reads (--inbox master) and each --fresh restart appends one line to
// <data>/worker-numbers.jsonl: the worker's context then (cost.mjs contextOf) and its fresh restarts so far on its
// thread. A context that cannot be read is null with the reason, never 0. The fakes are tests/lib/worker-fixture.mjs's.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { transcriptFile } from '../scripts/lib/wake.mjs';
import { AS_WORKER, NO_THREAD, run, setup, threadFile, workers } from './lib/worker-fixture.mjs';

// A started worker on thread:refund, its handoff note written (so --fresh may restart it).
function started() {
  const s = setup();
  const res = run(s, ['--repo', s.repo, '--name', 'refund', ...NO_THREAD]);
  assert.equal(res.code, 0, res.stderr);
  const [w] = workers(s);
  mkdirSync(dirname(threadFile(s, 'refund')), { recursive: true });
  writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: in-progress\nowner: ${w.session}\nwaiting_on_owner: null\n---\n# refund\n**Destination:** refunds reach the ledger\n**Check:** ⏳\n\n## Notes\n- 2026-12-09 10:00 ${w.session}: handoff: the endpoint is done\n`);
  return { s, w };
}
// The worker's transcript, its last real call's prompt `tokens` (input + cache write + cache read).
function transcript(s, w, tokens) {
  const file = transcriptFile(s.cfg, w.session, w.worktree);
  mkdirSync(dirname(file), { recursive: true });
  const usage = { input_tokens: 3, cache_creation_input_tokens: 1000, cache_read_input_tokens: tokens - 1003, output_tokens: 9 };
  writeFileSync(file, `${JSON.stringify({ type: 'assistant', timestamp: '2026-12-09T10:00:00Z', message: { id: 'm1', model: 'claude-opus-5-5', usage } })}\n`);
}
const report = (s, session, text = 'PR #1 open') => assert.equal(run(s, ['--report', 'refund', text], { ...AS_WORKER, CLAUDE_CODE_SESSION_ID: session }).code, 0);
const readMaster = (s) => {
  const res = run(s, ['--inbox', 'master']);
  assert.equal(res.code, 0, res.stderr);
  return res;
};
const numbers = (s) => {
  const file = join(s.data, 'worker-numbers.jsonl');
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
};

test('a report the master reads logs one line: time, worker, thread, event, session, context tokens and fresh count', () => {
  const { s, w } = started();
  transcript(s, w, 121003);
  report(s, w.session);
  readMaster(s);
  const [line, ...rest] = numbers(s);
  assert.deepEqual(rest, []);
  assert.match(line.at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  assert.deepEqual({ ...line, at: 'T' }, { at: 'T', worker: 'refund', thread: 'thread:refund', event: 'report', session: w.session, context: 121003, fresh: 0 });
  // Read once: a second read of an empty inbox logs nothing.
  readMaster(s);
  assert.equal(numbers(s).length, 1);
});

test('a context that cannot be read is null with the reason, never 0', () => {
  const { s, w } = started();
  // No transcript of the worker's session.
  report(s, w.session);
  // A transcript with no usage line.
  report(s, w.session, 'second');
  readMaster(s);
  // An unverified report: the session that wrote it is not the worker's.
  report(s, 'not-a-known-sid');
  readMaster(s);
  const file = transcriptFile(s.cfg, w.session, w.worktree);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ type: 'user', message: { content: 'hello' } })}\n`);
  report(s, w.session);
  readMaster(s);
  const lines = numbers(s);
  assert.equal(lines.length, 4);
  for (const l of lines) {
    assert.equal(l.context, null, JSON.stringify(l));
    assert.equal(typeof l.reason, 'string');
  }
  assert.match(lines[0].reason, /no transcript of session/);
  assert.match(lines[2].reason, /^unverified: written by session not-a-known-sid/);
  assert.equal(lines[2].session, null);
  assert.equal(lines[3].reason, 'no usage line read');
});

test('--fresh logs a fresh line with the context it left and its count; later reports carry that count', () => {
  const { s, w } = started();
  transcript(s, w, 152000);
  // A report before the restart: only fresh lines count toward `fresh`.
  report(s, w.session, 'restart me fresh');
  readMaster(s);
  const res = run(s, ['--fresh', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  const [n] = workers(s);
  transcript(s, n, 30000);
  report(s, n.session);
  readMaster(s);
  const [before, fresh, rep] = numbers(s);
  assert.deepEqual([before.event, before.context, before.fresh], ['report', 152000, 0]);
  assert.deepEqual({ ...fresh, at: 'T' }, { at: 'T', worker: 'refund', thread: 'thread:refund', event: 'fresh', session: w.session, context: 152000, fresh: 1 });
  assert.deepEqual([rep.event, rep.session, rep.context, rep.fresh], ['report', n.session, 30000, 1]);
});

test('fresh counts per worker and thread: the same name on another thread starts at 1', () => {
  const { s, w } = started();
  writeFileSync(join(s.data, 'worker-numbers.jsonl'), `${JSON.stringify({ at: '2026-12-01T00:00:00.000Z', worker: 'refund', thread: 'thread:old-task', event: 'fresh', session: null, context: null, reason: 'x', fresh: 1 })}\n`);
  transcript(s, w, 152000);
  assert.equal(run(s, ['--fresh', 'refund']).code, 0);
  assert.deepEqual(numbers(s).map((l) => [l.thread, l.fresh]), [['thread:old-task', 1], ['thread:refund', 1]]);
});

test('--fresh refused logs nothing', () => {
  const { s, w } = started();
  writeFileSync(threadFile(s, 'refund'), readFileSync(threadFile(s, 'refund'), 'utf8').replace(/- .*handoff.*\n/, ''));
  transcript(s, w, 152000);
  assert.equal(run(s, ['--fresh', 'refund']).code, 1);
  assert.deepEqual(numbers(s), []);
});
