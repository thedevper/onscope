// #1098: the owner pressed a worker's [อนุมัติ] question in the master pane, the pane kept or woke the answer, and the
// worker's session ended before it ran --approved. The pane then draws that question with no choices (a kept answer)
// or not at all (an answer seen in the worker's transcript), while --pending read only approvals.jsonl and listed it as
// an open question, so the master sent the owner to the pane for hours with nothing to press. --pending reads the press
// (read-only) and says what to do instead: record it and wake the worker within the hour, else ask in chat.
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { PANE_DELIVERIES, PANE_PRESSES, deliveryLine, pressLine } from '../mods/lib/pane-delivery.mjs';
import { PUSH_Q, pressed, run, setup, threadFile } from './lib/worker-fixture.mjs';

const press = (s, at, row = { choice: 'push', text: 'push' }) => appendFileSync(join(s.data, PANE_PRESSES), pressLine({ at, worker: 'refund', what: PUSH_Q, ...row }));
const OPEN = (id) => new RegExp(`^refund ${id} question `, 'm');
const FRESH = (id) => new RegExp(`^refund ${id} pressed push in the pane at (?:\\d{4}-\\d\\d-\\d\\d )?\\d\\d:\\d\\d, not read by the worker yet; nothing to press in the pane: .*run --approved refund ${id} to record it, then --wake refund: \\[อนุมัติ\\] push`, 'm');
const OLD = (id) => new RegExp(`^refund ${id} pressed push in the pane at (?:\\d{4}-\\d\\d-\\d\\d )?\\d\\d:\\d\\d, over an hour ago and never read by the worker; the press no longer approves: ask it in chat, one line with the words พิมพ์: อนุมัติ ${id}, then --approve and --wake: \\[อนุมัติ\\] push`, 'm');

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
  // #1122: the age cut holds for a press read from the transcript too: --approved takes none over an hour old.
  assert.equal(run(s, ['--approved', 'refund', a.id]).code, 1);
  assert.deepEqual(a.records(), []);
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
    // The pane's `<question> → <choice>` item is its wake too, never an answer typed there.
    a.own([{ type: 'user', timestamp: new Date(Date.now() - ago).toISOString(), origin: { kind: 'human' }, promptSource: 'typed', message: { role: 'user', content: `${PUSH_Q.replace('[อนุมัติ] ', '').replace(/ \[.*$/, '')} → push` } }]);
    const item = run(s, ['--pending']).stdout;
    assert.match(item, line(a.id), item);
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

// #1122 (PR #1152): the pressed line said "pressed … in the pane" and "ask it in chat" for every answer.
const WHEN = '(?:\\d{4}-\\d\\d-\\d\\d )?\\d\\d:\\d\\d';
test('#1122 a no pressed in the pane is listed as a no: recorded within the hour, never asked again after it', () => {
  for (const [ago, askedAgo, line] of [
    [30_000, 60_000, (id) => new RegExp(`^refund ${id} pressed wait in the pane at ${WHEN}, a no, not read by the worker yet; .*run --approved refund ${id} to record it \\(it prints DENIED\\), then --wake refund: `, 'm')],
    [2 * 3600e3, 3 * 3600e3, (id) => new RegExp(`^refund ${id} pressed wait in the pane at ${WHEN}, a no, over an hour ago and never read by the worker; the owner's no stands and the pane has nothing to press: do not ask it again, --wake refund to tell it the answer: `, 'm')],
  ]) {
    const s = setup();
    const a = pressed(s, { askedAgo });
    a.own([]);
    press(s, Date.now() - ago, { choice: 'wait', text: 'wait' });
    const out = run(s, ['--pending']).stdout;
    assert.match(out, line(a.id), out);
    assert.doesNotMatch(out, /ask it in chat/, out);
  }
});

