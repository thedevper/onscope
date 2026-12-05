// #994: worker.mjs --pending listed an [อนุมัติ] question as "answered …, expired unused" once its hour had passed, even
// after the worker read the owner's allow with --approved and acted on it. A read allow counts as used: --pending drops
// it; "expired unused" stays for an allow nobody read. There is no clock seam, so the hour passes by moving every
// timestamp the run wrote two hours back.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { AS_WORKER, PUSH_Q, approvals, run, setup, threadFile, workers } from './lib/worker-fixture.mjs';

const ISO = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z/g;
const back = (text, ms) => text.replace(ISO, (t) => new Date(Date.parse(t) - ms).toISOString());
// Every timestamp in the data folder's jsonl files and the thread, moved back by `ms`.
function timePasses(s, ms) {
  for (const f of readdirSync(s.data).filter((x) => x.endsWith('.jsonl')).map((x) => join(s.data, x))) writeFileSync(f, back(readFileSync(f, 'utf8'), ms));
  writeFileSync(threadFile(s, 'refund'), back(readFileSync(threadFile(s, 'refund'), 'utf8'), ms));
}
// The owner's allow on the question, given in the master chat `min` minutes ago, as one approvals.jsonl line.
const allow = (id, min) => `${JSON.stringify({ at: new Date(Date.now() - min * 60e3).toISOString(), worker: 'refund', id, kind: 'question', what: PUSH_Q, decision: 'allow', choice: 'push', by: 'owner', via: 'master' })}\n`;
// A worker with one open [อนุมัติ] question, asked 40 minutes ago, and the owner's allow on it 30 minutes ago.
function allowed() {
  const s = setup();
  approvals(s);
  const [w] = workers(s);
  const asked = new Date(Date.now() - 40 * 60e3).toISOString();
  writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: waiting\nowner: ${w.session}\nwaiting_on_owner: ${PUSH_Q}\nwaiting_stamps: ${asked}\n---\n# refund\n`);
  const id = /^refund (a-[0-9a-f]{8}) question /m.exec(run(s, ['--pending']).stdout)?.[1];
  assert.ok(id, 'the question is listed open before any answer');
  writeFileSync(join(s.data, 'approvals.jsonl'), allow(id, 30));
  return { s, id };
}

test('an allow the worker read with --approved is used: past its hour --pending drops it, never "expired unused"', () => {
  const { s, id } = allowed();
  const read = run(s, ['--approved', 'refund', id], AS_WORKER);
  assert.equal(read.code, 0, read.stdout + read.stderr);
  assert.match(read.stdout, /^APPROVED /);
  timePasses(s, 2 * 3600e3);
  const out = run(s, ['--pending']).stdout;
  assert.doesNotMatch(out, /expired unused/);
  assert.doesNotMatch(out, new RegExp(`refund ${id} `), 'nor listed open again');
});

test('an allow nobody read still shows as expired unused past its hour', () => {
  const { s, id } = allowed();
  timePasses(s, 2 * 3600e3);
  assert.match(run(s, ['--pending']).stdout, new RegExp(`^refund ${id} answered allow \\(push\\) at \\d\\d:\\d\\d, expired unused: `, 'm'));
});

test("the master's --approved run (recording a press for the worker) is no use: past its hour it is still expired unused", () => {
  const { s, id } = allowed();
  // The fixture runs as the master (ONSCOPE_MASTER is the data folder).
  const read = run(s, ['--approved', 'refund', id]);
  assert.match(read.stdout, /^APPROVED /);
  timePasses(s, 2 * 3600e3);
  assert.match(run(s, ['--pending']).stdout, new RegExp(`^refund ${id} answered allow .*, expired unused: `, 'm'));
});

test('a used allow whose wake had failed is not offered for a resend', () => {
  const { s, id } = allowed();
  const rec = JSON.parse(readFileSync(join(s.data, 'approvals.jsonl'), 'utf8'));
  writeFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify(rec)}\n${JSON.stringify({ at: new Date(Date.now() - 29 * 60e3).toISOString(), worker: 'refund', kind: 'wake', of: rec.at, what: PUSH_Q, why: 'no session', text: 'push' })}\n`);
  assert.match(run(s, ['--pending']).stdout, new RegExp(`^refund ${id} answered allow .*, wake failed: `, 'm'), 'listed for a resend before the read');
  assert.match(run(s, ['--approved', 'refund', id], AS_WORKER).stdout, /^APPROVED /);
  assert.doesNotMatch(run(s, ['--pending']).stdout, new RegExp(`refund ${id} `));
});

test('a read of an older allow does not count for the same question answered again later', () => {
  const { s, id } = allowed();
  assert.equal(run(s, ['--approved', 'refund', id], AS_WORKER).code, 0);
  // The owner answers it again (a newer record); that one nobody read.
  writeFileSync(join(s.data, 'approvals.jsonl'), `${readFileSync(join(s.data, 'approvals.jsonl'), 'utf8')}${allow(id, 10)}`);
  timePasses(s, 2 * 3600e3);
  assert.match(run(s, ['--pending']).stdout, /expired unused/);
});
