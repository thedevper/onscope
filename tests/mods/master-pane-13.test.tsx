import { expect } from 'claude-code/testing'
import { AGENTS, ASK_PUSH, asking, BG_WORKERS, BUSY_W3, CLAUDE_BIN, CLONE, DATA, NOW, OLD, START, journal, limitLine, pane, test, texts, thread, world, workers, threads } from './helpers/master-pane-world'

// The phone is a pane the engine seats inline (a terminal under 110 columns); a pane docked beside a desk transcript is
// the desk's, however narrow its body (#966, review round 2).
const phonePane = (columns: number) => { const p = pane('terminal', columns); return { ...p, props: { ...p.props, placement: 'inline' as const } } }

// #966: the phone layout. At 60 columns or fewer (Orca mobile) the pane draws one column: the รอคุณ box first with
// its keys, a one-line quota and counters, and board / latest / reports folded behind o. The kit lays nothing out, so
// these pin what is drawn and the props that keep a label whole; above 60 the cockpit is the one it always was.

for (const columns of [40, 60]) {
  test(`phone layout at ${columns} columns: one summary line, no cockpit boxes, the fold closed`, async ($, on) => {
    world(on, { ...workers(), ...threads() })
    await $.session.start(START)
    const ui = await $.ui.mount(phonePane(columns))
    expect(await ui.findAll({ key: 'cockpit' })).toHaveLength(0)
    expect(await ui.findAll({ key: 'quota' })).toHaveLength(0)
    const [summary] = await ui.findAll({ type: 'Text', text: /5h .* · 7d/ })
    expect(summary?.text ?? '').toMatch(/5h .* · 7d .* · รอคุณ \d+ · ทำงาน \d+ · ว่าง \d+ · เสร็จ \d+/)
    expect(summary?.props.wrap).toBe('wrap') // wraps by words, never cut off
    expect(await ui.findAll({ key: 'view-b' })).toHaveLength(0) // board, latest, reports are folded
    expect((await ui.findAll({ key: 'phone-more' }))[0]?.text).toContain('บอร์ด ล่าสุด รายงาน')
    await ui.unmount()
  })
}

test('phone layout: o opens the board, latest and reports tabs, and closes them again', async ($, on) => {
  world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(phonePane(40))
  await ui.press({ key: 'phone-more' })
  for (const v of ['b', 'l', 'm']) expect(await ui.findAll({ key: `view-${v}` })).toHaveLength(1)
  await ui.press({ key: 'phone-more' })
  expect(await ui.findAll({ key: 'view-b' })).toHaveLength(0)
  await ui.unmount()
})

test('phone layout: the รอคุณ box comes before the fold key, and its buttons keep keys 1-8 and the same press', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(phonePane(40))
  const keys = (await ui.findAll({})).map(n => n.key)
  expect(keys.indexOf('waiting')).toBeGreaterThanOrEqual(0)
  expect(keys.indexOf('waiting')).toBeLessThan(keys.indexOf('phone-more'))
  const answer = await ui.findAll({ key: 'ans-worker-3-1' })
  expect(answer[0]?.props.hotkey).toMatch(/^[1-8]$/)
  await ui.press({ key: 'ans-worker-3-1' })
  await w.clock.advance(5_000)
  expect(w.delivered.length + w.live.wakes.length + w.sends.length + w.copies.length + w.toasts.length).toBeGreaterThan(0) // the same answer path as the wide pane
  expect(await texts(ui)).toContain('รอคุณ')
  await ui.unmount()
})

test('above 60 columns the cockpit is unchanged and there is no fold key', async ($, on) => {
  world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(phonePane(61))
  expect(await ui.findAll({ key: 'cockpit' })).toHaveLength(1)
  expect(await ui.findAll({ key: 'phone-more' })).toHaveLength(0)
  expect(await ui.findAll({ key: 'view-b' })).toHaveLength(1)
  await ui.unmount()
})

test('the r incident snapshot names the pane columns it was drawn at', async ($, on) => {
  const w = world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(phonePane(40))
  await ui.press({ key: 'report' })
  const file = Object.keys(w.files).find(p => p.includes('/incidents/'))
  expect(JSON.parse((w.files[file ?? ''] as { text: string }).text).pane.columns).toBe(40)
  await ui.unmount()
})

// Code review of #966: the phone drops the ON SCOPE box, so its warnings stay as lines.
test('phone layout keeps the ON SCOPE warning for a worker outside its owns', async ($, on) => {
  const long = Array.from({ length: 3 }, (_, i) => `10:0${i} edit    ${CLONE}/docs/very/long/path/number-${i}/file.md`)
  world(on, { ...workers(), ...threads(), ...journal('sess-w2', long) })
  await $.session.start(START)
  const ui = await $.ui.mount(phonePane(40))
  expect(await ui.findAll({ key: 'onscope-strip' })).toHaveLength(0)
  expect((await ui.findAll({ type: 'Text', text: /นอก owns/ })).length).toBeGreaterThan(0)
  await ui.unmount()
})

// Review round 2, 1: the dock asks 40% of the terminal, so a desk terminal of about 150 columns docks a pane of 60 or
// fewer. That is the desk layout (cockpit, board, tabs), not the phone's.
test('a pane docked beside a desk transcript keeps the desk layout even at 60 columns or fewer', async ($, on) => {
  world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  for (const columns of [60, 44]) {
    const ui = await $.ui.mount(pane('terminal', columns))
    expect(await ui.findAll({ key: 'cockpit' })).toHaveLength(1)
    expect(await ui.findAll({ key: 'phone-more' })).toHaveLength(0)
    expect(await ui.findAll({ key: 'view-b' })).toHaveLength(1)
    await ui.unmount()
  }
})

// Review round 2, 2: the รอคุณ count includes a limit-stopped worker only the board's ตอบ wakes (#764); folded, the
// o label says so.
test('phone layout: a limit-stopped worker only the board can answer is counted on the o label', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads() }, { agents: [AGENTS[0], { ...AGENTS[1]!, status: 'busy', state: 'working' }] })
  w.live.transcript = `${limitLine(NOW - 60_000, undefined, "You've hit your weekly limit · resets Nov 12, 9am")}\n`
  await $.session.start(START)
  const ui = await $.ui.mount(phonePane(40))
  expect((await ui.findAll({ key: 'phone-more' }))[0]?.text).toMatch(/รอคุณในบอร์ด 2/)
  await ui.unmount()
})

// Review round 2, 3: p with the fold closed opens the parked list.
test('phone layout: p draws the parked list with the fold closed', async ($, on) => {
  const parkedThread = thread('thread:refund-flow', 'admin approves a refund in one click') + '\n## Parked\n- partial refunds (card: rodu)\n'
  world(on, { ...workers(), ...threads(), [`${DATA}/domains/shop-demo/threads/refund-flow.md`]: { text: parkedThread, mtimeMs: OLD } })
  await $.session.start(START)
  const ui = await $.ui.mount(phonePane(40))
  expect(await texts(ui)).not.toContain('partial refunds')
  await ui.press({ key: 'parked' })
  expect(await texts(ui)).toContain('partial refunds (card: rodu)')
  expect(await ui.findAll({ key: 'view-b' })).toHaveLength(0) // the fold itself stays closed
  await ui.unmount()
})
