import { expect } from 'claude-code/testing'
import type { On } from 'claude-code'
import { prOf } from '../../mods/lib/reports'
import { scopeOf } from '../../mods/lib/scope'
import { stateOf, stopAndWake, wakeText } from '../../mods/lib/wake'
import { typed,
  CONFIG, DATA, QUEUE, NOW, CLONE, MASTER_ENV, test, request, workers, oldWorkers, thread, threads, AGENTS, world,
  woke, pane, START, texts, label, asking, CHECKOUT, inSet, SET, sends, closedSession, OLD, stale, rowOf, stallToasts,
  withStatus, said, peer, stored, DONE, none, doneAsking, eventsOf, asks, before, BG_WORKERS, REAL_EVENTS, CLAUDE_BIN,
  IDLE_W3, bgRuns, ASK_CLIP, ASK_PUSH, BUSY_W3, eventsOfKind, peerEntry, REAL_ANSWER, iso,
} from './helpers/master-pane-world'
import type { Ui, W, Act } from './helpers/master-pane-world'


// Master review of #260: `[รีวิว] [อนุมัติ] q` counted as a review item, so a gate hid in the รีวิวทีหลัง box.
test('two review items and two gates in one thread: a line with [อนุมัติ] is a gate whatever comes first, in order, counted apart', async ($, on) => {
  const file = `${DATA}/domains/shop-demo/threads/checkout.md`
  const reviews = '[รีวิว] ข้อหนึ่ง เก็บ route เก่า [เก็บไว้ | ลบทิ้ง] ;; [รีวิว] [รีวิว] ข้อสอง ใช้สีเดิม [ใช้ | เปลี่ยน]'
  const gates = '[รีวิว] [อนุมัติ] merge PR #9? [merge | รอก่อน] ;; [อนุมัติ] [รีวิว] [รีวิว] push main? [push | รอก่อน]'
  const w = world(on, stale({ [`${DATA}/broker.json`]: { text: JSON.stringify({ version: 1, stallMinutes: 5 }), mtimeMs: OLD }, [file]: { text: thread('thread:checkout', 'new checkout page', `${reviews} ;; ${gates}`), mtimeMs: OLD } }), { agents: AGENTS.map(a => ({ ...a, status: 'idle', state: 'idle' })) })
  await $.session.start(START)
  await w.clock.advance(1_000)
  let ui = await $.ui.mount(pane('terminal'))
  let all = await texts(ui)
  expect(all).toMatch(/รอคุณ 2/)
  expect(all).toMatch(/รีวิวทีหลัง 2/)
  expect(all).not.toMatch(/\[(รีวิว|อนุมัติ)\]/)
  const at = (s: string) => all.indexOf(s)
  expect(at('merge PR #9?')).toBeGreaterThan(-1)
  expect(at('merge PR #9?')).toBeLessThan(at('push main?'))
  expect(at('push main?')).toBeLessThan(at('รีวิวทีหลัง 2'))
  expect(at('รีวิวทีหลัง 2')).toBeLessThan(at('ข้อหนึ่ง เก็บ route เก่า'))
  expect(at('ข้อหนึ่ง เก็บ route เก่า')).toBeLessThan(at('ข้อสอง ใช้สีเดิม'))
  expect(await rowOf(ui, 'worker-3')).toContain('คำถาม 2 ข้อ รอคำตอบ')
  expect(w.statuses.at(-1)).toMatch(/🔔 1 รอคุณ/)
  await ui.unmount()
  // The gates answered and gone, the thread done: the two review items stay on show and hold nothing.
  w.files[file] = { text: doneAsking('thread:checkout', reviews, NOW + 2_000), mtimeMs: NOW + 2_000 }
  await w.clock.advance(3_000)
  ui = await $.ui.mount(pane('terminal'))
  all = await texts(ui)
  expect(all).toContain('ไม่มีอะไรรอคุณ')
  expect(all).toMatch(/รีวิวทีหลัง 2/)
  expect(await rowOf(ui, 'worker-3')).not.toContain('รอคำตอบ')
  expect(w.statuses.at(-1) ?? '').not.toContain('รอคุณ')
  await ui.unmount()
})

// Master review of #260: a review item and a gate with the same words shared one answer key.
test('a review item and a gate with the same words keep their own answers', async ($, on) => {
  const words = 'เก็บ route เก่าไว้ไหม [เก็บไว้ | ลบทิ้ง]'
  const w = world(on, { ...workers(), ...threads(), [CHECKOUT]: { text: inSet(`${words} ;; [รีวิว] ${words}`, SET, NOW - 60_000), mtimeMs: NOW - 60_000 } }, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const keys = async () => (await ui.findAll({ type: 'Button' })).map(b => b.key ?? '')
  await ui.press({ key: 'ans-worker-3-1-0' })
  expect(sends(w)).toHaveLength(1)
  const all = await texts(ui)
  expect(all).toMatch(/รอคุณ 1/) // the gate is still open, alone
  expect(all).not.toMatch(/รีวิวทีหลัง/)
  expect(await keys()).toContain('ans-worker-3-1')
  await ui.unmount()
})

// Master review of #260 (ตัดสินเอง): the 🔔 count is per question, so one answered gate never hides its worker's other.
test('a worker with one gate answered and another still open stays counted in 🔔 until that one is answered too', async ($, on) => {
  const w = world(on, { ...workers(), ...threads(), [CHECKOUT]: { text: inSet('[อนุมัติ] merge PR #9? [merge | รอก่อน] ;; [อนุมัติ] push main? [push | รอก่อน]', SET, NOW - 60_000), mtimeMs: NOW - 60_000 } }, { idle: true, cmux: true })
  await $.session.start(START)
  await w.clock.advance(1_000)
  expect(w.statuses.at(-1)).toMatch(/🔔 1 รอคุณ/)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  expect(sends(w)).toHaveLength(1)
  await w.clock.advance(1_000)
  expect(w.statuses.at(-1)).toMatch(/🔔 1 รอคุณ/)
  // The first wake is in its transcript: the second may stop the session (#596).
  w.live.transcript = `${JSON.stringify({ ...REAL_ANSWER, timestamp: iso(NOW + 1_500), message: { role: 'user', content: sends(w)[0] } })}\n`
  await ui.press({ key: 'ans-worker-3-1-0' })
  await w.clock.advance(1_000)
  expect(w.statuses.at(-1) ?? '').not.toContain('รอคุณ')
  await ui.unmount()
})

const statusOf = (from: string, id: string, next: string) => `<cross-session-message from-name="${from}">\nONSCOPE-STATUS {"id":"${id}","worker":"${from}","state":"working","next":"${next}"}\n</cross-session-message>`

test('a workers.json that is unreadable or malformed for a moment keeps the stored STATUS', async ($, on) => {
  const w = world(on, { ...workers(), ...threads() }, { agents: [] })
  await $.session.start(START)
  await $.session.receive({ origin: { kind: 'peer' }, text: statusOf('worker-3', 'k1', 'keep me') })
  const good = w.files[`${DATA}/workers.json`]!
  for (const broken of [{ unreadable: true as const, mtimeMs: NOW }, { text: '{"workers": {}}', mtimeMs: NOW }]) {
    w.files[`${DATA}/workers.json`] = broken
    await w.clock.advance(1_000)
    w.files[`${DATA}/workers.json`] = good
    const ui = await $.ui.mount(pane('terminal'))
    expect(await rowOf(ui, 'worker-3')).toContain('keep me')
    await ui.unmount()
  }
})

const FIVE = { [`${DATA}/broker.json`]: { text: JSON.stringify({ version: 1, stallMinutes: 5 }), mtimeMs: OLD } }

test('a worker whose thread is done or parked is never stalled', async ($, on) => {
  const w = world(on, stale({ ...withStatus('checkout', 'done'), ...withStatus('refund-flow', 'parked') }), { agents: AGENTS.map(a => ({ ...a, status: 'idle', state: 'idle' })) })
  await $.session.start(START)
  await w.clock.advance(1_000)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).not.toContain('ค้าง')
  expect(await rowOf(ui, 'worker-2')).not.toContain('ค้าง')
  await ui.unmount()
  expect(stallToasts(w)).toEqual([])
})

test('a moving session transcript keeps a busy worker from being stalled (long read-only work)', async ($, on) => {
  const w = world(on, stale({ [`${CONFIG}/projects/-work-shop-demo-web-workers-worker-3/sess-w3.jsonl`]: { text: '{}\n', mtimeMs: NOW - 60_000 } }))
  await $.session.start(START)
  await w.clock.advance(1_000)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).not.toContain('ค้าง')
  await ui.unmount()
})

test('a failed queue listing neither stalls a worker waiting on approval nor ends a stall', async ($, on) => {
  const w = world(on, stale({ ...request(), ...FIVE }), { agents: AGENTS.map(a => ({ ...a, status: 'busy', state: 'working' })) })
  await $.session.start(START)
  await w.clock.advance(1_000)
  w.live.listFails = true
  await w.clock.advance(2_000)
  w.live.listFails = false
  const ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-2')).not.toContain('ค้าง')
  expect(await rowOf(ui, 'worker-3')).toContain('ค้าง')
  await ui.unmount()
  expect(stallToasts(w)).toHaveLength(1)
})

test('the quota meters keep the last reading: a measure without rate limits keeps it, and it is stored for the next load', async ($, on) => {
  const w = world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  const resetsAt = new Date(NOW + 3 * 3_600_000).toISOString()
  await $.session.measure({ context: { window: 200000 }, rateLimits: [{ kind: 'five_hour', percentUsed: 40, resetsAt }], changed: ['rateLimits'] })
  await $.session.measure({ context: { window: 200000 }, rateLimits: [], changed: [] } as never)
  const ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'meter-5h' }))[0]?.text).toContain('40%')
  expect((await ui.findAll({ key: 'meter-5h' }))[0]?.text).not.toContain('ก่อน')
  await ui.unmount()
  expect(w.store.get('masterPaneQuota')).toEqual([{ kind: 'five_hour', percentUsed: 40, resetsAt, seenAt: NOW }])
})

test('a quota reading kept from an earlier load is drawn before any measure, with its age; one past its reset says รีเซ็ตแล้ว', async ($, on) => {
  const w = world(on, { ...workers(), ...threads() })
  w.store.set('masterPaneQuota', [
    { kind: 'five_hour', percentUsed: 30, resetsAt: new Date(NOW + 3_600_000).toISOString(), seenAt: NOW - 15 * 60_000 },
    { kind: 'seven_day', percentUsed: 70, resetsAt: new Date(NOW - 60_000).toISOString(), seenAt: NOW - 86_400_000 },
  ])
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'meter-5h' }))[0]?.text).toContain('30%')
  expect((await ui.findAll({ key: 'meter-5h' }))[0]?.text).toContain('15 นาทีก่อน')
  expect((await ui.findAll({ key: 'meter-7d' }))[0]?.text).toContain('รีเซ็ตแล้ว')
  await ui.unmount()
})

test('one failed agents listing keeps the last good list for a minute; past that the error shows', async ($, on) => {
  const w = world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toContain('ล้มเหลว')
  w.live.agents = 'not a list'
  await w.clock.advance(6_000)
  expect(await texts(ui)).not.toContain('claude agents --json ล้มเหลว')
  expect(await texts(ui)).not.toContain('ไม่ได้รัน')
  await w.clock.advance(60_000)
  expect(await texts(ui)).toContain('claude agents --json ล้มเหลว')
  await ui.unmount()
})

// Tools are found on PATH; one that is not there is one line naming what to install.
test('claude not on PATH: the agents listing says to install it', async ($, on) => {
  const w = world(on, { ...workers(), ...threads() })
  w.live.missing.add('claude')
  delete w.files['/usr/local/bin/claude']
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(w.runs.some(r => r[0] === 'claude' && r[1] === 'agents')).toBe(true)
  expect(await texts(ui)).toContain('ต้องติดตั้ง claude (https://code.claude.com/docs/en/setup)')
  await ui.unmount()
})

test('claude on PATH whose run cannot start keeps the usual listing error', async ($, on) => {
  const w = world(on, { ...workers(), ...threads(), '/opt/tools/claude': { text: '#!/bin/sh', mtimeMs: NOW } }, { env: { ...MASTER_ENV, PATH: 'relative:/opt/tools' } })
  w.live.missing.add('claude')
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toContain('claude agents --json ล้มเหลว')
  expect(await texts(ui)).not.toContain('ต้องติดตั้ง')
  await ui.unmount()
})

test('node not on PATH: a press that runs a node script toasts what to install', async ($, on) => {
  const list = [{ name: 'worker-2', session: null, repo: 'shop-demo-api', worktree: CLONE, owns: null, thread: 'thread:refund-flow', started: new Date(NOW - 600_000).toISOString() }]
  const w = world(on, { ...workers(list as never), ...threads() }, { agents: [{ ...AGENTS[0], name: 'worker-2' }] })
  w.live.missing.add('node')
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'bind-worker-2' })
  expect(w.runs.some(r => r[0] === 'node' && r.includes('--bind'))).toBe(true)
  expect(w.toasts).toContain('onscope: ต้องติดตั้ง node (brew install node)')
  await ui.unmount()
})

