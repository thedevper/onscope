import { expect } from 'claude-code/testing'
import type { On } from 'claude-code'
import { textOf, typed,
  CONFIG, DATA, QUEUE, NOW, NONCE, CLONE, test, request, workers, oldWorkers, thread, threads, AGENTS, world, woke,
  pane, SURFACES, START, MASTER_CMD, texts, buttons, label, asking, sends, missPolls, flat, WAKE_FAILS, journal, OLD,
  stale, rowOf, stallToasts, PID, said, peer, stored, DONE, doneAsking, asks, before, eventsOfKind, limitLine,
} from './helpers/master-pane-world'


test('a failed claude agents listing is no missed poll: reopen waits for good listings', async ($, on) => {
  const list = JSON.parse(workers()[`${DATA}/workers.json`].text).workers.slice(0, 1)
  const old = thread('thread:old', 'old work', 'keep the old bucket? [keep it | delete it]').replace('session: sess-x', 'session: sess-gone')
  const w = world(on, { ...workers(list), ...threads(), [`${DATA}/domains/shop-demo/threads/old.md`]: { text: old, mtimeMs: NOW - 60_000 } }, { idle: true, cmux: true })
  await $.session.start(START)
  w.live.agents = 'not a list'
  await missPolls(w, 20)
  const ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).not.toContain('reopen-thread:old')
  await ui.unmount()
})

test('reopen opens nothing while the session list cannot be read', async ($, on) => {
  const list = JSON.parse(workers()[`${DATA}/workers.json`].text).workers.slice(0, 1)
  const old = thread('thread:old', 'old work', 'keep the old bucket? [keep it | delete it]').replace('session: sess-x', 'session: sess-gone')
  const w = world(on, { ...workers(list), ...threads(), [`${DATA}/domains/shop-demo/threads/old.md`]: { text: old, mtimeMs: NOW - 60_000 } }, { idle: true, cmux: true })
  await $.session.start(START)
  await missPolls(w)
  const ui = await $.ui.mount(pane('terminal'))
  w.live.agents = 'not a list'
  // Inside the minute the last good list is kept, and after it the error shows: refused both times.
  for (const step of [6_000, 61_000]) {
    await w.clock.advance(step)
    await ui.press({ key: 'reopen-thread:old' })
    expect(w.runs.some(r => r[0] === 'cmux' && r[1] === 'new-workspace')).toBe(false)
    expect(w.toasts.at(-1)).toContain('อ่านรายการ session ไม่ได้')
  }
  await ui.unmount()
})

