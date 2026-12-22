import { expect } from 'claude-code/testing'
import { DATA, NOW, START, label, pane, request, test, threads, workers, world } from './helpers/master-pane-world'

// #1235: a waiting request the approvals judge denied shows the judge's reason, on the desk and the phone card.
const STEM = '1793471160963-31327'
const phonePane = (columns: number) => { const p = pane('terminal', columns); return { ...p, props: { ...p.props, placement: 'inline' as const } } }
const LINE = 'เหตุผลที่ judge ไม่อนุมัติ: no backup is named'
// The line as the broker writes it: its own id with the request's pid, a moment before the queue file.
const judged = () => ({
  [`${DATA}/approvals.jsonl`]: {
    text: `${JSON.stringify({ at: new Date(NOW - 120_050).toISOString(), worker: 'worker-2', id: '1793471160900-31327', kind: 'request', what: 'Bash: npm test -- --watch=false', decision: 'deny', via: 'broker', by: 'judge', row: 'production', model: 'm', reason: 'no backup is named', fallback: 'pane' })}\n`,
    mtimeMs: NOW - 120_000,
  },
})

for (const [layout, mounted] of [['desk', () => pane('terminal', 140)], ['phone', () => phonePane(46)]] as const) {
  test(`${layout} request card: the judge's reason shows before อนุมัติ and leaves a decided card`, async ($, on) => {
    const w = world(on, { ...workers(), ...threads(), ...request(), ...judged() })
    await $.session.start(START)
    await w.clock.advance(2000) // the pane reads approvals.jsonl on its tick
    const ui = await $.ui.mount(mounted())
    const text = (await label(ui, `card-${STEM}`)) ?? ''
    expect(text.indexOf(LINE)).toBeGreaterThan(-1)
    expect(text.indexOf(LINE)).toBeLessThan(text.indexOf('อนุมัติ', text.indexOf(LINE) + LINE.length))
    await ui.press({ key: `allow-${STEM}` })
    expect((await label(ui, `card-${STEM}`)) ?? '').not.toContain('เหตุผลที่ judge')
    await ui.unmount()
  })

  test(`${layout} request card: no judge line, no reason`, async ($, on) => {
    const w = world(on, { ...workers(), ...threads(), ...request() })
    await $.session.start(START)
    await w.clock.advance(2000)
    const ui = await $.ui.mount(mounted())
    const text = (await label(ui, `card-${STEM}`)) ?? ''
    expect(text).toContain('อนุมัติ')
    expect(text).not.toContain('เหตุผลที่ judge')
    await ui.unmount()
  })
}

test('#1245: a change of approvals.jsonl is read once, for the chat decisions and the judge lines together', async ($, on) => {
  const w = world(on, { ...workers(), ...threads(), ...request(), ...judged() })
  const reads = () => w.reads.filter((p) => p === `${DATA}/approvals.jsonl`).length
  await $.session.start(START)
  await w.clock.advance(2000)
  expect(reads()).toBe(1)
  await w.clock.advance(4000)
  expect(reads()).toBe(1)
})