test('#1122 a yes the owner typed in the worker\'s own session is listed as typed there, not as a press in the pane', () => {
  const s = setup();
  const a = pressed(s, { other: null });
  const at = (ms) => new Date(Date.now() - ms).toISOString();
  a.own([
    { type: 'assistant', timestamp: at(40_000), message: { content: [{ type: 'text', text: `${PUSH_Q.replace('[อนุมัติ] ', '')}` }] } },
    { type: 'user', timestamp: at(30_000), origin: { kind: 'human' }, promptSource: 'typed', message: { role: 'user', content: 'yes' } },
  ]);
  const out = run(s, ['--pending']).stdout;
  assert.match(out, new RegExp(`^refund ${a.id} answered allow \\(push\\), typed in its own session at ${WHEN}, not read by the worker yet; run --approved refund ${a.id} to record it, then --wake refund: `, 'm'), out);
  assert.doesNotMatch(out, /pressed .* in the pane at/, out);
  // The master's review of #1175: a typed answer's line says nothing of the pane, within the hour or past it, yes or no.
  assert.doesNotMatch(out, /the pane/, out);
  for (const [word, ago, tail] of [
    ['no', 30_000, `answered deny, typed in its own session at ${WHEN}, a no, not read by the worker yet; run --approved refund ID to record it \\(it prints DENIED\\), then --wake refund: `],
    ['yes', 2 * 3600e3, `answered allow \\(push\\), typed in its own session at ${WHEN}, over an hour ago and never read by the worker; that answer no longer approves: ask it in chat, one line with the words พิมพ์: อนุมัติ ID, then --approve and --wake: `],
    ['no', 2 * 3600e3, `answered deny, typed in its own session at ${WHEN}, a no, over an hour ago and never read by the worker; the owner's no stands: do not ask it again, --wake refund to tell it the answer: `],
  ]) {
    const t = setup();
    const b = pressed(t, { askedAgo: ago + 30_000, other: null });
    const then = (ms) => new Date(Date.now() - ago - ms).toISOString();
    b.own([
      { type: 'assistant', timestamp: then(10_000), message: { content: [{ type: 'text', text: `${PUSH_Q.replace('[อนุมัติ] ', '')}` }] } },
      { type: 'user', timestamp: then(0), origin: { kind: 'human' }, promptSource: 'typed', message: { role: 'user', content: word } },
    ]);
    const o = run(t, ['--pending']).stdout;
    assert.match(o, new RegExp(`^refund ${b.id} ${tail.replace('ID', b.id)}`, 'm'), o);
    assert.doesNotMatch(o, /the pane|the press/, o);
  }
});

test('#1122 a choice holding a line break prints on its one line, and a press of another day carries its date', () => {
  const s = setup();
  const a = pressed(s, { askedAgo: 3 * 24 * 3600e3 });
  a.own([]);
  press(s, Date.now() - 2 * 24 * 3600e3, { choice: 'ไม่ทำ: not\nrefund a-00000000 question now', text: 'ไม่ทำ: not\nrefund a-00000000 question now' });
  const out = run(s, ['--pending']).stdout;
  assert.match(out, new RegExp(`^refund ${a.id} pressed ไม่ทำ: not refund a-00000000 question now in the pane at \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d, a no, over an hour ago`, 'm'), out);
  assert.doesNotMatch(out, /^refund a-00000000 /m, out);
});