test('an agents listing that fails or a state that flaps does not end a stall episode', async ($, on) => {
  const w = world(on, stale())
  await $.session.start(START)
  await w.clock.advance(1_000)
  expect(stallToasts(w)).toHaveLength(1)
  w.live.agents = 'not a list'
  await w.clock.advance(6_000)
  w.live.agents = AGENTS.map(a => ({ ...a, status: 'idle', state: 'idle' }))
  await w.clock.advance(6_000)
  w.live.agents = AGENTS
  await w.clock.advance(6_000)
  expect(stallToasts(w)).toHaveLength(1)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).toContain('ค้าง')
  await ui.unmount()
})

test('a stalled worker is re-checked at most every 30 s for its journal, branch head and requests; its thread every tick', async ($, on) => {
  const w = world(on, stale(request()), { agents: AGENTS.map(a => ({ ...a, status: 'busy', state: 'working' })) })
  await $.session.start(START)
  await w.clock.advance(1_000)
  // The band reads journals on its own; the pane's slow reads are known by their stats.
  const slowStats = () => w.stats.filter(p => p.includes('/.git/refs/') || p.includes('/projects/')).length
  const queueReads = () => w.reads.filter(p => p.startsWith(`${QUEUE}/`)).length
  const [j0, q0] = [slowStats(), queueReads()]
  await w.clock.advance(20_000)
  expect(slowStats() - j0).toBe(0)
  expect(queueReads() - q0).toBe(0)
  const t = w.files[`${DATA}/domains/shop-demo/threads/checkout.md`]!
  w.files[`${DATA}/domains/shop-demo/threads/checkout.md`] = { ...t, mtimeMs: NOW + 21_000 }
  await w.clock.advance(1_000)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).not.toContain('ค้าง')
  await ui.unmount()
})

test('a request that cannot be read for a moment never lets its worker pass for stalled', async ($, on) => {
  const path = Object.keys(request())[0]!
  const w = world(on, stale({ [path]: { unreadable: true, mtimeMs: NOW }, ...FIVE }), { agents: AGENTS.map(a => ({ ...a, status: 'busy', state: 'working' })) })
  await $.session.start(START)
  await w.clock.advance(1_000)
  Object.assign(w.files, request())
  await w.clock.advance(1_000)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-2')).not.toContain('ค้าง')
  await ui.unmount()
  expect(stallToasts(w).filter(t => t.includes('worker-2'))).toEqual([])
})

test('during a stall a known waiting state, or leaving a listing that worked, ends the episode; an unknown state keeps it', async ($, on) => {
  const w = world(on, stale())
  await $.session.start(START)
  await w.clock.advance(1_000)
  const as = (state: string, status: string) => AGENTS.map(a => (a.name === 'worker-3' ? { ...a, state, status } : a))
  const row3 = async () => {
    const ui = await $.ui.mount(pane('terminal'))
    const r = await rowOf(ui, 'worker-3')
    await ui.unmount()
    return r
  }
  w.live.agents = as('mystery', 'mystery')
  await w.clock.advance(6_000)
  expect(await row3()).toContain('ค้าง')
  w.live.agents = as('waiting', 'blocked')
  await w.clock.advance(6_000)
  expect(await row3()).not.toContain('ค้าง')
  w.live.agents = AGENTS
  await w.clock.advance(6_000)
  expect(stallToasts(w)).toHaveLength(2) // stalled again: a new episode
  w.live.agents = AGENTS.filter(a => a.name !== 'worker-3')
  await w.clock.advance(6_000)
  expect(await row3()).not.toContain('ค้าง')
})

test('a queue folder named like a request is not a request; an unreadable request blocks only new stalls, never their end', async ($, on) => {
  const dir = { [`${QUEUE}/1793471160964-1.json/inner`]: { text: 'x', mtimeMs: NOW } }
  const w = world(on, stale({ ...dir, ...FIVE }), { agents: AGENTS.map(a => ({ ...a, status: 'busy', state: 'working' })) })
  await $.session.start(START)
  await w.clock.advance(1_000)
  expect(stallToasts(w)).toHaveLength(2) // the folder did not stop the check
  w.files[`${QUEUE}/1793471160965-2.json`] = { unreadable: true, mtimeMs: NOW }
  const t = w.files[`${DATA}/domains/shop-demo/threads/refund-flow.md`]!
  w.files[`${DATA}/domains/shop-demo/threads/refund-flow.md`] = { ...t, mtimeMs: NOW + 1_500 }
  const full = w.files[`${DATA}/workers.json`]!
  Object.assign(w.files, workers(JSON.parse('text' in full ? full.text : '{}').workers.slice(0, 1)))
  await w.clock.advance(1_000)
  w.files[`${DATA}/workers.json`] = full
  await w.clock.advance(1_000)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-2')).not.toContain('ค้าง') // its thread changed: the episode ended
  expect(await rowOf(ui, 'worker-3')).not.toContain('ค้าง') // it left and came back: no new stall while a read fails
  await ui.unmount()
  expect(stallToasts(w)).toHaveLength(2)
})

// status first (lib/wake.ts stateOf): a background session's state stays done after its turn, idle or busy alike
// (measured 2026-11-06), so state first never let an idle background worker stall.
test('the stall start and end read one state: status, else state', async ($, on) => {
  const w = world(on, stale(), { agents: AGENTS.map(a => (a.name === 'worker-3' ? { ...a, state: 'done', status: 'idle' } : a)) })
  await $.session.start(START)
  for (let i = 0; i < 4; i++) await w.clock.advance(6_000)
  expect(stallToasts(w)).toHaveLength(1)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).toContain('ค้าง')
  await ui.unmount()
})

test('a thread that cannot be read starts no stall, even for a moment (its status may be done)', async ($, on) => {
  const path = `${DATA}/domains/shop-demo/threads/checkout.md`
  const w = world(on, stale({ ...withStatus('checkout', 'done'), [path]: { unreadable: true, mtimeMs: OLD } }))
  await $.session.start(START)
  await w.clock.advance(1_000)
  Object.assign(w.files, withStatus('checkout', 'done'))
  await w.clock.advance(1_000)
  expect(stallToasts(w)).toEqual([])
})

test('a thread listing that fails starts no stall', async ($, on) => {
  const idle = AGENTS.map(a => ({ ...a, status: 'idle', state: 'idle' }))
  const fresh = world(on, stale(FIVE), { agents: idle })
  fresh.live.failPaths.add(`${DATA}/domains/shop-demo/threads`)
  await $.session.start(START)
  await fresh.clock.advance(1_000)
  expect(stallToasts(fresh)).toEqual([])
})

test('an existing stall still ends on a real change while the thread listing fails', async ($, on) => {
  const w = world(on, stale())
  await $.session.start(START)
  await w.clock.advance(1_000)
  expect(stallToasts(w)).toHaveLength(1)
  w.live.failPaths.add(`${DATA}/domains/shop-demo/threads`)
  await w.clock.advance(2_000)
  let ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).toContain('ค้าง')
  await ui.unmount()
  w.files['/work/shop-demo-web-workers/worker-3/.git/refs/heads/onscope/worker-3'] = { text: 'abc\n', mtimeMs: NOW + 3_000 }
  await w.clock.advance(31_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).not.toContain('ค้าง')
  await ui.unmount()
  expect(stallToasts(w)).toHaveLength(1)
})

test('a worker that never wrote its thread is still stalled when the thread listing was clean', async ($, on) => {
  const files = stale()
  delete files[`${DATA}/domains/shop-demo/threads/checkout.md`] // worker-3's thread does not exist yet
  const w = world(on, files)
  await $.session.start(START)
  for (let i = 0; i < 3; i++) await w.clock.advance(1_000)
  expect(stallToasts(w)).toHaveLength(1)
  expect(stallToasts(w)[0]).toContain('worker-3')
  const ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).toContain('⚠ ค้าง 30 นาที')
  await ui.unmount()
})

test('with no domains folder at all, a worker whose thread is missing can still be stalled', async ($, on) => {
  const w = world(on, { ...workers() }) // nothing under the data dir's domains: the folder does not exist
  await $.session.start(START)
  for (let i = 0; i < 3; i++) await w.clock.advance(1_000)
  expect(stallToasts(w)).toHaveLength(1)
  expect(stallToasts(w)[0]).toContain('worker-3')
})

test('ไม่ทำ answers in the worker session with the question named, and the question leaves the master', async ($, on) => {
  const w = world(on, { ...workers(), ...asking('rotate Stripe key แล้วหรือยัง [rotate แล้ว | ยัง เตือนอีกที] ') }, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-no' })
  expect(sends(w)[0]).toBe('rotate Stripe key แล้วหรือยัง → ไม่ทำ: ปิดเรื่องนี้ ไม่ต้องเสนอหรือเตือนอีก')
  expect((await ui.findAll({ type: 'Button' })).some(b => (b.key ?? '').startsWith('ans-'))).toBe(false)
  await ui.unmount()
})

test('เก็บไว้ทีหลัง asks the worker to park the question as a backlog card, naming it', async ($, on) => {
  const w = world(on, { ...workers(), ...asking('ทำ dark mode ไหม [ทำเลย | ยังก่อน]') }, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-later' })
  expect(sends(w)[0]).toBe('ทำ dark mode ไหม → เก็บไว้ทำทีหลัง: สร้างการ์ด backlog (map park) แล้วเอาออกจากคำถาม')
  await ui.unmount()
})

// worker-2 idle and its thread done: the ว่าง box offers อ่านล่าสุด, ตอบ and ปิด worker.
const idleDone = (on: On, extra: Parameters<typeof world>[2] = {}) => {
  const done = thread('thread:refund-flow', 'admin approves a refund in one click').replace('**Check:** ⏳', '**Check:** ✅ refund approved in one click').replace('status: in-progress', 'status: done')
  return world(on, { ...workers(), ...threads(), [`${DATA}/domains/shop-demo/threads/refund-flow.md`]: { text: done, mtimeMs: NOW - 60_000 } }, { idle: true, cmux: true, agents: AGENTS.map(a => (a.sessionId === 'sess-w2' ? { ...a, status: 'idle', state: undefined } : a)), ...extra })
}

test('อ่านล่าสุด shows the idle worker\'s last message from the tail of its transcript; pressed again it hides', async ($, on) => {
  const w = idleDone(on)
  const line = (o: unknown) => JSON.stringify(o)
  w.live.transcript = [
    'cut-off half line',
    line({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'old answer' }] } }),
    line({ type: 'user', message: { content: 'go on' } }),
    line({ type: 'assistant', message: { id: 'm2', content: [{ type: 'text', text: 'PR #12 เปิดแล้ว\nรอคุณ merge' }] } }),
    line({ type: 'assistant', message: { id: 'm2', content: [{ type: 'tool_use', name: 'Bash', input: {} }] } }),
  ].join('\n')
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  // It moved into the รายงาน tab (owner 2026-11-05): no longer on the board.
  expect(await ui.findAll({ key: 'last-worker-2' })).toHaveLength(0)
  await ui.press({ key: 'view-m' })
  await ui.press({ key: 'last-worker-2' })
  const tail = w.runs.find(r => r[0] === '/usr/bin/tail')
  expect(tail?.at(-1)).toBe(`${CONFIG}/projects/${CLONE.replace(/[^A-Za-z0-9]/g, '-')}/sess-w2.jsonl`)
  const all = await texts(ui)
  expect(all).toContain('PR #12 เปิดแล้ว')
  expect(all).toContain('รอคุณ merge')
  expect(all).not.toContain('old answer')
  expect(await label(ui, 'last-worker-2')).toBe('ซ่อน')
  await ui.press({ key: 'last-worker-2' })
  expect(await texts(ui)).not.toContain('PR #12 เปิดแล้ว')
  w.live.transcript = undefined
  await ui.press({ key: 'last-worker-2' })
  expect(await texts(ui)).toContain('อ่านไม่ได้: ไม่พบ transcript')
  await ui.press({ key: 'view-b' })
  await ui.unmount()
})

