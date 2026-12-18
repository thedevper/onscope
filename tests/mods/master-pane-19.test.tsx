import { expect } from 'claude-code/testing'
import { AGENTS, ASK_PUSH, asking, BG_WORKERS, CHECKOUT, CLAUDE_BIN, DATA, eventsOfKind, IDLE_W3, label, limitLine, NOW, OLD, pane, QUEUE, request, START, test, texts, textOf, thread, threads, woke, workers, world } from './helpers/master-pane-world'

// #1122 follow-ups of the pane mod (fu-pane-mod).

// AC7.14 (#1098): an unpressed [อนุมัติ] question of a worker whose session has ended still shows, with its choices.
test('AC7.14 an ended worker\'s unpressed [อนุมัติ] question still shows in the pane with its choices', async ($, on) => {
  world(on, { ...workers(), ...asking(ASK_PUSH) }, { agents: [AGENTS[0]] }) // worker-3's session is gone from claude agents
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const choices = await Promise.all([0, 1].map(async i => (await ui.findAll({ key: `ans-worker-3-${i}` }))[0]?.text))
  expect(choices).toEqual([expect.stringContaining('push'), expect.stringContaining('ไม่ push')])
  expect((await ui.findAll({})).map(n => n.text).join('\n')).toContain('push branch ขึ้น origin?')
  await ui.unmount()
})

// Item 1: the bad broker.json warning was kept in a module variable, so a new session in the same loaded module was
// never told again. It is told once per session.
test('a bad limitWakeAtOnce is told again in a new session of the same loaded pane', async ($, on) => {
  const names = ['worker-3', 'worker-4', 'worker-5', 'worker-6']
  const tree = (n: string) => `/work/shop-demo-web-workers/${n}`
  const reg = workers(names.map(n => ({ name: n, kind: 'bg', session: `sess-${n}`, repo: 'shop-demo-web', worktree: tree(n), owns: null, thread: 'thread:checkout', started: new Date(NOW - 1_800_000).toISOString() })))
  const agents = names.map((n, i) => ({ ...AGENTS[1], pid: 30 + i, id: `a-${n}`, cwd: tree(n), sessionId: `sess-${n}`, name: n }))
  const w = world(on, { ...reg, ...CLAUDE_BIN, ...threads(), [`${DATA}/broker.json`]: { text: JSON.stringify({ version: 1, limitWakeAtOnce: 50 }), mtimeMs: OLD } }, { agents })
  w.live.transcript = `${limitLine(NOW - 300_000, NOW - 120_000)}\n`
  const told = () => w.toasts.filter(t => t.includes('limitWakeAtOnce')).length
  await $.session.start(START)
  for (let i = 0; i < 10 && !told(); i++) await w.clock.advance(1_000)
  expect(told()).toBe(1)
  await $.session.start(START) // a new session; the module stays loaded
  for (let i = 0; i < 45 && told() < 2; i++) await w.clock.advance(1_000)
  expect(told()).toBe(2)
})

const STEM = '1793471160963-31327'
// The Allow's first read of its request hangs once (a send that never settles); every later read answers.
function hangFirstAllow(w: ReturnType<typeof world>) {
  let hung = false
  w.live.onRead = (path) => {
    if (hung || path !== `${QUEUE}/${STEM}.json`) return
    hung = true
    return new Promise<void>(() => undefined)
  }
}

// Item 3: a Deny kept behind an Allow whose send never settles waited forever. It goes once the bound has passed, and
// says so.
test('a Deny kept behind an Allow that never settles is written once the bound has passed, and says so', { mockedBudgetMs: 3 * 60_000 }, async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  hangFirstAllow(w)
  await ui.press({ key: `allow-${STEM}` })
  await ui.press({ key: `deny-${STEM}` })
  expect(w.toasts.some(t => /จะปฏิเสธต่อทันทีที่เสร็จ หรือภายใน 15 วินาที/.test(t))).toBe(true)
  await w.clock.advance(10_000)
  expect(w.decisions()).toEqual({})
  await w.clock.advance(10_000)
  expect(w.decisions()).toEqual({ [`${STEM}.decision`]: 'deny' })
  expect(eventsOfKind(w, 'press.queued-ran').map(e => e.stem)).toEqual([STEM])
  expect(w.toasts.some(t => /ค้างเกิน 15 วินาที จึงปฏิเสธเลย/.test(t))).toBe(true)
  await ui.unmount()
})

// The Allow's nth read of its request hangs until released (1: pressAllow's own read; 2: the one inside decide).
function hangRead(w: ReturnType<typeof world>, nth: number) {
  let n = 0
  let release = () => undefined as void
  const gate = new Promise<void>(r => (release = r))
  w.live.onRead = (path) => (path === `${QUEUE}/${STEM}.json` && ++n === nth ? gate : undefined)
  return () => release()
}
const queuedRan = (w: ReturnType<typeof world>) => eventsOfKind(w, 'press.queued-ran').map(e => e.outcome)

