// #1138, #1137: --go refused an owner's merge yes whose pressed choice was "merge หลัง #11": the stop words (หลัง,
// after, until) made the choice read as a stop, while --approved had recorded the same press. mergeYes is the one check
// both read. #1135: a merge yes for a later window stays good until that window's stated end (mergeUntil), at most 24 h.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isStop, mergeYes, mergeUntil } from '../skills/master/scripts/lib/approve.mjs';

test('#1138 AC8.10: a merge question in any language with a yes choice that starts with merge is a merge yes', () => {
  const yes = [
    ['[อนุมัติ] merge PR #2 (เทสต์อย่างเดียว) เข้า main หลัง #1 เข้าแล้ว [merge หลัง #1 | not yet]', 'merge หลัง #1'],
    ['[อนุมัติ] merge PR #12 (tests only) เข้า main ทันทีหลัง #11 เข้าแล้ว; การ merge จะ deploy เว็บอีกรอบ [merge หลัง #11 | not yet]', 'merge หลัง #11'],
    ['[อนุมัติ] merge PR #12 into main (deploys to live) [merge | not yet]', 'merge'],
    ['[อนุมัติ] merge PR #12 into main (deploys to live) [merge (แนะนำ) | not yet]', 'merge (แนะนำ)'],
    ['[อนุมัติ] merge PR #3 into main after #2 [merge after #2 | not yet]', 'merge after #2'],
    ['[อนุมัติ] merge PR #1 into main only in window Tue 05:00-12:00 [merge in window | not yet]', 'merge in window'],
    ['[อนุมัติ] เมิร์จ PR #4 เข้า main [เมิร์จเลย | ยังก่อน]', 'เมิร์จเลย'],
    ['[อนุมัติ] squash PR #5 into main [Squash and merge | not yet]', 'Squash and merge'],
    // A typed yes records no choice: the question's own words decide.
    ['[อนุมัติ] merge PR #12 into main (deploys to live)', undefined],
  ];
  for (const [q, c] of yes) assert.equal(mergeYes(q, c), true, `${q} / ${c}`);
});

test('#1138 AC8.10: a no choice, a choice that is not a merge, or a question that is no merge is no merge yes', () => {
  const merge = '[อนุมัติ] merge PR #12 into main (deploys to live) [merge | not yet]';
  for (const c of ['not yet', 'ยังก่อน', "don't merge", 'wait', 'push', 'merge? no', 'merge ไม่ได้', 'merge — cancel', 'ไม่ merge', 'mergeable later', '',
    // A choice that waits on the owner, sets a condition or leaves part out (the self-check's security review).
    'Merge, hold until I say', 'Merge when I confirm staging', 'เมิร์จ รอผมสั่งก่อน', 'Merge without deploying', 'Merge if the canary is green',
    'Merge unless the hotfix lands', 'Merge later', 'merge ทีหลัง', 'merge ถ้า CI ผ่าน', 'merge เมื่อผมบอก', 'merge except the migration', 'merge once I say so'])
    assert.equal(mergeYes(merge, c), false, c);
  assert.equal(mergeYes('[อนุมัติ] push feat/refund and open the PR? [push | wait]', 'push'), false);
  assert.equal(mergeYes('[อนุมัติ] push feat/refund and open the PR? [merge | wait]', 'merge'), false);
  assert.equal(mergeYes('[อนุมัติ] push feat/refund and open the PR?', undefined), false);
});

// Local times, as the owner reads them in the pane.
const at = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi).getTime();
const HOUR = 3_600_000;

test('#1135 AC8.11: a stated window end is when a merge yes lapses, read in local time, at most 24 h after the yes', () => {
  const mon20 = at(2026, 12, 14, 20, 0); // a Monday
  const cases = [
    ['[อนุมัติ] merge PR #1 into main only in window Tue 05:00-12:00 [merge in window | not yet]', mon20, at(2026, 12, 15, 12, 0)],
    ['[อนุมัติ] merge PR #1 into main in the window 05:00-12:00 [merge in window | not yet]', mon20, at(2026, 12, 15, 12, 0)],
    ['[อนุมัติ] merge PR #1 เข้า main ช่วง 05:00–09:30 พรุ่งนี้ [merge ในช่วงนั้น | not yet]', mon20, at(2026, 12, 15, 9, 30)],
    ['[อนุมัติ] merge PR #1 into main until 2026-12-15 07:00 [merge | not yet]', mon20, at(2026, 12, 15, 7, 0)],
    ['[อนุมัติ] merge PR #1 เข้า main ถึง 23:00 [merge | not yet]', mon20, at(2026, 12, 14, 23, 0)],
    ['[อนุมัติ] merge PR #1 into main at 06:00 tomorrow [merge at 06:00 | not yet]', mon20, at(2026, 12, 15, 7, 0)],
    ['[อนุมัติ] merge PR #1 เข้า main วันอังคาร 05:00-12:00 [merge | not yet]', mon20, at(2026, 12, 15, 12, 0)],
    // Over midnight: the end is the day after the start, the start dated or not (the master's review of #1140).
    ['[อนุมัติ] merge PR #1 into main in window 23:00-02:00 [merge | not yet]', mon20, at(2026, 12, 15, 2, 0)],
    ['[อนุมัติ] merge PR #1 into main in window 2026-12-14 23:00-02:00 [merge | not yet]', mon20, at(2026, 12, 15, 2, 0)],
    // Capped: Friday's window, asked on Monday, holds 24 h only.
    ['[อนุมัติ] merge PR #1 into main in window Fri 05:00-12:00 [merge | not yet]', mon20, mon20 + 24 * HOUR],
    ['[อนุมัติ] merge PR #1 into main until 2026-12-20 12:00 [merge | not yet]', mon20, mon20 + 24 * HOUR],
  ];
  for (const [q, yesAt, end] of cases) assert.equal(mergeUntil(q, yesAt), end, q);
  // The master's review of #1140, round 2: a yes inside an undated overnight window, after midnight, ends that same night.
  assert.equal(mergeUntil('[อนุมัติ] merge PR #1 into main in window 23:00-02:00 [merge | not yet]', at(2026, 12, 15, 0, 30)), at(2026, 12, 15, 2, 0));
  // A weekday's overnight window still ends the day after.
  assert.equal(mergeUntil('[อนุมัติ] merge PR #1 into main in window Tue 23:00-02:00 [merge | not yet]', mon20), mon20 + 24 * HOUR);
});

