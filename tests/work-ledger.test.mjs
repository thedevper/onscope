// The work ledger (owner 2026-12-11): worker.mjs --end appends one line per ended worker to <data>/work-ledger.jsonl,
// each field read from a log onscope already keeps and left out when its source cannot be read. Made-up data only;
// the fakes are tests/lib/worker-fixture.mjs's.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { usdOf } from '../skills/master/scripts/cost.mjs';
import { transcriptFile } from '../scripts/lib/wake.mjs';
import { decidedSelf, ledgerLine, repoOf, sentBack, tokensByModel } from '../skills/master/scripts/lib/work-ledger.mjs';
import { NO_THREAD, run, setup, threadFile, workers } from './lib/worker-fixture.mjs';

const COST = fileURLToPath(new URL('../skills/master/scripts/cost.mjs', import.meta.url));
const call = (id, model, input, cacheRead, output, at = '2026-12-09T10:00:00Z') => JSON.stringify({ type: 'assistant', timestamp: at, message: { id, model, usage: { input_tokens: input, cache_creation_input_tokens: 0, cache_read_input_tokens: cacheRead, output_tokens: output } } });
const jsonl = (file, rows) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, rows.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n');
};
const THREAD = '---\nid: thread:refund\ndomain: shop-demo\nstatus: in-progress\n---\n# refund\n\n## Decisions\n- 2026-12-09: ตัดสินเอง: keep the old field เพราะ fewer changes; ย้อนได้โดย revert\n- 2026-12-09: อนุมัติ: push\n- 2026-12-09: ตัดสินเอง: one file\n\n## Notes\n- ตัดสินเอง is not counted here\n';

test('tokens are summed per model, each call once, from the cost reader', () => {
  const text = [call('a', 'claude-opus-5-5', 10, 100, 5), call('a', 'claude-opus-5-5', 10, 100, 7), call('b', 'claude-haiku-5-5', 1, 2, 3), JSON.stringify({ type: 'user', message: { content: 'says "model":"claude-haiku-5-5" in text' } })].join('\n');
  assert.deepEqual(tokensByModel([text, call('c', 'claude-opus-5-5', 1, 0, 1)]), {
    'claude-opus-5-5': { calls: 2, input: 11, cacheWrite: 0, cacheRead: 100, output: 8 },
    'claude-haiku-5-5': { calls: 1, input: 1, cacheWrite: 0, cacheRead: 2, output: 3 },
  });
});

test('ตัดสินเอง is counted in Decisions only; the repo is owner/name from a GitHub remote', () => {
  assert.equal(decidedSelf(THREAD), 2);
  assert.equal(decidedSelf('# t\n'), 0);
  assert.equal(decidedSelf(''), undefined);
  assert.equal(repoOf('git@github.com:example-org/example-app.git'), 'example-org/example-app');
  assert.equal(repoOf('https://github.com/example-org/example-app'), 'example-org/example-app');
  assert.equal(repoOf('/Users/someone/work/example-app'), null);
});

