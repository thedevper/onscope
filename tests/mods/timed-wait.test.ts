import { expect, test } from 'claude-code/testing'

import { timedWait } from '../../mods/lib/threads'

// #647: a thread's Next that waits until a clock time still ahead. The day is the one the thread was written on.
const at = (h: number, m: number, day = 1) => new Date(2026, 10, day, h, m).getTime()

test('a wait until a time later the same day is a wait; one written late is the next day\'s when its time is earlier', () => {
  expect(timedWait('รอ script ถึง 10:45 แล้วค่อย push', at(10, 0), at(10, 15))).toBe('รอ script ถึง 10:45')
  // Written at 23:55, "until 00:30": the next day's 00:30, still ahead at 00:15.
  expect(timedWait('รอ deploy ถึง 00:30', at(23, 55), at(0, 15, 2))).toBe('รอ deploy ถึง 00:30')
  // A time more than 12 hours after the write, or one gone by, is no wait.
  expect(timedWait('wait until 09:00', at(10, 0), at(10, 15))).toBeUndefined()
  expect(timedWait('wait until 10:05', at(10, 0), at(10, 15))).toBeUndefined()
})

test('รอ is a wait only as its own word, and a negated wait is none, in Thai or English', () => {
  for (const next of ['รอ script ถึง 15:30', 'tmp/x.sh runs; รอ script ถึง 15:30', 'push แล้ว รอ CI ถึง 15:30', 'ต้องรอ CI ถึง 15:30', 'ยังรอ CI 15:30', 'กำลังรอ deploy 15:30',
    'wait until 15:30', 'waiting for CI until 15:30', 'I wait for the window at 15:30']) {
    expect([next, timedWait(next, at(10, 0), at(10, 15))]).toEqual([next, expect.any(String)])
  }
  // The master review's samples first; then รอ inside รอบ, รอย, การออก, กรอก, and the negations with a space.
  for (const next of ['ไม่ต้องรอ CI … push ก่อน 15:30', "don't wait for CI, the 15:30 deploy window", 'do not wait on review: merge at 15:10', 'ปรับการออกแบบ modal แล้วส่งรีวิว 15:30',
    'ไม่ต้อง รอ CI ถึง 15:30', 'ไม่รอ CI 15:30', 'อย่ารอ CI 15:30', 'ไม่จำเป็นต้องรอ 15:30', 'ส่งรอบสอง 15:30', 'รอบสอง 15:30', 'ตรวจรอยต่อ 15:30', 'กรอกฟอร์มส่ง 15:30', 'no need to wait until 15:30', 'never wait for 15:30',
    // A wait, and a time in the next clause: the time is not what it waits until.
    'รอ review แล้ว, ประชุม 15:30', 'wait for CI; standup at 15:30']) {
    expect([next, timedWait(next, at(10, 0), at(10, 15))]).toEqual([next, undefined])
  }
})
