// Answers pressed in a burst for one background worker (#596, #597). A wake says "woke session" and returns before the
// prompt is in the transcript; for about a second after it the listing reads the session idle, so a second stop-then-
// wake right then stopped it before the first prompt landed (probed live on Claude Code 2.1.331): the first answer
// was lost, yet the pane undrew it as sent.
import { expect } from 'claude-code/testing'
import {
  NOW, test, AGENTS, world, woke, pane, START, texts, BG_WORKERS, CLAUDE_BIN, IDLE_W3, CHECKOUT, inSet, SET, REAL_ANSWER, iso, ASK_PUSH, BUSY_W3, ASK_CLIP, asks, peerEntry, eventsOfKind,
} from './helpers/master-pane-world'

const ASK_MERGE = '[อนุมัติ] merge PR #9? [merge | รอก่อน]'
const ASK_TAG = '[อนุมัติ] tag v1.2.0? [tag | ไม่ tag]'
// Right after a wake, before its prompt lands: listed again, idle, its turn starting (the probe's listing).
const STARTING_W3 = { ...AGENTS[1]!, status: 'idle', state: 'working' }
const typed = (text: string, at: number) => JSON.stringify({ ...REAL_ANSWER, timestamp: iso(at), message: { role: 'user', content: text } })

// Three approvals, each a set of its own (a thread with sets), answered one after another in the pane.
const burst = () => ({ ...BG_WORKERS(), ...CLAUDE_BIN, [CHECKOUT]: { text: inSet(`${ASK_PUSH} ;; ${ASK_MERGE} ;; ${ASK_TAG}`, SET, NOW - 60_000), mtimeMs: NOW - 60_000 } })