test('a line reads each log for this worker since its start, and leaves out what it cannot read', () => {
  const D = mkdtempSync(join(tmpdir(), 'ledger-'));
  const config = mkdtempSync(join(tmpdir(), 'ledger-cfg-'));
  const w = { name: 'refund', repo: 'example-app', repoPath: '/x/example-app', branch: 'feat/refund', thread: 'thread:refund', role: 'dev', started: '2026-12-09T17:00:00+07:00', session: 'sess-1' };
  const old = '2026-12-01T00:00:00Z'; // an earlier worker of the same name: never counted
  const at = '2026-12-09T11:00:00.000Z';
  jsonl(join(D, 'pr-care.jsonl'), [{ worker: 'refund', at: old, repo: 'example-org/old', outcome: 'merged' }, { worker: 'refund', at: '2026-12-09T10:50:00Z', repo: 'example-org/example-app', pr: 7, url: 'https://github.com/example-org/example-app/pull/7', outcome: 'merged', pushes: 3, reruns: 1, redToGreenMs: [60000] }]);
  jsonl(join(D, 'approvals.jsonl'), [
    { at: '2026-12-09T10:10:00Z', worker: 'refund', kind: 'request', decision: 'allow', by: 'switch' },
    { at: '2026-12-09T10:11:00Z', worker: 'refund', kind: 'request', decision: 'allow', by: 'master', proof: 'go-merge' },
    { at: '2026-12-09T10:12:00Z', worker: 'refund', kind: 'go', by: 'master' },
    { at: '2026-12-09T10:13:00Z', worker: 'other', kind: 'request', decision: 'allow', by: 'switch' },
    { at: old, worker: 'refund', kind: 'request', decision: 'deny', by: 'owner' },
    'not json',
  ]);
  jsonl(join(D, 'pane-presses.jsonl'), [{ at: '2026-12-09T10:20:00Z', worker: 'refund', by: 'pane', choice: 'push' }, { at: '2026-12-09T10:21:00Z', worker: 'refund', by: 'pane', withdrawn: true }]);
  jsonl(join(D, 'pane-events.jsonl'), [{ at: '2026-12-09T10:22:00Z', kind: 'request.decided', worker: 'refund', by: 'owner', via: 'pane', decision: 'allow' }, { at: '2026-12-09T10:22:00Z', kind: 'press', stem: '1' }]);
  jsonl(join(D, 'missed.jsonl'), [{ at: '2026-12-09T10:30:00Z', worker: 'refund', why: 'no answer within 600 s' }]);
  jsonl(join(D, 'scope-events.jsonl'), [{ at: '2026-12-09T10:05:00Z', worker: 'refund', started: w.started }, { at: '2026-12-09T10:05:00Z', worker: 'refund', started: 'another start' }]);
  jsonl(join(D, 'worker-numbers.jsonl'), [{ worker: 'refund', thread: 'thread:refund', event: 'fresh' }, { worker: 'refund', thread: 'thread:refund', event: 'report' }, { worker: 'refund', thread: 'thread:other', event: 'fresh' }]);
  jsonl(join(D, 'inbox', 'refund.jsonl'), [{ id: 'm-1', at: '2026-12-09T10:40:00Z', from: 'onscope-master', text: 'secret words never copied' }, { id: 'm-2', at: '2026-12-09T10:41:00Z', from: 'master-pane', text: 'x' }, { read: 'm-1', at: '2026-12-09T10:42:00Z' }]);
  jsonl(join(config, 'projects', '-x-example-app', 'sess-1.jsonl'), [call('a', 'claude-opus-5-5', 10, 90, 5)]);
  jsonl(join(config, 'projects', '-x-example-app', 'sess-1', 'subagents', 'agent-1.jsonl'), [call('s', 'claude-haiku-5-5', 2, 0, 1)]);

  const line = ledgerLine({ w, D, config, at, sessions: ['sess-1', 'sess-1'], thread: THREAD, domain: 'shop-demo' });
  const { onscope, ...rest } = line;
  assert.match(onscope, /^\d+\.\d+\.\d+/);
  assert.deepEqual(rest, {
    at, end: 'end', worker: 'refund', repo: 'example-org/example-app', domain: 'shop-demo', type: 'feat', role: 'dev', model: 'claude-opus-5-5', tier_chosen: 'opus',
    started: w.started, ended: at, wall_hours: 1,
    pr: 'https://github.com/example-org/example-app/pull/7', merged: true, merged_at: '2026-12-09T10:50:00Z', ci: { pushes: 3, reruns: 1, redToGreenMs: [60000] },
    tokens: { 'claude-opus-5-5': { calls: 1, input: 10, cacheWrite: 0, cacheRead: 90, output: 5 }, 'claude-haiku-5-5': { calls: 1, input: 2, cacheWrite: 0, cacheRead: 0, output: 1 } },
    fresh: 1, scope_widenings: 1,
    approvals: { decision: { allow: 2 }, by: { switch: 1, master: 1 }, go: 1 },
    owner_presses: 2, timeouts: 1, messages: { 'onscope-master': 1, 'master-pane': 1 }, rounds: 0, decided_self: 2,
  });
  assert.doesNotMatch(JSON.stringify(line), /secret words|\/x\/example-app/);

  // An unreadable source leaves its own fields out: approvals.jsonl a folder, no transcripts folder, no start time.
  const D2 = mkdtempSync(join(tmpdir(), 'ledger-'));
  mkdirSync(join(D2, 'approvals.jsonl'));
  const bare = ledgerLine({ w: { ...w, model: 'sonnet' }, D: D2, config: join(D2, 'none'), at, sessions: ['sess-1'], remote: 'git@github.com:example-org/example-app.git' });
  assert.equal(bare.repo, 'example-org/example-app');
  assert.equal(bare.model, 'sonnet');
  for (const k of ['approvals', 'tokens', 'pr', 'ci', 'domain', 'decided_self']) assert.equal(k in bare, false, k);
  assert.equal(bare.timeouts, 0); // no missed.jsonl: none missed
  assert.equal(bare.merged, 'unknown'); // no pr-care line yet: the watch writes it within a poll of the merge
  const unstarted = ledgerLine({ w: { ...w, started: undefined }, D, config, at });
  for (const k of ['wall_hours', 'approvals', 'timeouts', 'pr', 'messages']) assert.equal(k in unstarted, false, k);
  assert.equal(unstarted.repo, 'example-app');
});