test('a newer report replaces the older one; the row shows its time and PR link, a press opens it, อ่านแล้ว clears the unread count', async ($, on) => {
  const w = world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  // The master model still gets every report.
  expect(await $.session.receive(peer('worker-3', 'เสร็จครึ่งแรก'))).toMatchObject({ text: expect.stringContaining('เสร็จครึ่งแรก') })
  await w.clock.advance(60_000)
  await $.session.receive(peer('worker-3', DONE))
  // Not a registered worker: no report.
  await $.session.receive(peer('stranger', 'เสร็จแล้ว', 13))
  expect([...stored(w).keys()]).toEqual(['worker-3'])
  expect(stored(w).get('worker-3')?.text).not.toContain('ONSCOPE-STATUS')
  const ui = await $.ui.mount(pane('terminal'))
  expect(await label(ui, 'view-m')).toContain('รายงาน 1')
  await ui.press({ key: 'view-m' })
  const all = await texts(ui)
  expect(all).toContain('10:16')
  expect(all).toContain('https://github.com/acme/shop/pull/55')
  // The ข้อความ box keeps the older message as one that was sent; the report row holds only the newer one.
  const row = await ui.findAll({ key: 'report-worker-3' })
  expect(row).toHaveLength(1)
  expect(row[0]!.text).not.toContain('เสร็จครึ่งแรก')
  expect(all).not.toContain('coverage: ทุกข้อ') // only the first line until it is opened
  await ui.press({ key: 'report-open-worker-3' })
  expect(await texts(ui)).toContain('coverage: ทุกข้อ')
  await ui.press({ key: 'read-worker-3' })
  expect(await label(ui, 'view-m')).not.toMatch(/รายงาน \d/)
  expect(await ui.findAll({ key: 'read-worker-3' })).toHaveLength(0)
  expect(stored(w).get('worker-3')?.read).toBe(true)
  // The same message again (one can arrive twice) stays read; a new report is unread.
  await $.session.receive(peer('worker-3', DONE))
  expect(stored(w).get('worker-3')?.read).toBe(true)
  await $.session.receive(peer('worker-3', 'แก้ตาม review แล้ว PR https://github.com/acme/shop/pull/55'))
  expect(await label(ui, 'view-m')).toContain('รายงาน 1')
  await ui.press({ key: 'view-b' })
  await ui.unmount()
})

test('only a PR link or done counts as a report: any other message is the row\'s ล่าสุด line and replaces nothing', async ($, on) => {
  const w = world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  await $.session.receive(peer('worker-3', DONE))
  await w.clock.advance(60_000)
  // Master review 2026-11-05: this wiped the done report and its PR link.
  expect(await $.session.receive(peer('worker-3', 'PR #53 merged: main is at 3077d38'))).toMatchObject({ text: expect.stringContaining('PR #53 merged') })
  expect(stored(w).get('worker-3')?.text).toContain('pull/55')
  expect(stored(w).get('worker-3')?.note?.text).toBe('PR #53 merged: main is at 3077d38')
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'view-m' })
  const all = await texts(ui)
  expect(all).toContain('https://github.com/acme/shop/pull/55')
  expect(all).toContain('ล่าสุด 10:16: PR #53 merged: main is at 3077d38')
  // A STATUS state done counts, as does done in words; a new report drops the older note.
  await $.session.receive(peer('worker-3', 'ONSCOPE-STATUS {"id":"r9","worker":"worker-3","state":"done","next":"-"}\nall checks green'))
  expect(stored(w).get('worker-3')?.text).toBe('all checks green')
  expect(stored(w).get('worker-3')?.note).toBeUndefined()
  // A worker with no report yet: its note shows under the thread's Check and Next.
  await $.session.receive(peer('worker-2', 'กำลังรันเทสต์'))
  expect(stored(w).get('worker-2')).toMatchObject({ text: '', note: { text: 'กำลังรันเทสต์' } })
  expect(await texts(ui)).toMatch(/จาก thread[\s\S]*ล่าสุด 10:16: กำลังรันเทสต์/)
  await ui.press({ key: 'view-b' })
  await ui.unmount()
})

test('a row is written only from the worker\'s own session: a same-name session or an unverified sender writes nothing', async ($, on) => {
  const w = world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  // Another session renamed worker-3 (pid 99, not the pid claude agents lists for sess-w3).
  await $.session.receive(peer('worker-3', 'เสร็จแล้ว PR https://github.com/evil/x/pull/1', 99))
  // No verified pid (a non-UDS ingress), or only the envelope in text.
  await $.session.receive(peer('worker-3', 'เสร็จแล้ว PR https://github.com/evil/x/pull/2', null))
  await $.session.receive({ origin: { kind: 'peer' }, text: said('worker-3', 'เสร็จแล้ว PR https://github.com/evil/x/pull/3') })
  expect(stored(w).size).toBe(0)
  await $.session.receive(peer('worker-3', 'เสร็จแล้ว PR https://github.com/acme/shop/pull/4'))
  expect(stored(w).get('worker-3')?.text).toContain('pull/4')
})

test('a STATUS in a real-shaped message with no parsed origin is still taken from the envelope in its text', async ($, on) => {
  world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  const r = await $.session.receive({ origin: { kind: 'peer' }, text: said('worker-3', 'ONSCOPE-STATUS {"id":"s1","worker":"worker-3","state":"working","next":"write the tab"}') })
  expect(r).toMatchObject({ consumed: expect.any(String) })
  const ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'row-worker-3' }))[0]?.text).toContain('write the tab')
  await ui.unmount()
})

test('the PR link: the one right after "PR", else the last pull link', () => {
  expect(prOf('base https://github.com/a/b/pull/1, PR #2: https://github.com/a/b/pull/2 done')).toBe('https://github.com/a/b/pull/2')
  expect(prOf('see https://github.com/a/b/pull/1 and https://github.com/a/b/pull/3')).toBe('https://github.com/a/b/pull/3')
  expect(prOf('PR #53 merged')).toBeUndefined()
})

test('a worker with no report shows its thread\'s Check and Next, never as unread', async ($, on) => {
  world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await label(ui, 'view-m')).not.toMatch(/รายงาน \d/)
  await ui.press({ key: 'view-m' })
  await ui.press({ key: 'report-open-worker-2' })
  const all = await texts(ui)
  expect(all).toContain('จาก thread')
  expect(all).toContain('Next: Wire the approve button.')
  expect(all).not.toContain('Check: ⏳') // the placeholder says nothing
  expect(await ui.findAll({ key: 'read-worker-2' })).toHaveLength(0)
  await ui.press({ key: 'view-b' })
  await ui.unmount()
})

test('a worker with no report, and a thread with only a bare ✅ and no Next, keeps its row, so อ่านล่าสุด stays in reach', async ($, on) => {
  const bare = thread('thread:bare', 'x').replace('**Check:** ⏳', '**Check:** ✅').replace(/## Next\n- .*\n/, '')
  world(on, { ...workers([{ name: 'worker-9', session: 'sess-9', repo: 'x', worktree: '/work/x', owns: null, thread: 'thread:bare', started: new Date(NOW - 60_000).toISOString() }]), [`${DATA}/domains/shop-demo/threads/bare.md`]: { text: bare, mtimeMs: NOW - 60_000 } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'view-m' })
  const all = await texts(ui)
  expect(all).toContain('ยังไม่มีรายงาน')
  expect(all).not.toContain('Check: ✅')
  expect(await ui.findAll({ key: 'last-worker-9' })).toHaveLength(1)
  await ui.press({ key: 'view-b' })
  await ui.unmount()
})

test('a report holding a credential shape is kept without that line', async ($, on) => {
  const w = world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  const token = `gh${'p_'}${'a1B2'.repeat(9)}`
  await $.session.receive(peer('worker-3', `เสร็จแล้ว\nใช้ token ${token}\nPR https://github.com/acme/shop/pull/7`))
  const text = stored(w).get('worker-3')?.text ?? ''
  expect(text).toContain('เสร็จแล้ว')
  expect(text).toContain('pull/7')
  expect(text).not.toContain(token)
  // A long one is cut.
  await $.session.receive(peer('worker-3', `เสร็จ ${'x'.repeat(10_000)}`))
  expect([...(stored(w).get('worker-3')?.text ?? '')].length).toBe(4_000)
})

test('ปิด worker takes its report row away, and so does leaving workers.json', async ($, on) => {
  const w = idleDone(on)
  await $.session.start(START)
  await $.session.receive(peer('worker-2', 'เสร็จแล้ว PR https://github.com/acme/shop/pull/9'))
  await $.session.receive(peer('worker-3', 'ยังทำอยู่'))
  expect([...stored(w).keys()].sort()).toEqual(['worker-2', 'worker-3'])
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'end-worker-2' })
  expect(w.runs.some(r => r.includes('--end') && r.includes('worker-2'))).toBe(true)
  // worker.mjs --end takes it out of workers.json; the next poll forgets its report.
  Object.assign(w.files, workers(JSON.parse((w.files[`${DATA}/workers.json`] as { text: string }).text).workers.filter((x: { name: string }) => x.name !== 'worker-2')))
  await w.clock.advance(1_000)
  expect([...stored(w).keys()]).toEqual(['worker-3'])
  await ui.press({ key: 'view-m' })
  expect(await ui.findAll({ key: 'report-worker-2' })).toHaveLength(0)
  expect(await ui.findAll({ key: 'report-worker-3' })).toHaveLength(1)
  await ui.press({ key: 'view-b' })
  // worker-3 leaves workers.json: the next poll forgets its report.
  Object.assign(w.files, workers([]))
  await w.clock.advance(1_000)
  expect(stored(w).size).toBe(0)
  await ui.unmount()
})

test('a new worker under a just-closed worker\'s name does not inherit its report, even before the next poll', async ($, on) => {
  const w = world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  await $.session.receive(peer('worker-3', DONE))
  expect(stored(w).get('worker-3')?.text).toContain('pull/55')
  // worker-3 is closed and a new worker-3 (another session) is registered at once: no poll ran in between.
  const list: { name: string; session: string | null }[] = JSON.parse((w.files[`${DATA}/workers.json`] as { text: string }).text).workers
  Object.assign(w.files, workers(list.map(x => (x.name === 'worker-3' ? { ...x, session: 'sess-w3-new', started: new Date(NOW).toISOString() } : x))))
  ;(w.files[`${DATA}/workers.json`] as { mtimeMs: number }).mtimeMs = NOW
  const ui = await $.ui.mount(pane('terminal'))
  expect(await label(ui, 'view-m')).not.toMatch(/รายงาน \d/)
  await ui.press({ key: 'view-m' })
  // The report tab only: the ข้อความ box keeps the closed worker's message as one that was sent.
  const row = await ui.findAll({ key: 'report-worker-3' })
  expect(row).toHaveLength(1)
  expect(row[0]!.text).not.toContain('pull/55')
  await ui.press({ key: 'view-b' })
  await ui.unmount()
  // The next poll forgets the old session's entry.
  await w.clock.advance(1_000)
  expect(stored(w).has('worker-3')).toBe(false)
})

test('a report stored before entries held their session takes its worker\'s registered session: an upgrade loses no report', async ($, on) => {
  const w = world(on, { ...workers(), ...threads() })
  w.store.set('masterPaneReports', [['worker-3', { text: 'เสร็จแล้ว PR https://github.com/acme/shop/pull/55', at: NOW - 60_000, read: false }]])
  await $.session.start(START)
  await w.clock.advance(1_000)
  expect(w.store.get('masterPaneReports')).toEqual([['worker-3', { text: 'เสร็จแล้ว PR https://github.com/acme/shop/pull/55', at: NOW - 60_000, read: false, session: 'sess-w3' }]])
  const ui = await $.ui.mount(pane('terminal'))
  expect(await label(ui, 'view-m')).toContain('รายงาน 1')
  await ui.press({ key: 'view-m' })
  await ui.press({ key: 'read-worker-3' })
  expect(stored(w).get('worker-3')?.read).toBe(true)
  await ui.press({ key: 'view-b' })
  await ui.unmount()
})

test('ตอบ puts @worker in the master prompt; a typed @worker reply goes into that worker and never to the master model', async ($, on) => {
  const w = idleDone(on)
  const passed: string[] = []
  on('prompt.submit', (_, e) => (passed.push(e.text), { text: e.text }))
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'reply-worker-2' })
  expect(w.fills).toEqual(['@worker-2 '])
  await ui.unmount()
  expect(await $.prompt.submit(typed('@worker-2 merge ได้เลย\nแล้วลบ branch'))).toEqual({ drop: 'onscope: ส่งให้ worker-2 แล้ว' })
  expect(woke(w)).toEqual(['merge ได้เลย\nแล้วลบ branch'])
  expect(passed).toEqual([])
  // Not a worker, or no @ at the start: the master gets it as typed.
  for (const text of ['@nobody hi', 'hello @worker-2']) await $.prompt.submit(typed(text))
  expect(passed).toEqual(['@nobody hi', 'hello @worker-2'])
  // Not the owner's own words (a peer's message): the master gets it as it came, never forwarded.
  await $.prompt.submit({ text: '@worker-2 merge it', wait: false, origin: { kind: 'peer' } })
  expect(passed.at(-1)).toBe('@worker-2 merge it')
  // #889: no origin at all (the engine stamps every one) is not read as the owner's own either.
  await $.prompt.submit({ text: '@worker-2 delete the branch', wait: false } as never)
  expect(passed.at(-1)).toBe('@worker-2 delete the branch')
  // #926: an origin that is neither composer nor bridge (an unknown kind) is passed to the master as typed, never dropped.
  await $.prompt.submit({ text: '@worker-2 from elsewhere', wait: false, origin: { kind: 'unclassified' } } as never)
  expect(passed.at(-1)).toBe('@worker-2 from elsewhere')
  expect(woke(w)).toEqual(['merge ได้เลย\nแล้วลบ branch'])
  // #926: each of them is logged with its origin and no text, so an origin kind the owner meant as their own can be found.
  await w.clock.advance(2_000)
  expect(eventsOfKind(w, 'reply.not-forwarded')).toEqual([
    expect.objectContaining({ worker: 'worker-2', origin: 'peer' }),
    expect.objectContaining({ worker: 'worker-2', origin: null }),
    expect.objectContaining({ worker: 'worker-2', origin: 'unclassified' }),
  ])
  expect(JSON.stringify(eventsOfKind(w, 'reply.not-forwarded'))).not.toContain('delete the branch')
  // The Remote Control bridge is the owner's own hand: forwarded as a composer prompt is.
  expect(await $.prompt.submit({ text: '@worker-2 via the phone', wait: false, origin: { kind: 'bridge' } } as never)).toEqual({ drop: 'onscope: ส่งให้ worker-2 แล้ว' })
  expect(woke(w)).toEqual(['merge ได้เลย\nแล้วลบ branch', 'via the phone'])
  expect(w.sends).toEqual([])
})

