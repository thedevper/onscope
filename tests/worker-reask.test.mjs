// #1122 (PR #1188 review): the owner pressed a worker's question in the pane, the worker recorded it, then the master
// asked the same id again (--ask). --approve read that old pane record as the answer ("decided in the pane") and
// pressOf counted the id as decided, so neither the owner's new yes in the master chat nor a new press was recorded.
// A decision older than the id's newest ask is no answer to that ask.
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { PANE_PRESSES, pressLine } from '../mods/lib/pane-delivery.mjs';
import { PUSH_Q, pressed, run, setup } from './lib/worker-fixture.mjs';

const ago = (ms) => new Date(Date.now() - ms).toISOString();
const press = (s, msAgo) => appendFileSync(join(s.data, PANE_PRESSES), pressLine({ at: Date.now() - msAgo, worker: 'refund', what: PUSH_Q, choice: 'push', text: 'push' }));
// The thread asked 60 s ago; the pane press 40 s ago, recorded by the worker; the master's --ask of the same id 20 s ago.
function reasked() {
  const s = setup();
  const a = pressed(s, { askedAgo: 60_000 });
  a.own([]);
  press(s, 40_000);
  assert.match(run(s, ['--approved', 'refund', a.id]).stdout, /^APPROVED /);
  // Recorded 30 s ago, as when the worker read the press then (the record's at is the time --approved ran).
  const file = join(s.data, 'approvals.jsonl');
  writeFileSync(file, readFileSync(file, 'utf8').replace(/^\{"at":"[^"]+"/, `{"at":"${ago(30_000)}"`));
  appendFileSync(join(s.data, 'asks.jsonl'), `${JSON.stringify({ at: ago(20_000), worker: 'refund', id: a.id, what: PUSH_Q, master: null })}\n`);
  return { s, a };
}

test('#1122 --approve after a master re-ask records the owner\'s new yes, not the pane press from before the ask', () => {
  const { s, a } = reasked();
  a.say([a.reply(`refund (${a.id}) push feat/refund and open the PR? [push | wait]`), a.prompt(`อนุมัติ ${a.id} push`)]);
  const r = run(s, ['--approve', 'refund', a.id, 'allow', 'push']);
  assert.equal(r.code, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /was decided in the pane/, r.stdout);
  const last = a.records().at(-1);
  assert.deepEqual([last.id, last.decision, last.by, last.via], [a.id, 'allow', 'owner', 'master']);
});

test('#1122 an owner yes typed before the master\'s re-ask is no answer to it: --approve records nothing', () => {
  const { s, a } = reasked();
  const before = a.records().length;
  a.say([a.reply(`refund (${a.id}) push feat/refund and open the PR? [push | wait]`), a.prompt(`อนุมัติ ${a.id} push`, { timestamp: ago(25_000) })]);
  const r = run(s, ['--approve', 'refund', a.id, 'allow', 'push']);
  assert.notEqual(r.code, 0, r.stdout);
  assert.equal(a.records().length, before, 'nothing recorded');
  assert.match(run(s, ['--approved', 'refund', a.id]).stdout, /^NOT APPROVED/);
});

test('#1122 a new pane press after a master re-ask is recorded by --approved; the old press alone is not', () => {
  const { s, a } = reasked();
  const before = a.records().length;
  assert.match(run(s, ['--approved', 'refund', a.id]).stdout, /^NOT APPROVED: .*asked again/);
  assert.equal(a.records().length, before, 'the old press is not recorded again');
  press(s, 5_000);
  const r = run(s, ['--approved', 'refund', a.id]);
  assert.match(r.stdout, /^APPROVED /, r.stdout);
  const recs = a.records();
  assert.equal(recs.length, before + 1);
  assert.ok(Date.parse(recs.at(-1).promptAt) > Date.now() - 20_000, recs.at(-1).promptAt);
});
