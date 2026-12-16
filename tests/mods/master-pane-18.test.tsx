import { expect } from 'claude-code/testing'
import { type Files, textOf, AGENTS, ASK_PUSH, BG_WORKERS, CLAUDE_BIN, DATA, IDLE_W3, NOW, START, asking, eventsOfKind, test, woke, world } from './helpers/master-pane-world'

// #1157, master review of PR #1159: an [อนุมัติ] answer the pane kept for a worker that could not take it yet was
// delivered whenever the worker came back, hours later too. The worker's session then held the old press dated at its
// delivery, which read as a press made after the old decision expired. A kept approval pressed over an hour ago
// approves nothing (worker.mjs --approved refuses it): the pane withdraws it and opens the question again instead.
const PRESSES = `${DATA}/pane-presses.jsonl`
const lines = (w: { files: Files }) => (textOf(w.files[PRESSES]) ?? '').split('\n').filter(Boolean).map(l => JSON.parse(l))
const KEY = 'worker-3\npush branch ขึ้น origin?'
const kept = (pressedAgo: number) => [[KEY, { text: 'push', at: NOW - pressedAgo, seen: false, queued: true, held: true, approval: true, what: ASK_PUSH, others: ['ไม่ push'], choice: 'push' }]]

test('AC7.16 #1159 a kept approval pressed over an hour ago is not delivered to the idle worker: withdrawn, logged expired, the question open again', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }, { agents: [AGENTS[0], IDLE_W3] })
  w.store.set('masterPaneAnswered', kept(61 * 60_000))
  await $.session.start(START)
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(woke(w)).toEqual([])
  expect(eventsOfKind(w, 'delivery').filter(e => e.outcome === 'expired')).toMatchObject([{ worker: 'worker-3', text: 'push' }])
  expect(lines(w).at(-1)).toEqual({ at: expect.any(String), worker: 'worker-3', what: ASK_PUSH, withdrawn: true, by: 'pane' })
  expect((w.store.get('masterPaneAnswered') as [string][]).map(([k]) => k)).not.toContain(KEY)
})

// Round 5: the woken session's prompt lands seconds after the pane sends it, so a send near the hour would land past
// worker.mjs's window for a late delivery (row.at + RELAY_MS) and read as a new press. The pane stops LATE_MARGIN_MS
// before the hour: one pressed 56 minutes ago is dropped too.
test('AC7.16 #1159 round 5: a kept approval pressed 56 minutes ago, inside the last minutes of its hour, is dropped, not delivered', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }, { agents: [AGENTS[0], IDLE_W3] })
  w.store.set('masterPaneAnswered', kept(56 * 60_000))
  await $.session.start(START)
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(woke(w)).toEqual([])
  expect(eventsOfKind(w, 'delivery').filter(e => e.outcome === 'expired')).toMatchObject([{ worker: 'worker-3', text: 'push' }])
})

test('AC7.16 #1159 a kept approval pressed within the hour is still delivered once the worker is idle', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }, { agents: [AGENTS[0], IDLE_W3] })
  w.store.set('masterPaneAnswered', kept(50 * 60_000))
  await $.session.start(START)
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(woke(w)).toEqual(['push'])
  expect(eventsOfKind(w, 'delivery').filter(e => e.outcome === 'expired')).toEqual([])
})