test('the same question from two workers is one card; the pick goes to both', async ($, on) => {
  const q = 'ใช้ Postgres 16 ทั้งสอง repo ไหม? [ใช้ 16 (แนะนำ) | อยู่ 14 ไปก่อน]'
  const w = world(on, { ...workers(), ...threads(),
    [`${DATA}/domains/shop-demo/threads/refund-flow.md`]: { text: thread('thread:refund-flow', 'refund', q), mtimeMs: NOW - 60_000 },
    [`${DATA}/domains/shop-demo/threads/checkout.md`]: { text: thread('thread:checkout', 'checkout', q), mtimeMs: NOW - 60_000 },
  }, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const all = (await texts(ui)).replace(/\s+/g, ' ')
  expect(all).toContain('รอคุณ 1')
  expect(all).toMatch(/worker-2, worker-3 \? ใช้ Postgres 16/)
  await ui.press({ key: 'ans-worker-2-0' })
  expect(sends(w)).toEqual(['ใช้ 16 (แนะนำ)', 'ใช้ 16 (แนะนำ)'])
  await ui.unmount()
})

test('haiku suggests two questions are one decision; joined by the owner, one pick answers both', async ($, on) => {
  const w = world(on, { ...workers(), ...threads(),
    [`${DATA}/domains/shop-demo/threads/refund-flow.md`]: { text: thread('thread:refund-flow', 'refund', 'อัปเกรด Postgres เป็น 16 ไหม? [อัปเกรด | ไม่]'), mtimeMs: NOW - 60_000 },
    [`${DATA}/domains/shop-demo/threads/checkout.md`]: { text: thread('thread:checkout', 'checkout', 'ใช้ DB เวอร์ชันใหม่ด้วยไหม? [ใช้ | ไม่ใช้]'), mtimeMs: NOW - 60_000 },
  }, { idle: true, cmux: true })
  const asks: string[] = []
  on('model.complete', (_, e) => { asks.push(String(e.prompt)); return { value: { isAnswered: true, text: '[[0, 1]]', usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await texts(ui)
  const all = (await texts(ui)).replace(/\s+/g, ' ')
  expect(asks.length).toBe(1)
  expect(all).toContain('≈ เรื่องเดียวกับคำถามของ worker-3')
  expect(all).toContain('รอคุณ 2')
  await ui.press({ key: 'join-worker-2-0' })
  expect((await texts(ui)).replace(/\s+/g, ' ')).toContain('รอคุณ 1')
  await ui.press({ key: 'ans-worker-2-0' })
  expect(sends(w)).toEqual(['อัปเกรด', 'อัปเกรด Postgres เป็น 16 ไหม? → อัปเกรด'])
  await ui.unmount()
})

// #889: haiku may name a pair from the same worker though the prompt asks for different workers; such a pair is never
// offered as a merge. The reply names every same-worker pair in the list, whatever order the questions come in.
test('a merge pair haiku names from one worker is never offered', async ($, on) => {
  world(on, { ...workers(), ...threads(),
    [`${DATA}/domains/shop-demo/threads/refund-flow.md`]: { text: thread('thread:refund-flow', 'refund', 'อัปเกรด Postgres เป็น 16 ไหม? [อัปเกรด | ไม่]'), mtimeMs: NOW - 60_000 },
    [`${DATA}/domains/shop-demo/threads/checkout.md`]: { text: thread('thread:checkout', 'checkout', 'ใช้ DB เวอร์ชันใหม่ด้วยไหม? [ใช้ | ไม่ใช้] ;; ย้าย DB วันไหน? [จันทร์ | ศุกร์]'), mtimeMs: NOW - 60_000 },
  }, { idle: true, cmux: true })
  const named: string[][] = []
  on('model.complete', (_, e) => {
    const rows = [...String(e.prompt).matchAll(/^(\d+)\. \[([^\]]+)\]/gm)].map(m => ({ i: Number(m[1]), worker: m[2]! }))
    const same = rows.flatMap(a => rows.filter(b => b.i > a.i && b.worker === a.worker).map(b => [a.i, b.i]))
    named.push(...same.map(p => p.map(i => rows[i]!.worker)))
    return { value: { isAnswered: true, text: JSON.stringify(same), usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } }
  })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await texts(ui)
  const all = (await texts(ui)).replace(/\s+/g, ' ')
  expect(named).toEqual([['worker-3', 'worker-3']])
  expect(all).toContain('รอคุณ 3')
  expect(all).not.toContain('≈ เรื่องเดียวกับ')
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key).filter(k => /^join-/.test(k ?? ''))).toEqual([])
  await ui.unmount()
})

test('a waiting line of [] alone asks nothing: no card, no รอคุณ', async ($, on) => {
  world(on, { ...workers(), ...asking('[]') }, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const keys = (await ui.findAll({ type: 'Button' })).map(b => b.key).filter(k => /^ans-/.test(k ?? ''))
  expect(keys).toEqual([])
  expect(await texts(ui)).toContain('ไม่มีอะไรรอคุณ')
  await ui.unmount()
})

test('an open question ending in [] gets no ขอตัวเลือก', async ($, on) => {
  world(on, { ...workers(), ...asking('ราคาส่งฟรีเริ่มที่เท่าไร []') })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const keys = (await ui.findAll({ type: 'Button' })).map(b => b.key).filter(k => /^ans-/.test(k ?? ''))
  expect(keys).toEqual(['ans-worker-3-no', 'ans-worker-3-later', 'ans-worker-3-other'])
  await ui.unmount()
})

// C1.2 (owner 2026-11-05: "I answer in the pane and get session not found"): an answer whose wake fails is kept,
// shown as ยังไม่ถึง with ส่งซ้ำ and ยกเลิกคำตอบ, and sent once by itself at a later poll.
const sendsOf = (w: { delivered: string[] }, text: string) => w.delivered.filter(t => t === text)
test('a queued set of answers goes out as its one message, once, when the wake works again', async ($, on) => {
  const w = world(on, { ...workers(), ...asking('ใช้คลิปเดิมไหม? [คลิปเดิม | ถ่ายใหม่] ;; ลงวันไหน? [จันทร์ | ศุกร์]') }, { agents: [AGENTS[0]] })
  w.live.wakeOuts = [WAKE_FAILS]
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  await ui.press({ key: 'ans-worker-3-1-1' })
  await w.clock.advance(2_000) // a failed wake reads the listing again, a second apart
  expect(await texts(ui)).toContain('ยังไม่ถึง worker-3')
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(sends(w)).toEqual(['คำตอบทุกข้อ (2): 1. ใช้คลิปเดิมไหม? → คลิปเดิม ;; 2. ลงวันไหน? → ศุกร์ (กดใน master pane เมื่อ 10:15)'])
  await ui.unmount()
})

test('ทิ้ง while a kept answer\'s send is under way: nothing is sent, nothing comes back as unseen', async ($, on) => {
  const w = world(on, { ...workers(), ...asking('ใช้คลิปรีวิวเดิมหรือถ่ายใหม่? [คลิปเดิม | ถ่ายใหม่]') }, { agents: [AGENTS[0]] })
  w.live.wakeOuts = [WAKE_FAILS]
  w.live.transcript = ''
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  await w.clock.advance(2_000)
  // The owner presses ทิ้ง while the poll reads the transcript size, between the lookup and the send.
  let pressed = false
  w.live.onStat = async path => {
    if (pressed || !path.endsWith('/sess-w3.jsonl')) return
    pressed = true
    await ui.press({ key: 'unqueue-worker-3' })
  }
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(pressed).toBe(true)
  expect(sendsOf(w, 'ถ่ายใหม่')).toEqual([])
  expect(await texts(ui)).not.toContain('ยังไม่ถึง worker-3')
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toContain('ans-worker-3-0')
  await ui.unmount()
})

test('ส่งซ้ำ on a queued answer tries again and keeps it; ทิ้ง drops it and the question can be answered again', async ($, on) => {
  const w = world(on, { ...workers(), ...asking('ใช้คลิปรีวิวเดิมหรือถ่ายใหม่? [คลิปเดิม | ถ่ายใหม่]') }, { agents: [AGENTS[0]] })
  w.live.wakeOuts = [WAKE_FAILS, WAKE_FAILS]
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  await w.clock.advance(2_000)
  await ui.press({ key: 'resend-worker-3' })
  await w.clock.advance(2_000)
  expect(w.live.wakes).toHaveLength(2)
  expect(sendsOf(w, 'ถ่ายใหม่')).toEqual([])
  expect(w.toasts.at(-1)).toMatch(/คำตอบยังเก็บไว้/)
  // Kept across a reload of the pane (the store).
  await ui.unmount()
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toContain('ยังไม่ถึง worker-3')
  await ui.press({ key: 'unqueue-worker-3' })
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toContain('ans-worker-3-0')
  // Dropped: the poll sends it nothing.
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(sendsOf(w, 'ถ่ายใหม่')).toEqual([])
  await ui.unmount()
})

test('an [อนุมัติ] question is labelled so, and its choice wakes the worker the same way, as a user message', async ($, on) => {
  const w = world(on, { ...workers(), ...asking('[อนุมัติ] push main ไป repo ใหม่ได้ไหม [push เลย ทั้ง main และ branch | รอก่อน ยังไม่ push]') }, { idle: true, cmux: true })
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount(pane(surface))
    const all = (await texts(ui)).replace(/\s+/g, ' ')
    for (const want of ['worker-3 อนุมัติ push main ไป repo ใหม่ได้ไหม', 'push เลย ทั้ง main และ branch', 'รอก่อน ยังไม่ push']) expect(all).toContain(want)
    expect(all).not.toContain('[อนุมัติ]')
    await ui.unmount()
  }
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  expect(woke(w)).toEqual(['push เลย ทั้ง main และ branch'])
  expect(w.sends).toEqual([])
  await ui.unmount()
})

test('an answer an older pane kept for a terminal worker from 0.3.10 or before is copied once by the poll, said, and kept no more', async ($, on) => {
  const w = world(on, { ...oldWorkers(), ...asking('push ได้ไหม [push เลย | รอก่อน]') }, { agents: [AGENTS[0]] })
  w.store.set('masterPaneAnswered', [['worker-3\npush ได้ไหม', { text: 'รอก่อน', at: NOW - 60_000, seen: false, queued: true }]])
  await $.session.start(START)
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(w.copies).toEqual(['รอก่อน'])
  expect(w.toasts.some(t => /worker-3 เป็น worker แบบ terminal จาก onscope รุ่นก่อน 0\.3\.11.*คัดลอกคำตอบที่ค้างไว้แล้ว/.test(t))).toBe(true)
  expect(w.live.wakes).toEqual([])
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toContain('ยังไม่ถึง')
  await ui.unmount()
})

// Master review 4: deliverQueued left out the adopted flag, so the poll said nothing (or a loose session's words).
test('an answer kept for a worker the master then adopted, its session closed, is copied once by the poll with the adopted why', async ($, on) => {
  const w = adoptedWorld(on, 'push ได้ไหม [push เลย | รอก่อน]', [AGENTS[0]])
  w.store.set('masterPaneAnswered', [['worker-3\npush ได้ไหม', { text: 'รอก่อน', at: NOW - 60_000, seen: false, queued: true }]])
  await $.session.start(START)
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(w.copies).toEqual(['รอก่อน'])
  expect(w.toasts.some(t => /worker-3 เป็น session ของคุณที่ master รับเป็น worker และตอนนี้ปิดอยู่.*คัดลอกคำตอบที่ค้างไว้แล้ว/.test(t))).toBe(true)
  expect(w.toasts.join('\n')).not.toMatch(/ไม่ใช่ background worker|หา session ของ/)
  expect(w.live.wakes).toEqual([])
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toContain('ยังไม่ถึง')
  await ui.unmount()
})

test('an answer kept for an adopted worker whose session is open is handed over by the poll', async ($, on) => {
  const w = adoptedWorld(on, 'push ได้ไหม [push เลย | รอก่อน]')
  w.store.set('masterPaneAnswered', [['worker-3\npush ได้ไหม', { text: 'รอก่อน', at: NOW - 60_000, seen: false, queued: true, approval: false }]])
  await $.session.start(START)
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(w.sends).toEqual([{ to: 'sess-w3', text: expect.stringMatching(/^ONSCOPE-ANSWER [0-9a-f-]{36} /) }])
  expect(w.handed).toEqual([{ to: 'sess-w3', text: 'รอก่อน (กดใน master pane เมื่อ 10:14)' }])
  expect(w.copies).toEqual([])
  expect(w.live.wakes).toEqual([])
  expect(w.toasts.at(-1)).toMatch(/ส่งคำตอบที่ค้างไว้ให้ worker-3 แล้ว/)
})

test('an approval kept for an adopted worker whose session is open is handed over by the poll, never copied', async ($, on) => {
  const w = adoptedWorld(on, 'push ได้ไหม [push เลย | รอก่อน]')
  w.store.set('masterPaneAnswered', [['worker-3\npush ได้ไหม', { text: 'push เลย', at: NOW - 60_000, seen: false, queued: true }]])
  await $.session.start(START)
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(w.sends).toEqual([{ to: 'sess-w3', text: expect.stringMatching(/^ONSCOPE-ANSWER [0-9a-f-]{36} /) }])
  expect(w.handed).toEqual([{ to: 'sess-w3', text: 'push เลย' }])
  expect(w.copies).toEqual([])
})

test('a choice for a terminal worker from 0.3.10 or before is copied with one line saying why; nothing is sent or kept', async ($, on) => {
  const w = world(on, { ...oldWorkers(), ...asking('push ได้ไหม [push เลย | รอก่อน]') })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  expect(w.copies).toEqual(['รอก่อน'])
  expect(w.sends).toEqual([])
  expect(w.live.wakes).toEqual([])
  expect(w.toasts.at(-1)).toMatch(/^onscope: worker-3 เป็น worker แบบ terminal จาก onscope รุ่นก่อน 0\.3\.11.*แล้วกด ปิด worker คัดลอกคำตอบแล้ว/)
  expect(await texts(ui)).not.toContain('ยังไม่ถึง')
  await ui.unmount()
})

// An open session of the owner's that worker.mjs --adopt registered (kind "adopted"): never woken nor stopped, so an
// answer with no approval in it goes to it as a cross-session message, and an approval is copied for the owner to give
// there (owner 2026-11-16: the master hands new work only to a registered worker, an adopted one included).
const adoptedWorld = (on: On, waiting: string, agents: unknown[] = [AGENTS[0], { ...AGENTS[1], kind: 'interactive', name: 'mbp-own', status: 'idle', state: 'idle' }], o: { olderTarget?: boolean; undelivered?: boolean } = {}) => {
  const list = JSON.parse(workers()[`${DATA}/workers.json`].text).workers
  list[1] = { ...list[1], kind: 'adopted' }
  return world(on, { ...workers(list), ...asking(waiting) }, { idle: true, cmux: true, agents, ...o })
}

test('an answer for an adopted worker is handed over to its open session; nothing is woken or kept', async ($, on) => {
  const w = adoptedWorld(on, 'push ได้ไหม [push เลย | รอก่อน]')
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  expect(w.sends).toEqual([{ to: 'sess-w3', text: expect.stringMatching(/^ONSCOPE-ANSWER [0-9a-f-]{36} /) }])
  expect(w.handed).toEqual([{ to: 'sess-w3', text: 'push เลย' }])
  expect(w.live.wakes).toEqual([])
  expect(w.live.stops).toEqual([])
  expect(w.copies).toEqual([])
  expect(w.toasts.at(-1)).toMatch(/ส่งคำตอบถึง worker-3 แล้ว เข้าเป็นข้อความของคุณใน session นั้น \(session ของคุณที่ master รับเป็น worker\): push เลย/)
  await ui.unmount()
})

test('an approval for an adopted worker is handed over to its open session as the owner\'s own prompt', async ($, on) => {
  const w = adoptedWorld(on, '[อนุมัติ] push main ได้ไหม [push เลย | รอก่อน]')
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  expect(w.sends).toEqual([{ to: 'sess-w3', text: expect.stringMatching(/^ONSCOPE-ANSWER [0-9a-f-]{36} /) }])
  expect(w.handed).toEqual([{ to: 'sess-w3', text: 'push เลย' }])
  expect(w.live.wakes).toEqual([])
  expect(w.copies).toEqual([])
  await ui.unmount()
})

const w3Closed = (on: On, waiting: string, olderTarget = false) => {
  const w = adoptedWorld(on, waiting, [AGENTS[0]], { olderTarget })
  Object.assign(w.files, {
    [`${CONFIG}/projects/-work-w3/sess-w3.jsonl`]: { text: '{"type":"user","cwd":"/work/w3"}\n', mtimeMs: NOW - 60_000 },
    '/work/w3/.git': { text: 'gitdir: /work/repo/.git/worktrees/w3', mtimeMs: NOW - 60_000 }, // its folder is still there
    '/usr/local/bin/claude': { text: '#!/bin/sh', mtimeMs: NOW },
  })
  return w
}
const resumed = (w: ReturnType<typeof world>) => { const a = w.runs.find(r => r[0] === 'cmux' && r[1] === 'new-workspace') ?? []; return a[a.indexOf('--command') + 1] }

// Closed: the session is resumed in the owner's terminal with the answer as its first prompt, the owner's own words.
test('an answer for an adopted worker whose session is closed reopens it with the answer as its first prompt', async ($, on) => {
  const w = w3Closed(on, 'push ได้ไหม [push เลย | รอก่อน]')
  await $.session.start(START)
  await missPolls(w)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  expect(resumed(w)).toBe("'/usr/local/bin/claude' --permission-mode bypassPermissions --resume 'sess-w3' 'push เลย'")
  expect(w.sends).toEqual([])
  expect(w.copies).toEqual([])
  expect(w.live.wakes).toEqual([])
  expect(w.toasts.at(-1)).toMatch(/เปิด session sess-w3 กลับมาแล้ว พร้อมคำตอบของคุณใน \/work\/w3/)
  expect(Object.keys(w.files).filter(p => p.includes('/deliveries/'))).toEqual([])
  expect(await texts(ui)).not.toContain('ยังไม่ถึง')
  await ui.unmount()
})

// Listed again only in reopen's fresh listing, and the handover there is not taken: the answer is copied, never
// dropped behind a focus.
test('an answer for a closed adopted session found running at the press, whose handover is not taken, is copied', async ($, on) => {
  const w = w3Closed(on, 'push ได้ไหม [push เลย | รอก่อน]', true)
  await $.session.start(START)
  await missPolls(w)
  const ui = await $.ui.mount(pane('terminal'))
  w.live.agents = [AGENTS[0], { ...AGENTS[1], kind: 'interactive', name: 'mbp-own', status: 'idle', state: 'idle' }]
  await ui.press({ key: 'ans-worker-3-0' })
  await w.clock.advance(5_000) // no ack in HANDOVER_ACK_MS
  expect(w.sends.map(x => x.text)).toEqual([expect.stringMatching(/^ONSCOPE-ANSWER /)])
  expect(resumed(w)).toBeUndefined()
  expect(w.copies).toEqual(['push เลย'])
  expect(w.toasts.at(-1)).toMatch(/session sess-w3 เปิดอยู่แล้วแต่รับคำตอบจาก pane ไม่ได้ คัดลอกคำตอบแล้ว/)
  await ui.unmount()
})

// A handover waits up to 5 s for its ack: a second press meanwhile is refused, not a second owner's prompt.
test('a second press on a question while its handover waits for the ack hands over nothing more', async ($, on) => {
  const w = adoptedWorld(on, '[อนุมัติ] push main ได้ไหม [push เลย | รอก่อน]', undefined, { olderTarget: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  await ui.press({ key: 'ans-worker-3-1' })
  expect(w.toasts.at(-1)).toContain('คำสั่งก่อนหน้าของคำขอนี้ยังทำอยู่')
  await w.clock.advance(5_000) // no ack in HANDOVER_ACK_MS
  expect(w.sends.map(x => x.text)).toEqual([expect.stringMatching(/^ONSCOPE-ANSWER /)])
  expect(w.copies).toEqual(['push เลย'])
  await ui.unmount()
})

// An older onscope takes no handover, so the reply goes as a plain message, which cannot answer the approval it
// does not name: said so, not a bare "sent".
test('an @worker reply sent as a plain message to an adopted worker with an open approval says it cannot approve', async ($, on) => {
  const w = adoptedWorld(on, '[อนุมัติ] push main ได้ไหม [push เลย | รอก่อน]', undefined, { olderTarget: true })
  await $.session.start(START)
  const r = $.prompt.submit(typed('@worker-3 เช็ค CI ด้วย'))
  await w.clock.advance(5_000) // no ack in HANDOVER_ACK_MS
  expect(await r).toEqual({ drop: expect.stringMatching(/^onscope: ส่งให้ worker-3 แล้ว แต่ session ของ worker-3 ใช้ onscope รุ่นเก่า.*ใช้อนุมัติคำขอที่ค้างอยู่ไม่ได้$/) })
  expect(w.sends.map(x => x.text)).toEqual([expect.stringMatching(/^ONSCOPE-ANSWER /), 'เช็ค CI ด้วย'])
})

// The resumed session may write the answer while its view still opens: the answer is looked for from the press on.
test('an answer a reopened adopted session writes while its view still opens counts as arrived', async ($, on) => {
  const w = w3Closed(on, 'push ได้ไหม [push เลย | รอก่อน]')
  await $.session.start(START)
  await missPolls(w)
  const pressed = w.clock.now()
  const ui = await $.ui.mount(pane('terminal'))
  w.live.viewLag = 3_000
  await ui.press({ key: 'ans-worker-3-0' })
  expect(resumed(w)).toMatch(/'push เลย'$/)
  // Written 1 s into the 3 s the view took; the session is listed running again.
  const said = JSON.stringify({ type: 'user', timestamp: new Date(pressed + 1_000).toISOString(), message: { content: 'push เลย' } })
  w.files[`${CONFIG}/projects/-work-w3/sess-w3.jsonl`] = { text: `{"type":"user","cwd":"/work/w3"}\n${said}\n`, mtimeMs: pressed + 1_000 }
  w.live.transcript = `${said}\n`
  w.live.agents = [AGENTS[0], { ...AGENTS[1], kind: 'interactive', name: 'mbp-own', status: 'idle', state: 'idle' }]
  await w.clock.advance(7_000)
  expect(eventsOfKind(w, 'transcript.check').filter(e => e.what === 'answer').map(e => e.found)).toEqual([true])
  await ui.unmount()
})

// An approval's first prompt goes with a `.taken` record, so that session's confirm gate can match it.
test('an approval for an adopted worker whose session is closed reopens it with the answer and a taken record for it', async ($, on) => {
  const w = w3Closed(on, '[อนุมัติ] push main ได้ไหม [push เลย | รอก่อน]')
  await $.session.start(START)
  await missPolls(w)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  expect(resumed(w)).toMatch(/--resume 'sess-w3' 'push เลย'$/)
  const recs = Object.entries(w.files).filter(([p]) => /\/deliveries\/[0-9a-f-]{36}\.taken$/.test(p))
  expect(recs.map(([, f]) => JSON.parse((f as { text: string }).text))).toEqual([{ v: 1, to: 'sess-w3', text: 'push เลย', at: expect.any(Number), by: 'master-pane' }])
  expect(w.copies).toEqual([])
  await ui.unmount()
})

// fish reads \' as an escape inside single quotes: an answer with a backslash never goes on the resume line.
test('an answer with a backslash for a closed adopted session is not put on the resume line', async ($, on) => {
  const w = w3Closed(on, "push ได้ไหม [ok\\'; touch /tmp/x # | รอก่อน]")
  await $.session.start(START)
  await missPolls(w)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  expect(resumed(w)).toBeUndefined()
  expect(w.toasts.at(-1)).toMatch(/คำตอบนี้มี \\ ซึ่ง shell บางตัว \(fish\)/)
  expect(Object.keys(w.files).filter(p => p.includes('/deliveries/'))).toEqual([])
  await ui.unmount()
})
test('an answer starting with - for a closed adopted session is not put on the resume line', async ($, on) => {
  const w = w3Closed(on, 'push ได้ไหม [--dangerously-skip-permissions | รอก่อน]')
  await $.session.start(START)
  await missPolls(w)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  expect(resumed(w)).toBeUndefined()
  expect(w.toasts.at(-1)).toMatch(/คำตอบนี้ขึ้นต้นด้วย - ซึ่ง claude อ่านเป็นตัวเลือกคำสั่ง/)
  await ui.unmount()
})

// The receiving side: a session's own onscope takes a handover addressed to it and submits the text as the owner's prompt.
const handover = (w: ReturnType<typeof world>, nonce: string, rec: object) => (w.files[`${DATA}/deliveries/${nonce}.json`] = { text: JSON.stringify(rec), mtimeMs: NOW })
const N = '0f8fad5b-d9cb-469f-a165-70867728950e'
// The receiver's worker: its own session in workers.json (an adopted worker), or none (a loose session).
for (const [what, list, worker] of [
  ['an adopted worker', [{ name: 'worker-9', kind: 'adopted', session: 'sess-master', master: 'm-1' }], 'worker-9'],
  ['a loose session', undefined, null],
] as const) {
  test(`a handover addressed to this session (${what}) is taken: its record renamed taken, its delivery line written, its text submitted as the owner's prompt, then removed`, async ($, on) => {
    const w = world(on, { ...workers(list && [...list]), ...threads() })
    const submitted: unknown[] = []
    // What safety-confirm will read when this prompt reaches its hook: the delivery line is there before the submit.
    const deliveries = `${DATA}/pane-deliveries.jsonl`
    const seen: (string | undefined)[] = []
    on('prompt.submit', (_, e) => (submitted.push(e), seen.push(textOf(w.files[deliveries])), { text: e.text }))
    await $.session.start(START)
    w.files[deliveries] = { text: '{"earlier":1}\n', mtimeMs: NOW }
    handover(w, N, { v: 1, to: 'sess-master', text: 'push เลย', at: NOW, by: 'master-pane' })
    const r = await $.session.receive(peer('mbp-own', `ONSCOPE-ANSWER ${N} (an answer from the onscope master pane)`, 13))
    expect(r).toEqual({ consumed: expect.stringMatching(/submitted as the owner's prompt/) })
    await w.clock.advance(10)
    expect(submitted).toEqual([expect.objectContaining({ text: 'push เลย', origin: expect.objectContaining({ asUser: true }) })])
    const line = { at: new Date(NOW).toISOString(), session: 'sess-master', text: 'push เลย', worker, by: 'pane' }
    expect(seen).toEqual([`{"earlier":1}\n${JSON.stringify(line)}\n`])
    expect(w.runs.find(x => x[0] === '/bin/sh' && x[4] === deliveries)?.[2]).toMatch(/^umask 077 .*cat >> /)
    expect(w.runs).toContainEqual(['/bin/mv', `${DATA}/deliveries/${N}.json`, `${DATA}/deliveries/${N}.taken`])
    expect(Object.keys(w.files).filter(p => p.includes('/deliveries/'))).toEqual([])
  })
}

test('a handover whose delivery line cannot be written is still submitted', async ($, on) => {
  const w = world(on, { ...workers(), ...threads() })
  const submitted: unknown[] = []
  on('prompt.submit', (_, e) => (submitted.push(e), { text: e.text }))
  await $.session.start(START)
  w.live.failPaths.add(`${DATA}/pane-deliveries.jsonl`)
  handover(w, N, { v: 1, to: 'sess-master', text: 'push เลย', at: NOW, by: 'master-pane' })
  expect(await $.session.receive(peer('mbp-own', `ONSCOPE-ANSWER ${N} (an answer from the onscope master pane)`, 13))).toEqual({ consumed: expect.any(String) })
  await w.clock.advance(10)
  expect(submitted).toEqual([expect.objectContaining({ text: 'push เลย' })])
  expect(w.files[`${DATA}/pane-deliveries.jsonl`]).toBeUndefined()
})

test('a handover for another session, past its window or with no record is passed on, never submitted', async ($, on) => {
  const w = world(on, { ...workers(), ...threads() })
  const submitted: unknown[] = []
  on('prompt.submit', (_, e) => (submitted.push(e), { text: e.text }))
  await $.session.start(START)
  const line = (n: string) => peer('mbp-own', `ONSCOPE-ANSWER ${n} (an answer from the onscope master pane)`, 13)
  handover(w, N, { v: 1, to: 'sess-other', text: 'push เลย', at: NOW, by: 'master-pane' })
  expect(JSON.stringify(await $.session.receive(line(N)))).not.toContain('consumed')
  handover(w, N, { v: 1, to: 'sess-master', text: 'push เลย', at: NOW - 61_000, by: 'master-pane' })
  expect(JSON.stringify(await $.session.receive(line(N)))).not.toContain('consumed')
  expect(JSON.stringify(await $.session.receive(line('1f8fad5b-d9cb-469f-a165-70867728950e')))).not.toContain('consumed')
  await w.clock.advance(10)
  expect(submitted).toEqual([])
  expect(w.runs.some(r => r[0] === '/bin/mv' && r[1]?.includes('/deliveries/'))).toBe(false)
  expect(w.files[`${DATA}/pane-deliveries.jsonl`]).toBeUndefined()
})

test('อื่นๆ on an adopted worker\'s open approval puts @worker question → in the box, and the reply is handed over as the owner\'s prompt', async ($, on) => {
  const w = adoptedWorld(on, '[อนุมัติ] push main ได้ไหม [push เลย | รอก่อน]')
  const passed: string[] = []
  on('prompt.submit', (_, e) => (passed.push(e.text), { text: e.text }))
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-other' })
  expect(w.copies).toEqual([])
  expect(w.fills.at(-1)).toMatch(/^@worker-3 .*push main ได้ไหม → $/)
  const r = await $.prompt.submit(typed(`${w.fills.at(-1)}push เลย`))
  expect(r).toEqual({ drop: 'onscope: ส่งให้ worker-3 แล้ว' })
  expect(passed).toEqual([])
  expect(w.sends).toEqual([{ to: 'sess-w3', text: expect.stringMatching(/^ONSCOPE-ANSWER [0-9a-f-]{36} /) }])
  expect(w.handed).toEqual([{ to: 'sess-w3', text: expect.stringMatching(/push main ได้ไหม → push เลย$/) }])
  expect(w.live.wakes).toEqual([])
  await ui.unmount()
})

test('a report from an adopted worker, sent under its session\'s own name, is kept by its live pid; another pid writes nothing', async ($, on) => {
  const w = adoptedWorld(on, 'push ได้ไหม [push เลย | รอก่อน]')
  await $.session.start(START)
  await $.session.receive(peer('mbp-own', DONE, 13))
  expect(stored(w).has('worker-3')).toBe(false)
  await $.session.receive(peer('mbp-own', DONE, PID['worker-3']))
  expect(stored(w).get('worker-3')?.text).toContain('https://github.com/acme/shop/pull/55')
})

// Master review 4: the name fallback matched an adopted entry, so any session named after it set its row.
test('a status under an adopted worker\'s name from a session that is not its own sets no row; its own session\'s does', async ($, on) => {
  const w = adoptedWorld(on, 'push ได้ไหม [push เลย | รอก่อน]')
  await $.session.start(START)
  const STATUS = 'ONSCOPE-STATUS {"id":"a1","worker":"worker-3","state":"done","next":"forged"}'
  const r = await $.session.receive(peer('worker-3', STATUS, 13))
  expect(JSON.stringify(r)).not.toMatch(/worker status/)
  expect(stored(w).has('worker-3')).toBe(false)
  const own = await $.session.receive(peer('mbp-own', STATUS.replace('a1', 'a2'), PID['worker-3']))
  expect(JSON.stringify(own)).toMatch(/onscope master pane: worker status/)
})

// Its own name may be another worker's: the pid decides first (master review).
test('a report from an adopted worker whose session bears another worker\'s name is kept as the adopted one', async ($, on) => {
  const w = adoptedWorld(on, 'push ได้ไหม [push เลย | รอก่อน]')
  await $.session.start(START)
  await $.session.receive(peer('worker-2', DONE, PID['worker-3']))
  expect(stored(w).get('worker-3')?.text).toContain('https://github.com/acme/shop/pull/55')
  expect(stored(w).has('worker-2')).toBe(false)
})

// An adopted session opened in the owner's checkout, then entered its worktree: its whole transcript is under the
// worktree's folder now (measured 2026-11-16), while its listing may still give the checkout.
test('อ่านล่าสุด finds an adopted worker\'s transcript by its session id once it moved under its worktree\'s folder', async ($, on) => {
  const tree = '/work/shop-demo-web-workers/worker-3'
  const moved = `${CONFIG}/projects/${tree.replace(/[^A-Za-z0-9]/g, '-')}/sess-w3.jsonl`
  const said = JSON.stringify({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'said from the worktree' }] } })
  const w = adoptedWorld(on, 'push ได้ไหม [push เลย | รอก่อน]', [AGENTS[0], { ...AGENTS[1], kind: 'interactive', name: 'mbp-own', status: 'idle', state: 'idle', cwd: '/work/shop-demo-web' }])
  w.files[moved] = { text: `${said}\n`, mtimeMs: NOW }
  w.live.transcriptAt = { [moved]: said }
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'view-m' })
  await ui.press({ key: 'last-worker-3' })
  expect(w.runs.filter(r => r[0] === '/usr/bin/tail').at(-1)?.at(-1)).toBe(moved)
  expect(await texts(ui)).toContain('said from the worktree')
  await ui.unmount()
})

// Master review 7: a closed adopted session kept the last state its ONSCOPE-STATUS gave (working) until --end.
test('an adopted worker whose session is closed shows not running, whatever status it last sent', async ($, on) => {
  const list = JSON.parse(workers()[`${DATA}/workers.json`].text).workers
  list[1] = { ...list[1], kind: 'adopted' }
  const w = world(on, { ...workers(list), ...threads() }, { idle: true, cmux: true, agents: [AGENTS[0], { ...AGENTS[1], kind: 'interactive', name: 'mbp-own', status: 'idle', state: 'idle' }] })
  await $.session.start(START)
  await $.session.receive(peer('mbp-own', 'ONSCOPE-STATUS {"id":"c7","worker":"worker-3","state":"working","next":"push"}', PID['worker-3']))
  const ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).not.toContain('ไม่ได้รัน')
  w.live.agents = [AGENTS[0]]
  for (let i = 0; i < 8; i++) await w.clock.advance(5_000)
  expect(await rowOf(ui, 'worker-3')).toContain('ไม่ได้รัน')
  await ui.unmount()
})

// Master review 8: the limit check found the transcript by its cwd only, so an adopted worker's usage-limit stop was
// missed once its transcript moved under its worktree's folder.
test('an adopted worker stopped at the usage limit shows so once its transcript moved under its worktree\'s folder', async ($, on) => {
  const tree = '/work/shop-demo-web-workers/worker-3'
  const moved = `${CONFIG}/projects/${tree.replace(/[^A-Za-z0-9]/g, '-')}/sess-w3.jsonl`
  const stop = `${limitLine(NOW - 60_000, NOW + 600_000)}\n`
  const list = JSON.parse(workers()[`${DATA}/workers.json`].text).workers
  list[1] = { ...list[1], kind: 'adopted' }
  const w = world(on, { ...workers(list), ...threads() }, { idle: true, cmux: true, agents: [AGENTS[0], { ...AGENTS[1], kind: 'interactive', name: 'mbp-own', status: 'idle', state: 'idle', cwd: '/work/shop-demo-web' }] })
  w.files[moved] = { text: stop, mtimeMs: NOW }
  w.live.transcriptAt = { [moved]: stop }
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).toContain('หยุดที่ usage limit')
  await ui.unmount()
})

