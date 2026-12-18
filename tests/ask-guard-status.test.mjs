// #1122 (PR #1093): a worker's status note that names the owner after ว่า ("waiting for the master to ask whether you
// approve") asks the reader nothing, yet the Stop hook sent it back. A note led by a third party's pending step (รอ
// master ถาม…) or the worker's own coming check (ผมจะเช็ค…) passes; every real ask stays refused, look-alikes included.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asksOwner } from '../skills/master/scripts/lib/ask-guard.mjs';

const NOTES = [
  'ส่ง report แล้ว รอ master ถามว่าคุณอนุมัติ merge หรือไม่',
  'รอ master ตัดสินว่าคุณยืนยันแล้วหรือไม่',
  'ผมจะเช็คว่าคุณอนุมัติ push แล้วหรือไม่',
  'เดี๋ยวจะดูว่าคุณยืนยันหรือเปล่า',
  'รอ pane ส่งว่าคุณอนุมัติไหม',
];
const ASKS = [
  'ไม่ทราบว่าคุณอนุมัติ push หรือไม่',
  'อยากรู้ว่าคุณต้องการให้ผมลบ branch ไหม',
  'master ฝากถามว่าคุณอนุมัติ merge ไหม',
  'รอ master แล้ว อยากรู้ว่าคุณอนุมัติไหม',
  'ผมจะถามว่าคุณอนุมัติไหม',
  'รอ master ถามว่าคุณอนุมัติไหมครับ',
  'ผมจะเช็คว่าคุณอนุมัติแล้ว จะ merge ไหม',
  'รอ master ถามว่าคุณอนุมัติ merge ได้ไหม',
  // PR #1191 review: the lead counts only at the start of its sentence, and a หรือ clause with its own ask still asks.
  'รอ master ถามว่าคุณอนุมัติ merge หรือไม่ หรือให้ผม merge เองดีไหม',
  'ให้ผมรอ master ถามว่าคุณอนุมัติ merge ไหม',
  'คุณจะให้ผมรอ master ถามว่าอนุมัติไหม',
  'ไม่ต้องรอ master ถามว่าคุณอนุมัติ merge ไหม',
  'ควรรอ master ถามว่าคุณอนุมัติไหม',
];

test('#1122 a status note naming the owner after ว่า passes; a real ask beside it is still refused', () => {
  for (const t of NOTES) assert.equal(asksOwner(t), false, t);
  for (const t of ASKS) assert.equal(asksOwner(t), true, t);
});