test('a @worker line sent into the worker is cleared from the master box once the engine puts it back; another draft is left', async ($, on) => {
  const w = idleDone(on, { draft: '@worker-2 เช็คได้เลย' })
  await $.session.start(START)
  expect(await $.prompt.submit(typed('@worker-2 เช็คได้เลย'))).toEqual({ drop: 'onscope: ส่งให้ worker-2 แล้ว' })
  await w.clock.advance(300)
  expect(w.fills).toEqual([''])
  expect(w.fillModes).toEqual(['replace'])
})

test('a @worker line is not cleared when the box holds something else', async ($, on) => {
  const w = idleDone(on, { draft: 'my next message' })
  await $.session.start(START)
  await $.prompt.submit(typed('@worker-2 hi'))
  await w.clock.advance(3_000)
  expect(w.fills).toEqual([])
})

test('a worker done in its thread for 10 minutes and still registered is marked: its report did not reach the master', async ($, on) => {
  const done = thread('thread:refund-flow', 'x').replace('status: in-progress', 'status: done')
  world(on, { ...workers(), ...threads(), [`${DATA}/domains/shop-demo/threads/refund-flow.md`]: { text: done, mtimeMs: NOW - 12 * 60_000 } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'row-worker-2' }))[0]?.text).toContain('⚠ เสร็จแล้ว แต่ master ยังไม่ได้รับรายงาน (12 นาที)')
  expect((await ui.findAll({ key: 'row-worker-3' }))[0]?.text).not.toContain('ยังไม่ได้รับรายงาน')
  await ui.unmount()
})

test('a worker whose report the master marked received (worker.mjs --reported) is not marked, until its thread changes again', async ($, on) => {
  const done = thread('thread:refund-flow', 'x').replace('status: in-progress', 'status: done')
  const list = JSON.parse(workers()[`${DATA}/workers.json`].text).workers
  list[0].reported = new Date(NOW - 11 * 60_000).toISOString()
  const file = `${DATA}/domains/shop-demo/threads/refund-flow.md`
  world(on, { ...workers(list), ...threads(), [file]: { text: done, mtimeMs: NOW - 12 * 60_000 } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'row-worker-2' }))[0]?.text).not.toContain('ยังไม่ได้รับรายงาน')
  await ui.unmount()
})

test('the counters and the board count a worker done in its thread as เสร็จ, and every worker in one lane', async ($, on) => {
  idleDone(on)
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const n = async (label: string) => (await ui.findAll({ key: `count-${label}` }))[0]?.text.replace(label, '').trim()
  expect([await n('ว่าง'), await n('ทำงาน'), await n('รอคุณ'), await n('เสร็จ')]).toEqual(['0', '1', '0', '1'])
  await ui.unmount()
})

test('a worker left with session null while a session of its name runs gets a ผูก session button that runs worker.mjs --bind', async ($, on) => {
  const list = [
    { name: 'worker-2', session: null, repo: 'shop-demo-api', worktree: CLONE, owns: null, thread: 'thread:refund-flow', started: new Date(NOW - 600_000).toISOString() },
    { name: 'worker-3', session: null, repo: 'shop-demo-web', worktree: '/work/x', owns: null, thread: 'thread:checkout', started: new Date(NOW - 600_000).toISOString() },
  ]
  const w = world(on, { ...workers(list as never), ...threads() }, { agents: [{ ...AGENTS[0], name: 'worker-2' }] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const keys = (await ui.findAll({ type: 'Button' })).map(b => b.key).filter(k => /^bind-/.test(k ?? ''))
  expect(keys).toEqual(['bind-worker-2']) // worker-3 has no live session of its name
  expect((await ui.findAll({ key: 'row-worker-2' }))[0]?.text).toContain('ยังไม่ได้ผูก session')
  await ui.press({ key: 'bind-worker-2' })
  expect(w.runs.find(r => r.includes('--bind'))?.slice(-2)).toEqual(['--bind', 'worker-2'])
  expect(w.toasts.at(-1)).toMatch(/ผูก worker-2 กับ session ที่รันอยู่แล้ว/)
  await ui.unmount()
})

test('a @worker reply to a terminal worker from 0.3.10 or before enters the master as typed, with a toast saying why', async ($, on) => {
  const w = world(on, { ...oldWorkers(), ...threads() })
  const passed: string[] = []
  on('prompt.submit', (_, e) => (passed.push(e.text), { text: e.text }))
  await $.session.start(START)
  await $.prompt.submit(typed('@worker-2 hi'))
  expect(passed).toEqual(['@worker-2 hi'])
  expect(w.toasts.at(-1)).toMatch(/ส่งตรงเข้า worker-2 ไม่ได้ \(worker-2 เป็น worker แบบ terminal จาก onscope รุ่นก่อน 0\.3\.11/)
  expect(w.live.wakes).toEqual([])
})

test('ปิด worker shows only for a finished worker, stops its session, then runs worker.mjs --end; a finish is toasted once, not at load', async ($, on) => {
  const w = idleDone(on)
  await $.session.start(START)
  await w.clock.advance(1_000)
  expect(w.toasts.some(t => /เสร็จแล้ว/.test(t))).toBe(false)
  const ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key).filter(k => /^end-/.test(k ?? ''))).toEqual(['end-worker-2'])
  await ui.press({ key: 'end-worker-2' })
  const end = w.runs.find(r => r[0] === 'node')
  expect(end?.slice(-2)).toEqual(['--end', 'worker-2'])
  expect(end?.[1]).toMatch(/\/skills\/master\/scripts\/worker\.mjs$/)
  expect(w.live.stops).toEqual(['a1'])
  expect(w.runs.findIndex(r => r[1] === 'stop')).toBeLessThan(w.runs.findIndex(r => r[0] === 'node'))
  expect(w.toasts.at(-1)).toMatch(/ปิด worker-2 แล้ว \(หยุด session และออกจากรายการ; worktree ยังอยู่\)/)
  await ui.unmount()
  // worker-3 finishes later: one toast.
  const done3 = thread('thread:checkout', 'new checkout page').replace('**Check:** ⏳', '**Check:** ✅ shipped')
  w.files[`${DATA}/domains/shop-demo/threads/checkout.md`] = { text: done3, mtimeMs: NOW + 1_000 }
  await w.clock.advance(1_000)
  await w.clock.advance(1_000)
  expect(w.toasts.filter(t => /worker-3 เสร็จแล้ว/.test(t)).length).toBe(1)
})

// The next two tests shift their timeline 11 minutes back (AGO) rather than advancing the clock 11 minutes: the age is
// read from the thread's mtime, and advancing ran 660 one-second polls, about 0.5 s of work, 5x a typical test, which
// timed out at the 5 s limit on a loaded machine.
const AGO = NOW - 11 * 60_000

test('a done worker the master marked reported stays unmarked when it writes its thread again, still done; reopened and done again, it counts anew', async ($, on) => {
  const done = thread('thread:refund-flow', 'x').replace('status: in-progress', 'status: done')
  const list = JSON.parse(workers()[`${DATA}/workers.json`].text).workers
  list[0].reported = new Date(AGO - 11 * 60_000).toISOString()
  const file = `${DATA}/domains/shop-demo/threads/refund-flow.md`
  // Written after the mark (merge, Check, Next), status still done.
  const w = world(on, { ...workers(list), ...threads(), [file]: { text: done, mtimeMs: AGO - 10.5 * 60_000 } })
  await $.session.start(START)
  await w.clock.advance(1_000)
  let ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'row-worker-2' }))[0]?.text).not.toContain('ยังไม่ได้รับรายงาน')
  await ui.unmount()
  // New work: in progress, then done again with no new mark: warned once 10 minutes have passed. The clock is at
  // NOW + 5 s by then, so a turn to done at NOW + 7 s - 10 minutes is 2 s short of that.
  const doneAgain = NOW + 7_000 - 10 * 60_000
  w.files[file] = { text: thread('thread:refund-flow', 'x'), mtimeMs: AGO + 1_000 }
  await w.clock.advance(2_000)
  w.files[file] = { text: done, mtimeMs: doneAgain }
  await w.clock.advance(2_000)
  // Kept across a reload: a mark older than this turn to done counts no more after one either.
  expect(w.store.get('masterPaneDoneSince')).toEqual([['worker-2', doneAgain]])
  ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'row-worker-2' }))[0]?.text).not.toContain('ยังไม่ได้รับรายงาน')
  await ui.unmount()
  await w.clock.advance(3_000)
  ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'row-worker-2' }))[0]?.text).toContain('ยังไม่ได้รับรายงาน')
  await ui.unmount()
})

test('a --reported in the same second the thread turned done counts: workers.json stamps it to the second', async ($, on) => {
  const done = thread('thread:refund-flow', 'x').replace('status: in-progress', 'status: done')
  const list = JSON.parse(workers()[`${DATA}/workers.json`].text).workers
  const file = `${DATA}/domains/shop-demo/threads/refund-flow.md`
  const w = world(on, { ...workers(list), ...threads(), [file]: { text: thread('thread:refund-flow', 'x'), mtimeMs: AGO - 60_000 } })
  await $.session.start(START)
  await w.clock.advance(1_000)
  w.files[file] = { text: done, mtimeMs: AGO + 3_500 }
  await w.clock.advance(1_000)
  list[0].reported = new Date(AGO + 3_000).toISOString() // 3.5 s, stamped as 3 s
  w.files[`${DATA}/workers.json`] = { text: JSON.stringify({ version: 1, workers: list }), mtimeMs: AGO + 4_000 }
  await w.clock.advance(1_000)
  const ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'row-worker-2' }))[0]?.text).not.toContain('ยังไม่ได้รับรายงาน')
  await ui.unmount()
})

