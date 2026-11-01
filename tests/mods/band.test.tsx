import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { DATA, NOW, SESSION, base, thread } from './band-fixtures'
import type { Files } from './band-fixtures'

const band = (bodyColumns: number) =>
  ({
    plugin: 'onscope',
    component: 'AbovePrompt',
    requestId: 'band',
    props: {
      hasSurvey: false,
      isWorking: false,
      maxRows: 10,
      bodyColumns,
      scroll: { offset: 0, bodyRows: 10 },
      view: {},
    },
  }) as const

// The engine beneath the mod: a data dir made of `files`, this session's id, a clock, the status line.
function world(on: On, files: Files) {
  const statuses: (string | undefined)[] = []
  mock.env(on, { CLAUDE_PLUGIN_DATA: DATA })
  const clock = mock.clock(on, { now: NOW })
  on('session.id', () => ({ value: SESSION }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box /> // the engine draws an empty band of its own
  })
  on('fs.read', (_, e) => {
    const file = files[e.path]
    if (!file) throw new Error(`ENOENT ${e.path}`)
    return { value: file.text }
  })
  on('fs.list', (_, e) => {
    const prefix = `${e.path}/`
    const seen = new Map<string, { name: string; kind: 'file' | 'dir'; size: number; mtimeMs: number; isLink: boolean }>()
    for (const [path, file] of Object.entries(files)) {
      if (!path.startsWith(prefix)) continue
      const [name, ...rest] = path.slice(prefix.length).split('/')
      if (!name) continue
      seen.set(name, rest.length
        ? { name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false }
        : { name, kind: 'file', size: file.text.length, mtimeMs: file.mtimeMs, isLink: false })
    }
    return { value: [...seen.values()] }
  })
  on('ui.status', (_, e) => {
    statuses.push(e.text)
    return { value: undefined }
  })
  return { clock, statuses }
}

const SURFACES = ['terminal', 'desktop'] as const

test('the band shows the destination, the parked count and the check from the thread', async ($, on) => {
  world(on, base())
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...band(140), surface })
    const line = await ui.find({ type: 'Text', text: /🎯/ })
    expect(line?.text).toBe('🎯 a customer can request a refund, and admin approves it in one click · 🅿 2 · ⏳')
    await ui.unmount()
  }
})

test('no thread for this session means no band', async ($, on) => {
  const files = base()
  delete files[`${DATA}/domains/shop-demo/threads/refund-flow.md`]
  world(on, files)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...band(140), surface })
    expect(await ui.find({ type: 'Text', text: /🎯/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('no data dir at all means no band and no save mark', async ($, on) => {
  const { statuses } = world(on, {})
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /🎯/ })).toBeUndefined()
  expect(statuses.filter(Boolean)).toEqual([])
  await ui.unmount()
})

test('the save mark is the time of today\'s journal file', async ($, on) => {
  const { statuses } = world(on, base())
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  expect(statuses.at(-1)).toBe('💾 14:05')
})

test('a narrow band shows only the destination, cut to about 40 characters', async ($, on) => {
  world(on, base())
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...band(50), surface })
    const line = await ui.find({ type: 'Text', text: /🎯/ })
    expect(line?.text).toBe('🎯 a customer can request a refund, and ad…')
    await ui.unmount()
  }
})

test('the band follows the thread when it changes', async ($, on) => {
  const files = base()
  const { clock } = world(on, files)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /🎯/ }))?.text).toContain('🅿 2 · ⏳')
  files[`${DATA}/domains/shop-demo/threads/refund-flow.md`] = {
    text: thread({ session: SESSION, dest: 'refunds by email only', check: '⚠️ no admin button yet', parked: [] }),
    mtimeMs: NOW + 1_000,
  }
  await clock.advance(5_000)
  expect((await ui.find({ type: 'Text', text: /🎯/ }))?.text).toBe('🎯 refunds by email only · 🅿 0 · ⚠️')
  await ui.unmount()
})