// Master review 7: only a hit was kept, so each อ่านล่าสุด on an adopted worker with no transcript listed every project
// folder again. A miss is kept for 30 s.
test('a transcript not found by session id is not looked for again for 30 s', async ($, on) => {
  const w = adoptedWorld(on, 'push ได้ไหม [push เลย | รอก่อน]', [AGENTS[0], { ...AGENTS[1], kind: 'interactive', name: 'mbp-own', status: 'idle', state: 'idle', cwd: '/work/shop-demo-web' }])
  w.files[`${CONFIG}/projects/-somewhere-else/other.jsonl`] = { text: '{}\n', mtimeMs: NOW }
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'view-m' })
  const scans = () => w.listed.filter(p => p === `${CONFIG}/projects`).length
  // The chip shows the transcript, then hides it: a pair of presses is one read.
  const read = async () => (await ui.press({ key: 'last-worker-3' }), await ui.press({ key: 'last-worker-3' }))
  await read()
  const first = scans()
  expect(first).toBeGreaterThan(0)
  await w.clock.advance(10_000)
  await read()
  expect(scans()).toBe(first)
  await w.clock.advance(25_000)
  await read()
  expect(scans()).toBeGreaterThan(first)
  await ui.unmount()
})

// Master review 3: the scan of every project folder ran for any worker whose transcript was not under its cwd.
test('อ่านล่าสุด looks a transcript up by session id for an adopted worker only, never for a background one', async ($, on) => {
  const elsewhere = `${CONFIG}/projects/-somewhere-else/sess-w3.jsonl`
  const said = JSON.stringify({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'said somewhere else' }] } })
  const w = world(on, { ...workers(), ...asking('push ได้ไหม [push เลย | รอก่อน]') }, { idle: true, cmux: true })
  w.files[elsewhere] = { text: `${said}\n`, mtimeMs: NOW }
  w.live.transcriptAt = { [elsewhere]: said }
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'view-m' })
  await ui.press({ key: 'last-worker-3' })
  expect(w.runs.filter(r => r[0] === '/usr/bin/tail').map(r => r.at(-1))).not.toContain(elsewhere)
  expect(await texts(ui)).not.toContain('said somewhere else')
  await ui.unmount()
})