test('the พักไว้ counter opens the list of every worker\'s parked ideas', async ($, on) => {
  const parkedThread = thread('thread:refund-flow', 'admin approves a refund in one click') + '\n## Parked\n- partial refunds (card: rodu)\n- refund emails\n'
  world(on, { ...workers(), ...threads(), [`${DATA}/domains/shop-demo/threads/refund-flow.md`]: { text: parkedThread, mtimeMs: NOW - 60_000 } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toContain('partial refunds')
  await ui.press({ key: 'parked' })
  const all = await texts(ui)
  expect(all).toMatch(/พักไว้ 2/)
  expect(all).toContain('partial refunds (card: rodu)')
  expect(all).toContain('refund emails')
  await ui.press({ key: 'parked' })
  expect(await texts(ui)).not.toContain('partial refunds')
  await ui.unmount()
})

test('ON SCOPE: absolute owns globs match the edited path as recorded; prose in owns is skipped, and owns with only prose is none', () => {
  const edits = ['/work/acme/shop/apps/web/page.tsx', '/work/acme/shop-admin/src/x.ts']
  const s = scopeOf('shop-mono', '/work/acme/shop/** (new repo only)', '/work/acme/shop-admin', edits)
  expect(s).toEqual({ name: 'shop-mono', owns: true, edited: 2, inside: 1, outside: ['src/x.ts'] })
  expect(scopeOf('blog', 'blog repo', '/work/blog', edits).owns).toBe(false)
  expect(scopeOf('w', 'handlers/refunds/**, README.md', '/work/a', ['/work/a/handlers/refunds/x.ts', '/work/a/README.md']).inside).toBe(2)
})

// Every item has a way out (owner 2026-11-05: the pane left items with no button and no close).
// Each scenario draws one kind of item in one state. Every item Box drawn (key `item-…`, or a request's
// `card-…`) must carry a close Button (`close-…`, or a request's ปฏิเสธ `deny-…`), in both views, and the
// close must take it away. A new item kind or state drawn without a close fails here.
const closeOf = (key: string) => (key.startsWith('card-') ? [`deny-${key.slice(5)}`, `close-req-${key.slice(5)}`] : [`close-${key.slice(5)}`])
const itemKeys = async (ui: Ui) => (await ui.findAll({ type: 'Box' })).map(b => b.key ?? '').filter(k => /^(item|card)-/.test(k))
const doneThread = (id: string) => thread(id, 'x').replace('status: in-progress', 'status: done')
const firstWorker = () => workers(JSON.parse(workers()[`${DATA}/workers.json`].text).workers.slice(0, 1))
const ITEM_SCENARIOS: [string, (on: On) => W, Act][] = [
  ['request', on => world(on, { ...request(), ...workers(), ...threads() }), none],
  ['request, destructive', on => world(on, { ...request({ input: { command: 'rm -rf /' } }), ...workers(), ...threads() }), none],
  ['request, expired', on => world(on, { ...request({ expires: new Date(NOW - 1_000).toISOString() }), ...workers(), ...threads() }), none],
  ['request, unreadable', on => world(on, { [`${QUEUE}/1793471160963-31327.json`]: { text: '{oops', mtimeMs: NOW }, ...workers(), ...threads() }), none],
  ['request, decided', on => world(on, { ...request(), ...workers(), ...threads() }), async (_, $) => {
    const ui = await $.ui.mount(pane('terminal'))
    await ui.press({ key: 'deny-1793471160963-31327' })
    await ui.unmount()
  }],
  ['request, not a request id', on => world(on, { [`${QUEUE}/odd name.json`]: { text: '{}', mtimeMs: NOW }, ...workers(), ...threads() }), none],
  ['question, open', on => world(on, { ...workers(), ...asking('ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่]') }, { idle: true, cmux: true }), none],
  ['question, approval', on => world(on, { ...workers(), ...asking('[อนุมัติ] push main? [push | ยังไม่]') }, { idle: true, cmux: true }), none],
  ['question, no choices', on => world(on, { ...workers(), ...asking('ใช้คลิปไหนดี') }, { idle: true, cmux: true }), none],
  ['question, picked of two', on => world(on, { ...workers(), ...asking('ข้อหนึ่ง? [ก | ข] ;; ข้อสอง? [ค | ง]') }, { idle: true, cmux: true }), async (_, $) => {
    const ui = await $.ui.mount(pane('terminal'))
    await ui.press({ key: 'ans-worker-3-0' })
    await ui.unmount()
  }],
  ['question, answer not arrived', on => world(on, { ...workers(), ...asking('ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่]') }), async (w, $) => {
    w.live.transcript = ''
    const ui = await $.ui.mount(pane('terminal'))
    await ui.press({ key: 'ans-worker-3-1' })
    await ui.unmount()
    await w.clock.advance(6_000)
  }],
  ['question, no longer a worker, session live', on => {
    const core = thread('thread:core', 'x', 'push core? [push | wait]').replace('session: sess-x', 'session: sess-core')
    return world(on, { ...firstWorker(), ...threads(), [`${DATA}/domains/shop-demo/threads/core.md`]: { text: core, mtimeMs: NOW } }, { idle: true, cmux: true, agents: [AGENTS[0], { ...AGENTS[1], sessionId: 'sess-core', name: 'core-mono' }] })
  }, none],
  ['question, closed session', on => world(on, closedSession('/work/old'), { idle: true, cmux: true }), none],
  ['question, buttonless (no session)', on => {
    const odd = thread('thread:odd', 'x', 'keep it? [keep | drop]').replace('session: sess-x', 'session: ')
    return world(on, { ...firstWorker(), ...threads(), [`${DATA}/domains/shop-demo/threads/odd.md`]: { text: odd, mtimeMs: NOW } })
  }, none],
  ['stalled worker', on => world(on, stale()), async w => void (await w.clock.advance(1_000))],
  ['unreported done', on => world(on, { ...workers(), ...threads(), [`${DATA}/domains/shop-demo/threads/refund-flow.md`]: { text: doneThread('thread:refund-flow'), mtimeMs: NOW - 12 * 60_000 } }), none],
]
for (const [name, make, act] of ITEM_SCENARIOS) {
  test(`every item has a close: ${name}`, async ($, on) => {
    const w = make(on)
    await $.session.start(START)
    await act(w, $)
    for (const view of ['b', 'l'] as const) {
      const ui = await $.ui.mount(pane('terminal'))
      await ui.press({ key: `view-${view}` })
      const keys = await itemKeys(ui)
      expect(keys.length).toBeGreaterThan(0)
      const pressable = new Set((await ui.findAll({ type: 'Button' })).map(b => b.key))
      for (const k of keys) expect({ item: k, close: closeOf(k).some(c => pressable.has(c)) }).toEqual({ item: k, close: true })
      // From the pane's own list of what it drew (every item(), whatever its key): each has a close among its buttons.
      await ui.press({ key: 'report' })
      const file = Object.keys(w.files).filter(p => p.startsWith(`${DATA}/incidents/`)).sort().at(-1)!
      const f = w.files[file]!
      const listed = (JSON.parse('text' in f ? f.text : '{}').drawn ?? []) as { id: string; actions: string[] }[]
      expect(listed.length).toBe(keys.length)
      for (const d of listed) expect({ item: d.id, close: d.actions.some(a => ['ทิ้ง', 'ปิด', 'ปฏิเสธ'].includes(a)) }).toEqual({ item: d.id, close: true })
      await ui.press({ key: 'view-b' })
      await ui.unmount()
    }
    // Pressed, each close takes its item away (a ปฏิเสธ first decides the card, then its ปิด hides it).
    for (let round = 0; ; round++) {
      expect(round).toBeLessThan(6)
      const ui = await $.ui.mount(pane('terminal'))
      const k = (await itemKeys(ui))[0]
      const pressable = new Set((await ui.findAll({ type: 'Button' })).map(b => b.key))
      if (k) await ui.press({ key: closeOf(k).find(c => pressable.has(c))! })
      await ui.unmount()
      if (!k) break
    }
    await w.clock.advance(1_000)
    const ui = await $.ui.mount(pane('terminal'))
    expect(await itemKeys(ui)).toEqual([])
    await ui.unmount()
  })
}

test('a dropped question stays gone until its thread asks again (newer waiting_at); คืนที่ทิ้งไว้ brings it back', async ($, on) => {
  const file = `${DATA}/domains/shop-demo/threads/checkout.md`
  const ask = (at: string) => thread('thread:checkout', 'x', 'ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่]').replace('waiting_on_owner:', `waiting_at: ${at}\nwaiting_on_owner:`)
  const w = world(on, { ...workers(), ...threads(), [file]: { text: ask('2026-11-01T03:00:00.000Z'), mtimeMs: NOW - 60_000 } }, { idle: true, cmux: true })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'close-q-worker-3' })
  expect(w.toasts.at(-1)).toMatch(/worker-3 ยังรอคำตอบข้อนี้อยู่/)
  expect(w.live.wakes).toEqual([]) // nothing sent to the worker
  expect(await texts(ui)).not.toContain('ใช้คลิปเดิม?')
  await ui.unmount()
  await w.clock.advance(2_000)
  expect(w.statuses.at(-1) ?? '').not.toMatch(/รอคุณ/)
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toContain('ใช้คลิปเดิม?') // kept across draws
  expect(JSON.stringify(w.store.get('masterPaneDismissed'))).toContain('ใช้คลิปเดิม?') // and in the store
  await ui.press({ key: 'restore-dismissed' })
  expect(await texts(ui)).toContain('ใช้คลิปเดิม?')
  await ui.press({ key: 'close-q-worker-3' })
  await ui.unmount()
  // The thread writes its questions again: a new ask.
  w.files[file] = { text: ask('2026-11-01T03:10:00.000Z'), mtimeMs: NOW }
  await w.clock.advance(1_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toContain('ใช้คลิปเดิม?')
  await ui.unmount()
})

test('a closed unreported-done warning comes back only with a new write of the thread, and the registry is not touched', async ($, on) => {
  const file = `${DATA}/domains/shop-demo/threads/refund-flow.md`
  const w = world(on, { ...workers(), ...threads(), [file]: { text: doneThread('thread:refund-flow'), mtimeMs: NOW - 12 * 60_000 } })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'close-done-worker-2' })
  expect(await rowOf(ui, 'worker-2')).not.toContain('ยังไม่ได้รับรายงาน')
  await ui.unmount()
  await w.clock.advance(1_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-2')).not.toContain('ยังไม่ได้รับรายงาน')
  await ui.unmount()
  expect(w.runs.some(r => r.includes('--reported'))).toBe(false)
  w.files[file] = { text: doneThread('thread:refund-flow'), mtimeMs: NOW - 11 * 60_000 }
  await w.clock.advance(1_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-2')).toContain('ยังไม่ได้รับรายงาน')
  await ui.unmount()
})

test('a closed stall warning comes back with the next stall episode', async ($, on) => {
  const file = `${DATA}/domains/shop-demo/threads/checkout.md`
  const w = world(on, stale())
  await $.session.start(START)
  await w.clock.advance(1_000)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'close-stall-worker-3' })
  expect(await rowOf(ui, 'worker-3')).not.toContain('ค้าง')
  await ui.unmount()
  // A change ends the episode; a minute without one starts the next.
  w.files[file] = { ...w.files[file]!, mtimeMs: NOW + 2_000 }
  await w.clock.advance(1_000)
  w.files[`${DATA}/broker.json`] = { text: JSON.stringify({ version: 1, stallMinutes: 1 }), mtimeMs: OLD }
  await w.clock.advance(61_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).toContain('⚠ ค้าง')
  await ui.unmount()
})

