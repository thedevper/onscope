import { expect } from 'claude-code/testing'
import { AGENTS, CHECKOUT, eventsOfKind, NOW, START, pane, test, thread, threads, workers, world } from './helpers/master-pane-world'

// #818: a worker wrote two [รีวิว] items in one map.mjs call (two --waiting) into its registered thread, which was done:
// map.mjs leaves review items open in a done thread. No pane had seen that thread turn done, and the pane hid every
// non-approval item of such a thread, so the owner saw neither. Each item shows, written before the worker's session
// restarted (its registered session id) and after (a new id), and with its session gone.
const Q = '[รีวิว] QA-5: keep the old route? [keep (แนะนำ) | drop] ;; [รีวิว] QA-7: rename the flag? [rename (แนะนำ) | keep]'
const at = new Date(NOW - 60_000).toISOString()
const file = (status: string, session: string) => thread('thread:checkout', 'new checkout page', Q)
  .replace('waiting_on_owner:', `waiting_at: ${at}\nwaiting_set: ${at}\nwaiting_stamps: ${at} ;; ${at}\nwaiting_stamps_at: ${at}\nwaiting_on_owner:`)
  .replace('session: sess-x', `session: ${session}`).replace(/^status: .*$/m, `status: ${status}`)
const flat = async (ui: { findAll: (q: object) => Promise<{ text: string }[]> }) => (await ui.findAll({})).map(n => n.text).join('\n')
const SHAPES = [
  ['before its session restarted', AGENTS, 'sess-w3'],
  ['after its session restarted under a new id', [AGENTS[0], { ...AGENTS[1], sessionId: 'sess-w3b' }], 'sess-w3b'],
  ['with its session gone', [AGENTS[0]], 'sess-w3'],
] as const
for (const status of ['done', 'in-progress'])
  for (const [when, agents, session] of SHAPES)
    test(`#818: both review items of a registered worker's ${status} thread show, written ${when}`, async ($, on) => {
      world(on, { ...workers(), ...threads(), [CHECKOUT]: { text: file(status, session), mtimeMs: NOW - 60_000 } }, { agents })
      await $.session.start(START)
      const ui = await $.ui.mount(pane('terminal'))
      const all = await flat(ui)
      expect(all).toContain('QA-5: keep the old route?')
      expect(all).toContain('QA-7: rename the flag?')
      expect(all).toMatch(/รีวิวทีหลัง 2/)
      await ui.unmount()
    })

// The look-alike that must stay hidden: a plain question left in a done thread whose turn no pane saw clears by itself (#44).
test('#818: a plain question of a done thread whose turn the pane never saw stays hidden; an approval beside it shows', async ($, on) => {
  const line = 'keep the old bucket? [keep it | delete it] ;; [อนุมัติ] push main? [push | wait]'
  world(on, { ...workers(), ...threads(), [CHECKOUT]: { text: thread('thread:checkout', 'new checkout page', line).replace(/^status: .*$/m, 'status: done'), mtimeMs: NOW - 60_000 } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const all = await flat(ui)
  expect(all).not.toContain('keep the old bucket?')
  expect(all).toContain('push main?')
  await ui.unmount()
})

// The look-alike on the loose side: a done thread no worker holds, its session long gone, keeps its review item hidden
// from the first poll after a reload, before GONE_POLLS listings could find the session gone.
test('#818: a review item of a done thread no worker holds stays hidden at a reload, its turn to done unknown', async ($, on) => {
  const old = thread('thread:old', 'old work', '[รีวิว] keep the old bucket? [keep (แนะนำ) | delete]').replace('session: sess-x', 'session: sess-old').replace(/^status: .*$/m, 'status: done')
  world(on, { ...workers(), ...threads(), [`${CHECKOUT.replace('checkout.md', 'old.md')}`]: { text: old, mtimeMs: NOW - 86_400_000 } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await flat(ui)).not.toContain('keep the old bucket?')
  await ui.unmount()
})

// #1139: a press on a review item's choice reaches the worker like a question answer and the item leaves the list,
// whatever the thread's status, whether the worker is idle, and whether its session restarted or is gone.
for (const status of ['done', 'in-progress', 'waiting'])
  for (const idle of [false, true])
    for (const [when, agents, session] of SHAPES)
      test(`#1139: a press on a review item of a ${status} thread (worker ${idle ? 'idle' : 'busy'}, session ${when}) reaches the worker and the item leaves`, async ($, on) => {
        const w = world(on, { ...workers(), ...threads(), [CHECKOUT]: { text: file(status, session), mtimeMs: NOW - 60_000 } }, { agents, idle, cmux: idle })
        await $.session.start(START)
        const ui = await $.ui.mount(pane('terminal'))
        await ui.press({ key: 'ans-worker-3-0' })
        expect(w.delivered).toEqual(['QA-5: keep the old route? → keep (แนะนำ)'])
        const all = await flat(ui)
        expect(all).not.toContain('QA-5: keep the old route?')
        expect(all).toContain('QA-7: rename the flag?')
        await ui.unmount()
      })

// #1139: a press that arrives leaves a `press` line with its stem, and one that is dropped says why, so a click that did
// nothing can be told from one that never reached the pane.
test('#1139: a press on a review item is logged with its stem, and a second press while the first is in flight is logged as dropped', async ($, on) => {
  const w = world(on, { ...workers(), ...threads(), [CHECKOUT]: { text: file('in-progress', 'sess-w3'), mtimeMs: NOW - 60_000 } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await Promise.all([ui.press({ key: 'ans-worker-3-0' }), ui.press({ key: 'ans-worker-3-0' })])
  await w.clock.advance(11_000) // the poll writes the buffered lines
  const stem = 'answer:worker-3\n[รีวิว] QA-5: keep the old route?'
  expect(eventsOfKind(w, 'press').filter(e => e.stem === stem)).toHaveLength(2)
  expect(eventsOfKind(w, 'press.dropped').map(e => [e.stem, e.why])).toEqual([[stem, 'lock held']])
  await ui.unmount()
})
