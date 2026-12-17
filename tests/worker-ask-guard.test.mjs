import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

// #562: a worker asked the owner for a yes in its own session; nothing reached the pane and the worker sat idle. Its
// Stop hook (D's copy of lib/ask-guard.mjs, run by bare node) sends such a turn back once, to put the question in its
// thread's waiting_on_owner, which the pane draws.
const SID = 'session-worker-1';
function data(waiting) {
  const D = join(tempDir(), 'onscope');
  mkdirSync(join(D, 'domains', 'demo', 'threads'), { recursive: true });
  copyFileSync(join(ROOT, 'skills', 'master', 'scripts', 'lib', 'ask-guard.mjs'), join(D, 'ask-guard.mjs'));
  writeFileSync(join(D, 'workers.json'), JSON.stringify({ version: 1, workers: [{ name: 'worker-1', session: SID, thread: 'thread:refund' }] }));
  if (waiting !== undefined) writeFileSync(join(D, 'domains', 'demo', 'threads', 'refund.md'), `---\nid: thread:refund\ndomain: demo\nstatus: waiting\nwaiting_on_owner: ${waiting}\n---\n# refund\n`);
  return D;
}
function stop(D, last, extra = {}) {
  const r = spawnSync(process.execPath, [join(D, 'ask-guard.mjs')], { input: JSON.stringify({ hook_event_name: 'Stop', session_id: SID, stop_hook_active: false, last_assistant_message: last, ...extra }), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim() ? JSON.parse(r.stdout) : undefined;
}

const ASKS = [
  'PR #12 is open.\n\nคุณอนุมัติให้ผมโพสต์ comment บน PR ไหมครับ',
  'All checks pass.\n\nShould I post the review comment now?',
  'Ready to push.\n\nDo you want me to push fix/demo?',
  'ขอ push branch นี้ได้ไหมครับ',
  'Done. Want me to continue?',
  'Tests pass. Is this ok?',
  // #1082: a whether-clause the reader is asked to judge still asks.
  'PR #12 พร้อมแล้ว\n\nคุณคิดว่าควร merge เลยไหมครับ',
  'ช่วยดูว่า diff นี้โอเคไหมครับ',
  'ใช้ cache แบบใหม่ดีกว่าไหมครับ',
  'รอคุณตัดสินว่าจะทำต่อไหม',
  // An earlier ว่า of the worker's own view does not turn the question after it into a status note.
  'ผมคิดว่าพร้อมแล้ว push ได้ไหมครับ',
  'ตรวจแล้วว่า diff โอเค ผม merge ได้ไหม',
  'ผมเห็นว่าควร merge แล้ว merge เลยไหม',
  'ผมเช็คว่าผ่านแล้ว คุณอนุมัติ merge ไหม',
  'ไม่ทราบว่าคุณอนุมัติ push หรือไม่',
  'อยากรู้ว่าคุณต้องการให้ผมลบ branch ไหม',
  'ช่วยดู diff นี้ว่าโอเคไหม',
  'คุณ คิดว่าควร merge ไหม',
  'คุณคิดว่าควรเช็คว่าตารางครบไหม',
  'ว่าแต่ จะ merge ไหม',
  // #1122 (PR #1093): a clause of its own after the ว่า one, set off by a space, is a direct ask.
  'ผมคิดว่าพร้อมแล้ว จะ merge ไหม',
  'ตรวจแล้วว่าเทสต์ผ่านหมด ให้ผม push เลยหรือเปล่า',
];
const REPORTS = [
  'Done: PR #12 is open, npm test on 1a2b3c4: 212 pass. Nothing waits on the owner.',
  'Fixed the cause in broker.mjs:120; the test fails before and passes after.',
  'Why did it fail?\n\nThe lock was taken twice; fixed in lock.mjs:40.\n\nNothing waits.',
  'Checked:\n\n```\nnode x.mjs --why?\n```\n\nAll green.',
  'PR open: https://github.com/o/r/pull/12/files?w=1 and your lens found nothing.',
  'Ran `node x.mjs --you?` on your tree: all green.',
  // #1082: a status note that says what is pending and how the owner will know asks nothing, a Thai whether-clause
  // ("<someone> checks/decides whether …") at its end included.
  'Build ผ่านแล้ว\n\nค้างอยู่: รอรอบ 04:01 จบ; background watcher จะแจ้งที่ session นี้ แล้วผมจะเช็คตารางและรายงานครับ',
  'Build passed.\n\nPending: waiting for the 04:01 run; a background watcher will notify here, then I will check the table and report.',
  'Build ผ่าน\n\nค้าง: รอรอบ 04:01 (คุณจะรู้ว่าเสร็จเมื่อ watcher แจ้ง) แล้วผมจะเช็คว่าตารางครบหรือไม่',
  'ส่งรายงานแล้ว เหลือ card ใน Parked ที่ไฟล์ไม่ใช่ของผม จึงรอ master ตัดสินว่าจะทำต่อไหม',
  'พอ check จบจะรัน `npm test` บน `4e6ae7a` แล้วรายงาน master ซึ่งจะตัดสินว่าจะ merge หรือไม่',
  'เก็บตัวเลขไว้ 2 สัปดาห์ แล้วค่อยตัดสินว่าควรเพิ่มกฎไหม',
  'ผมจะเช็คว่าคุณภาพโค้ดผ่านหรือไม่',
  // #1122: a space beside a Latin word, or a ว่า clause that goes on with หรือ, is still that whether-clause.
  'ผมจะเช็คว่า API ตอบครบหรือไม่',
  'รอ master ตัดสินว่าจะทำต่อ หรือจะหยุดไหม',
  'รอ master ตัดสินว่าจะทำต่อ และจะปิดงานไหม',
  'Pending: the 04:01 run. You will know it finished when the watcher posts here; then I check whether the table filled.',
];

test('a turn that ends asking the owner in the worker\'s own session is sent back once, with the pane path', () => {
  for (const last of ASKS) {
    // A review item holds nothing (map.mjs holds): a question asked in chat beside one still waits on nobody.
    for (const D of [data(), data('null'), data(''), data('[]'), data('[รีวิว] keep the default? [keep it (แนะนำ) | change it]')]) {
      const out = stop(D, last);
      assert.equal(out?.decision, 'block', last);
      assert.match(out.reason, /waiting_on_owner/);
      assert.match(out.reason, /\[อนุมัติ\]/);
      assert.match(out.reason, /--approved/);
    }
  }
});

test('a plain report, a second stop, or a thread that already holds the question lets the stop through', () => {
  for (const last of REPORTS) assert.equal(stop(data(), last), undefined, last);
  assert.equal(stop(data(), ASKS[0], { stop_hook_active: true }), undefined, 'never twice in a row');
  assert.equal(stop(data('[อนุมัติ] post the review comment on PR #12? [post it | not now]'), ASKS[0]), undefined, 'already in the thread');
  const crlf = data();
  writeFileSync(join(crlf, 'domains', 'demo', 'threads', 'refund.md'), '﻿---\r\nid: thread:refund\r\nwaiting_on_owner: [อนุมัติ] post it? [post | not now]\r\n---\r\n# refund\r\n');
  assert.equal(stop(crlf, ASKS[0]), undefined, 'a thread file with a BOM and CRLF lines');
  assert.equal(stop(data('[รีวิว] keep the default? [keep it (แนะนำ) | change it] ;; [อนุมัติ] post it? [post | not now]'), ASKS[0]), undefined, 'a gate beside a review item');
  // Another session (not this worker's) or a thread with another id: it cannot tell, so the text decides.
  assert.equal(stop(data(), ASKS[1], { session_id: 'someone-else' })?.decision, 'block');
});

test('input it cannot read lets the stop through, with no output', () => {
  const D = data();
  for (const input of ['', 'not json', '{}', '{"last_assistant_message":null}']) {
    const r = spawnSync(process.execPath, [join(D, 'ask-guard.mjs')], { input, encoding: 'utf8' });
    assert.deepEqual([r.status, r.stdout], [0, ''], input);
  }
});