test('#1135 AC8.11: no stated window, or one already over, leaves the one-hour rule', () => {
  const mon20 = at(2026, 12, 14, 20, 0);
  for (const q of [
    '[อนุมัติ] merge PR #12 into main (deploys to live) [merge | not yet]',
    '[อนุมัติ] merge PR #12 into main (onscope 0.4.31, 12.30 MB) [merge | not yet]',
    '[อนุมัติ] merge PR #12 into main (the tests take 10:00 minutes) [merge | not yet]',
    '[อนุมัติ] merge PR #1 into main until 2026-12-14 19:00 [merge | not yet]',
    '[อนุมัติ] merge PR #1 into main until 25:00 [merge | not yet]',
    // A time in the choices is no window of the question's (the master's review of #1140, round 2).
    '[อนุมัติ] merge PR #3 [merge | not yet, after 23:00]',
    '[อนุมัติ] merge PR #3 [merge | wait until 23:00]',
  ]) assert.equal(mergeUntil(q, mon20), null, q);
});

// #1122 (PR #1140): รอ was read inside รอบ, so a merge choice naming a round was refused; a wait stays a no.
test('#1122: a merge choice that names a round (รอบ) is a merge yes; a wait written with รอ is still none', () => {
  const merge = '[อนุมัติ] merge PR #12 เข้า main [merge รอบนี้ | not yet]';
  for (const c of ['merge รอบนี้', 'merge รอบ 2', 'merge รอบ2', 'merge รอบที่ 2', 'merge รอบแรก', 'merge รอบเดียว', 'merge อีกรอบ']) assert.equal(mergeYes(merge, c), true, c);
  for (const c of ['merge รอก่อน', 'merge รอผมสั่ง', 'merge รอบอสสั่ง', 'merge รอยืนยัน', 'merge รอดูก่อน', 'merge รอ']) assert.equal(mergeYes(merge, c), false, c);
  // The master's review of #1175: a later round defers the merge, so it is no yes (main refused these too).
  for (const c of ['merge รอบหน้า', 'merge รอบถัดไป', 'merge รอบต่อไป', 'merge รอบหน้าค่อยทำ', 'merge รอบที่ผมสั่ง', 'merge รอบ หน้า']) assert.equal(mergeYes(merge, c), false, c);
});

// #1122 (PR #1140): the weekday named was yesterday's, the window began then; the yes ran to the 24 h cap.
test('#1122: a yes after midnight inside a weekday-named overnight window ends at that window\'s end', () => {
  const q = '[อนุมัติ] merge PR #1 into main in window Tue 23:00-02:00 [merge | not yet]';
  assert.equal(mergeUntil(q, at(2026, 12, 16, 0, 30)), at(2026, 12, 16, 2, 0)); // Wednesday 00:30
  // Once that window is over the next one is a week away: the cap, as before.
  assert.equal(mergeUntil(q, at(2026, 12, 16, 2, 0)), at(2026, 12, 16, 2, 0) + 24 * HOUR);
  // On the named day itself, before the window, it still ends the day after.
  assert.equal(mergeUntil(q, at(2026, 12, 15, 22, 0)), at(2026, 12, 16, 2, 0));
  // A window with its own date next Tuesday is not tonight's, though the weekday named was yesterday's: the cap.
  const dated = '[อนุมัติ] merge PR #1 into main in window Tue 2026-12-22 23:00-02:00 [merge | not yet]';
  assert.equal(mergeUntil(dated, at(2026, 12, 16, 0, 30)), at(2026, 12, 16, 0, 30) + 24 * HOUR);
});

// #1122 follow-up: an English deferral to a next round or time is no yes, as รอบหน้า is not ("merge later" already was).
test('#1122: a merge choice that puts the merge off to a next round or time is no merge yes', () => {
  const merge = '[อนุมัติ] merge PR #12 into main [merge | not yet]';
  for (const c of ['merge next round', 'Merge next time', 'merge in the next round', 'merge next week', 'merge later']) assert.equal(mergeYes(merge, c), false, c);
  for (const c of ['merge now', 'merge this round', 'merge after #11']) assert.equal(mergeYes(merge, c), true, c);
});

// #1122 follow-up: a typed merge order naming this round or a numbered one is no stop (as mergeYes reads รอบ); a wait
// written with รอ and a later round still stop; a deferral to a next round or time stops in English too.
test('#1122: isStop reads รอบนี้ and a numbered round as no stop, and รอ, รอก่อน, รอบหน้า and next round as a stop', () => {
  for (const t of ['merge รอบนี้', 'merge refund รอบนี้เลย', 'merge รอบ 2', 'merge รอบที่ 2', 'merge รอบแรก', 'merge อีกรอบ']) assert.equal(isStop(t), false, t);
  for (const t of ['merge รอ', 'merge รอก่อน', 'merge รอผมสั่ง', 'merge รอบหน้า', 'merge รอบถัดไป', 'merge รอบอสสั่ง', 'merge next round', 'merge next time', 'merge later'])
    assert.equal(isStop(t), true, t);
});