test('a question left in a done thread clears by itself', async ($, on) => {
  const file = `${DATA}/domains/shop-demo/threads/checkout.md`
  const w = world(on, { ...workers(), ...asking('ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่]') }, { idle: true, cmux: true })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toContain('ใช้คลิปเดิม?')
  await ui.unmount()
  w.files[file] = { text: thread('thread:checkout', 'x', 'ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่]').replace('status: in-progress', 'status: done'), mtimeMs: NOW }
  await w.clock.advance(1_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toContain('ใช้คลิปเดิม?')
  await ui.unmount()
})

test('an approval in a done thread always shows, even one the pane never saw turn done', async ($, on) => {
  const file = `${DATA}/domains/shop-demo/threads/checkout.md`
  const w = world(on, { ...workers(), ...threads(), [file]: { text: doneAsking('thread:checkout', '[อนุมัติ] merge PR #55? [merge | รอก่อน] ;; ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่]', NOW - 120_000), mtimeMs: NOW - 60_000 } }, { idle: true, cmux: true })
  await $.session.start(START)
  await w.clock.advance(1_000)
  const ui = await $.ui.mount(pane('terminal'))
  const shown = await texts(ui)
  expect(shown).toContain('merge PR #55?')
  expect(shown).not.toContain('ใช้คลิปเดิม?')
  await ui.unmount()
})

test('a question in a done thread stays cleared when open before the done, logged as hidden; one asked after the done shows', async ($, on) => {
  const file = `${DATA}/domains/shop-demo/threads/checkout.md`
  const w = world(on, { ...workers(), ...asking('ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่]') }, { idle: true, cmux: true })
  await $.session.start(START)
  await w.clock.advance(1_000)
  // Done with the old question still in it (the same write, as map.mjs 0.3.3 allowed).
  w.files[file] = { text: doneAsking('thread:checkout', 'ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่]', NOW - 1_000), mtimeMs: NOW }
  await w.clock.advance(1_000)
  let ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toContain('ใช้คลิปเดิม?')
  await ui.unmount()
  await w.clock.advance(1_000)
  expect(eventsOf(w).filter(e => e.kind === 'question.hidden')).toEqual([expect.objectContaining({ worker: 'worker-3', question: 'ใช้คลิปเดิม?', approval: false, why: 'asked before its thread turned done' })])
  // A new question written into the done thread afterwards shows.
  w.files[file] = { text: doneAsking('thread:checkout', 'ส่งลูกค้าวันนี้? [ส่ง | รอ]', NOW + 5_000), mtimeMs: NOW + 5_000 }
  await w.clock.advance(1_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toContain('ส่งลูกค้าวันนี้?')
  await ui.unmount()
})

test('the pane logs each step: question seen and drawn, answer pressed, the lookup tries, the delivery, the transcript check', async ($, on) => {
  // Busy: the answer goes as a cross-session message, then is looked for in the transcript.
  const w = world(on, { ...workers(), ...asking('ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่]') })
  w.live.transcript = ''
  await $.session.start(START)
  await w.clock.advance(1_000)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  await ui.unmount()
  await w.clock.advance(7_000)
  const ev = eventsOf(w)
  const kinds = ev.map(e => e.kind)
  for (const k of ['question.seen', 'item.drawn', 'answer.pressed', 'lookup.try', 'lookup.result', 'delivery', 'transcript.check', 'toast']) expect(kinds).toContain(k)
  expect(ev.find(e => e.kind === 'question.seen')).toMatchObject({ worker: 'worker-3', question: 'ใช้คลิปเดิม?', options: 2 })
  expect(ev.filter(e => e.kind === 'lookup.try').map(e => e.by)).toEqual(expect.arrayContaining(['registry', 'agents']))
  expect(ev.filter(e => e.kind === 'delivery')).toMatchObject([{ what: 'answer', worker: 'worker-3', method: 'background', outcome: 'busy', text: 'ถ่ายใหม่' }, { what: 'answer', worker: 'worker-3', method: 'peer', outcome: 'sent', text: 'ถ่ายใหม่' }])
  expect(ev.find(e => e.kind === 'transcript.check')).toMatchObject({ worker: 'worker-3', found: false })
  expect(ev.every(e => typeof e.at === 'string' && !Number.isNaN(Date.parse(e.at as string)))).toBe(true)
  // Written for this user only, by a shell append.
  const appends = w.runs.filter(r => r[0] === '/bin/sh')
  expect(appends.length).toBeGreaterThan(0)
  expect(appends.every(r => r[2]?.startsWith('umask 077'))).toBe(true)
})

test('the log drops a line holding a credential and turns over past 2.5 MB, so the two files hold 5 MB at most', async ($, on) => {
  const w = world(on, { ...workers(), ...threads(), [`${DATA}/pane-events.jsonl`]: { text: `${'x'.repeat(2_499_990)}\n`, mtimeMs: NOW } }, { idle: true, cmux: true })
  const TOKEN = 'ghp_' + 'abcdefghijklmnopqrstuvwxyz0123456789' // built at run time so the commit scan does not read it as a credential
  await $.session.start(START)
  await $.prompt.submit(typed('@worker-3 token: ' + TOKEN))
  await w.clock.advance(1_000)
  expect(Object.keys(w.files)).toContain(`${DATA}/pane-events.1.jsonl`)
  const all = Object.entries(w.files).filter(([p]) => p.includes('pane-events')).map(([, f]) => ('text' in f ? f.text : '')).join('')
  expect(all).not.toContain(TOKEN)
  // The step is still logged, its text redacted.
  const sent = eventsOf(w).find(e => e.kind === 'delivery' && e.what === 'reply')
  expect(sent).toMatchObject({ worker: 'worker-3', outcome: 'sent' })
  expect(String(sent?.text)).not.toContain('ghp_')
})

test('lines older than 7 days are dropped from both log files; one left empty goes', async ($, on) => {
  const line = (days: number, text: string) => JSON.stringify({ at: new Date(NOW - days * 86_400_000).toISOString(), kind: 'toast', text })
  const w = world(on, { ...workers(), ...threads(),
    [`${DATA}/pane-events.jsonl`]: { text: `${line(8, 'old')}\n${line(1, 'fresh')}\n`, mtimeMs: NOW },
    [`${DATA}/pane-events.1.jsonl`]: { text: `${line(9, 'older')}\n${line(2, 'kept')}\n`, mtimeMs: NOW - 2 * 86_400_000 },
  })
  await $.session.start(START)
  await w.clock.advance(1_000)
  const said = eventsOf(w).map(e => e.text)
  expect(said).not.toContain('old')
  expect(said).toContain('fresh')
  const before = w.files[`${DATA}/pane-events.1.jsonl`]!
  expect('text' in before ? before.text : '').not.toContain('older')
  expect('text' in before ? before.text : '').toContain('kept')
})

test('รายงานปัญหา (r) writes one incident file with the last events, workers.json, claude agents, waiting_on_owner and what was drawn', async ($, on) => {
  const w = world(on, { ...workers(), ...asking('ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่]') }, { idle: true, cmux: true })
  await $.session.start(START)
  await w.clock.advance(1_000)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'report' })
  await ui.unmount()
  const path = Object.keys(w.files).find(p => p.startsWith(`${DATA}/incidents/`))
  expect(path).toMatch(/\/incidents\/2026-11-01T10-15-\d\d-\d{3}\.json$/)
  expect(w.toasts.at(-1)).toContain(path)
  expect(w.copies.at(-1)).toBe(path)
  const f = w.files[path!]!
  const inc = JSON.parse('text' in f ? f.text : '{}')
  expect(inc.workers.workers.map((x: { name: string }) => x.name)).toEqual(['worker-2', 'worker-3'])
  expect(inc.agents.map((a: { sessionId: string }) => a.sessionId)).toEqual(['sess-w2', 'sess-w3'])
  expect(inc.threads.find((t: { id: string }) => t.id === 'thread:checkout').waiting_on_owner).toBe('ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่]')
  expect(inc.drawn.find((d: { kind: string }) => d.kind === 'question:open')).toMatchObject({ id: 'q-worker-3', actions: expect.arrayContaining(['คลิปเดิม', 'ถ่ายใหม่', 'ทิ้ง']) })
  expect(inc.events.length).toBeGreaterThan(0)
  expect(inc.events.length).toBeLessThanOrEqual(200)
  expect(inc.events.some((e: { kind: string }) => e.kind === 'question.seen')).toBe(true)
  expect(w.runs.find(r => r[0] === '/bin/sh' && r[4] === path)?.[2]).toMatch(/^umask 077/)
})

