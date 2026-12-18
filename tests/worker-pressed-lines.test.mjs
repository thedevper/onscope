// #1122 (PR #1152 review): mutants of --pending's pressedLines survived: its `!w.thread` and `masterOnly` guards and
// the last decision `d` it passes to pressOf. Each is held here by what --pending prints.
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { PANE_PRESSES, pressLine } from '../mods/lib/pane-delivery.mjs';
import { PUSH_Q, pressed, run, setup, threadFile } from './lib/worker-fixture.mjs';

const press = (s, at) => appendFileSync(join(s.data, PANE_PRESSES), pressLine({ at, worker: 'refund', what: PUSH_Q, choice: 'push', text: 'push' }));
const OPEN = (id) => new RegExp(`^refund ${id} question `, 'm');
const PRESSED = (id) => new RegExp(`^refund ${id} pressed push in the pane at `, 'm');

// A worker registered with no thread whose session wrote one (#820 item 8: the pane draws that thread's questions and
// --approved records a press on them): the press is listed as pressed, as for a registered thread.
test('#1122 a press on a question in the thread a threadless worker\'s session wrote is listed as pressed', () => {
  const s = setup();
  const a = pressed(s);
  a.own([]);
  const file = join(s.data, 'workers.json');
  const reg = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...reg, workers: reg.workers.map(({ thread, ...x }) => x) }));
  writeFileSync(threadFile(s, 'refund'), readFileSync(threadFile(s, 'refund'), 'utf8').replace(/^owner: (.*)$/m, 'owner: $1\nsession: $1'));
  press(s, Date.now() - 30_000);
  const out = run(s, ['--pending']).stdout;
  assert.match(out, PRESSED(a.id), out);
  assert.doesNotMatch(out, OPEN(a.id), out);
  assert.match(run(s, ['--approved', 'refund', a.id]).stdout, /^APPROVED /, 'the press it lists is one --approved records');
});

// The master's own --ask question, which no thread holds, is never pressed in the pane: a pane line naming its words
// (a hand-written or stale one) does not list it as pressed.
test('#1122 the master\'s own --ask question is never listed as pressed', () => {
  const s = setup();
  const a = pressed(s);
  a.own([]);
  const Q = '[อนุมัติ] run the migration on staging? [run it | not yet]';
  assert.equal(run(s, ['--ask', 'refund', 'run the migration on staging?', 'run it', 'not yet']).code, 0);
  appendFileSync(join(s.data, PANE_PRESSES), pressLine({ at: Date.now() - 5_000, worker: 'refund', what: Q, choice: 'run it', text: 'run it' }));
  const out = run(s, ['--pending']).stdout;
  assert.match(out, /^refund a-[0-9a-f]{8} question \[อนุมัติ\] run the migration on staging\?/m, out);
  assert.doesNotMatch(out, /pressed run it/, out);
});

// Asked 80 minutes ago; a decision 70 minutes ago answered the press 75 minutes ago: that press is no answer still to
// record, so it is never listed as "pressed … over an hour ago". With no stamp of its own (waiting_at only) the
// decision is read as from before this ask; with one it is this ask's, expired.
test('#1122 a press from before the id\'s last decision is not listed as pressed', () => {
  for (const stamped of [false, true]) {
    const s = setup();
    const a = pressed(s, { askedAgo: 80 * 60e3 });
    a.own([]);
    if (!stamped) writeFileSync(threadFile(s, 'refund'), readFileSync(threadFile(s, 'refund'), 'utf8').replace(/^waiting_stamps.*\n/gm, ''));
    press(s, Date.now() - 75 * 60e3);
    appendFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ at: new Date(Date.now() - 70 * 60e3).toISOString(), worker: 'refund', id: a.id, kind: 'question', what: PUSH_Q, decision: 'allow', choice: 'push', by: 'owner', via: 'master' })}\n`);
    const out = run(s, ['--pending']).stdout;
    assert.doesNotMatch(out, PRESSED(a.id), `stamped ${stamped}: ${out}`);
  }
});
