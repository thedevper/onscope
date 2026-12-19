import { expect } from 'claude-code/testing'
import { BG_WORKERS, AGENTS, CLAUDE_BIN, DATA, eventsOfKind, IDLE_W3, label, NOW, pane, QUEUE, request, START, test, textOf, threads, woke, workers, world } from './helpers/master-pane-world'

// #1122 follow-ups of PR #1193 (pane-deny-bound): a Deny kept behind a press in flight says what really happened, and
// the bound's behaviours are pinned.

const STEM = '1793471160963-31327'
const REQ = `${QUEUE}/${STEM}.json`
const queuedRan = (w: ReturnType<typeof world>) => eventsOfKind(w, 'press.queued-ran').map(e => e.outcome)
const presses = (w: ReturnType<typeof world>) => eventsOfKind(w, 'press').filter(e => e.stem === STEM).length
const WITHIN = 'หรือภายใน 15 วินาที'

// The request's nth read hangs until released (1: pressAllow's own read; 2: the one inside the Allow's decide).
function hangRead(w: ReturnType<typeof world>, nth: number) {
  let n = 0
  let release = () => undefined as void
  const gate = new Promise<void>(r => (release = r))
  w.live.onRead = (path) => (path === REQ && ++n === nth ? gate : undefined)
  return () => release()
}

// The Allow's own read (pressAllow's, before its decide) hangs until the test fails it. `then` runs at each read of the
// request from the bound on (n = 1 the first): the Deny's press comes half a second after a poll, so the try's read inside
// decide at the bound is the first, ahead of the next poll's.
function holdAllow(w: ReturnType<typeof world>, then: (n: number, failAllow: () => void) => void | Promise<void>) {
  let n = 0
  let first = true
  let fail = () => undefined as void
  const gate = new Promise<void>((_, no) => (fail = () => no(new Error('gone'))))
  const bound = w.clock.now() + 500 + 15_000
  w.live.onRead = (path) => (path !== REQ ? undefined : first ? ((first = false), gate) : w.clock.now() >= bound ? then(++n, fail) : undefined)
}
// The Allow, then the Deny half a second later (holdAllow's bound counts from there).
async function allowThenDeny(w: ReturnType<typeof world>, ui: { press: (q: { key: string }) => Promise<unknown> }) {
  await ui.press({ key: `allow-${STEM}` })
  await w.clock.advance(500)
  await ui.press({ key: `deny-${STEM}` })
}

// Destination 1: once the bound was spent (it tried, and the Allow still wrote), no timer is armed for that press: a
// Deny pressed then must not promise "within 15 s", and no second try comes.
test('a Deny pressed after the bound was spent does not promise 15 s, and no second timer is armed', { mockedBudgetMs: 3 * 60_000 }, async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const release = hangRead(w, 2)
  await ui.press({ key: `allow-${STEM}` })
  await ui.press({ key: `deny-${STEM}` })
  expect(w.toasts.filter(t => t.includes(WITHIN)).length).toBe(1)
  await w.clock.advance(20_000)
  expect(queuedRan(w)).toEqual(['still writing'])
  await ui.press({ key: `deny-${STEM}` })
  await w.clock.advance(1_000)
  expect(w.toasts.filter(t => t.includes(WITHIN)).length).toBe(1) // the first Deny's toast only
  expect(w.toasts.at(-1)).toContain('จะปฏิเสธต่อทันทีที่เสร็จ')
  await w.clock.advance(60_000)
  expect(queuedRan(w)).toEqual(['still writing']) // one timer per press
  expect(w.decisions()).toEqual({})
  release()
  await w.clock.advance(2_000)
  expect(Object.values(w.decisions())[0]).toMatch(/^allow /)
  expect(Object.keys(w.decisions())).toHaveLength(1)
  await ui.unmount()
})

// One timer per press: three Denies before the bound give one try.
test('three Denies pressed before the bound arm one timer: one try, one decision', { mockedBudgetMs: 3 * 60_000 }, async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  holdAllow(w, () => undefined)
  await ui.press({ key: `allow-${STEM}` })
  for (let i = 0; i < 3; i++) {
    await ui.press({ key: `deny-${STEM}` })
    await w.clock.advance(2_000)
  }
  await w.clock.advance(60_000)
  expect(queuedRan(w)).toEqual(['denied'])
  expect(w.decisions()).toEqual({ [`${STEM}.decision`]: 'deny' })
  await ui.unmount()
})

// Destination 2: a request gone by the bound (the broker answered it, or it expired) is not "still writing".
test('a Deny tried at the bound on a request that is gone says so, not "still writing", and writes nothing', { mockedBudgetMs: 3 * 60_000 }, async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  holdAllow(w, () => undefined)
  await allowThenDeny(w, ui)
  await w.clock.advance(5_000)
  delete w.files[REQ] // the broker removed it
  await w.clock.advance(15_000)
  expect(queuedRan(w)).toEqual(['gone'])
  expect(w.toasts.some(t => t.includes('ยังเขียนอยู่'))).toBe(false)
  expect(w.toasts.at(-1)).toContain('ไม่อยู่ในคิวแล้ว')
  expect(w.decisions()).toEqual({})
  await ui.unmount()
})

