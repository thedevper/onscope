// #1098: the owner pressed a worker's [อนุมัติ] question in the master pane, the pane kept or woke the answer, and the
// worker's session ended before it ran --approved. The pane then draws that question with no choices (a kept answer)
// or not at all (an answer seen in the worker's transcript), while --pending read only approvals.jsonl and listed it as
// an open question, so the master sent the owner to the pane for hours with nothing to press. --pending reads the press
// (read-only) and says what to do instead: record it and wake the worker within the hour, else ask in chat.
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { PANE_DELIVERIES, PANE_PRESSES, deliveryLine, pressLine } from '../mods/lib/pane-delivery.mjs';
import { PUSH_Q, pressed, run, setup } from './lib/worker-fixture.mjs';

const press = (s, at, row = { choice: 'push', text: 'push' }) => appendFileSync(join(s.data, PANE_PRESSES), pressLine({ at, worker: 'refund', what: PUSH_Q, ...row }));
const OPEN = (id) => new RegExp(`^refund ${id} question `, 'm');
const FRESH = (id) => new RegExp(`^refund ${id} pressed push in the pane at \\d\\d:\\d\\d, not read by the worker yet; nothing to press in the pane: .*run --approved refund ${id} to record it, then --wake refund: \\[อนุมัติ\\] push`, 'm');
const OLD = (id) => new RegExp(`^refund ${id} pressed push in the pane at \\d\\d:\\d\\d, over an hour ago and never read by the worker; the press no longer approves and the pane has nothing to press: ask it in chat \\(AskUserQuestion\\), then --approve and --wake: \\[อนุมัติ\\] push`, 'm');

test('AC7.15 #1098 a pane press the worker never read is listed as pressed, not as a question waiting in the pane; recorded, it leaves the list', () => {
  const s = setup();
  const a = pressed(s);
  a.own([]);
  press(s, Date.now() - 30_000);
  const out = run(s, ['--pending']).stdout;
  assert.doesNotMatch(out, OPEN(a.id), out);
  assert.match(out, FRESH(a.id), out);
  // The master records it as the line says (--approved is unchanged): then it is answered, not listed again.
  assert.match(run(s, ['--approved', 'refund', a.id]).stdout, /^APPROVED /);
  assert.doesNotMatch(run(s, ['--pending']).stdout, new RegExp(`refund ${a.id} `));
});

test('AC7.15 #1098 a press over an hour old, never read, is "ask it in chat"; --approved still refuses it (no approval check widened)', () => {
  const s = setup();
  const a = pressed(s, { askedAgo: 3 * 3600e3 });
  a.own([]);
  press(s, Date.now() - 2 * 3600e3);
  const out = run(s, ['--pending']).stdout;
  assert.doesNotMatch(out, OPEN(a.id), out);
  assert.match(out, OLD(a.id), out);
  const r = run(s, ['--approved', 'refund', a.id]);
  assert.equal(r.code, 1, r.stdout);
  assert.deepEqual(a.records(), []);
});

test('AC7.15 #1098 a woken answer in the worker\'s transcript (pane delivery) over an hour old is "ask it in chat" too', () => {
  const s = setup();
  const a = pressed(s, { askedAgo: 3 * 3600e3, other: null });
  const at = Date.now() - 2 * 3600e3;
  const text = 'push';
  appendFileSync(join(s.data, PANE_DELIVERIES), deliveryLine({ at, session: a.w.session, text, worker: 'refund' }));
  a.own([{ type: 'user', timestamp: new Date(at).toISOString(), origin: { kind: 'plugin', name: 'onscope', asUser: true }, message: { role: 'user', content: text } }]);
  const out = run(s, ['--pending']).stdout;
  assert.match(out, OLD(a.id), out);
});

// The pane wakes an ended background worker with `claude --resume <id> --bg "<answer>"`, and Claude Code writes that
// prompt as origin human, promptSource typed (measured on a real worker transcript of a --wake, 2026-12-16).
test('AC7.15 #1098 an answer the pane woke the ended worker with, in its transcript, is listed as pressed (within and past the hour)', () => {
  for (const [ago, line] of [[10 * 60e3, FRESH], [2 * 3600e3, OLD]]) {
    const s = setup();
    const a = pressed(s, { askedAgo: 3 * 3600e3, other: null });
    a.own([{ type: 'user', timestamp: new Date(Date.now() - ago).toISOString(), origin: { kind: 'human' }, promptSource: 'typed', message: { role: 'user', content: 'push' } }]);
    const out = run(s, ['--pending']).stdout;
    assert.match(out, line(a.id), out);
  }
});

test('AC7.14 #1098 no press, a withdrawn press, a press before the ask or another worker\'s press: still an open question', () => {
  for (const [why, rows] of [
    ['no press', []],
    ['withdrawn after it', [[Date.now() - 30_000], [Date.now() - 20_000, {}]]],
    ['before the ask', [[Date.now() - 5 * 60e3]]],
    ['another worker', [[Date.now() - 30_000, { choice: 'push', text: 'push', worker: 'other' }]]],
  ]) {
    const s = setup();
    const a = pressed(s);
    a.own([]);
    for (const [at, row] of rows) {
      if (row?.worker) appendFileSync(join(s.data, PANE_PRESSES), pressLine({ at, what: PUSH_Q, ...row }));
      else press(s, at, row);
    }
    const out = run(s, ['--pending']).stdout;
    assert.match(out, OPEN(a.id), `${why}: ${out}`);
    assert.doesNotMatch(out, /pressed push in the pane/, why);
  }
});

test('AC7.15 #1098 --pending only reads: it records nothing for a press it lists', () => {
  const s = setup();
  const a = pressed(s);
  a.own([]);
  press(s, Date.now() - 30_000);
  run(s, ['--pending']);
  assert.deepEqual(a.records(), []);
});