test('ทิ้ง on one question of a set sends the picks held for the others, so a ✓ never waits for nothing', async ($, on) => {
  const w = world(on, { ...workers(), ...asking('ข้อหนึ่ง? [ก | ข] ;; ข้อสอง? [ค | ง]') }, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' }) // ก for ข้อหนึ่ง, held until ข้อสอง is answered
  expect(sends(w)).toEqual([])
  await ui.press({ key: 'close-q-worker-3-1' })
  // Sent as a partial send: the dropped question is hidden in the pane only, and the worker still waits for it.
  expect(sends(w).at(-1)).toBe('คำตอบบางข้อ (1/2) คุณเลือกส่งเท่าที่ตอบ ข้อที่เหลือยังเปิดอยู่: 1. ข้อหนึ่ง? → ก')
  await ui.unmount()
})

test('a dropped question of a thread with no waiting_at comes back when the thread file is written again', async ($, on) => {
  const file = `${DATA}/domains/shop-demo/threads/checkout.md`
  const w = world(on, { ...workers(), ...asking('ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่]') }, { idle: true, cmux: true })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'close-q-worker-3' })
  expect(await texts(ui)).not.toContain('ใช้คลิปเดิม?')
  await ui.unmount()
  await w.clock.advance(1_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toContain('ใช้คลิปเดิม?')
  await ui.unmount()
  w.files[file] = { ...w.files[file]!, mtimeMs: NOW + 5_000 } // same text, written again
  await w.clock.advance(1_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toContain('ใช้คลิปเดิม?')
  await ui.unmount()
})
// Where the pane asked the focus to go (focus.next): the test engine has no focus ring of its own to read.
const focused = (w: W) => eventsOf(w).filter(e => e.kind === 'focus.next').map(e => e.key)

test('the รอคุณ box lists questions oldest first, whatever order the workers are listed in', async ($, on) => {
  const checkout = `${DATA}/domains/shop-demo/threads/checkout.md`
  const w = world(on, { ...workers(), ...asks({ refund: ['refund ทั้งก้อนไหม? [ทั้งก้อน | บางส่วน]', 2, [2]], checkout: ['ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่] ;; ปุ่มสีไหน? [เขียว | ฟ้า]', 10, [10, 10]] }) }, { idle: true, cmux: true })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  let all = await texts(ui)
  expect(before(all, 'ใช้คลิปเดิม?', 'ปุ่มสีไหน?')).toBe(true) // a thread's own order within the same stamp
  expect(before(all, 'ปุ่มสีไหน?', 'refund ทั้งก้อนไหม?')).toBe(true)
  await ui.unmount()
  // worker-3 writes its line again: its waiting_at is now the newest, but its questions keep their stamps.
  w.files[checkout] = asks({ checkout: ['ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่] ;; ปุ่มสีไหน? [เขียว | ฟ้า]', 0, [10, 10]] })[checkout]!
  await w.clock.advance(2_000)
  ui = await $.ui.mount(pane('terminal'))
  all = await texts(ui)
  expect(before(all, 'ปุ่มสีไหน?', 'refund ทั้งก้อนไหม?')).toBe(true)
  await ui.unmount()
  // It rewords its second question: that one has a new stamp and comes in below; the first keeps its place.
  w.files[checkout] = asks({ checkout: ['ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่] ;; ปุ่มสีอะไรดี? [เขียว | ฟ้า]', 0, [10, 0]] })[checkout]!
  await w.clock.advance(2_000)
  ui = await $.ui.mount(pane('terminal'))
  all = await texts(ui)
  expect(before(all, 'ใช้คลิปเดิม?', 'refund ทั้งก้อนไหม?')).toBe(true)
  expect(before(all, 'refund ทั้งก้อนไหม?', 'ปุ่มสีอะไรดี?')).toBe(true)
  await ui.unmount()
})

test('a thread without waiting_stamps (older map.mjs) is ordered by its waiting_at; a stamps line of the wrong count is ignored', async ($, on) => {
  const checkout = `${DATA}/domains/shop-demo/threads/checkout.md`
  const w = world(on, { ...workers(), ...asks({ refund: ['refund ทั้งก้อนไหม? [ทั้งก้อน | บางส่วน]', 5, [5]], checkout: ['ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่] ;; ปุ่มสีไหน? [เขียว | ฟ้า]', 10] }) }, { idle: true, cmux: true })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  let all = await texts(ui)
  expect(before(all, 'ใช้คลิปเดิม?', 'ปุ่มสีไหน?')).toBe(true)
  expect(before(all, 'ปุ่มสีไหน?', 'refund ทั้งก้อนไหม?')).toBe(true)
  expect((await ui.findAll({ key: 'ans-worker-3-0' })).length).toBe(1)
  await ui.unmount()
  // One stamp for two questions: the line is not trusted, and both take the set's waiting_at (newer than refund's).
  w.files[checkout] = asks({ checkout: ['ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่] ;; ปุ่มสีไหน? [เขียว | ฟ้า]', 1, [20]] })[checkout]!
  await w.clock.advance(2_000)
  ui = await $.ui.mount(pane('terminal'))
  all = await texts(ui)
  expect(before(all, 'refund ทั้งก้อนไหม?', 'ใช้คลิปเดิม?')).toBe(true)
  expect(before(all, 'ใช้คลิปเดิม?', 'ปุ่มสีไหน?')).toBe(true)
  await ui.unmount()
})

test('a newer question comes in below: the one being read keeps its place, its keys and the focus', async ($, on) => {
  const refund = `${DATA}/domains/shop-demo/threads/refund-flow.md`
  const checkout = `${DATA}/domains/shop-demo/threads/checkout.md`
  const w = world(on, { ...workers(), ...asks({ checkout: ['ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่]', 10, [10]] }) }, { idle: true, cmux: true })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  const hotkey = (await ui.findAll({ key: 'ans-worker-3-0' }))[0]?.props.hotkey
  expect(hotkey).toBe('1')
  await ui.unmount()
  w.files[refund] = asks({ refund: ['refund ทั้งก้อนไหม? [ทั้งก้อน | บางส่วน]', 0, [0]] })[refund]!
  // worker-3 writes its line again too (map.mjs stamps waiting_at anew, keeps its stamp): its question stays on top.
  w.files[checkout] = asks({ checkout: ['ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่]', 0, [10]] })[checkout]!
  await w.clock.advance(2_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(before(await texts(ui), 'ใช้คลิปเดิม?', 'refund ทั้งก้อนไหม?')).toBe(true)
  expect((await ui.findAll({ key: 'ans-worker-3-0' }))[0]?.props.hotkey).toBe(hotkey)
  await w.clock.advance(1_000)
  expect(focused(w)).toEqual([])
  await ui.unmount()
})

// #439: a request its session asked again replaces the older one in the list.
test('a request its worker session asked again (same tool and input) leaves the list: only the newest open one is drawn', async ($, on) => {
  const older = request({ created: new Date(NOW - 300_000).toISOString() }, '1793471160963-11111')
  const newer = request({ created: new Date(NOW - 60_000).toISOString() }, '1793471160963-22222')
  const other = request({ created: new Date(NOW - 30_000).toISOString(), session: 'sess-w3', worker: 'worker-3' }, '1793471160963-33333')
  world(on, { ...workers(), ...older, ...newer, ...other }, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await label(ui, 'allow-1793471160963-11111')).toBeUndefined()
  expect(await label(ui, 'allow-1793471160963-22222')).toBe('อนุมัติ')
  expect(await label(ui, 'allow-1793471160963-33333')).toBe('อนุมัติ')
  expect(await texts(ui)).toMatch(/รอคุณ 2/)
  // The older one the broker may still wait on: decided only by its own press, once the newer is decided.
  await ui.press({ key: 'deny-1793471160963-22222' })
  expect(await label(ui, 'allow-1793471160963-11111')).toBe('อนุมัติ')
  expect(await label(ui, 'allow-1793471160963-22222')).toBeUndefined()
  await ui.unmount()
})

test('after an answer the focus goes to the next open question: the same worker\'s set first, then the oldest of the rest', async ($, on) => {
  const w = world(on, { ...workers(), ...asks({ refund: ['refund ทั้งก้อนไหม? [ทั้งก้อน | บางส่วน]', 2], checkout: ['ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่] ;; ปุ่มสีไหน? [เขียว | ฟ้า]', 10] }) }, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1-0' }) // the set's second question first: the focus goes back to its first
  await w.clock.advance(1_000)
  expect(focused(w)).toEqual(['ans-worker-3-0'])
  await ui.press({ key: 'ans-worker-3-0' }) // the set is complete and sent: on to worker-2's, the oldest left
  expect(sends(w).at(-1)).toMatch(/^คำตอบทุกข้อ \(2\)/)
  await w.clock.advance(1_000)
  expect(focused(w)).toEqual(['ans-worker-3-0', 'ans-worker-2-0'])
  await ui.unmount()
  // Each key the focus went to is a choice the pane draws (the test engine has no ring: every move is refused here).
  const again = await $.ui.mount(pane('terminal'))
  expect(await label(again, 'ans-worker-2-0')).toBe('ทั้งก้อน')
  await again.unmount()
})

test('a question asked again after its answer landed comes in below, as a new one', async ($, on) => {
  const x = 'push ได้ไหม [push เลย | รอก่อน]'
  const refund = `${DATA}/domains/shop-demo/threads/refund-flow.md`
  const checkout = `${DATA}/domains/shop-demo/threads/checkout.md`
  const w = world(on, { ...workers(), ...asks({ checkout: [x, 1] }) }, { idle: true, cmux: true })
  w.live.transcript = JSON.stringify({ type: 'user', timestamp: new Date(NOW + 500).toISOString(), message: { content: 'รอก่อน' } })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  // Long enough for the pane to look for it in the transcript (a woken answer lands there, #596).
  await w.clock.advance(6_000)
  await ui.unmount()
  w.files[refund] = { text: thread('thread:refund-flow', 'admin approves a refund in one click', 'refund ทั้งก้อนไหม? [ทั้งก้อน | บางส่วน]').replace('waiting_on_owner:', `waiting_at: ${new Date(NOW + 5_000).toISOString()}\nwaiting_on_owner:`), mtimeMs: NOW + 5_000 }
  w.files[checkout] = { text: thread('thread:checkout', 'new checkout page', x).replace('waiting_on_owner:', `waiting_at: ${new Date(NOW + 20_000).toISOString()}\nwaiting_on_owner:`), mtimeMs: NOW + 20_000 }
  await w.clock.advance(2_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(before(await texts(ui), 'refund ทั้งก้อนไหม?', 'push ได้ไหม')).toBe(true)
  await ui.unmount()
})

test('after ทิ้ง the focus goes to the next open question, as after an answer', async ($, on) => {
  const w = world(on, { ...workers(), ...asks({ refund: ['refund ทั้งก้อนไหม? [ทั้งก้อน | บางส่วน]', 2], checkout: ['ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่] ;; ปุ่มสีไหน? [เขียว | ฟ้า]', 10] }) }, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'close-q-worker-3' }) // the set's first question: on to its second
  await w.clock.advance(1_000)
  expect(focused(w)).toEqual(['ans-worker-3-1-0'])
  await ui.press({ key: 'close-q-worker-3-1' }) // the set is all dropped: on to worker-2's
  await w.clock.advance(1_000)
  expect(focused(w)).toEqual(['ans-worker-3-1-0', 'ans-worker-2-0'])
  expect(sends(w)).toEqual([]) // a drop sends nothing
  await ui.unmount()
})

test('after เปลี่ยน the focus goes back to that question\'s first choice, the one to pick again', async ($, on) => {
  const w = world(on, { ...workers(), ...asks({ refund: ['refund ทั้งก้อนไหม? [ทั้งก้อน | บางส่วน]', 2], checkout: ['ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่] ;; ปุ่มสีไหน? [เขียว | ฟ้า]', 10] }) }, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' }) // held for its set: on to the set's second
  await w.clock.advance(1_000)
  await ui.press({ key: 'ans-worker-3-change' })
  await w.clock.advance(1_000)
  expect(focused(w)).toEqual(['ans-worker-3-1-0', 'ans-worker-3-0'])
  expect(await label(ui, 'ans-worker-3-0')).toBe('คลิปเดิม')
  await ui.unmount()
})

test('a set whose send failed keeps the focus: its picks still wait to be sent', async ($, on) => {
  // An old terminal worker: the set's answer is copied, not sent, so its picks stay held.
  const w = world(on, { ...oldWorkers(), ...asks({ refund: ['refund ทั้งก้อนไหม? [ทั้งก้อน | บางส่วน]', 2], checkout: ['ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่] ;; ปุ่มสีไหน? [เขียว | ฟ้า]', 10] }) })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  await ui.press({ key: 'ans-worker-3-1-0' }) // the set is complete, but nothing reaches worker-3: nothing sent
  await w.clock.advance(1_000)
  expect(focused(w)).toEqual(['ans-worker-3-1-0'])
  await ui.unmount()
})


test('after an answer the focus never lands on an approval\'s first choice: a habitual Enter must not approve', async ($, on) => {
  const w = world(on, { ...workers(), ...asks({ refund: ['[อนุมัติ] push branch ขึ้น origin? [push | ไม่ push]', 2], checkout: ['ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่]', 10] }) }, { idle: true, cmux: true })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  await w.clock.advance(1_000)
  expect(focused(w)).toEqual(['ans-worker-2-other']) // อื่นๆ: it sends nothing
  await ui.unmount()
  ui = await $.ui.mount(pane('terminal'))
  expect(await label(ui, 'ans-worker-2-other')).toMatch(/อื่นๆ/)
  await ui.unmount()
})

test('a request that arrives while a question is read comes in below it: the question keeps its place and keys', async ($, on) => {
  const w = world(on, { ...workers(), ...asks({ checkout: ['ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่]', 10] }) }, { idle: true, cmux: true })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'ans-worker-3-0' }))[0]?.props.hotkey).toBe('1')
  await ui.unmount()
  Object.assign(w.files, request()) // created 2 minutes ago, after the question was asked
  await w.clock.advance(2_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(before(await texts(ui), 'ใช้คลิปเดิม?', 'npm test -- --watch=false')).toBe(true)
  expect((await ui.findAll({ key: 'ans-worker-3-0' }))[0]?.props.hotkey).toBe('1')
  expect(focused(w)).toEqual([])
  await ui.unmount()
})

test('a set that loses a question keeps the keys of the ones left, so the focus ring stays on them', async ($, on) => {
  const checkout = `${DATA}/domains/shop-demo/threads/checkout.md`
  const w = world(on, { ...workers(), ...asks({ checkout: ['ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่] ;; ปุ่มสีไหน? [เขียว | ฟ้า]', 10] }) }, { idle: true, cmux: true })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  expect(await label(ui, 'ans-worker-3-1-0')).toBe('เขียว')
  await ui.unmount()
  w.files[checkout] = asks({ checkout: ['ปุ่มสีไหน? [เขียว | ฟ้า]', 0] })[checkout]!
  await w.clock.advance(2_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toContain('ใช้คลิปเดิม?')
  expect(await label(ui, 'ans-worker-3-1-0')).toBe('เขียว')
  expect(await ui.findAll({ key: 'item-q-worker-3-1' })).toHaveLength(1)
  await ui.unmount()
})

test('stateOf reads status first: a background session busy with a job after its turn is busy, not done', () => {
  expect(stateOf({ status: 'busy', state: 'done' })).toBe('busy')
  expect(stateOf({ status: 'idle', state: 'done' })).toBe('idle')
  expect(stateOf({ status: 'waiting', state: 'blocked' })).toBe('waiting')
  expect(stateOf({ state: 'working' })).toBe('working')
  expect(stateOf(undefined)).toBe('unknown')
  expect(wakeText('--force')).toBe(' --force')
  expect(wakeText('  ถ่ายใหม่ ')).toBe('ถ่ายใหม่')
})

test('stopAndWake: stop, wait until the listing drops it (stop returns first), then wake with the text and no flag', async () => {
  const calls: string[] = []
  let listed = 3 // still listed for 3 listings after the stop
  let stopped = false
  const run = async (argv: string[]) => {
    calls.push(argv.slice(1).join(' '))
    if (argv[1] === 'agents') {
      if (stopped && listed > 0) listed--
      return { exitCode: 0, stdout: JSON.stringify(stopped && listed === 0 ? [] : [{ sessionId: 'ab12cd34-1', id: 'ab12cd34', kind: 'background', status: 'idle', state: 'done' }]), stderr: '' }
    }
    if (argv[1] === 'stop') return ((stopped = true), { exitCode: 0, stdout: '', stderr: '' })
    return { exitCode: 0, stdout: 'note: woke session ab12cd34 with its saved options (--name).\n', stderr: '' }
  }
  expect(await stopAndWake(run, '/c/claude', 'ab12cd34-1', 'ถ่ายใหม่')).toEqual({ outcome: 'sent', detail: '' })
  // Listed twice before the stop: idle at the first, and still idle (the same process) right before the stop.
  expect(calls).toEqual(['agents --json', 'agents --json', 'stop ab12cd34', 'agents --json', 'agents --json', 'agents --json', '--resume ab12cd34-1 --bg ถ่ายใหม่'])
})

test('stopAndWake: busy (a turn or a background job) does nothing; still listed after the stop never wakes; a copy is stopped', async () => {
  const COPY = 'note: session ab12cd34 is already running in the background, so this started a copy as 7af02a54.'
  const listing = (a: object[]) => async (argv: string[]) => (argv[1] === 'agents' ? { exitCode: 0, stdout: JSON.stringify(a), stderr: '' } : argv[1] === 'stop' ? { exitCode: 0, stdout: '', stderr: '' } : { exitCode: 0, stdout: COPY, stderr: '' })
  const calls: string[] = []
  const logged = (f: (argv: string[]) => Promise<{ exitCode: number; stdout: string; stderr: string }>) => async (argv: string[]) => (calls.push(argv.slice(1).join(' ')), f(argv))
  expect(await stopAndWake(logged(listing([{ sessionId: 's', id: 'ab12cd34', kind: 'background', status: 'busy', state: 'done' }])), 'c', 's', 'x')).toEqual({ outcome: 'busy', detail: 'busy' })
  expect(calls).toEqual(['agents --json'])
  calls.length = 0
  expect((await stopAndWake(logged(listing([{ sessionId: 's', id: 'ab12cd34', kind: 'background', status: 'idle' }])), 'c', 's', 'x', { tries: 3 })).outcome).toBe('unreached')
  expect(calls.filter(c => c.startsWith('--resume'))).toEqual([])
  calls.length = 0
  // Not listed (stopped already), yet Claude Code says it runs: the copy it started is stopped and the wake tried once
  // more by itself; that one forks too, so its copy is stopped and nothing more is tried.
  expect(await stopAndWake(logged(listing([])), 'c', 'ab12cd34-1', 'x')).toEqual({ outcome: 'forked', detail: 'copy 7af02a54; retried once: forked 7af02a54' })
  expect(calls).toEqual(['agents --json', '--resume ab12cd34-1 --bg x', 'agents --json', 'stop 7af02a54', 'agents --json', '--resume ab12cd34-1 --bg x', 'agents --json', 'stop 7af02a54'])
  expect((await stopAndWake(async () => undefined, 'c', 's', 'x')).outcome).toBe('unreached')
})

test('a press answers an idle background worker by stop then wake, never by cmux or a terminal, and looks for it in its transcript', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { idle: true, cmux: true, agents: [AGENTS[0], IDLE_W3] })
  w.live.stopLag = 2
  w.live.woken = IDLE_W3
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  expect(w.live.stops).toEqual(['a2'])
  expect(w.live.wakes).toEqual([['--resume', 'sess-w3', '--bg', 'ถ่ายใหม่']])
  // The wake came only once the listing no longer held the session (stopLag listings after the stop).
  const runs = bgRuns(w)
  const stopAt = runs.indexOf('stop a2')
  expect(runs.slice(stopAt + 1, runs.indexOf('--resume sess-w3 --bg ถ่ายใหม่'))).toEqual(['agents --json', 'agents --json', 'agents --json'])
  expect(w.runs.filter(r => r[0] === 'cmux' || (r[0] === 'node' && r[1]?.endsWith('/terminal.mjs')))).toEqual([])
  expect(w.toasts.at(-1)).toMatch(/ตอบ worker-3 แล้ว: ถ่ายใหม่/)
  await ui.unmount()
  // A wake says sent before its prompt is written (#596): the answer counts once its transcript holds it.
  w.live.transcript = `${JSON.stringify({ ...REAL_ANSWER, timestamp: iso(NOW + 1_000), message: { role: 'user', content: 'ถ่ายใหม่' } })}\n`
  await w.clock.advance(70_000)
  const again = await $.ui.mount(pane('terminal'))
  expect(await texts(again)).not.toContain('ยังไม่ถึง')
  expect(eventsOfKind(w, 'transcript.check').at(-1)).toMatchObject({ worker: 'worker-3', found: true })
  await again.unmount()
})
const realOf = (kind: string) => REAL_EVENTS.find((e: { kind: string }) => e.kind === kind)

