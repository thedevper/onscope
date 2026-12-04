// #753: a resumed master lost its onscope mods. Claude Code's main loop stalls for tens of seconds while it loads a big
// transcript, and every engine call waits it out. A pane draw that awaited its reads was held past the 30 s a draw may
// be held, ran on past its signal, and two such overruns made Claude Code unload the whole plugin as a runaway. The
// draw now awaits nothing: it draws what was read last and reads again beside it.
import { expect } from 'claude-code/testing'
import { type Ui, START, pane, test, threads, workers, world } from './helpers/master-pane-world'
import { tick } from './helpers/tick'

test('a pane draw is not held by engine calls that do not answer', { timeoutMs: 60_000 }, async ($, on) => {
  world(on, { ...workers(), ...threads() }, { storeHangs: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  // #778: the draw itself, not only some text: the loading line, drawn at once while every read hangs.
  expect((await ui.findAll({})).map(n => n.text).join('\n')).toContain('onscope: กำลังโหลด master pane…')
  await ui.unmount()
})

// #764: the counter row's รอคุณ said 1 while the รอคุณ box said nothing waits: a worker blocked on the master's review
// (state waiting, no request or question) has nothing for the owner to press. The counter counts what the box shows.
test('the รอคุณ counter and board column count only what the รอคุณ box shows', async ($, on) => {
  world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const all = (await ui.findAll({})).map(n => n.text).join('\n')
  expect(all).toMatch(/ไม่มีอะไรรอคุณ ✨/)
  expect((await ui.findAll({ key: 'count-รอคุณ' }))[0]?.text).toBe('รอคุณ0')
  // The board agrees: the worker blocked on the master is in ทำงาน, and the empty รอคุณ column is left out.
  expect(await ui.findAll({ key: 'col-รอคุณ' })).toHaveLength(0)
  expect((await ui.findAll({ key: 'col-ทำงาน' }))[0]?.text).toMatch(/worker-2/)
  await ui.unmount()
})

// #764: QUOTA showed a bare `5h –`. Claude Code's readings carried seven_day alone (the store held only it, probed
// 2026-11-30), so the dash now says why: Claude Code sent other windows but not this one, or no reading came yet.
test('a quota window with no figure says why', async ($, on) => {
  world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  const five = async (ui: Ui, seven: RegExp) => {
    for (let i = 0; i < 40; i++) {
      const all = (await ui.findAll({})).map(n => n.text).join('\n')
      if (seven.test(all)) return /5h[^\n]*?(?=7d)/.exec(all)?.[0]
      await tick(50)
    }
  }
  const ui = await $.ui.mount(pane('terminal'))
  expect(await five(ui, /7d –/)).toBe('5h – ยังไม่มีค่า')
  await ui.unmount()
  await $.session.measure({ context: { window: 200000 }, rateLimits: [{ kind: 'seven_day', percentUsed: 11, resetsAt: new Date(Date.now() + 86_400_000).toISOString() }], changed: ['rateLimits'] })
  const again = await $.ui.mount(pane('terminal'))
  expect(await five(again, /11%/)).toBe('5h – Claude Code ไม่ได้ส่งค่านี้')
  await again.unmount()
})