// Master review 3: อื่นๆ on an adopted worker said it was "not a background worker or not bound".
// Master review 6: the registry was read once, so a worker adopted after that was never found by its pid.
test('a report from a worker adopted after the pane read the registry is kept: a miss reads it fresh once', async ($, on) => {
  const w = world(on, { ...workers(), ...asking('push ได้ไหม [push เลย | รอก่อน]') }, { idle: true, cmux: true, agents: [AGENTS[0], { ...AGENTS[1], kind: 'interactive', name: 'mbp-own', status: 'idle', state: 'idle' }] })
  await $.session.start(START)
  // The pane reads and keeps the registry with worker-3 not yet adopted.
  await $.session.receive(peer('mbp-own', 'hello', 13))
  const list = JSON.parse(textOf(w.files[`${DATA}/workers.json`]) ?? '').workers
  list[1] = { ...list[1], kind: 'adopted' }
  Object.assign(w.files, { [`${DATA}/workers.json`]: { ...workers(list)[`${DATA}/workers.json`], mtimeMs: NOW } })
  await $.session.receive(peer('mbp-own', DONE, PID['worker-3']))
  expect(stored(w).get('worker-3')?.text).toContain('https://github.com/acme/shop/pull/55')
})

test('อื่นๆ on an adopted worker\'s open session puts @worker question → in the master box, and the reply is handed over to that session', async ($, on) => {
  const w = adoptedWorld(on, 'push ได้ไหม [push เลย | รอก่อน]')
  const passed: string[] = []
  on('prompt.submit', (_, e) => (passed.push(e.text), { text: e.text }))
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-other' })
  expect(w.fills.at(-1)).toMatch(/^@worker-3 push ได้ไหม → $/)
  expect(w.copies).toEqual([])
  expect(w.toasts.join('\n')).not.toMatch(/ไม่ใช่ background worker/)
  const r = await $.prompt.submit(typed(`${w.fills.at(-1)}push เลย`))
  // Master review 5: sent as answerOne sends it, never the "pane ไม่ปลุก" toast.
  expect(r).toEqual({ drop: 'onscope: ส่งให้ worker-3 แล้ว' })
  expect(passed).toEqual([])
  expect(w.sends).toEqual([{ to: 'sess-w3', text: expect.stringMatching(/^ONSCOPE-ANSWER /) }])
  expect(w.handed).toEqual([{ to: 'sess-w3', text: 'push ได้ไหม → push เลย' }])
  expect(w.toasts.join('\n')).not.toMatch(/pane ไม่ปลุก/)
  expect(w.live.wakes).toEqual([])
  await ui.unmount()
  // One delivery line for it, the message's: no 'unreached' before it (master review 6). The log is written on a timer.
  await w.clock.advance(7_000)
  expect(eventsOfKind(w, 'delivery').filter(e => e.what === 'reply').map(e => [e.method, e.outcome])).toEqual([['handover', 'sent']])
})

