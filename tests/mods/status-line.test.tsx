// The status line both mods share: band's save mark and master-pane's waiting count, through one line. These tests need
// both mods loaded, so roots.mjs runs this file against the plugin as it ships, not in a one-mod root (#383).
import { expect } from 'claude-code/testing'
import { CONFIG, NOW, QUEUE, START, journal, request, test, threads, workers, world } from './helpers/master-pane-world'

test('the status line shows the waiting count beside the band\'s save mark, through one shared line', async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...threads(), ...journal('sess-master', ['10:00 prompt  hi']) })
  await $.session.start(START)
  await w.clock.advance(5_000)
  await w.clock.settle()
  const d = new Date(NOW - 30_000)
  const save = `💾 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  expect(w.statuses.at(-1)).toBe(`${save} · 🔔 1 รอคุณ`)
  delete w.files[`${QUEUE}/1793471160963-31327.json`]
  await w.clock.advance(1_000)
  await w.clock.settle()
  expect(w.statuses.at(-1)).toBe(save)
})

test('the shared status line is written on its first call after a load, even when empty', async ($, on) => {
  const w = world(on, {}, { env: { CLAUDE_CONFIG_DIR: CONFIG } })
  await $.session.start(START)
  await w.clock.settle()
  expect(w.statuses.length).toBeGreaterThan(0)
  expect(w.statuses[0]).toBeUndefined()
})
