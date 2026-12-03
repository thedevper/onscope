// The ข้อความ box (#548): the last worker messages, newest first, each with its worker's own colour, its time, a
// one-line summary and a new dot until the owner has seen or answered it.
import { expect } from 'claude-code/testing'
import { nameColor } from '../../mods/lib/feed'
import { DATA, NOW, test, typed, workers, thread, threads, AGENTS, world, pane, START, texts, label, peer, DONE, asking, woke } from './helpers/master-pane-world'
import type { Ui, W } from './helpers/master-pane-world'

const feedOf = (w: W) => (w.store.get('masterPaneFeed') as { worker: string; text: string; seen: boolean }[] | undefined) ?? []
const rows = async (ui: Ui) => (await ui.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('feed-open-'))
const nameIn = async (ui: Ui, name: string) => (await ui.findAll({ type: 'Text' })).find(t => t.text === name && t.props.bold)?.props.color

test('worker messages show newest first, each with its own colour, time and first line, new until seen', async ($, on) => {
  const w = world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  await $.session.receive(peer('worker-3', DONE))
  await w.clock.advance(60_000)
  // The master model still gets the message.
  expect(await $.session.receive(peer('worker-2', 'PR #12 merged\nรอ review ข้อเดียว'))).toMatchObject({ text: expect.stringContaining('PR #12 merged') })
  // The same message again (one can arrive twice), a STATUS-only line and a session that is no worker add nothing.
  await $.session.receive(peer('worker-2', 'PR #12 merged\nรอ review ข้อเดียว'))
  await $.session.receive(peer('worker-2', 'ONSCOPE-STATUS {"id":"s9","worker":"worker-2","state":"busy","next":"x"}'))
  await $.session.receive(peer('stranger', 'hello', 13))
  expect(feedOf(w).map(f => [f.worker, f.seen])).toEqual([['worker-2', false], ['worker-3', false]])
  expect(feedOf(w)[1]?.text).not.toContain('ONSCOPE-STATUS')

  const ui = await $.ui.mount(pane('terminal'))
  const all = await texts(ui)
  expect(all).toContain('ข้อความ 2 ใหม่')
  const [first, second] = await rows(ui)
  expect(first?.text).toMatch(/● worker-2 10:16 +PR #12 merged$/)
  expect(second?.text).toMatch(/● worker-3 10:15 +เสร็จแล้ว PR https:\/\/github\.com\/acme\/shop\/pull\/55$/)
  expect(all).not.toContain('รอ review ข้อเดียว') // the first line only, until opened
  // Each worker's own colour, the same on the board's card.
  const palette = ['#FFB547', '#9BE07A', '#7CC8FF', '#D9B8FF', '#FF8A5C', '#5FD4C4', '#F2E38B', '#FF9FC8']
  expect(await nameIn(ui, 'worker-2')).toBe(nameColor('worker-2', palette))
  expect(nameColor('worker-2', palette)).not.toBe(nameColor('worker-3', palette))
  expect((await ui.findAll({ key: 'row-worker-3' }))[0]).toBeDefined()

  // A press opens the whole message and marks it seen.
  await ui.press({ key: first!.key! })
  expect(await texts(ui)).toContain('รอ review ข้อเดียว')
  expect(await texts(ui)).toContain('ข้อความ 1 ใหม่')
  expect((await rows(ui))[0]?.text).not.toContain('●')
  expect(feedOf(w).map(f => f.seen)).toEqual([true, false])
  await ui.press({ key: 'feed-seen' })
  expect(await texts(ui)).not.toMatch(/ข้อความ \d+ ใหม่/)
  expect(await ui.findAll({ key: 'feed-seen' })).toHaveLength(0)
  expect(feedOf(w).every(f => f.seen)).toBe(true)
  // A newer message is new again, and goes on top.
  await w.clock.advance(60_000)
  await $.session.receive(peer('worker-3', 'แก้ตาม review แล้ว'))
  expect((await rows(ui))[0]?.text).toMatch(/● worker-3 10:17 +แก้ตาม review แล้ว$/)
  await ui.unmount()
})

test('an @worker reply from the owner marks only that worker\'s messages seen', async ($, on) => {
  const done = thread('thread:refund-flow', 'x').replace('**Check:** ⏳', '**Check:** ✅ done').replace('status: in-progress', 'status: done')
  const w = world(on, { ...workers(), ...threads(), [`${DATA}/domains/shop-demo/threads/refund-flow.md`]: { text: done, mtimeMs: NOW - 60_000 } }, { idle: true, cmux: true, agents: AGENTS.map(a => (a.sessionId === 'sess-w2' ? { ...a, status: 'idle', state: undefined } : a)) })
  await $.session.start(START)
  await $.session.receive(peer('worker-2', 'merge แล้ว'))
  await $.session.receive(peer('worker-3', 'กำลังทำต่อ'))
  expect(await $.prompt.submit(typed('@worker-2 ปิดได้เลย'))).toEqual({ drop: 'onscope: ส่งให้ worker-2 แล้ว' })
  expect(feedOf(w).map(f => [f.worker, f.seen])).toEqual([['worker-3', false], ['worker-2', true]])
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toContain('ข้อความ 1 ใหม่')
  await ui.unmount()
})

test('a pane answer to a worker\'s question marks only that worker\'s messages seen', async ($, on) => {
  const w = world(on, { ...workers(), ...asking('ใช้คลิปรีวิวเดิมหรือถ่ายใหม่? [คลิปเดิม | ถ่ายใหม่]') }, { idle: true, cmux: true })
  await $.session.start(START)
  await $.session.receive(peer('worker-3', 'ถามไว้ในการ์ดแล้ว'))
  await $.session.receive(peer('worker-2', 'กำลังทำต่อ'))
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  expect(woke(w)).toEqual(['ถ่ายใหม่'])
  expect(feedOf(w).map(f => [f.worker, f.seen])).toEqual([['worker-2', false], ['worker-3', true]])
  expect(await texts(ui)).toContain('ข้อความ 1 ใหม่')
  await ui.unmount()
})

test('no message yet: no ข้อความ box', async ($, on) => {
  world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await label(ui, 'feed-seen')).toBeUndefined()
  expect(await texts(ui)).not.toContain('จาก worker ใหม่สุดก่อน')
  await ui.unmount()
})