test('an @worker reply to an adopted worker whose session is closed goes to the master with the why', async ($, on) => {
  const w = adoptedWorld(on, 'push ได้ไหม [push เลย | รอก่อน]', [AGENTS[0]])
  const passed: string[] = []
  on('prompt.submit', (_, e) => (passed.push(e.text), { text: e.text }))
  await $.session.start(START)
  await $.prompt.submit(typed('@worker-3 เช็ค CI ด้วย'))
  expect(passed).toEqual(['@worker-3 เช็ค CI ด้วย'])
  expect(w.sends).toEqual([])
  expect(w.toasts.at(-1)).toMatch(/ส่งตรงเข้า worker-3 ไม่ได้ .*ให้ master ส่งต่อแทน/)
})

// The master's SendMessage never carries an approval: an @worker reply answering one stays in the box.
test('an @worker reply answering an approval of an adopted worker whose session is closed stays in the box', async ($, on) => {
  const w = adoptedWorld(on, '[อนุมัติ] push main ได้ไหม [push เลย | รอก่อน]', [AGENTS[0]])
  const passed: string[] = []
  on('prompt.submit', (_, e) => (passed.push(e.text), { text: e.text }))
  await $.session.start(START)
  const r = await $.prompt.submit(typed('@worker-3 push main ได้ไหม → push เลย'))
  expect(r).toEqual({ drop: expect.stringMatching(/worker-3 เป็น session ของคุณที่ master รับเป็น worker และตอนนี้ปิดอยู่ .*ข้อความยังอยู่ในช่องพิมพ์$/) })
  expect(passed).toEqual([])
  expect(w.sends).toEqual([])
})

// Approvals are handed over now: one that fails to send says the send failed, not that approvals cannot be sent.
test('an @worker reply answering an approval of an adopted worker whose open session the send misses says the send failed', async ($, on) => {
  adoptedWorld(on, '[อนุมัติ] push main ได้ไหม [push เลย | รอก่อน]', undefined, { undelivered: true })
  await $.session.start(START)
  const r = await $.prompt.submit(typed('@worker-3 push main ได้ไหม → push เลย'))
  expect(r).toEqual({ drop: 'onscope: ส่งคำตอบเป็นข้อความถึง worker-3 (session ของคุณที่ master รับเป็น worker) ไม่สำเร็จ ตอบใน session นั้นเอง ข้อความยังอยู่ในช่องพิมพ์' })
})

// Master review 5: every poll scanned all project folders for an adopted worker's transcript.
test('an adopted worker\'s transcript is looked up by id once; the projects folder is listed again only once that file is gone', async ($, on) => {
  const tree = '/work/shop-demo-web-workers/worker-3'
  const moved = `${CONFIG}/projects/${tree.replace(/[^A-Za-z0-9]/g, '-')}/sess-w3.jsonl`
  const said = JSON.stringify({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'said from the worktree' }] } })
  const w = adoptedWorld(on, 'push ได้ไหม [push เลย | รอก่อน]', [AGENTS[0], { ...AGENTS[1], kind: 'interactive', name: 'mbp-own', status: 'idle', state: 'idle', cwd: '/work/shop-demo-web' }])
  w.files[moved] = { text: `${said}\n`, mtimeMs: NOW }
  w.live.transcriptAt = { [moved]: said }
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'view-m' })
  const scans = () => w.listed.filter(p => p === `${CONFIG}/projects`).length
  await ui.press({ key: 'last-worker-3' })
  const first = scans()
  expect(first).toBeGreaterThan(0)
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  await ui.press({ key: 'last-worker-3' })
  await ui.press({ key: 'last-worker-3' })
  expect(scans()).toBe(first)
  delete w.files[moved]
  await ui.press({ key: 'last-worker-3' })
  await ui.press({ key: 'last-worker-3' })
  expect(scans()).toBeGreaterThan(first)
  await ui.unmount()
})

test('อื่นๆ on an adopted worker whose session is closed copies the line with the adopted why', async ($, on) => {
  const w = adoptedWorld(on, 'push ได้ไหม [push เลย | รอก่อน]', [AGENTS[0]])
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-other' })
  expect(w.fills).toEqual([])
  expect(w.copies).toEqual(['push ได้ไหม → '])
  expect(w.toasts.at(-1)).toMatch(/worker-3 เป็น session ของคุณที่ master รับเป็น worker และตอนนี้ปิดอยู่ .*--bind worker-3 --adopt <id>.* คัดลอก "push ได้ไหม → " แล้ว/)
  expect(w.toasts.join('\n')).not.toMatch(/ไม่ใช่ background worker/)
  await ui.unmount()
})

test('เปิด session on an adopted worker copies its own session name and says it is the owner\'s session', async ($, on) => {
  const w = adoptedWorld(on, 'push ได้ไหม [push เลย | รอก่อน]')
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'open-worker-3' })
  await ui.unmount()
  expect(w.copies).toEqual(['mbp-own'])
  expect(w.toasts.at(-1)).toMatch(/worker-3 เป็น session ของคุณที่ master รับเป็น worker ชื่อ mbp-own ไปที่ session นั้นเอง/)
  expect(w.runs.some(r => r[0] === 'cmux')).toBe(false)
})

test('ON SCOPE strip: files each worker edited against its owns, with what is left said', async ($, on) => {
  world(on, {
    ...workers(),
    ...threads(),
    ...journal('sess-w2', [`10:01 edit    ${CLONE}/handlers/refunds/approve.go`, `10:02 edit    ${CLONE}/README.md`, '10:03 commit  abc1234 x']),
    ...journal('sess-w3', ['10:04 edit    /work/shop-demo-web-workers/worker-3/app/page.tsx']),
  })
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount(pane(surface))
    const strip = (await ui.findAll({ key: 'onscope-strip' }))[0]?.text ?? ''
    expect(strip).toMatch(/ON SCOPE[\s\S]*1\/2/)
    expect(strip).toMatch(/⚠ worker-2 1\/2 นอก owns: README\.md/)
    expect(strip).toMatch(/worker-3 ไม่มี owns/)
    await ui.unmount()
  }
})

// #764: the review skill's scratch files (tmp/pr.md, tmp/review-findings.json) are git-ignored in the clone, so they
// are no edit outside owns. The world's git answers check-ignore with live.git.unpushed as its stdout.
test('ON SCOPE strip: files git ignores in the clone are not counted', async ($, on) => {
  const w = world(on, {
    ...workers([{ name: 'worker-2', kind: 'bg', session: 'sess-w2', repo: 'shop-demo-api', worktree: CLONE, owns: 'handlers/refunds/**', thread: 'thread:refund-flow', started: new Date(NOW - 600_000).toISOString() }]),
    ...threads(),
    ...journal('sess-w2', [`10:01 edit    ${CLONE}/handlers/refunds/approve.go`, `10:02 edit    ${CLONE}/tmp/pr.md`, `10:03 edit    ${CLONE}/README.md`]),
  })
  w.live.git = { status: '', unpushed: `${CLONE}/tmp/pr.md\0` } // check-ignore -z answers NUL-separated
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const strip = (await ui.findAll({ key: 'onscope-strip' }))[0]?.text ?? ''
  expect(strip).toMatch(/⚠ worker-2 1\/2 นอก owns: README\.md/)
  expect(strip).not.toMatch(/tmp\/pr\.md/)
  await ui.unmount()
})

