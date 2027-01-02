// Owner 2027-01-02: the master pane no longer opens by itself. Nothing here mounts the pane, so what these tests see is
// what the poll does undrawn. A kept answer's delivery undrawn: master-pane-18.test.tsx.
import { expect } from 'claude-code/testing'
import { AGENTS, START, eventsOfKind, request, test, threads, workers, world } from './helpers/master-pane-world'

const W3 = { session: 'sess-w3', worker: 'worker-3', cwd: '/work/shop-demo-web-workers/worker-3', input: { command: 'git push -u origin feat/demo' } }

test('AC18.1 AC18.2 with no pane drawn a waiting request still toasts and counts, and the toast says where to type', async ($, on) => {
  const w = world(on, { ...workers(), ...threads(), ...request(W3) })
  await $.session.start(START)
  await w.clock.advance(2_000)
  expect(eventsOfKind(w, 'pane.open')).toEqual([])
  expect(w.statuses.at(-1)).toContain('1 รอคุณ')
  expect(w.toasts.filter(t => t.includes('มีคำขออนุมัติใหม่'))).toEqual(['🔔 onscope: มีคำขออนุมัติใหม่ 1 พิมพ์ตอบที่แท็บ master'])
})

// pane-watch.mjs calls the pane lost when this master's newest stamped line is over 15 minutes old.
test('AC18.2 with no pane drawn the heartbeat goes on, stamped with this master, so the lost-pane notice stays silent', { mockedBudgetMs: 25 * 60_000 }, async ($, on) => {
  const w = world(on, workers(), { agents: AGENTS })
  await $.session.start(START)
  for (let i = 0; i < 21; i++) await w.clock.advance(60_000)
  const beats = eventsOfKind(w, 'poll.alive')
  expect(beats.length).toBeGreaterThanOrEqual(3)
  expect(beats.every(e => e.master === 'sess-master')).toBe(true)
  const at = beats.map(e => Date.parse(String(e.at)))
  for (let i = 1; i < at.length; i++) expect(at[i]! - at[i - 1]!).toBeLessThan(15 * 60_000)
  expect(eventsOfKind(w, 'pane.open')).toEqual([])
})