test('approvals pressed in a burst: no wake stops the worker before the last woken answer is in its transcript', async ($, on) => {
  const w = world(on, burst(), { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  expect(woke(w)).toHaveLength(1)
  // Woken: listed idle again while its turn starts, the prompt not yet written.
  w.live.agents = [AGENTS[0], STARTING_W3]
  await ui.press({ key: 'ans-worker-3-1-0' })
  await ui.press({ key: 'ans-worker-3-2-0' })
  // Held far past any fixed wait: still one wake and one stop while the first answer is not in the transcript.
  for (let i = 0; i < 6; i++) await w.clock.advance(5_000)
  expect(woke(w)).toHaveLength(1)
  expect(w.live.stops).toEqual(['a2'])
  // It lands; the worker's turn ends: the next one goes, and again only after it lands.
  const [first] = woke(w)
  w.live.transcript = `${typed(first!, NOW + 3_000)}\n`
  for (let i = 0; i < 3 && woke(w).length < 2; i++) await w.clock.advance(5_000)
  expect(woke(w)).toHaveLength(2)
  for (let i = 0; i < 6; i++) await w.clock.advance(5_000)
  expect(woke(w)).toHaveLength(2)
  w.live.transcript += `${typed(woke(w)[1]!, NOW + 40_000)}\n`
  for (let i = 0; i < 3 && woke(w).length < 3; i++) await w.clock.advance(5_000)
  // Every answer went, each once, each for its own question.
  expect(woke(w).toSorted()).toEqual(['merge PR #9? → merge', 'push branch ขึ้น origin? → push', 'tag v1.2.0? → tag'].toSorted())
  await ui.unmount()
})

test('a woken answer that never reaches the transcript stays drawn and says so', async ($, on) => {
  const w = world(on, burst(), { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  w.live.agents = [AGENTS[0], STARTING_W3]
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  expect(await texts(ui)).toMatch(/ยังไม่ถึง worker-3 \(ปลุก worker ด้วยคำตอบนี้แล้ว แต่ยังไม่เห็นใน transcript ของมัน\)/)
  // ส่งซ้ำ sends it again, once.
  w.live.agents = [AGENTS[0], IDLE_W3]
  await ui.press({ key: 'resend-worker-3' })
  expect(woke(w)).toEqual(['push branch ขึ้น origin? → push', 'push branch ขึ้น origin? → push'])
  // Once it is in the transcript the item goes.
  w.live.transcript = `${typed(woke(w)[1]!, NOW + 21_000)}\n`
  for (let i = 0; i < 14; i++) await w.clock.advance(5_000)
  expect(await texts(ui)).not.toMatch(/ยังไม่ถึง/)
  await ui.unmount()
})

test('ส่งซ้ำ on a lost woken answer while the worker is busy keeps it drawn, kept, until it can go', async ($, on) => {
  const w = world(on, burst(), { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  w.live.agents = [AGENTS[0], STARTING_W3]
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  w.live.agents = [AGENTS[0], BUSY_W3]
  await ui.press({ key: 'resend-worker-3' })
  expect(woke(w)).toHaveLength(1)
  expect(await texts(ui)).toMatch(/คำตอบ "push branch ขึ้น origin\? → push" ยังไม่ถึง/)
  w.live.agents = [AGENTS[0], IDLE_W3]
  for (let i = 0; i < 3 && woke(w).length < 2; i++) await w.clock.advance(5_000)
  expect(woke(w)).toEqual(['push branch ขึ้น origin? → push', 'push branch ขึ้น origin? → push'])
  await ui.unmount()
})

test('a woken answer lost for good holds the next wake only so long: the next goes, the lost one still says so', async ($, on) => {
  const w = world(on, burst(), { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  w.live.agents = [AGENTS[0], STARTING_W3]
  await ui.press({ key: 'ans-worker-3-1-0' })
  for (let i = 0; i < 20; i++) await w.clock.advance(5_000)
  expect(woke(w)).toHaveLength(1)
  for (let i = 0; i < 6; i++) await w.clock.advance(5_000)
  expect(woke(w)).toEqual(['push branch ขึ้น origin? → push', 'merge PR #9? → merge'])
  expect(await texts(ui)).toMatch(/คำตอบ "push branch ขึ้น origin\? → push" ยังไม่ถึง/)
  await ui.unmount()
})

test('a woken answer kept in the store holds the next wake after a reload of the pane', async ($, on) => {
  const w = world(on, burst(), { agents: [AGENTS[0], STARTING_W3] })
  // Woken by the pane before the reload, not in the transcript yet.
  w.store.set('masterPaneAnswered', [['worker-3\npush branch ขึ้น origin?', { text: 'push branch ขึ้น origin? → push', at: NOW - 1_000, bg: 'sess-w3', woken: true, approval: true }]])
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1-0' })
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  expect(woke(w)).toEqual([])
  expect(w.live.stops).toEqual([])
  expect(eventsOfKind(w, 'wake').filter(e => e.outcome === 'held').length).toBeGreaterThan(0)
  await ui.unmount()
})

test('a question asked again after a woken answer never found in the transcript is a new question', async ($, on) => {
  const files = { ...BG_WORKERS(), ...CLAUDE_BIN, ...asks({ checkout: [ASK_PUSH, 1, [1]] }) }
  const w = world(on, files, { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  w.live.agents = [AGENTS[0], STARTING_W3]
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  expect(await texts(ui)).toMatch(/ยังไม่ถึง/)
  await ui.unmount()
  // The worker took it out and asked it again: a new stamp, newer than the wake.
  Object.assign(files, asks({ checkout: [ASK_PUSH, -1, [-1]] }))
  for (let i = 0; i < 14; i++) await w.clock.advance(5_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toMatch(/ยังไม่ถึง/)
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toContain('ans-worker-3-0')
  await ui.unmount()
})

test('a cross-session message in the same words does not count as a woken answer delivered', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asks({ checkout: [ASK_CLIP, 1, [1]] }) }, { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  expect(woke(w)).toEqual(['ถ่ายใหม่'])
  w.live.agents = [AGENTS[0], STARTING_W3]
  w.live.transcript = `${peerEntry('ถ่ายใหม่', NOW + 1_000)}\n`
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  expect(await texts(ui)).toMatch(/คำตอบ "ถ่ายใหม่" ยังไม่ถึง worker-3 \(ปลุก worker/)
  await ui.unmount()
})

// #420 for a woken answer: ส่งซ้ำ after a newer answer for its question reached the worker sends nothing.
for (const how of ['pressed while idle', 'kept while busy, then woken'] as const) {
  test(`ส่งซ้ำ on a lost woken answer (${how}) is never sent after a newer answer for its question`, async ($, on) => {
    const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asks({ checkout: [ASK_PUSH, 1, [1]] }) }, { agents: [AGENTS[0], how === 'pressed while idle' ? IDLE_W3 : BUSY_W3] })
    await $.session.start(START)
    const ui = await $.ui.mount(pane('terminal'))
    await ui.press({ key: 'ans-worker-3-1' })
    w.live.agents = [AGENTS[0], IDLE_W3]
    for (let i = 0; i < 3 && woke(w).length < 1; i++) await w.clock.advance(5_000)
    expect(woke(w)).toHaveLength(1)
    w.live.agents = [AGENTS[0], STARTING_W3]
    for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
    expect(await texts(ui)).toMatch(/ยังไม่ถึง/)
    // The master forwarded the owner's newer pick, naming the old one.
    w.live.transcript = `${peerEntry('ตอบ: push (final, supersedes ไม่ push)', NOW + 30_000)}\n`
    w.live.agents = [AGENTS[0], IDLE_W3]
    await ui.press({ key: 'resend-worker-3' })
    for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
    expect(woke(w)).toHaveLength(1)
    expect(eventsOfKind(w, 'delivery').filter(e => e.outcome === 'superseded')).toMatchObject([{ worker: 'worker-3', text: 'ไม่ push' }])
    await ui.unmount()
  })
}