// #764 is about the review's scratch files alone: an ignored .env or local config a worker edits outside owns is
// still shown, and git is never asked about it.
test('ON SCOPE strip: only ignored files under the clone tmp/ are left out, never an ignored .env', async ($, on) => {
  const w = world(on, {
    ...workers([{ name: 'worker-2', kind: 'bg', session: 'sess-w2', repo: 'shop-demo-api', worktree: CLONE, owns: 'handlers/refunds/**', thread: 'thread:refund-flow', started: new Date(NOW - 600_000).toISOString() }]),
    ...threads(),
    ...journal('sess-w2', [`10:01 edit    ${CLONE}/handlers/refunds/approve.go`, `10:02 edit    ${CLONE}/tmp/pr.md`, `10:03 edit    ${CLONE}/.env`]),
  })
  w.live.checkIgnore = paths => ({ exitCode: 0, stdout: paths.map(p => `${p}\0`).join(''), stderr: '' }) // git ignores every path
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const strip = (await ui.findAll({ key: 'onscope-strip' }))[0]?.text ?? ''
  expect(strip).toMatch(/⚠ worker-2 1\/2 นอก owns: \.env/)
  expect(strip).not.toMatch(/tmp\/pr\.md/)
  expect(w.live.ignoreAsks.flat()).toEqual([`${CLONE}/tmp/pr.md`])
  await ui.unmount()
})

// check-ignore exits 128 for the whole batch when one path lies beyond a symbolic link (probed on git: `fatal:
// pathspec … is beyond a symbolic link`, the batch's answer cut at that path). Each path is then asked alone; the
// one past the link counts as not ignored, and both answers are kept, so a later poll runs no git for them.
test('ON SCOPE strip: a path beyond a symlinked dir does not stop the others being filtered, nor rerun git', async ($, on) => {
  const w = world(on, {
    ...workers([{ name: 'worker-2', kind: 'bg', session: 'sess-w2', repo: 'shop-demo-api', worktree: CLONE, owns: 'handlers/refunds/**', thread: 'thread:refund-flow', started: new Date(NOW - 600_000).toISOString() }]),
    ...threads(),
    ...journal('sess-w2', [`10:01 edit    ${CLONE}/handlers/refunds/approve.go`, `10:02 edit    ${CLONE}/tmp/pr.md`, `10:03 edit    ${CLONE}/tmp/link/out.md`]),
  })
  const LINKED = `${CLONE}/tmp/link/out.md`
  w.live.checkIgnore = paths => {
    const cut = paths.indexOf(LINKED)
    if (cut >= 0) return { exitCode: 128, stdout: paths.slice(0, cut).map(p => `${p}\0`).join(''), stderr: `fatal: pathspec '${LINKED}' is beyond a symbolic link` }
    return { exitCode: 0, stdout: paths.map(p => `${p}\0`).join(''), stderr: '' }
  }
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const strip = (await ui.findAll({ key: 'onscope-strip' }))[0]?.text ?? ''
  expect(strip).toMatch(/⚠ worker-2 1\/2 นอก owns: tmp\/link\/out\.md/)
  expect(strip).not.toMatch(/tmp\/pr\.md/)
  const asked = w.live.ignoreAsks.length
  expect(asked).toBeGreaterThan(0)
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(w.live.ignoreAsks.length).toBe(asked)
  await ui.unmount()
})

// #778 (#771 review): a check-ignore that fails (here exit 2, git's own failure) keeps nothing: the path is asked again at
// the next read, and once git answers, an ignored tmp/ file leaves the strip.
test('ON SCOPE strip: a failed check-ignore is asked again, never kept as not ignored', async ($, on) => {
  const w = world(on, {
    ...workers([{ name: 'worker-2', kind: 'bg', session: 'sess-w2', repo: 'shop-demo-api', worktree: CLONE, owns: 'handlers/refunds/**', thread: 'thread:refund-flow', started: new Date(NOW - 600_000).toISOString() }]),
    ...threads(),
    ...journal('sess-w2', [`10:01 edit    ${CLONE}/handlers/refunds/approve.go`, `10:02 edit    ${CLONE}/tmp/pr.md`]),
  })
  let fails = true
  w.live.checkIgnore = paths => (fails ? { exitCode: 2, stdout: '', stderr: 'fatal: index file corrupt' } : { exitCode: 0, stdout: paths.map(p => `${p}\0`).join(''), stderr: '' })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'onscope-strip' }))[0]?.text ?? '').toMatch(/tmp\/pr\.md/)
  await ui.unmount()
  fails = false
  for (let i = 0; i < 2; i++) await w.clock.advance(5_000)
  ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'onscope-strip' }))[0]?.text ?? '').not.toMatch(/tmp\/pr\.md/)
  await ui.unmount()
})

// A file several workers add to (--shares, a locale catalog) is inside each one's scope (2026-11-17).
test('ON SCOPE strip: an edit to a file the worker shares counts as inside', async ($, on) => {
  world(on, {
    ...workers([{ name: 'worker-2', kind: 'bg', session: 'sess-w2', repo: 'shop-demo-api', worktree: CLONE, owns: 'handlers/refunds/**', shares: 'messages/*.json', thread: 'thread:refund-flow', started: new Date(NOW - 600_000).toISOString() }]),
    ...threads(),
    ...journal('sess-w2', [`10:01 edit    ${CLONE}/handlers/refunds/approve.go`, `10:02 edit    ${CLONE}/messages/th.json`]),
  })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const strip = (await ui.findAll({ key: 'onscope-strip' }))[0]?.text ?? ''
  // The head counts workers: one worker with edits, all of them inside.
  expect(strip).toMatch(/ON SCOPE1\/1/)
  expect(strip).toMatch(/ทุก worker อยู่ใน owns/)
  expect(strip).not.toMatch(/นอก owns/)
  await ui.unmount()
})

test('desktop draws two Svg quota rings; the terminal keeps text meters', async ($, on) => {
  world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  await $.session.measure({ context: { window: 200000 }, rateLimits: [{ kind: 'five_hour', percentUsed: 62, resetsAt: '2026-11-01T09:40:00Z' }, { kind: 'seven_day', percentUsed: 31, resetsAt: '2026-11-08T14:00:00Z' }], changed: ['rateLimits'] })
  const desk = await $.ui.mount(pane('desktop'))
  const rings = await desk.findAll({ type: 'Svg' })
  expect(rings.map(r => r.props.alt)).toEqual(['5h 62%', '7d 31%'])
  expect(String(rings[0]?.props.source)).toMatch(/^<svg[\s\S]*<circle[\s\S]*<\/svg>$/)
  await desk.unmount()
  const term = await $.ui.mount(pane('terminal'))
  expect(await term.findAll({ type: 'Svg' })).toEqual([])
  expect(await texts(term)).toMatch(/5h[\s\S]*62%\n━{30}\n━{19}\n━{11}/)
  // 7d names the day it resets; 5h does not (local time, as the pane draws it).
  const r7 = new Date('2026-11-08T14:00:00Z')
  const hm = `${String(r7.getHours()).padStart(2, '0')}:${String(r7.getMinutes()).padStart(2, '0')}`
  expect(await texts(term)).toContain(`↻${['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][r7.getDay()]} ${hm}`)
  expect(await texts(term)).not.toMatch(/5h ↻[A-Z]/) // a solid bar: 62% of 30 cells used, the rest the track
  await term.unmount()
})

test('the amber theme is the owner\'s pick through /master-pane theme, kept in the store', async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('desktop'))
  const head = async () => (await ui.findAll({ type: 'Text' })).find(t => t.text.startsWith('▲ รอคุณ'))?.props.color
  expect(await head()).toBe('#FFB547')
  expect((await $.command.run({ ...MASTER_CMD, args: 'theme amber' })).text).toMatch(/amber/)
  expect(w.store.get('masterPaneTheme')).toBe('amber')
  expect(await head()).toBe('#FFB000')
  expect((await $.command.run({ ...MASTER_CMD, args: 'theme default' })).text).toMatch(/default/)
  expect(await head()).toBe('#FFB547')
  expect((await $.command.run({ ...MASTER_CMD, args: 'theme pink' })).text).toMatch(/amber|default/)
  expect(w.store.get('masterPaneTheme')).toBe('default')
  expect(w.decisions()).toEqual({})
  await ui.unmount()
})

test('a long command is drawn whole, wrapped, with control and bidi characters stripped', async ($, on) => {
  const long = `npm run build -- --filter=${'pkg-'.repeat(60)}end && echo TAIL-SEEN`
  world(on, { ...request({ input: { command: `${long}\u0007\u200b\ufeff` } }), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal', 80))
  const all = await texts(ui)
  expect(all).toContain(long)
  expect(all).not.toContain('\u0007')
  expect(all).not.toMatch(/[\u200b\ufeff]/)
  expect(all.replace('อนุมัติ…', '')).not.toMatch(/…/) // the destructive Allow's own label ends in …
  await ui.unmount()
})

test('two quick presses on a destructive Allow write nothing; a confirm within 500 ms is ignored', async ($, on) => {
  const w = world(on, { ...request({ input: { command: 'rm -rf build' } }), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await Promise.all([ui.press({ key: 'allow-1793471160963-31327' }), ui.press({ key: 'allow-1793471160963-31327' })])
  expect(w.decisions()).toEqual({})
  expect(await label(ui, 'allow-1793471160963-31327')).toBe('ยืนยันอนุมัติ')
  const before = w.toasts.length
  await ui.press({ key: 'allow-1793471160963-31327' }) // armed, but less than 500 ms ago
  expect(w.decisions()).toEqual({})
  expect(w.toasts.slice(before).some(t => /ยืนยันเร็วเกินไป/.test(t))).toBe(true)
  await w.clock.advance(600)
  await ui.press({ key: 'allow-1793471160963-31327' })
  expect(w.decisions()).toEqual({ '1793471160963-31327.decision': `allow ${NONCE}` })
  await ui.unmount()
})

test('drawn destructive stays destructive at the press, even if the registry changes meanwhile', async ($, on) => {
  // Drawn with no worker on record: a Write cannot be judged inside a clone, so it is destructive.
  const w = world(on, { ...request({ tool: 'Write', input: { file_path: `${CLONE}/a.go`, content: 'x' } }) })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  Object.assign(w.files, workers()) // now the Write would be inside the clone
  await ui.press({ key: 'allow-1793471160963-31327' })
  expect(w.decisions()).toEqual({})
  await ui.unmount()
})

test('a decision that appears meanwhile is never overwritten, and the temp file is removed', async ($, on) => {
  const w = world(on, { ...request(), ...workers() }, { hideDecisions: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  // It lands after the card is drawn: a .decision listed at a draw closes the card (#655).
  w.files[`${QUEUE}/1793471160963-31327.decision`] = { text: 'deny', mtimeMs: NOW }
  await ui.press({ key: 'allow-1793471160963-31327' })
  expect(w.decisions()).toEqual({ '1793471160963-31327.decision': 'deny' })
  expect(Object.keys(w.files).filter(p => p.endsWith('.tmp'))).toEqual([])
  await ui.unmount()
})

test('a STATUS line inside a longer message is taken out; the rest reaches the model', async ($, on) => {
  world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  const text = `<cross-session-message from-name="worker-3">\nONSCOPE-STATUS {"id":"x1","worker":"worker-3","state":"working","next":"open the PR"}\nCan you check the payment API key?\n</cross-session-message>`
  const r = await $.session.receive({ origin: { kind: 'peer' }, text })
  expect(r.consumed).toBeUndefined()
  expect(r.text).toContain('Can you check the payment API key?')
  expect(r.text).not.toContain('ONSCOPE-STATUS')
  const ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'row-worker-3' }))[0]?.text).toContain('open the PR')
  await ui.unmount()
})

test('a STATUS line naming another worker than its sender, or no registered worker, is ignored', async ($, on) => {
  world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  const forged = `<cross-session-message from-name="worker-2">\nONSCOPE-STATUS {"id":"f1","worker":"worker-3","state":"done","next":"forged"}\n</cross-session-message>`
  const stranger = `<cross-session-message from-name="nobody">\nONSCOPE-STATUS {"id":"f2","worker":"nobody","state":"done","next":"stranger"}\n</cross-session-message>`
  const bare = `ONSCOPE-STATUS {"id":"f3","worker":"worker-3","state":"done","next":"no wrapper"}`
  for (const t of [forged, stranger, bare]) expect((await $.session.receive({ origin: { kind: 'peer' }, text: t })).consumed).toBeUndefined()
  const ui = await $.ui.mount(pane('terminal'))
  const row = (await ui.findAll({ key: 'row-worker-3' }))[0]?.text ?? ''
  expect(row).not.toMatch(/forged|stranger|no wrapper/)
  await ui.unmount()
})

test('a STATUS state stands in when claude agents does not list an old terminal worker', async ($, on) => {
  world(on, { ...oldWorkers(), ...threads() }, { agents: [] })
  await $.session.start(START)
  await $.session.receive({ origin: { kind: 'peer' }, text: `<cross-session-message from-name="worker-3">\nONSCOPE-STATUS {"id":"s9","worker":"worker-3","state":"working","next":"x"}\n</cross-session-message>` })
  const ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'row-worker-3' }))[0]?.text).toMatch(/ทำงาน/)
  expect((await ui.findAll({ key: 'row-worker-2' }))[0]?.text).toMatch(/ไม่ได้รัน/)
  await ui.unmount()
})

