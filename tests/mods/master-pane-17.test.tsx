import { expect } from 'claude-code/testing'
import { AGENTS, CHECKOUT, eventsOfKind, NOW, START, pane, test, thread, threads, workers, world } from './helpers/master-pane-world'

// #1139: a pane that stopped answering the mouse (the host's mouse mode stuck) must say so and give a way back that
// needs no mouse and no quit of the host app: a line when no press arrived for 10 minutes while items wait, and the x
// key (and /master-pane) that draws it again.
const Q = '[รีวิว] QA-5: keep the old route? [keep (แนะนำ) | drop]'
const at = new Date(NOW - 60_000).toISOString()
const file = thread('thread:checkout', 'new checkout page', Q)
  .replace('waiting_on_owner:', `waiting_at: ${at}\nwaiting_set: ${at}\nwaiting_stamps: ${at}\nwaiting_stamps_at: ${at}\nwaiting_on_owner:`)
  .replace('session: sess-x', 'session: sess-w3').replace(/^status: .*$/m, 'status: in-progress')
const flat = async (ui: { findAll: (q: object) => Promise<{ text: string }[]> }) => (await ui.findAll({})).map(n => n.text).join('\n')
const STALL = 'ไม่มีการกดเข้า pane มา'
// An [อนุมัติ] item counts as waiting on the owner (a [รีวิว] item never does).
const ASK = file.replace('[รีวิว] QA-5: keep the old route? [keep (แนะนำ) | drop]', '[อนุมัติ] push main? [push | wait]')