// A started worker on thread:refund, with a made-up transcript and one approval.
function started() {
  const s = setup();
  const res = run(s, ['--repo', s.repo, '--name', 'refund', ...NO_THREAD]);
  assert.equal(res.code, 0, res.stderr);
  const [w] = workers(s);
  jsonl(threadFile(s, 'refund'), [THREAD]);
  jsonl(transcriptFile(s.cfg, w.session, w.worktree), [call('a', 'claude-opus-5-5', 3, 50, 4, new Date().toISOString())]);
  jsonl(join(s.data, 'approvals.jsonl'), [{ at: new Date().toISOString(), worker: 'refund', kind: 'request', decision: 'allow', by: 'switch' }]);
  return { s, w };
}

test('--end appends one line, 0600, and an unwritable ledger is a stderr warning, never a failed end', () => {
  const { s, w } = started();
  const res = run(s, ['--end', 'refund', '--keep-worktree']);
  assert.equal(res.code, 0, res.stderr);
  const file = join(s.data, 'work-ledger.jsonl');
  const [line, ...more] = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(more.length, 0);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(line.worker, 'refund');
  assert.equal(line.end, 'end');
  assert.equal(line.started, w.started);
  assert.equal(line.domain, 'shop-demo');
  assert.equal(line.decided_self, 2);
  assert.deepEqual(line.tokens, { 'claude-opus-5-5': { calls: 1, input: 3, cacheWrite: 0, cacheRead: 50, output: 4 } });
  assert.deepEqual(line.approvals, { decision: { allow: 1 }, by: { switch: 1 }, go: 0 });
  assert.equal(JSON.stringify(line).includes(s.repo), false);

  const { s: s2 } = started();
  mkdirSync(join(s2.data, 'work-ledger.jsonl'));
  const res2 = run(s2, ['--end', 'refund', '--keep-worktree']);
  assert.equal(res2.code, 0, res2.stderr);
  assert.match(res2.stderr, /work-ledger\.jsonl not written: /);
  assert.match(res2.stdout, /removed refund from the worker registry/);
  assert.equal(workers(s2).length, 0);
});

