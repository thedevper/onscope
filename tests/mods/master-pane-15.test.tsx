import { expect } from 'claude-code/testing'
import { NONCE, START, pane, request, test, threads, workers, world } from './helpers/master-pane-world'

// #618: a request card on the phone (owner 2026-12-05, tapping the chip in Orca Mobile at about 46 columns: "ปุ่มเล็กไป
// ต้องเลื่อนจอเยอะ"). At 60 columns or fewer a plain request is one line of worker and command, how long it waits, and
// the two buttons each half the row; the reason, why push asks and the cwd fold behind รายละเอียด. A destructive request
// keeps the full card, and above 60 columns the card is the one it always was. The press paths are the same.
const STEM = '1793471160963-31327'
const LONG = { input: { command: 'git push --dry-run origin HEAD:refs/heads/test/a-long-probe-branch-name 2>&1 | tail -3', description: 'Probe the push' }, pushAsks: 'a push of another branch asks' }

test('phone request card: one truncated command line, the two buttons half the row each, details folded', async ($, on) => {
  world(on, { ...workers(), ...threads(), ...request(LONG) })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal', 46))
  const [head] = await ui.findAll({ type: 'Text', text: /^worker-2 Bash \$ git push/ })
  expect(head?.props.wrap).toBe('truncate-end')
  for (const k of [`allow-${STEM}-chip`, `deny-${STEM}-chip`]) expect((await ui.findAll({ key: k }))[0]?.props.flexGrow).toBe(1)
  expect((await ui.findAll({ key: `allow-${STEM}` }))[0]?.props.hotkey).toBe('1')
  expect((await ui.findAll({ key: `deny-${STEM}` }))[0]?.props.hotkey).toBe('2')
  const text = (await ui.findAll({ key: `card-${STEM}` }))[0]?.text ?? ''
  for (const hidden of ['เหตุผล', 'ทำไมถาม push', 'cwd']) expect(text).not.toContain(hidden)
  expect(await ui.findAll({ key: 'open-worker-2' })).toHaveLength(0)
  expect((await ui.findAll({ key: `details-${STEM}` }))[0]?.props.hotkey).toBe('i')
  await ui.unmount()
})

test('phone request card: i opens the reason, why push asks and the cwd, and closes them again', async ($, on) => {
  world(on, { ...workers(), ...threads(), ...request(LONG) })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal', 46))
  await ui.press({ key: `details-${STEM}` })
  const text = (await ui.findAll({ key: `card-${STEM}` }))[0]?.text ?? ''
  for (const shown of ['เหตุผล: Probe the push', 'ทำไมถาม push: a push of another branch asks', 'cwd ', 'a-long-probe-branch-name 2>&1 | tail -3']) expect(text).toContain(shown)
  expect(await ui.findAll({ key: 'open-worker-2' })).toHaveLength(1)
  await ui.press({ key: `details-${STEM}` })
  expect((await ui.findAll({ key: `card-${STEM}` }))[0]?.text ?? '').not.toContain('เหตุผล')
  await ui.unmount()
})

test('phone request card: a tap on อนุมัติ writes the same decision as at the desk', async ($, on) => {
  const w = world(on, { ...workers(), ...threads(), ...request(LONG) })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal', 46))
  await ui.press({ key: `allow-${STEM}` })
  expect(Object.keys(w.decisions())).toEqual([`${STEM}.decision`])
  expect(w.decisions()[`${STEM}.decision`]).toMatch(new RegExp(`^allow ${NONCE}`))
  await ui.unmount()
})

test('phone layout: a destructive request keeps the full card, no keys and no fold', async ($, on) => {
  world(on, { ...workers(), ...threads(), ...request({ input: { command: 'rm -rf build/cache', description: 'Clear the cache' } }) })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal', 46))
  const text = (await ui.findAll({ key: `card-${STEM}` }))[0]?.text ?? ''
  expect(text).toContain('เหตุผล: Clear the cache')
  expect(text).toContain('อันตราย')
  expect((await ui.findAll({ key: `allow-${STEM}` }))[0]?.props.hotkey).toBeUndefined()
  expect(await ui.findAll({ key: `details-${STEM}` })).toHaveLength(0)
  await ui.unmount()
})

test('above 60 columns the request card is unchanged: reason, cwd and เปิด session shown, no fold, buttons not grown', async ($, on) => {
  world(on, { ...workers(), ...threads(), ...request(LONG) })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal', 61))
  const text = (await ui.findAll({ key: `card-${STEM}` }))[0]?.text ?? ''
  for (const shown of ['เหตุผล: Probe the push', 'ทำไมถาม push', 'cwd ']) expect(text).toContain(shown)
  expect(await ui.findAll({ key: 'open-worker-2' })).toHaveLength(1)
  expect(await ui.findAll({ key: `details-${STEM}` })).toHaveLength(0)
  expect((await ui.findAll({ key: `allow-${STEM}-chip` }))[0]?.props.flexGrow).toBeUndefined()
  await ui.unmount()
})
