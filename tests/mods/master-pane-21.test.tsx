import { expect } from 'claude-code/testing'
import { DATA, NOW, START, label, pane, request, test, threads, workers, world } from './helpers/master-pane-world'

const STEM = '1793471160963-31327'
// A deny line from before the approvals judge was taken out, as the broker wrote it: no reason of a waiting request now.
const judged = () => ({
  [`${DATA}/approvals.jsonl`]: {
    text: `${JSON.stringify({ at: new Date(NOW - 120_050).toISOString(), worker: 'worker-2', id: '1793471160900-31327', kind: 'request', what: 'Bash: npm test -- --watch=false', decision: 'deny', via: 'broker', by: 'judge', row: 'production', model: 'm', reason: 'no backup is named', fallback: 'pane' })}\n`,
    mtimeMs: NOW - 120_000,
  },
})

test('#1245: a change of approvals.jsonl is read once, and an old judge line leaves the request waiting as any other', async ($, on) => {
  const w = world(on, { ...workers(), ...threads(), ...request(), ...judged() })
  const reads = () => w.reads.filter((p) => p === `${DATA}/approvals.jsonl`).length
  await $.session.start(START)
  await w.clock.advance(2000)
  expect(reads()).toBe(1)
  await w.clock.advance(4000)
  expect(reads()).toBe(1)
  const ui = await $.ui.mount(pane('terminal', 140))
  const text = (await label(ui, `card-${STEM}`)) ?? ''
  expect(text).toContain('อนุมัติ')
  expect(text).not.toContain('no backup is named')
  await ui.unmount()
})