// #1281: the tier, the reason, the rounds sent back and the findings logged under the worker's name.
test('a line holds the tier proposed and chosen, the review rounds and the findings of its worker', () => {
  const D = mkdtempSync(join(tmpdir(), 'ledger-'));
  const w = { name: 'refund', model: 'claude-fable-5-2', proposed: 'opus', why: 'two rounds failed', role: 'qa', started: '2026-12-09T17:00:00+07:00' };
  const format = readFileSync(new URL('../skills/master/references/review.md', import.meta.url), 'utf8').split('**A finding sent back**')[1].split('```')[1];
  assert.ok(sentBack(format), 'the send-back format of references/review.md is counted');
  assert.ok(!sentBack('This is your go line: review clean, no fix needed. Cause of the delay: CI.'));
  const inbox = (id, at, from, text) => ({ id, at, from, text });
  jsonl(join(D, 'inbox', 'refund.jsonl'), [
    inbox('m-1', '2026-12-09T10:40:00Z', 'onscope-master', format),
    inbox('m-2', '2026-12-09T10:50:00Z', 'onscope-master', 'Round 2. Fix guide: add the test'),
    inbox('m-3', '2026-12-09T10:55:00Z', 'master-pane', format),
  ]);
  const row = (outcome, more = {}) => ({ date: '2026-12-09T17:30:00.000+07:00', outcome, worker: 'refund', ...more });
  const bug = (outcome) => row(outcome, { product_bug: true });
  jsonl(join(D, 'review-log.jsonl'), [bug('fixed'), row('reported'), row('missed'), row('missed'), bug('dismissed'), row('fixed', { worker: 'other' }), row('fixed', { date: '2026-12-01T00:00:00Z' })]);
  const line = ledgerLine({ w, D, config: join(D, 'none') });
  const picked = (l) => Object.fromEntries(['tier_proposed', 'tier_chosen', 'why', 'rounds', 'findings', 'missed', 'qa_bugs'].map((k) => [k, l[k]]));
  assert.deepEqual(picked(line), { tier_proposed: 'opus', tier_chosen: 'fable', why: 'two rounds failed', rounds: 2, findings: { fixed: 1, reported: 1, dismissed: 1 }, missed: 2, qa_bugs: 1 });
  // Another role's product bugs are no QA count, a worker with no row has no zeros, and a QA one with no marked row no count.
  assert.equal(ledgerLine({ w: { ...w, role: 'dev' }, D, config: join(D, 'none') }).qa_bugs, undefined);
  const none = ledgerLine({ w: { ...w, name: 'quiet' }, D, config: join(D, 'none') });
  for (const k of ['findings', 'missed', 'qa_bugs']) assert.equal(none[k], undefined, k);
  // No review log and an inbox that cannot be read: left out, never 0.
  const D2 = mkdtempSync(join(tmpdir(), 'ledger-'));
  mkdirSync(join(D2, 'inbox', 'refund.jsonl'), { recursive: true });
  const bare = ledgerLine({ w: { ...w, model: 'default' }, D: D2, config: join(D2, 'none') });
  for (const k of ['tier_chosen', 'rounds', 'findings', 'missed', 'qa_bugs']) assert.equal(bare[k], undefined, k);
});

// #1281: the summary by tier and role (cost.mjs --tiers): a fresh restart's segments are one task, medians and means
// need five, a model with no price gives no cost.
test('cost.mjs --tiers reads ledger files and prints one row per tier and role', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tiers-'));
  const tokens = (model, input) => ({ [model]: { calls: 1, input, cacheWrite: 0, cacheRead: 0, output: 0 } });
  const line = (worker, more) => ({ worker, end: 'end', tier_chosen: 'sonnet', rounds: 1, missed: 0, tokens: tokens('claude-sonnet-5-6', 1_000_000), ...more });
  const one = join(dir, 'one.jsonl');
  const two = join(dir, 'two.jsonl');
  jsonl(one, [line('a', { end: 'fresh', rounds: 2 }), line('a', { tier_chosen: 'opus' }), line('b', {}), line('c', {}), 'torn {']);
  jsonl(two, [line('d', {}), line('e', {}), line('x', { tier_chosen: undefined, model: 'claude-opus-5-5', role: 'dev', tokens: tokens('claude-opus-5-5', 10) })]);
  const cost = (args) => spawnSync(process.execPath, [COST, '--tiers', ...args], { env: { PATH: process.env.PATH, HOME: dir }, encoding: 'utf8' });
  const res = cost(['--ledger', one, '--ledger', two, '--ledger', two, '--json']);
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout).tiers, [
    { tier: 'sonnet', role: '-', workers: 5, tokens: 1_000_000, usd: 2, rounds: 1.4, missed: 0, qaBugs: null },
    { tier: 'opus', role: 'dev', workers: 1, tokens: null, usd: null, rounds: null, missed: null, qaBugs: null },
  ]);
  assert.match(cost(['--ledger', one, '--ledger', two]).stdout, /opus +dev +1 +too few +too few/);
  assert.equal(usdOf(tokens('claude-unknown-9', 1)), null);
  const mixed = [1, 2, 3, 4, 5].flatMap((i) => [line(`m${i}`, { end: 'fresh', tokens: tokens('claude-unknown-9', 1) }), line(`m${i}`, {})]);
  const three = join(dir, 'three.jsonl');
  jsonl(three, mixed);
  assert.equal(JSON.parse(cost(['--ledger', three, '--json']).stdout).tiers[0].usd, null, 'a part with no price is never a cheaper task');
  const gone = cost(['--ledger', join(dir, 'none.jsonl')]);
  assert.equal(gone.status, 1, 'a file that cannot be read is a failure, never no tasks');
});
