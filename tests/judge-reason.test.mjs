import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { requestLine } from '../skills/master/scripts/lib/approve.mjs';
import { judge } from '../scripts/judge.mjs';
import { JUDGE_NEAR_MS, judgeDenials, judgeReason, MAX_REASON, requestWhat, SWITCH_CHANGED } from '../mods/lib/judge-reason.mjs';

const T0 = Date.parse('2026-12-21T09:00:00.000Z');
const at = (ms) => new Date(T0 + ms).toISOString();
// The broker writes the judge line when the judge returns and the queue file right after: the line's id is
// `<its time>-<pid>`, the request's stem a later `<time>-<same pid>`.
const line = (o) => JSON.stringify({ at: at(-50), worker: 'refund', id: '5-77', kind: 'request', what: 'Bash: npm run deploy', decision: 'deny', via: 'broker', by: 'judge', ...o });
const req = { id: '9-77', worker: 'refund', createdMs: T0, tool: 'Bash', input: { command: 'npm  run\ndeploy' } };
const reason = (lines, r = req) => judgeReason(judgeDenials(lines.join('\n')), r);

test('a deny line of the same process, worker and command gives its reason', () => {
  assert.equal(reason([line({ reason: 'no backup is named in the evidence' })]), 'no backup is named in the evidence');
});

test('a failure reads as judge failed: <error>; the switch change does not, the judge did not fail', () => {
  assert.equal(reason([line({ error: 'timed out' })]), 'judge failed: timed out');
  assert.equal(reason([line({ error: SWITCH_CHANGED })]), SWITCH_CHANGED);
  assert.ok(readFileSync(new URL('../scripts/broker.mjs', import.meta.url), 'utf8').includes(`error: '${SWITCH_CHANGED}'`));
});

test("judge()'s own return shapes: the model that denied or failed speaks, never the first model's allow", () => {
  // The models answer in turn with these; a string is thrown as the call's failure.
  const shown = (...answers) => {
    const call = () => {
      const a = answers.shift();
      if (typeof a === 'string') throw new Error(a);
      return JSON.stringify(a);
    };
    const { decision, ...said } = judge({ ev: {}, rows: [], send: [], config: { model: 'a', second: 'b', timeoutSeconds: 60 }, deadline: Date.now() + 60_000, call });
    assert.equal(decision, 'deny');
    return reason([line(said)]);
  };
  assert.equal(shown({ decision: 'deny', row: 'routine', reason: 'first says no' }), 'first says no');
  assert.equal(shown('claude exited 1'), 'judge failed: claude exited 1');
  const two = (second) => ({ row: 'production', model: 'a', reason: 'safe to deploy', second: { model: 'b', ...second } });
  assert.equal(reason([line(two({ reason: 'rollback is for another service' }))]), 'rollback is for another service');
  assert.equal(reason([line(two({ error: 'timed out' }))]), 'judge failed: timed out');
  assert.equal(reason([line(two({ reason: 'the first model did not check the delete row' }))]), 'the first model did not check the delete row');
});

test('no line, an allow, another writer, worker, command or process, or a line with no id shows nothing', () => {
  assert.equal(reason([]), undefined);
  assert.equal(reason([line({ decision: 'allow', reason: 'ok' })]), undefined);
  assert.equal(reason([line({ by: 'pane', reason: 'x' })]), undefined);
  assert.equal(reason([line({ worker: 'other', reason: 'x' })]), undefined);
  assert.equal(reason([line({ what: 'Bash: other', reason: 'x' })]), undefined);
  assert.equal(reason([line({ id: '5-78', reason: 'x' })]), undefined);
  assert.equal(reason([line({ id: undefined, reason: 'x' })]), undefined);
  assert.equal(reason([line({})]), undefined);
});

test('the line must be within a moment of the request, and the nearest one wins', () => {
  assert.equal(reason([line({ reason: 'edge', at: at(-JUDGE_NEAR_MS) })]), 'edge');
  assert.equal(reason([line({ reason: 'x', at: at(-JUDGE_NEAR_MS - 1) })]), undefined);
  assert.equal(reason([line({ reason: 'x', at: at(JUDGE_NEAR_MS + 1) })]), undefined);
  assert.equal(reason([line({ reason: 'old', at: at(-900) }), line({ reason: 'new', at: at(-10) }), line({ reason: 'older', at: at(-500) })]), 'new');
});

test("requestWhat is the broker's requestLine, a trailing space included", () => {
  const inputs = [['Bash', { command: 'a  b\nc' }], ['Write', { file_path: '/a' }], ['Task', { x: [1] }], ['Bash', { command: 'y'.repeat(400) }], ['Bash', { command: 'npm run deploy\n' }], ['Bash', { command: `${'y'.repeat(199)} z` }]];
  for (const [tool, input] of inputs) {
    assert.equal(requestWhat(tool, input), requestLine({ tool, input }));
    assert.equal(reason([line({ what: requestLine({ tool, input }), reason: 'r' })], { ...req, tool, input }), 'r');
  }
});

test('a torn or foreign line is skipped; the reason is one cut line with no control or bidi characters', () => {
  const long = `a\nb ${'x'.repeat(500)}`;
  const out = reason(['{"torn', 'null', '[]', line({ reason: long })]);
  assert.ok(out && !out.includes('\n') && out.length === MAX_REASON && out.endsWith('…'));
  assert.equal(reason([line({ reason: 'ok \u001b[2J \u009b2J \u202epress\u200b approve' })]), 'ok [2J 2J press approve');
});

test('#1245: the cut never splits a character, and counts characters', () => {
  const out = reason([line({ reason: `${'x'.repeat(MAX_REASON - 2)}😀 and the rest` })]);
  assert.ok(out.isWellFormed(), 'no half of a surrogate pair');
  assert.equal(out, `${'x'.repeat(MAX_REASON - 2)}😀…`);
  assert.equal(reason([line({ reason: '😀'.repeat(MAX_REASON) })]), '😀'.repeat(MAX_REASON), 'exactly at the limit: whole');
});

test('#1245: of several lines that fit, the nearest to the request is shown; its own id beats a nearer one', () => {
  assert.equal(reason([line({ reason: 'own', at: at(-50) }), line({ reason: 'the next ask', at: at(9000) })]), 'own');
  assert.equal(reason([line({ reason: 'the next ask', at: at(9000) }), line({ reason: 'own', at: at(-50) })]), 'own');
  assert.equal(reason([line({ reason: 'by id', id: req.id, at: at(-5000) }), line({ reason: 'near', at: at(-1) })]), 'by id');
});