// Review of PR #1193, finding 1: the bound said "denied" before the Deny ran, while the Allow still held decide: the
// Deny wrote nothing and the Allow landed after. The toast and log now say what the Deny did, and the Deny stays
// queued, so the Allow's end says the Allow won.
test('a Deny tried at the bound while the Allow still writes says it could not deny yet, and the Allow\'s end says the Allow won', { mockedBudgetMs: 3 * 60_000 }, async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const release = hangRead(w, 2)
  await ui.press({ key: `allow-${STEM}` })
  await ui.press({ key: `deny-${STEM}` })
  await w.clock.advance(20_000)
  expect(w.decisions()).toEqual({})
  expect(w.toasts.some(t => t.includes('จึงปฏิเสธเลย'))).toBe(false)
  expect(queuedRan(w)).toEqual(['still writing'])
  expect(w.toasts.some(t => t.includes('ยังเขียนอยู่ จึงยังปฏิเสธไม่ได้'))).toBe(true)
  release()
  await w.clock.advance(2_000)
  expect(Object.values(w.decisions())[0]).toMatch(/^allow /)
  expect(w.toasts.some(t => t.includes('อนุมัติแล้วก่อน จึงไม่ได้ปฏิเสธ'))).toBe(true)
  await ui.unmount()
})

// Finding 2: a second Deny before the bound replaced the queued one, and the timer, armed for the first, returned: the
// Deny waited forever. The timer belongs to the press in flight and tries whichever Deny is queued.
test('a second Deny pressed before the bound is still written at the bound', { mockedBudgetMs: 3 * 60_000 }, async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  hangFirstAllow(w)
  await ui.press({ key: `allow-${STEM}` })
  await ui.press({ key: `deny-${STEM}` })
  await w.clock.advance(3_000)
  await ui.press({ key: `deny-${STEM}` })
  await w.clock.advance(60_000)
  expect(w.decisions()).toEqual({ [`${STEM}.decision`]: 'deny' })
  expect(queuedRan(w)).toEqual(['denied'])
  await ui.unmount()
})

// Finding 3: an Allow that settles before the bound runs the queued Deny itself; the timer must then do nothing.
test('an Allow that lands before the bound leaves the timer nothing to do: no second try, no "denied" toast', { mockedBudgetMs: 3 * 60_000 }, async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const release = hangRead(w, 1)
  await ui.press({ key: `allow-${STEM}` })
  await ui.press({ key: `deny-${STEM}` })
  await w.clock.advance(5_000)
  release()
  await w.clock.advance(20_000)
  expect(Object.values(w.decisions())[0]).toMatch(/^allow /)
  expect(queuedRan(w)).toEqual([])
  expect(w.toasts.some(t => t.includes('จึงปฏิเสธเลย'))).toBe(false)
  expect(w.toasts.filter(t => t.includes('อนุมัติแล้วก่อน จึงไม่ได้ปฏิเสธ')).length).toBe(1)
  await ui.unmount()
})

// Item 2: a lock was seeded with the poll's time, so a press dropped before the clock answered read the poll's stall
// as the earlier press's age. Its age comes from the clock alone.
test('a press dropped at once behind another does not read the poll\'s stall as the age of the press in flight', { mockedBudgetMs: 3 * 60_000 }, async ($, on) => {
  const Q = '[รีวิว] QA-5: keep the old route? [keep (แนะนำ) | drop]'
  const w = world(on, { ...workers(), ...threads(), [CHECKOUT]: { text: thread('thread:checkout', 'new checkout page', Q), mtimeMs: NOW - 60_000 } })
  w.live.wakeHangs = true
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await w.clock.advance(2_000)
  w.live.onStat = (path) => (!path.includes('pane-events') ? new Promise<void>(() => undefined) : Promise.resolve()) // the poll stops
  await w.clock.advance(120_000)
  await Promise.all([ui.press({ key: 'ans-worker-3-0' }), ui.press({ key: 'ans-worker-3-1' })])
  await w.clock.advance(1_000)
  expect(w.toasts.filter(t => t.includes('ค้างมา'))).toEqual([]) // the earlier press began just now, not two minutes ago
  await ui.unmount()
})

