// #1122 (PR #1040): the master --asked a question the worker's thread held, then the worker reworded it (a new id in
// the same thread write that dropped the old one). The old ask stayed open beside the new id for the hour, so the
// owner's plain yes named two items and was refused as ambiguous. An ask the thread held, dropped after the ask and
// replaced in that write by a newer question is closed; one the thread merely let go (no newer question) stays open.
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { questionId } from '../skills/master/scripts/lib/approve.mjs';
import { approvals, listAgents, run, setup, threadFile } from './lib/worker-fixture.mjs';

const OLD = '[อนุมัติ] create the alert? [yes | no]';
const NEW = '[อนุมัติ] create the billing alert on staging? [yes | no]';
const UNRELATED = '[อนุมัติ] delete the old staging bucket? [yes | no]';
const ago = (min) => new Date(Date.now() - min * 60e3).toISOString();
// stamps: the waiting_stamps line, or null for a thread written before stamps (waiting_at alone).
const thread = (s, session, waiting, at, stamps = at) => writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: waiting\nowner: ${session}\nwaiting_on_owner: ${waiting}\nwaiting_at: ${at}\n${stamps === null ? '' : `waiting_stamps: ${stamps}\nwaiting_stamps_at: ${at}\n`}---\n# refund\n`);

// held: what the thread holds after the drop, as { waiting, at, stamps }; dropAt: the drop row's at; askAt: the
// master's --ask of OLD; dropWhat: the question the drop row names.
function world(held, dropAt, { askAt = ago(5), dropWhat = OLD } = {}) {
  const s = setup();
  const a = approvals(s, { question: OLD });
  listAgents(s, []);
  rmSync(join(s.data, 'queue', `${a.req.id}.json`));
  // The worker started an hour ago; its thread asked OLD 10 minutes ago, the master asked it 5 minutes ago.
  const reg = JSON.parse(readFileSync(join(s.data, 'workers.json'), 'utf8'));
  writeFileSync(join(s.data, 'workers.json'), JSON.stringify({ ...reg, workers: reg.workers.map((x) => ({ ...x, started: ago(60) })) }));
  writeFileSync(join(s.data, 'asks.jsonl'), `${JSON.stringify({ at: askAt, worker: 'refund', id: questionId(OLD), what: OLD, master: null })}\n`);
  // The worker's write took OLD out (map.mjs logs the drop with the write's own at, the stamp it gives a new question).
  thread(s, a.w.session, held.waiting, held.at, held.stamps);
  writeFileSync(join(s.data, 'domains', 'shop-demo', 'dropped-asks.jsonl'), `${JSON.stringify({ at: dropAt, thread: 'thread:refund', what: dropWhat, asked: ago(10), session: a.w.session })}\n`);
  return { s, a };
}
const openOld = (s) => assert.match(run(s, ['--pending']).stdout, new RegExp(`^refund ${questionId(OLD)} question `, 'm'));

test('#1122 a master ask the worker reworded is closed: --pending lists the new id alone and a plain yes takes it', () => {
  const at = ago(2);
  const { s, a } = world({ waiting: NEW, at }, at);
  const out = run(s, ['--pending']).stdout;
  assert.match(out, new RegExp(`^refund ${questionId(NEW)} question `, 'm'), out);
  // Only #685's note that it left the thread unanswered, never an open question.
  assert.doesNotMatch(out, new RegExp(`^refund ${questionId(OLD)} question `, 'm'), out);
  a.say([a.reply(`refund (${questionId(NEW)}) create the billing alert on staging? [yes | no]`), a.prompt('refund อนุมัติ')]);
  const r = run(s, ['--approve', 'refund', questionId(NEW), 'allow', 'yes']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(a.records().map((x) => [x.id, x.decision, x.by]), [[questionId(NEW), 'allow', 'owner']]);
});

test('#1122 a master ask the thread let go with no newer question stays open', () => {
  const at = ago(2);
  openOld(world({ waiting: 'null', at }, at).s);
});

test('#1122 a plain drop followed later by an unrelated question leaves the master ask open', () => {
  // Dropped 3 minutes ago; an unrelated question written 1 minute ago (its own write, its own stamp).
  openOld(world({ waiting: UNRELATED, at: ago(1) }, ago(3)).s);
});

test('#1122 a question stamped 1 ms off the drop is another write: the master ask stays open', () => {
  const at = ago(2);
  openOld(world({ waiting: NEW, at }, new Date(Date.parse(at) + 1).toISOString()).s);
});

test('#1122 a kept question in a thread with no stamps does not close the master ask (no waiting_at fallback)', () => {
  const at = ago(2);
  openOld(world({ waiting: UNRELATED, at, stamps: null }, at).s);
});

// The master's review of #1191: the drop must come at or after the master's ask (d.at >= r.at), and be a drop of that
// ask's own id (d.id === r.id); both mutants survived.
test('#1122 a reword in the same millisecond as the master ask closes it', () => {
  const at = ago(2);
  const out = run(world({ waiting: NEW, at }, at, { askAt: at }).s, ['--pending']).stdout;
  assert.match(out, new RegExp(`^refund ${questionId(NEW)} question `, 'm'), out);
  assert.doesNotMatch(out, new RegExp(`^refund ${questionId(OLD)} question `, 'm'), out);
});

test('#1122 a reword before the master asked the old words again leaves the master ask open', () => {
  // The worker reworded 6 minutes ago; the master asked the old words 5 minutes ago, after it.
  const at = ago(6);
  openOld(world({ waiting: NEW, at }, at, { askAt: ago(5) }).s);
});

test('#1122 a reword of another question leaves the master ask open', () => {
  const at = ago(2);
  openOld(world({ waiting: NEW, at }, at, { dropWhat: UNRELATED }).s);
});

test('#1122 another question\'s drop does not date the master ask: the owner\'s yes after the ask is recorded', () => {
  // The master asked OLD 5 minutes ago and the owner said yes in the master chat 4 minutes ago; the thread then let go
  // of UNRELATED, which it had asked 3 minutes ago. That later stamp is UNRELATED's, never OLD's last ask.
  const { s, a } = world({ waiting: 'null', at: ago(2) }, ago(2), { dropWhat: UNRELATED });
  const file = join(s.data, 'domains', 'shop-demo', 'dropped-asks.jsonl');
  writeFileSync(file, readFileSync(file, 'utf8').replace(/"asked":"[^"]+"/, `"asked":"${ago(3)}"`));
  a.say([a.reply(`refund (${questionId(OLD)}) create the alert? [yes | no]`), a.prompt(`อนุมัติ ${questionId(OLD)} yes`, { timestamp: ago(4) })]);
  const r = run(s, ['--approve', 'refund', questionId(OLD), 'allow', 'yes']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(a.records().map((x) => [x.id, x.decision, x.by]), [[questionId(OLD), 'allow', 'owner']]);
});
