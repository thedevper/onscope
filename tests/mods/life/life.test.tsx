// Issue #402: the master pane logs its own life to pane-events.jsonl, and a poll that stops is started again and the
// owner told the way back (/master-pane, else telling Claude "restart master").
import { expect } from 'claude-code/testing'
import { AGENTS, ASK_CLIP, asking, eventsOf, eventsOfKind, MASTER_CMD, pane, START, test, workers, world, type W } from '../helpers/master-pane-world'

const kinds = (w: W) => eventsOf(w).map(e => e.kind)

// pane.closed is not driven here: the test kit's `$` (Claude Code 2.1.329) has no `ui.close` to raise.
test('the pane logs its opening, its poll starting and its heartbeat', async ($, on) => {
  const w = world(on, { ...workers(), ...asking(ASK_CLIP) })
  await $.session.start(START)
  await w.clock.advance(2_000)
  expect(eventsOfKind(w, 'poll.start')).toMatchObject([{ by: 'session.start', ms: 1_000 }])
  expect(eventsOfKind(w, 'pane.open')).toMatchObject([{ by: 'session.start', placed: true }])
  expect(eventsOfKind(w, 'poll.alive')).toHaveLength(1)
  await $.command.run(MASTER_CMD)
  await w.clock.advance(1_000)
  expect(eventsOfKind(w, 'pane.open').at(-1)).toMatchObject({ by: 'command', placed: true })
  // A running poll is not started twice by the command.
  expect(eventsOfKind(w, 'poll.start')).toHaveLength(1)
})

test('a tick that throws is logged with its message, once, and the run counted when it ends', async ($, on) => {
  const w = world(on, { ...workers(), ...asking(ASK_CLIP) })
  await $.session.start(START)
  await w.clock.advance(2_000)
  w.live.agents = [null, ...AGENTS] // a listing entry the tick cannot read: it threw unseen before #402
  for (let i = 0; i < 5; i++) await w.clock.advance(1_000)
  const errors = eventsOfKind(w, 'poll.error')
  expect(errors).toHaveLength(1)
  expect(String(errors[0]!.message)).toMatch(/^TypeError: .*sessionId/)
  expect(errors[0]).not.toHaveProperty('skipped')
  w.live.agents = AGENTS
  await w.clock.advance(6_000) // past the agents listing's 5 s TTL
  // The good tick ends the run: its repeats are written on a line of their own, for that message.
  const after = eventsOfKind(w, 'poll.error')
  expect(after).toHaveLength(2)
  expect(after[1]).toMatchObject({ message: errors[0]!.message })
  expect(Number(after[1]!.skipped)).toBeGreaterThan(0)
  // The same error after a recovery is a new trouble: logged again, with no count carried over.
  w.live.agents = [null, ...AGENTS]
  await w.clock.advance(6_000)
  expect(eventsOfKind(w, 'poll.error').at(-1)).toEqual(expect.objectContaining({ message: errors[0]!.message }))
  expect(eventsOfKind(w, 'poll.error')).toHaveLength(3)
  expect(eventsOfKind(w, 'poll.error').at(-1)).not.toHaveProperty('skipped')
})

test('one tick that never settles no longer wedges the poll: it is logged, the next runs, and the owner is told', { mockedBudgetMs: 8 * 60_000 }, async ($, on) => {
  const o = { storeHangs: true }
  const w = world(on, { ...workers(), ...asking(ASK_CLIP) }, o) // the first tick hangs on its store read
  await $.session.start(START)
  await w.clock.advance(60_000)
  expect(kinds(w)).not.toContain('question.seen')
  expect(kinds(w)).not.toContain('poll.stuck')
  o.storeHangs = false
  for (let i = 0; i < 4; i++) await w.clock.advance(60_000)
  expect(eventsOfKind(w, 'poll.stuck').length).toBeGreaterThanOrEqual(1)
  expect(kinds(w)).toContain('question.seen')
  const told = w.toasts.filter(t => /master pane ค้าง/.test(t))
  expect(told).toHaveLength(1)
  expect(told[0]).toMatch(/\/master-pane.*restart master/)
})

test('a poll stuck for good still leaves its trace in the file', { mockedBudgetMs: 8 * 60_000 }, async ($, on) => {
  const w = world(on, { ...workers(), ...asking(ASK_CLIP) }, { storeHangs: true }) // every tick hangs on its store read
  await $.session.start(START)
  for (let i = 0; i < 3; i++) await w.clock.advance(60_000)
  expect(eventsOfKind(w, 'poll.start')).toHaveLength(1)
  expect(eventsOfKind(w, 'poll.stuck')).toHaveLength(1) // written at once: no tick ever reaches its flush
  expect(w.toasts.filter(t => /master pane ค้าง/.test(t))).toHaveLength(1)
})

test('a poll never started in this copy of the module (a reload) is started by the next draw or turn', async ($, on) => {
  const w = world(on, { ...workers(), ...asking(ASK_CLIP) })
  // No session.start: as after a hot reload, whose timer stopped, while the pane stays up.
  const ui = await $.ui.mount(pane('terminal'))
  await w.clock.advance(2_000)
  expect(eventsOfKind(w, 'poll.start')).toMatchObject([{ by: 'draw' }])
  expect(kinds(w)).toContain('question.seen')
  await ui.unmount()
})

test('a session that is no master starts no poll and logs nothing at a turn', async ($, on) => {
  const w = world(on, { ...workers(), ...asking(ASK_CLIP) }, { env: { CLAUDE_CONFIG_DIR: '/fake-config', PATH: '/usr/local/bin' } })
  await $.session.start(START)
  await $.session.measure({ context: { window: 200000 }, rateLimits: [], changed: [] })
  await w.clock.advance(2_000)
  expect(eventsOf(w)).toEqual([])
})