// The bound belongs to the press in flight when it was armed: an Allow that ends without a decision hands the lock to
// the Deny it kept, and its timer must not try a Deny queued behind that Deny before that Deny's own bound.
test('a bound armed for a press that has ended does not try the Deny queued behind the next press', { mockedBudgetMs: 3 * 60_000 }, async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  let n = 0
  let fail = () => undefined as void
  const gate = new Promise<void>((_, no) => (fail = () => no(new Error('gone'))))
  // The Allow's own read fails when the test says (it ends, nothing decided); the next read, the kept Deny's inside
  // decide, never answers.
  w.live.onRead = (path) => (path !== `${QUEUE}/${STEM}.json` ? undefined : ++n === 1 ? gate : undefined)
  await ui.press({ key: `allow-${STEM}` })
  await ui.press({ key: `deny-${STEM}` }) // the Allow's bound: 15 s from here
  await w.clock.advance(5_000)
  let hung = false
  w.live.onRead = (path) => (path !== `${QUEUE}/${STEM}.json` || hung ? undefined : ((hung = true), new Promise<void>(() => undefined)))
  fail()
  await w.clock.advance(0) // the kept Deny now holds the lock, writing
  await ui.press({ key: `deny-${STEM}` }) // queued behind it; its bound: 15 s from here
  await w.clock.advance(11_000) // past the Allow's bound, before the Deny's
  expect(queuedRan(w)).toEqual([])
  await w.clock.advance(5_000)
  expect(queuedRan(w)).toEqual(['still writing'])
  expect(w.decisions()).toEqual({})
  await ui.unmount()
})

// Item 2, the other half (review of PR #1193, finding 4): a press's clock answer that arrives after the press has ended
// and a newer press on the same card has begun must not write the newer press's start.
test('a finished press\'s late clock answer does not change the start of the press after it', { mockedBudgetMs: 3 * 60_000 }, async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  // The next clock read answers with the time it was asked at, but only once released.
  let release = () => undefined as void
  const gate = new Promise<void>(r => (release = r))
  const holdNth = (nth: number) => {
    let n = 0
    w.live.onNow = () => (++n === nth ? ((w.live.onNow = undefined), gate) : undefined)
  }
  const onceRead = (answer: () => Promise<void>) => {
    let done = false
    w.live.onRead = (path) => (done || path !== `${QUEUE}/${STEM}.json` ? undefined : ((done = true), answer()))
  }
  onceRead(() => Promise.reject(new Error('gone'))) // press A ends at once, nothing decided
  // The press's own start is its third clock read, after stamp's and the press note's (probed: holding the first or
  // second lets a pane that writes the start into whichever press holds the lock pass).
  holdNth(3)
  void ui.press({ key: `allow-${STEM}` })
  await w.clock.advance(30_000)
  onceRead(() => new Promise<void>(() => undefined)) // press B never settles
  void ui.press({ key: `allow-${STEM}` })
  await w.clock.advance(1_000)
  release() // A's clock answer, NOW, arrives now
  await w.clock.advance(59_000)
  await ui.press({ key: `allow-${STEM}` }) // press C, dropped behind B
  await w.clock.advance(1_000)
  expect(eventsOfKind(w, 'press.dropped').map(e => e.heldSecs)).toEqual([60])
  expect(w.decisions()).toEqual({})
  await ui.unmount()
})

// Item 4: a call the broker held for quiet hours had no row, so the owner could not answer it in the pane when back.
// Once its window has ended it is a row; the ledger keeps no input, so the row only asks the worker to ask again.
const QUIET = `${DATA}/quiet-queued.jsonl`
const ANSWERS = `${DATA}/missed-answers.jsonl`
const held = (id: string, until: number) => JSON.stringify({ at: new Date(NOW - 900_000).toISOString(), kind: 'queued-quiet', worker: 'worker-3', id, what: 'Bash: npm run build', until: new Date(until).toISOString(), tool: 'Bash', cwd: '/work/shop-demo-web-workers/worker-3' })
test('a call held for quiet hours whose window ended is a re-offer row that asks the worker again; one still inside its window is not', async ($, on) => {
  const quiet = { [QUIET]: { text: `${held('1700000000000-7', NOW - 60_000)}\n${held('1700000000000-8', NOW + 3_600_000)}\n`, mtimeMs: NOW - 60_000 } }
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...quiet }, { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await label(ui, 'missed-allow-1700000000000-7')).toBe('ให้ถามใหม่')
  expect(await texts(ui)).toContain('พักไว้ช่วงเวลาเงียบ')
  expect(await ui.findAll({ key: 'missed-allow-1700000000000-8' })).toEqual([])
  await ui.press({ key: 'missed-allow-1700000000000-7' })
  for (let i = 0; i < 20 && !woke(w).length; i++) await w.clock.advance(500)
  expect(woke(w).at(-1)).toMatch(/which was held for quiet hours, asked again/)
  const answers = (textOf(w.files[ANSWERS]) ?? '').split('\n').filter(Boolean).map(l => JSON.parse(l))
  expect(answers.map(l => [l.id, l.decision])).toEqual([['1700000000000-7', 'ask']])
  await ui.unmount()
})