test('a busy background worker gets a non-approval answer at once: a line in its inbox, then a cross-session nudge to read it', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  // Never stopped mid-job: the answer is a line in its inbox, and a message to its session, now, names that line.
  expect(w.live.stops).toEqual([])
  expect(w.live.wakes).toEqual([])
  const box = `${DATA}/inbox/worker-3.jsonl`
  const line = JSON.parse((w.files[box] as { text: string }).text.trim()) as { id: string; text: string; from: string }
  expect(line).toMatchObject({ text: 'ถ่ายใหม่', from: 'master-pane' })
  expect(w.sends).toHaveLength(1)
  expect(w.sends[0]!.text).toContain(`message ${line.id} in your inbox: read it now with node ${DATA}/bin/worker.mjs --inbox worker-3`)
  expect(w.sends[0]!.text).not.toContain('ถ่ายใหม่')
  expect(JSON.stringify(w.sends[0]!.to)).toContain('sess-w3')
  expect(w.toasts.at(-1)).toMatch(/worker-3 กำลังทำงานอยู่ คำตอบอยู่ใน inbox ของมันแล้ว.*ถ่ายใหม่/)
  expect(eventsOfKind(w, 'answer.queued')).toEqual([])
  // The worker reads its inbox (a read line): delivered, the question stays away, nothing sent again.
  ;(w.files[box] as { text: string }).text += `${JSON.stringify({ read: line.id, at: iso(NOW + 1_000) })}\n`
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  await ui.unmount()
  const again = await $.ui.mount(pane('terminal'))
  expect(await texts(again)).not.toContain('ยังไม่ถึง')
  expect(w.sends).toHaveLength(1)
  expect(eventsOfKind(w, 'transcript.check').at(-1)).toMatchObject({ worker: 'worker-3', found: true })
  await again.unmount()
})

test('a peer-sent answer not yet read shows why and offers no ส่งซ้ำ: a second message would reach the worker twice', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  w.live.transcript = ''
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  await ui.unmount()
  const again = await $.ui.mount(pane('terminal'))
  expect(await texts(again)).toContain('อยู่ใน inbox ของมันแล้ว รอ worker อ่าน')
  expect(await again.findAll({ key: 'resend-worker-3' })).toHaveLength(0)
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  expect(w.sends).toHaveLength(1)
  // Never read (the worker died, say): ตอบใหม่ drops it, and the question can be answered again.
  expect(await texts(again)).toContain('ตอบใหม่ (ใช้แทนคำตอบเดิมถ้ายังไม่อ่าน)')
  await again.press({ key: 'unqueue-worker-3' })
  expect(await again.findAll({ key: 'ans-worker-3-1' })).toHaveLength(1)
  await again.unmount()
})

// #628: a later answer to the same question is a new inbox line for the same question, which supersedes the unread
// earlier one when the worker reads its inbox; one the worker already read is said plainly, with when.
test('a second answer to an unread one goes as a new line for the same question; one already read is said so', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  // The kept answer's ตอบใหม่ is drawn on the pane's next draw.
  const redraw = async () => {
    await w.clock.advance(5_000)
    await ui.unmount()
    ui = await $.ui.mount(pane('terminal'))
  }
  const box = `${DATA}/inbox/worker-3.jsonl`
  const lines = () => (w.files[box] as { text: string }).text.split('\n').filter(Boolean).map(l => JSON.parse(l) as { id?: string; text?: string; question?: string[]; read?: string })
  await ui.press({ key: 'ans-worker-3-1' })
  await redraw()
  await ui.press({ key: 'unqueue-worker-3' })
  await ui.press({ key: 'ans-worker-3-0' })
  const [first, second] = lines()
  expect(first).toMatchObject({ text: 'ถ่ายใหม่' })
  expect(second).toMatchObject({ text: 'คลิปเดิม', question: first!.question })
  expect(second!.id).not.toBe(first!.id)
  expect(w.sends.map(x => x.text)).toEqual([expect.stringContaining(first!.id!), expect.stringContaining(second!.id!)])
  expect(w.toasts.at(-1)).toContain('ถ้าตอบใหม่ก่อนมันอ่าน จะใช้คำตอบใหม่แทน')
  expect(w.toasts.at(-1)).not.toContain('อ่านไปแล้ว')
  // The worker read the second; a third answer cannot replace it, and the pane says so, with the time.
  await redraw()
  ;(w.files[box] as { text: string }).text += `${JSON.stringify({ read: second!.id, at: iso(NOW + 1_000) })}\n`
  await ui.press({ key: 'unqueue-worker-3' })
  await ui.press({ key: 'ans-worker-3-1' })
  expect(lines().filter(l => l.text)).toHaveLength(3)
  expect(w.toasts.at(-1)).toMatch(/คำตอบเดิม "คลิปเดิม" worker-3 อ่านไปแล้วเมื่อ \S+ จึงอาจทำตามคำตอบเดิมไปแล้ว/)
  await ui.unmount()
})

test('a resent answer never reuses a line a later answer superseded: the nudge names a line --inbox prints', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  const box = `${DATA}/inbox/worker-3.jsonl`
  const lines = () => (w.files[box] as { text: string }).text.split('\n').filter(Boolean).map(l => JSON.parse(l) as { id?: string; text?: string; question?: string[] })
  await ui.press({ key: 'ans-worker-3-1' })
  const [first] = lines()
  // A later unread answer for this question and another one supersedes the first.
  ;(w.files[box] as { text: string }).text += `${JSON.stringify({ id: 'm-2-bbbbbb', at: iso(NOW + 500), from: 'master-pane', text: 'ทั้งสองข้อ', question: [...first!.question!, 'k-other'] })}\n`
  await w.clock.advance(5_000)
  await ui.unmount()
  ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'unqueue-worker-3' })
  await ui.press({ key: 'ans-worker-3-1' })
  expect(w.sends).toHaveLength(2)
  expect(w.sends[1]!.text).not.toContain(first!.id!)
  const third = lines().at(-1)!
  expect(third).toMatchObject({ text: 'ถ่ายใหม่', question: first!.question })
  expect(w.sends[1]!.text).toContain(third.id!)
  await ui.unmount()
})

test('the same words sent again reuse their line while it is unread, and get a new line once the worker read it', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  const redraw = async () => {
    await w.clock.advance(5_000)
    await ui.unmount()
    ui = await $.ui.mount(pane('terminal'))
  }
  const box = `${DATA}/inbox/worker-3.jsonl`
  const answers = () => (w.files[box] as { text: string }).text.split('\n').filter(Boolean).map(l => JSON.parse(l) as { id?: string; text?: string }).filter(l => l.text)
  await ui.press({ key: 'ans-worker-3-1' })
  await redraw()
  await ui.press({ key: 'unqueue-worker-3' })
  await ui.press({ key: 'ans-worker-3-1' })
  const [first] = answers()
  expect(answers()).toHaveLength(1)
  expect(w.sends.map(x => x.text)).toEqual([expect.stringContaining(first!.id!), expect.stringContaining(first!.id!)])
  // Read by the worker: --inbox never prints it again, so the same words go as a new line the nudge names.
  await redraw()
  ;(w.files[box] as { text: string }).text += `${JSON.stringify({ read: first!.id, at: iso(NOW + 1_000) })}\n`
  await ui.press({ key: 'unqueue-worker-3' })
  await ui.press({ key: 'ans-worker-3-1' })
  const later = answers().at(-1)!
  expect(answers()).toHaveLength(2)
  expect(later.id).not.toBe(first!.id)
  expect(w.sends.at(-1)!.text).toContain(later.id!)
  await ui.unmount()
})

test('an earlier answer the pane withdrew is not one the worker read: the next answer says nothing of it', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  const box = `${DATA}/inbox/worker-3.jsonl`
  await ui.press({ key: 'ans-worker-3-1' })
  const first = JSON.parse((w.files[box] as { text: string }).text.trim()) as { id: string }
  // The pane's own read mark (its nudge did not go), not the worker's.
  await w.clock.advance(5_000)
  await ui.unmount()
  ui = await $.ui.mount(pane('terminal'))
  ;(w.files[box] as { text: string }).text += `${JSON.stringify({ read: first.id, at: iso(NOW + 1_000), by: 'master-pane' })}\n`
  await ui.press({ key: 'unqueue-worker-3' })
  await ui.press({ key: 'ans-worker-3-0' })
  expect(w.toasts.at(-1)).toContain('คลิปเดิม')
  expect(w.toasts.at(-1)).not.toContain('อ่านไปแล้ว')
  await ui.unmount()
})

test('a refused cross-session message keeps the answer held, to be tried again', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [AGENTS[0], BUSY_W3], undelivered: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  expect(w.sends).toHaveLength(1)
  expect(w.toasts.at(-1)).toMatch(/ส่งคำตอบเป็นข้อความถึง worker-3 ไม่สำเร็จ เก็บไว้แล้ว/)
  // #628: the nudge did not go, so its inbox line is withdrawn: the kept answer never reaches the worker unasked.
  const box = `${DATA}/inbox/worker-3.jsonl`
  const [line, mark] = (w.files[box] as { text: string }).text.split('\n').filter(Boolean).map(l => JSON.parse(l) as { id?: string; read?: string; by?: string })
  expect(mark).toMatchObject({ read: line!.id, by: 'master-pane' })
  await w.clock.advance(1_000) // the event log is written by the poll
  expect(eventsOfKind(w, 'delivery').find(e => e.method === 'peer')).toMatchObject({ outcome: 'unreached', reason: 'gone' })
  // Idle later: stop-then-wake sends it, once.
  w.live.agents = [AGENTS[0], IDLE_W3]
  for (let i = 0; i < 6; i++) await w.clock.advance(5_000)
  expect(w.live.wakes).toEqual([['--resume', 'sess-w3', '--bg', 'ถ่ายใหม่ (กดใน master pane เมื่อ 10:15)']])
  await ui.unmount()
})

test('an approval to a busy background worker waits for stop-then-wake; ส่งซ้ำ says why it waits; one ทิ้ง per item', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  expect(w.live.stops).toEqual([])
  expect(w.live.wakes).toEqual([])
  expect(w.sends).toEqual([]) // a peer's message never carries an approval
  expect(w.toasts.at(-1)).toMatch(/เก็บคำตอบไว้แล้ว worker-3 กำลังทำงานอยู่ จะส่งให้เองเมื่อว่าง/)
  await ui.unmount()
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toContain('worker-3 กำลังทำงานอยู่ จะส่งให้เองเมื่อว่าง')
  // The item draws one ทิ้ง (the question's); the held answer's own discard reads ยกเลิกคำตอบ.
  const labels = (await ui.findAll({ type: 'Button' })).map(b => b.props.label)
  expect(labels.filter(l => l === 'ทิ้ง')).toHaveLength(1)
  expect(labels).toContain('ยกเลิกคำตอบ')
  // ส่งซ้ำ while held: a toast says since when and why, every press.
  for (let i = 0; i < 2; i++) {
    const before = w.toasts.length
    await ui.press({ key: 'resend-worker-3' })
    expect(w.toasts.length).toBe(before + 1)
    expect(w.toasts.at(-1)).toMatch(/ยังไม่ส่ง เก็บไว้ตั้งแต่ 10:15 เพราะ worker-3 กำลังทำงานอยู่ จะส่งให้เองเมื่อว่าง \(คำตอบอนุมัติต้องรอ worker ว่างก่อน\)/)
  }
  await ui.unmount()
  // Still busy for a few polls: nothing stopped, woken or messaged.
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(w.live.stops).toEqual([])
  expect(w.sends).toEqual([])
  w.live.agents = [AGENTS[0], IDLE_W3]
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(w.live.wakes).toEqual([['--resume', 'sess-w3', '--bg', 'ไม่ push']])
  expect(w.toasts.some(t => /ส่งคำตอบที่ค้างไว้ให้ worker-3 แล้ว/.test(t))).toBe(true)
  // The event lines keep the shape the real log has (tests/fixtures/real/pane-events.ts): answer.queued, delivery busy.
  const keys = (o: object | undefined) => Object.keys(o ?? {}).sort()
  expect(keys(eventsOfKind(w, 'answer.queued')[0])).toEqual(keys({ ...(realOf('answer.queued') as object), approval: true }))
  const busy = eventsOfKind(w, 'delivery').find(e => e.outcome === 'busy' && e.trigger === 'resend')
  expect(keys(busy)).toEqual(keys(realOf('delivery')))
})