// Destination 2, the throw: decide() threw (link refused a target written meanwhile, another master's decision).
test('a Deny whose try throws at the bound logs and toasts it failed, not "still writing", and leaves the decision there alone', { mockedBudgetMs: 3 * 60_000 }, async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  // The Deny's read inside decide: another master's decision lands meanwhile, so link refuses.
  holdAllow(w, (n) => { if (n === 1) w.files[`${QUEUE}/${STEM}.decision`] = { text: 'deny', mtimeMs: NOW } })
  await allowThenDeny(w, ui)
  await w.clock.advance(20_000)
  expect(queuedRan(w)).toEqual(['failed'])
  expect(w.toasts.some(t => t.includes('ยังเขียนอยู่'))).toBe(false)
  expect(w.toasts.some(t => t.includes('ปฏิเสธไม่สำเร็จ') && t.includes('File exists'))).toBe(true)
  expect(w.decisions()).toEqual({ [`${STEM}.decision`]: 'deny' })
  await ui.unmount()
})

// The press in flight ends during the try, and the try did not decide: the Deny gets its go now (it was taken off the
// queue before the try, so that press's end had nothing to run).
test('a Deny whose try fails while the press in flight ends meanwhile is tried again at once and lands', { mockedBudgetMs: 3 * 60_000 }, async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  // The try's read: the Allow fails now (it ends, nothing decided), and the read answers a second later. Then a file is
  // in the way of the try's link at its next clock read (the temp file's name, past decide's checks), so link refuses,
  // and is gone again at the clock read after (the retry's first).
  const target = `${QUEUE}/${STEM}.decision`
  holdAllow(w, (n, failAllow) => {
    if (n !== 1) return
    failAllow()
    return w.clock.sleep(1_000).then(() => {
      let k = 0
      w.live.onNow = () => {
        if (++k === 1) w.files[target] = { text: 'in the way', mtimeMs: NOW }
        else (delete w.files[target], (w.live.onNow = undefined))
      }
    })
  })
  await allowThenDeny(w, ui)
  await w.clock.advance(30_000)
  expect(queuedRan(w)).toEqual(['failed'])
  expect(w.decisions()).toEqual({ [`${STEM}.decision`]: 'deny' })
  expect(presses(w)).toBe(3) // allow, deny, and the retry
  await ui.unmount()
})

// The queued Deny is taken off the queue before the try: the press that ends during the try does not run it a second
// time beside it.
test('a press that ends during the try does not run the queued Deny a second time', { mockedBudgetMs: 3 * 60_000 }, async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  holdAllow(w, (n, failAllow) => {
    if (n !== 1) return
    failAllow()
    return w.clock.sleep(1_000)
  })
  await allowThenDeny(w, ui)
  await w.clock.advance(30_000)
  expect(queuedRan(w)).toEqual(['denied'])
  expect(w.decisions()).toEqual({ [`${STEM}.decision`]: 'deny' })
  expect(presses(w)).toBe(2) // allow and deny; no second run of the Deny
  expect(w.toasts.some(t => t.includes('ปฏิเสธแล้วก่อน'))).toBe(false)
  await ui.unmount()
})

// The bound's "decided first": the Allow's decision is in place but its press has not ended (its record still writing).
test('a Deny tried at the bound after the Allow decided, its press not yet ended, says the Allow came first and writes nothing', { mockedBudgetMs: 3 * 60_000 }, async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  // The first clock read after the Allow's decision file is in place never answers (decide's lastDecidedAt).
  let linked = false
  w.live.onNow = () => (linked && Object.keys(w.decisions()).length ? ((w.live.onNow = undefined), new Promise<void>(() => undefined)) : undefined)
  w.live.onRead = (path) => { if (path === REQ) linked = true }
  await ui.press({ key: `allow-${STEM}` })
  await ui.press({ key: `deny-${STEM}` })
  await w.clock.advance(20_000)
  expect(queuedRan(w)).toEqual(['decided first'])
  expect(w.toasts.some(t => t.includes('อนุมัติแล้วก่อน จึงไม่ได้ปฏิเสธ'))).toBe(true)
  expect(Object.values(w.decisions())).toEqual([expect.stringMatching(/^allow /)])
  await ui.unmount()
})

// Item 4 of #1193: a quiet-queued call is ask-only even when its line holds a key and an input (allowFor reads
// missed.jsonl only, so an allow here would never run).
const QUIET = `${DATA}/quiet-queued.jsonl`
const ANSWERS = `${DATA}/missed-answers.jsonl`
test('a quiet-queued line with a key and an input is still ask-only: its row reads ให้ถามใหม่ and the press writes ask', async ($, on) => {
  const line = JSON.stringify({ at: new Date(NOW - 900_000).toISOString(), kind: 'queued-quiet', worker: 'worker-3', id: '1700000000000-9', what: 'Bash: npm run build', until: new Date(NOW - 60_000).toISOString(), tool: 'Bash', key: 'Bash:npm run build', input: { command: 'npm run build' }, cwd: '/work/shop-demo-web-workers/worker-3' })
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, [QUIET]: { text: `${line}\n`, mtimeMs: NOW - 60_000 } }, { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await label(ui, 'missed-allow-1700000000000-9')).toBe('ให้ถามใหม่')
  await ui.press({ key: 'missed-allow-1700000000000-9' })
  for (let i = 0; i < 20 && !woke(w).length; i++) await w.clock.advance(500)
  const answers = (textOf(w.files[ANSWERS]) ?? '').split('\n').filter(Boolean).map(l => JSON.parse(l))
  expect(answers.map(l => [l.id, l.decision])).toEqual([['1700000000000-9', 'ask']])
  await ui.unmount()
})