test('quota toasts: reset times within one minute are one window, concurrent measures toast once, no reset time toasts once', async ($, on) => {
  const w = world(on, {})
  await $.session.start(START)
  const m = (pct: number, resetsAt?: string) => $.session.measure({ context: { window: 200000 }, rateLimits: [{ kind: 'five_hour', percentUsed: pct, ...(resetsAt ? { resetsAt } : {}) }], changed: ['rateLimits'] })
  await Promise.all([m(95, '2026-11-01T12:00:00.000Z'), m(95, '2026-11-01T12:00:00.000Z')])
  await w.clock.settle()
  await m(96, '2026-11-01T12:00:41.000Z')
  await w.clock.settle()
  expect(w.toasts.length).toBe(1)
  await m(92)
  await m(93)
  await w.clock.settle()
  expect(w.toasts.length).toBe(2)
  expect([...w.store.values()].flat().some(k => String(k).endsWith(' '))).toBe(false) // no key without a window
})

test('the poll redraws only when the queue or the agents listing changed', async ($, on) => {
  const w = world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await w.clock.advance(1_000)
  const base = w.invalidates()
  await w.clock.advance(12_000) // agents listed again twice, unchanged
  expect(w.invalidates()).toBe(base)
  w.live.agents = [...AGENTS.slice(0, 1)]
  await w.clock.advance(6_000)
  expect(w.invalidates()).toBeGreaterThan(base)
  await ui.unmount()
})

test('a request id seen again after its files went is a new request (decided, armed and toasted are pruned)', async ($, on) => {
  const w = world(on, { ...request(), ...workers() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'deny-1793471160963-31327' })
  for (const p of Object.keys(w.files).filter(p => p.startsWith(`${QUEUE}/`))) delete w.files[p]
  await w.clock.advance(1_000)
  Object.assign(w.files, request())
  await w.clock.advance(1_000)
  expect((await buttons(ui)).map(b => b.key).sort()).toEqual(['allow-1793471160963-31327', 'deny-1793471160963-31327'])
  await ui.unmount()
})

test('requests already toasted before a reload are not toasted again (seen ids kept in the store)', async ($, on) => {
  const w = world(on, { ...request(), ...workers() })
  w.store.set('masterPaneSeenRequests', ['1793471160963-31327'])
  await $.session.start(START)
  await w.clock.advance(2_000)
  expect(w.toasts.filter(t => t.includes('🔔'))).toEqual([])
})