test('#1139: with an item waiting and no press for 10 minutes the pane says how to get it back', { mockedBudgetMs: 12 * 60_000 }, async ($, on) => {
  const w = world(on, { ...workers(), ...threads(), [CHECKOUT]: { text: ASK, mtimeMs: NOW - 60_000 } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await flat(ui)).not.toContain(STALL)
  await w.clock.advance(11 * 60_000)
  const all = await flat(ui)
  expect(all).toContain(STALL)
  expect(all).toContain('/master-pane')
  await ui.unmount()
})

test('#1139: a press, any button, restarts the 10 minutes', { mockedBudgetMs: 21 * 60_000 }, async ($, on) => {
  const w = world(on, { ...workers(), ...threads(), [CHECKOUT]: { text: ASK, mtimeMs: NOW - 60_000 } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await w.clock.advance(9 * 60_000)
  await ui.press({ key: 'help' })
  await w.clock.advance(9 * 60_000)
  expect(await flat(ui)).not.toContain(STALL)
  await w.clock.advance(2 * 60_000)
  expect(await flat(ui)).toContain(STALL)
  await ui.unmount()
})

test('#1139: nothing waiting, no stall line however long it is quiet', { mockedBudgetMs: 31 * 60_000 }, async ($, on) => {
  const w = world(on, { ...workers() }, {})
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await w.clock.advance(30 * 60_000)
  expect(await flat(ui)).not.toContain(STALL)
  await ui.unmount()
})

test('#1139: x draws the pane again, logs pane.redraw, and clears the line', { mockedBudgetMs: 12 * 60_000 }, async ($, on) => {
  const w = world(on, { ...workers(), ...threads(), [CHECKOUT]: { text: ASK, mtimeMs: NOW - 60_000 } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await w.clock.advance(11 * 60_000)
  expect(await flat(ui)).toContain(STALL)
  const opens = eventsOfKind(w, 'pane.open').length
  await ui.press({ key: 'redraw' })
  await w.clock.advance(11_000) // the poll writes the buffered lines
  expect(eventsOfKind(w, 'pane.redraw')).toHaveLength(1)
  expect(eventsOfKind(w, 'pane.open').length).toBe(opens + 1)
  expect(await flat(ui)).not.toContain(STALL)
  await ui.unmount()
})

// AC9.14: a press whose send never settles keeps its card's lock (one answer only, never two). x never frees it, but
// the log shows the lock held, and a press dropped on it logs and toasts how long the earlier one has run.
test('#1139: a lock held by a send that never settles is never freed by x; a drop and the redraw say so', { mockedBudgetMs: 3 * 60_000 }, async ($, on) => {
  const w = world(on, { ...workers(), ...threads(), [CHECKOUT]: { text: file, mtimeMs: NOW - 60_000 } })
  w.live.wakeHangs = true
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  await w.clock.advance(70_000)
  await ui.press({ key: 'ans-worker-3-1' })
  await ui.press({ key: 'redraw' })
  await ui.press({ key: 'ans-worker-3-1' })
  await w.clock.advance(11_000)
  const stem = 'answer:worker-3\n[รีวิว] QA-5: keep the old route?'
  const drops = eventsOfKind(w, 'press.dropped').filter(e => e.stem === stem)
  expect(drops).toHaveLength(2) // the redraw freed nothing: both later presses were dropped
  expect(Number(drops[0]!.heldSecs)).toBeGreaterThanOrEqual(60)
  expect(eventsOfKind(w, 'toast').some(e => String(e.text).includes('ค้างมา'))).toBe(true)
  expect(eventsOfKind(w, 'pane.redraw')[0]!.locksHeld).toEqual([stem])
  expect(w.sends.length).toBe(1) // exactly one send, never a second answer
  await ui.unmount()
})

// #1122 (PR #1154): heldSecs ran on the poll's clock, which stands still while a look never answers, so a drop in that
// state read a few seconds however long the send had run. It reads the engine's clock.
test('#1139: heldSecs is the clock\'s time, though the poll is stuck on a look that never answers', { mockedBudgetMs: 3 * 60_000 }, async ($, on) => {
  const w = world(on, { ...workers(), ...threads(), [CHECKOUT]: { text: file, mtimeMs: NOW - 60_000 } })
  w.live.wakeHangs = true
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  w.live.onStat = (path) => (!path.includes('pane-events') ? new Promise<void>(() => undefined) : Promise.resolve()) // the looks of the poll hang: it stops
  await w.clock.advance(5_000)
  await w.clock.advance(70_000)
  await ui.press({ key: 'ans-worker-3-1' })
  await w.clock.advance(1_000)
  // The log is flushed by the poll, which is stuck: the toast shows the age.
  const told = w.toasts.filter(t => t.includes('ค้างมา'))
  expect(told).toHaveLength(1)
  expect(Number(/ค้างมา (\d+) วินาที/.exec(told[0]!)?.[1])).toBeGreaterThanOrEqual(70)
  await ui.unmount()
})

// #1139 probe: poll.alive carries the age of the last input of any kind, so the log shows whether input reaches the pane.
test('AC9.15 #1139: poll.alive says how long ago the last press reached the pane, null when none did', { mockedBudgetMs: 25 * 60_000 }, async ($, on) => {
  const w = world(on, { ...workers() }, {})
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await w.clock.advance(11 * 60_000)
  expect(eventsOfKind(w, 'poll.alive').at(-1)?.lastInputAgoS).toBeNull()
  await ui.press({ key: 'help' })
  await w.clock.advance(11 * 60_000)
  const age = eventsOfKind(w, 'poll.alive').at(-1)?.lastInputAgoS as number
  expect(age).toBeGreaterThanOrEqual(9 * 60)
  expect(age).toBeLessThanOrEqual(11 * 60 + 15)
  await ui.unmount()
})

const DEAD = 'ปุ่มไม่ตอบ? ลองกดคีย์ลัด หรือปิดเปิด Orca'

test('AC9.16 #1139: a question open and no input for 20 minutes adds the hint; an input takes it away', { mockedBudgetMs: 25 * 60_000 }, async ($, on) => {
  const w = world(on, { ...workers(), ...threads(), [CHECKOUT]: { text: ASK, mtimeMs: NOW - 60_000 } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await w.clock.advance(15 * 60_000)
  expect(await flat(ui)).not.toContain(DEAD)
  await w.clock.advance(6 * 60_000)
  expect(await flat(ui)).toContain(DEAD)
  await ui.press({ key: 'help' })
  expect(await flat(ui)).not.toContain(DEAD)
  await ui.unmount()
})

test('AC9.16 #1139: no hint with nothing waiting however long it is quiet', { mockedBudgetMs: 31 * 60_000 }, async ($, on) => {
  const w = world(on, { ...workers() }, {})
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await w.clock.advance(30 * 60_000)
  expect(await flat(ui)).not.toContain(DEAD)
  await ui.unmount()
})

// Review of the probe: every press counts, the phone's details fold (hotkey i) and the old-questions chip included, and
// so does a focus move the owner makes (Tab, arrow, click) as against one the pane makes itself.
test('AC9.16 #1139: the i fold of a waiting request restarts the 20 minutes', { mockedBudgetMs: 25 * 60_000 }, async ($, on) => {
  const w = world(on, { ...workers(), ...threads(), [CHECKOUT]: { text: ASK, mtimeMs: NOW - 60_000 } })
  await $.session.start(START)
  const p = pane('terminal', 46)
  const ui = await $.ui.mount({ ...p, props: { ...p.props, placement: 'inline' as const } })
  await w.clock.advance(21 * 60_000)
  expect(await flat(ui)).toContain(DEAD)
  const fold = (await ui.findAll({})).find(n => n.props.hotkey === 'i' && String(n.key).startsWith('details-'))
  expect(fold).toBeDefined()
  await ui.press({ key: String(fold!.key) })
  expect(await flat(ui)).not.toContain(DEAD)
  await ui.unmount()
})

test('AC9.16 #1139: a focus move that is not the pane\'s own restarts the 20 minutes', { mockedBudgetMs: 25 * 60_000 }, async ($, on) => {
  const w = world(on, { ...workers(), ...threads(), [CHECKOUT]: { text: ASK, mtimeMs: NOW - 60_000 } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await w.clock.advance(21 * 60_000)
  expect(await flat(ui)).toContain(DEAD)
  await $.ui.focus({ component: 'Pane', requestId: 'onscope-master', element: 'help', origin: { kind: 'person' } }).catch(() => undefined) // nothing beneath the plugin answers it here: the plugin's hook has run by then
  await w.clock.advance(31_000) // the next poll redraws once the hint's condition is gone
  expect(await flat(ui)).not.toContain(DEAD)
  await ui.unmount()
})