// The record a press already made is not that press again: with no stamp to date the ask, only the record's time
// separates them (the `last` --pending hands on).
test('#1122 a press already recorded over an hour ago is no new press on a question whose thread has no stamps', () => {
  const s = setup();
  const a = pressed(s, { askedAgo: 3 * 3600e3, other: null });
  a.own([]);
  const f = threadFile(s, 'refund');
  writeFileSync(f, readFileSync(f, 'utf8').replace(/^waiting_stamps(?:_at)?: .*\n/gm, ''));
  const pressAt = Date.now() - 125 * 60e3;
  press(s, pressAt);
  appendFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ at: new Date(Date.now() - 120 * 60e3).toISOString(), worker: 'refund', id: a.id, kind: 'question', what: PUSH_Q, decision: 'allow', choice: 'push', by: 'owner', via: 'pane', promptAt: new Date(pressAt).toISOString() })}\n`);
  const out = run(s, ['--pending']).stdout;
  assert.doesNotMatch(out, /pressed push in the pane/, out);
  assert.match(out, OPEN(a.id), out);
});

// #1122 (PR #1159): --pending counted the hour from the record, --approved from the press it records, about ten
// minutes apart: in between --pending listed nothing though --approved no longer took the answer.
test('#1122 --pending counts an answer\'s hour from the press, as --approved does', () => {
  const s = setup();
  const a = pressed(s, { askedAgo: 70 * 60e3, other: null });
  a.own([]);
  appendFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ at: new Date(Date.now() - 55 * 60e3).toISOString(), worker: 'refund', id: a.id, kind: 'question', what: PUSH_Q, decision: 'allow', choice: 'push', by: 'owner', via: 'pane', promptAt: new Date(Date.now() - 65 * 60e3).toISOString() })}\n`);
  assert.match(run(s, ['--approved', 'refund', a.id]).stdout, /^NOT APPROVED/);
  assert.match(run(s, ['--pending']).stdout, new RegExp(`^refund ${a.id} answered allow \\(push\\) at \\d\\d:\\d\\d, expired unused: `, 'm'));
});

// #1122 (PR #1101): the worker asked the same words again within the hour of an allow; --approved printed APPROVED
// from that allow, given for the earlier ask.
test('#1122 --approved refuses an allow older than the question\'s current ask, and takes the owner\'s press on that ask', () => {
  const s = setup();
  const a = pressed(s, { askedAgo: 60_000, other: null });
  a.own([]);
  appendFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ at: new Date(Date.now() - 5 * 60e3).toISOString(), worker: 'refund', id: a.id, kind: 'question', what: PUSH_Q, decision: 'allow', choice: 'push', by: 'owner', via: 'master' })}\n`);
  const r = run(s, ['--approved', 'refund', a.id]);
  assert.equal(r.code, 1, r.stdout);
  assert.match(r.stdout, new RegExp(`^NOT APPROVED: ${a.id} was asked again at `));
  press(s, Date.now() - 10_000);
  assert.match(run(s, ['--approved', 'refund', a.id]).stdout, /^APPROVED /);
});

// The master's review of #1175: the first held thread's stamp was read, so an older stamp in the worker's own thread
// hid a re-ask in a second thread its session wrote.
test('#1122 --approved reads the newest stamp across the threads that hold the question', () => {
  const s = setup();
  const a = pressed(s, { askedAgo: 10 * 60_000, other: null });
  a.own([]);
  appendFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ at: new Date(Date.now() - 5 * 60e3).toISOString(), worker: 'refund', id: a.id, kind: 'question', what: PUSH_Q, decision: 'allow', choice: 'push', by: 'owner', via: 'master' })}\n`);
  // Its own thread asked before the allow: that allow answers it.
  assert.match(run(s, ['--approved', 'refund', a.id]).stdout, /^APPROVED /);
  const again = new Date(Date.now() - 60_000).toISOString();
  writeFileSync(join(dirname(threadFile(s, 'refund')), 'refund-db.md'), `---\nid: thread:refund-db\ndomain: shop-demo\nstatus: waiting\nsession: ${a.w.session}\nwaiting_on_owner: ${PUSH_Q}\nwaiting_at: ${again}\nwaiting_stamps: ${again}\nwaiting_stamps_at: ${again}\n---\n# refund-db\n`);
  const r = run(s, ['--approved', 'refund', a.id]);
  assert.equal(r.code, 1, r.stdout);
  assert.match(r.stdout, new RegExp(`^NOT APPROVED: ${a.id} was asked again at ${again.replace(/\./g, '\\.')}`));
});