test('decide links with /bin/link: a directory at the decision path is refused, nothing lands in it', async ($, on) => {
  const w = world(on, { ...request(), ...workers() }, { hideDecisions: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  // It lands after the card is drawn: a .decision listed at a draw closes the card (#655).
  w.files[`${QUEUE}/1793471160963-31327.decision/keep`] = { text: '', mtimeMs: NOW }
  await ui.press({ key: 'allow-1793471160963-31327' })
  expect(Object.keys(w.files).filter(p => p.startsWith(`${QUEUE}/1793471160963-31327.decision/`))).toEqual([`${QUEUE}/1793471160963-31327.decision/keep`])
  expect(w.runs.some(r => r[0] === '/bin/ln')).toBe(false)
  expect(w.runs.filter(r => r[0] === '/bin/link')).toHaveLength(1)
  expect(Object.keys(w.files).filter(p => p.endsWith('.tmp'))).toEqual([])
  expect(w.toasts.some(t => /ทำไม่สำเร็จ/.test(t))).toBe(true)
  await ui.unmount()
})

test('a queue listing that fails prunes nothing: a decided card stays decided on the next good tick', async ($, on) => {
  const w = world(on, { ...request(), ...workers() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'deny-1793471160963-31327' })
  w.live.listFails = true
  await w.clock.advance(1_000)
  w.live.listFails = false
  await w.clock.advance(1_000)
  expect(await buttons(ui)).toEqual([])
  expect(await texts(ui)).toMatch(/ปฏิเสธแล้ว/)
  await ui.unmount()
})

test('a Deny pressed while an Allow on the same card is in flight runs after it, never dropped', async ($, on) => {
  const w = world(on, { ...request({ input: { command: 'rm -rf build' } }), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await Promise.all([ui.press({ key: 'allow-1793471160963-31327' }), ui.press({ key: 'deny-1793471160963-31327' })])
  await w.clock.settle()
  expect(w.decisions()).toEqual({ '1793471160963-31327.decision': 'deny' })
  expect(w.toasts.some(t => /จะปฏิเสธต่อ/.test(t))).toBe(true)
  await ui.unmount()
})

test('a queued Deny after an Allow that decided writes nothing and says so', async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await Promise.all([ui.press({ key: 'allow-1793471160963-31327' }), ui.press({ key: 'deny-1793471160963-31327' })])
  await w.clock.settle()
  expect(w.decisions()).toEqual({ '1793471160963-31327.decision': `allow ${NONCE}` })
  expect(w.toasts.some(t => /อนุมัติแล้ว.*จึงไม่ได้ปฏิเสธ/.test(t))).toBe(true)
  await ui.unmount()
})

test('a second Allow while the first is in flight is not dropped silently', async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await Promise.all([ui.press({ key: 'allow-1793471160963-31327' }), ui.press({ key: 'allow-1793471160963-31327' })])
  expect(w.decisions()).toEqual({ '1793471160963-31327.decision': `allow ${NONCE}` })
  expect(w.toasts.some(t => /ยังทำอยู่/.test(t))).toBe(true)
  await ui.unmount()
})

test('a command over 2000 characters is cut on the card and says how much was left out', async ($, on) => {
  const cmd = `echo ${'b'.repeat(2495)}` // 2500 characters
  world(on, { ...request({ input: { command: cmd } }), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal', 80))
  const all = await texts(ui)
  expect(all).toContain('(ตัดไป 500 ตัวอักษร)')
  expect(all).toContain(cmd.slice(0, 2000))
  expect(all).not.toContain(cmd)
  await ui.unmount()
})

// Probed in the kit: it keeps the whole tree and never scrolls (the surface scrolls a Pane body), but
// past about 44 cards of the longest subject the drawing stops gaining Buttons (the tree's 100,000
// character bound): the pane draws the first 20 cards and counts the rest.
test('a tall card: the kit keeps the whole tree (no scroll, no cut); at most 20 cards are drawn, the rest counted', async ($, on) => {
  const many = Object.assign({}, ...Array.from({ length: 30 }, (_, i) => request({ input: { command: `echo ${String(i).padStart(2, '0')}${'c'.repeat(2400)}` } }, `17934711609${String(10 + i)}-31327`)))
  const w = world(on, { ...many, ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...pane('terminal', 60), props: { ...pane('terminal', 60).props, scroll: { offset: 0, bodyRows: 10 } } })
  const tree = JSON.stringify(await ui.drawn())
  expect(tree.length).toBeLessThan(100_000)
  // The last card's buttons are in the tree although far below a 10-row window: the surface scrolls the
  // Pane body; the kit does not paint, so it neither scrolls nor cuts.
  expect((await buttons(ui)).length).toBe(40)
  expect(await texts(ui)).toMatch(/อีก 10 คำขอ/)
  expect(await texts(ui)).toMatch(/รอคุณ 30/)
  await ui.press({ key: 'deny-1793471160929-31327' })
  expect(w.decisions()).toEqual({ '1793471160929-31327.decision': 'deny' })
  // A decided card leaves the queue; the next one moves up into the 20.
  delete w.files[`${QUEUE}/1793471160910-31327.json`]
  await w.clock.advance(1_000)
  expect((await buttons(ui)).some(b => b.key === 'deny-1793471160930-31327')).toBe(true)
  await ui.unmount()
})

test('Allow writes nothing when the request was rewritten with the same nonce and a later expiry', async ($, on) => {
  const w = world(on, { ...request(), ...workers() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  Object.assign(w.files, request({ expires: new Date(NOW + 86_400_000).toISOString() }))
  await ui.press({ key: 'allow-1793471160963-31327' })
  expect(w.decisions()).toEqual({})
  expect(w.toasts.some(t => /ไม่ได้อนุมัติ/.test(t))).toBe(true)
  await ui.unmount()
})

test('Allow writes nothing when the request expired after it was drawn', async ($, on) => {
  // 2 s left, not the fixture's 480 s: advancing 500 s ran 250 polls, about 2 s of work, and timed the
  // test out on a loaded machine (one failed run in about 30).
  const w = world(on, { ...request({ expires: new Date(NOW + 2_000).toISOString() }), ...workers() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const drawn = (await buttons(ui)).find(b => b.key === 'allow-1793471160963-31327')
  expect(drawn).toBeDefined()
  await w.clock.advance(3_000) // past the 2 s left; the queue did not change, so no redraw
  expect((await buttons(ui)).some(b => b.key === 'allow-1793471160963-31327')).toBe(true)
  await ui.press({ key: 'allow-1793471160963-31327' })
  expect(w.decisions()).toEqual({})
  await ui.unmount()
})

// The spike measured waitingFor ("permission prompt", "input needed") on a waiting session (S7 had none): the row
// shows it, cleaned, only while that worker waits; waiting itself still comes from status and the queue.
test('waitingFor from claude agents --json is drawn on a waiting worker row only, cleaned', async ($, on) => {
  world(on, { ...workers(), ...threads() }, { agents: [{ ...AGENTS[0]!, status: 'waiting', waitingFor: 'permission‮ prompt' }, { ...AGENTS[1]!, status: 'busy', waitingFor: 'NOT-WAITING' }] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const all = await texts(ui)
  expect(all).toContain('รอ (permission prompt)')
  expect(all).not.toContain('NOT-WAITING')
  expect(all).not.toContain('‮')
  await ui.unmount()
})

test('question text, option labels and row fields are cleaned: no bidi or control character reaches the pane or the prompt box', async ($, on) => {
  // Hidden characters in every field drawn: the question, its options, the thread's destination
  // and worker-3's repo (the question header), and STATUS next.
  const list = [
    { name: 'worker-2', kind: 'bg', session: 'sess-w2', repo: 'shop-demo-api', worktree: CLONE, owns: null, thread: 'thread:refund-flow', started: new Date(NOW - 600_000).toISOString() },
    { name: 'worker-3', kind: 'bg', session: 'sess-w3', repo: 'shop\u202e-web', worktree: '/work/shop-demo-web-workers/worker-3', owns: null, thread: 'thread:checkout', started: new Date(NOW - 1_800_000).toISOString() },
  ]
  const w = world(on, {
    ...workers(list),
    ...threads(),
    [`${DATA}/domains/shop-demo/threads/checkout.md`]: { text: thread('thread:checkout', 'new\u202e checkout page', 'ok\u202e? [y\u0007es | n\u2066o]'), mtimeMs: NOW - 60_000 },
  }, { idle: true, cmux: true })
  await $.session.start(START)
  await $.session.receive({ origin: { kind: 'peer' }, text: '<cross-session-message from-name="worker-3">\nONSCOPE-STATUS {"id":"c1","worker":"worker-3","state":"working","next":"ship\u202e it"}\n</cross-session-message>' })
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  const hidden = /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/
  expect(await texts(ui)).not.toMatch(hidden)
  expect((await ui.findAll({ type: 'Button' })).map(b => b.text).join(' ')).not.toMatch(hidden)
  expect(sends(w).join(' ')).not.toMatch(hidden)
  expect(sends(w)).toEqual(['yes'])
  await ui.unmount()
})

test('a hidden character in a worker\'s thread id is not drawn in its row', async ($, on) => {
  // Its own case: w.thread is also the key the thread file is found by, so no thread matches here.
  world(on, workers([{ name: 'worker-9', session: 'sess-w9', repo: 'r', worktree: '/work/r-workers/worker-9', owns: null, thread: 'thread:odd\u202eid', started: new Date(NOW - 60_000).toISOString() }]), { agents: [] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const row = (await ui.findAll({ key: 'row-worker-9' }))[0]?.text ?? ''
  expect(row).toContain('worker-9')
  expect(await texts(ui)).not.toMatch(/[\u202e]/)
  await ui.unmount()
})

test('a working worker with no change for 15 minutes is marked stalled, with one toast per stall episode', async ($, on) => {
  const w = world(on, stale())
  await $.session.start(START)
  await w.clock.advance(1_000)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).toContain('⚠ ค้าง 20 นาที')
  expect(await rowOf(ui, 'worker-2')).not.toContain('ค้าง') // waiting: its state is not idle or working
  await w.clock.advance(5_000)
  expect(stallToasts(w)).toHaveLength(1)
  expect(stallToasts(w)[0]).toContain('worker-3')
  // A change ends the episode; going stale again later raises a new toast.
  const t = w.files[`${DATA}/domains/shop-demo/threads/checkout.md`]!
  w.files[`${DATA}/domains/shop-demo/threads/checkout.md`] = { ...t, mtimeMs: NOW + 6_000 }
  await w.clock.advance(1_000)
  expect(await rowOf(ui, 'worker-3')).not.toContain('ค้าง')
  await ui.unmount()
  w.files[`${DATA}/broker.json`] = { text: JSON.stringify({ version: 1, stallMinutes: 1 }), mtimeMs: OLD }
  await w.clock.advance(61_000)
  expect(stallToasts(w)).toHaveLength(2)
})

test('an idle worker is stalled too; not while it has a pending approval or question, or its journal or branch head moved', async ($, on) => {
  const idle = AGENTS.map(a => ({ ...a, status: 'idle', state: 'idle' }))
  const quiet = world(on, stale({ [`${DATA}/broker.json`]: { text: JSON.stringify({ version: 1, stallMinutes: 5 }), mtimeMs: OLD } }), { agents: idle })
  await $.session.start(START)
  await quiet.clock.advance(1_000)
  let ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-2')).toContain('ค้าง')
  expect(await rowOf(ui, 'worker-3')).toContain('ค้าง')
  await ui.unmount()
  Object.assign(quiet.files, request(), asking('ใช้คลิปเดิมไหม [ใช่ | ไม่]'))
  for (const k of ['refund-flow', 'checkout']) quiet.files[`${DATA}/domains/shop-demo/threads/${k}.md`]!.mtimeMs = OLD
  await quiet.clock.advance(1_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-2')).not.toContain('ค้าง') // a pending approval card
  expect(await rowOf(ui, 'worker-3')).not.toContain('ค้าง') // a question
  await ui.unmount()
  for (const p of Object.keys(quiet.files).filter(p => p.startsWith(`${QUEUE}/`))) delete quiet.files[p]
  Object.assign(quiet.files, threads(), journal('sess-w2', ['10:14 prompt  carry on']), { [`/work/shop-demo-web-workers/worker-3/.git/refs/heads/feat/worker-3`]: { text: 'abc\n', mtimeMs: NOW - 60_000 } })
  for (const k of ['refund-flow', 'checkout']) quiet.files[`${DATA}/domains/shop-demo/threads/${k}.md`]!.mtimeMs = OLD
  await quiet.clock.advance(1_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-2')).not.toContain('ค้าง') // its journal moved
  expect(await rowOf(ui, 'worker-3')).not.toContain('ค้าง') // its branch head moved
  await ui.unmount()
})

// A review item ([รีวิว], brief.md) is already acted on (owner 2026-11-16: work never stops for a question that is no
// gate): it shows apart as รีวิวทีหลัง, never as รอคุณ, and leaves the worker to stall like one asking nothing.
test('a review item shows as รีวิวทีหลัง apart from a gate, never counts as รอคุณ, and does not hold off a stall', async ($, on) => {
  const file = `${DATA}/domains/shop-demo/threads/checkout.md`
  const review = '[รีวิว] เก็บ route เก่าไว้ไหม เลือกเก็บไว้แล้ว (ตัดสินเอง) [เก็บไว้ (แนะนำ) | ลบทิ้ง]'
  const w = world(on, stale({ [`${DATA}/broker.json`]: { text: JSON.stringify({ version: 1, stallMinutes: 5 }), mtimeMs: OLD }, [file]: { text: thread('thread:checkout', 'new checkout page', review), mtimeMs: OLD } }), { agents: AGENTS.map(a => ({ ...a, status: 'idle', state: 'idle' })) })
  await $.session.start(START)
  await w.clock.advance(1_000)
  let ui = await $.ui.mount(pane('terminal'))
  let all = await texts(ui)
  expect(all).toContain('ไม่มีอะไรรอคุณ')
  expect(all).toMatch(/รีวิวทีหลัง 1/)
  expect(all).toMatch(/worker-3 รีวิวทีหลัง เก็บ route เก่าไว้ไหม/)
  expect(all).not.toContain('[รีวิว]')
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toContain('ans-worker-3-0') // still answerable
  expect(await rowOf(ui, 'worker-3')).toContain('ค้าง') // idle with nothing that holds it
  expect(w.statuses.some(s => s?.includes('รอคุณ'))).toBe(false)
  await ui.unmount()
  // A gate beside it is รอคุณ, and holds off the stall; the review item stays in its own box.
  w.files[file] = { text: thread('thread:checkout', 'new checkout page', `${review} ;; [อนุมัติ] merge PR #9? [merge | รอก่อน]`), mtimeMs: OLD }
  await w.clock.advance(1_000)
  ui = await $.ui.mount(pane('terminal'))
  all = await texts(ui)
  expect(all).toMatch(/รอคุณ 1/)
  expect(all).toMatch(/รีวิวทีหลัง 1/)
  expect(await rowOf(ui, 'worker-3')).not.toContain('ค้าง')
  expect(await rowOf(ui, 'worker-3')).toContain('คำถาม 1 ข้อ รอคำตอบ')
  expect(w.statuses.at(-1)).toMatch(/🔔 1 รอคุณ/)
  await ui.unmount()
  // A done thread keeps its review item on show (map.mjs lets it be done with one open).
  w.files[file] = { text: doneAsking('thread:checkout', review, NOW - 120_000), mtimeMs: NOW - 60_000 }
  await w.clock.advance(1_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toMatch(/รีวิวทีหลัง 1/)
  await ui.unmount()
})
