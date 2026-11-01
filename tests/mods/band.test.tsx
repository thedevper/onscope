import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { parseThread } from '../../mods/lib/threads'
import { DATA, LONG_DEST, NOW, SESSION, YESTERDAY_SAVED, base, thread, threadsIn } from './band-fixtures'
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

type Entry = { name: string; kind: 'file' | 'dir'; size: number; mtimeMs: number; isLink: boolean }

// The engine beneath the mod: a data dir made of `files`, this session's id, a clock, the status
// line. `slowMs` makes every directory listing take that long on the mocked clock.
function world(on: On, files: Files, o: { env?: Record<string, string>; slowMs?: number } = {}) {
  const statuses: (string | undefined)[] = []
  const calls = { sessionId: 0, listed: [] as string[] }
  const env: Record<string, string> = o.env ?? { CLAUDE_PLUGIN_DATA: DATA }
  on('env.get', (_, e) => ({ value: env[e.name] })) // an unset variable answers undefined, as a session does
  const clock = mock.clock(on, { now: NOW })
  on('session.id', () => {
    calls.sessionId++
    return { value: SESSION }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box /> // the engine draws an empty band of its own
  })
  on('fs.read', (_, e) => {
    const file = files[e.path]
    if (!file) throw new Error(`ENOENT ${e.path}`)
    return { value: file.text }
  })
  const under = (dir: string) => Object.entries(files).filter(([p]) => p.startsWith(`${dir}/`))
  on('fs.list', async (_, e) => {
    calls.listed.push(e.path)
    if (o.slowMs) await clock.sleep(o.slowMs)
    const seen = new Map<string, Entry>()
    for (const [path, file] of under(e.path)) {
      const [name, ...rest] = path.slice(e.path.length + 1).split('/')
      if (!name) continue
      seen.set(name, rest.length
        ? { name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false }
        : { name, kind: 'file', size: file.text.length, mtimeMs: file.mtimeMs, isLink: false })
    }
    if (!seen.size) throw new Error(`ENOENT ${e.path}`)
    return { value: [...seen.values()] }
  })
  // A directory's mtime here is its newest file's.
  on('fs.stat', (_, e) => {
    const inside = under(e.path)
    if (!inside.length) throw new Error(`ENOENT ${e.path}`)
    return { value: { kind: 'dir', size: 0, mtimeMs: Math.max(...inside.map(([, f]) => f.mtimeMs)), isLink: false } }
  })
  on('ui.status', (_, e) => {
    statuses.push(e.text)
    return { value: undefined }
  })
  return { clock, statuses, calls }
}

const SURFACES = ['terminal', 'desktop'] as const
const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const
const bandText = async (ui: { find: (q: { type: 'Text'; text: RegExp }) => Promise<{ text?: string } | undefined> }) =>
  (await ui.find({ type: 'Text', text: /🎯/ }))?.text

test('the band shows the destination, the parked count and the check from the thread', async ($, on) => {
  world(on, base())
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...band(140), surface })
    expect(await bandText(ui)).toBe(`🎯 ${LONG_DEST} · 🅿 2 · ⏳`)
    await ui.unmount()
  }
})

test('no thread for this session means no band', async ($, on) => {
  const files = base()
  delete files[`${DATA}/domains/shop-demo/threads/refund-flow.md`]
  world(on, files)
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...band(140), surface })
    expect(await bandText(ui)).toBeUndefined()
    await ui.unmount()
  }
})

test('no data dir at all means no band and no save mark', async ($, on) => {
  const { clock, statuses } = world(on, {})
  await $.session.start(START)
  await clock.settle()
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  expect(await bandText(ui)).toBeUndefined()
  expect(statuses.filter(Boolean)).toEqual([])
  await ui.unmount()
})

test('the save mark is the time of the newest journal file', async ($, on) => {
  const { clock, statuses } = world(on, base())
  await $.session.start(START)
  await clock.settle()
  expect(statuses.at(-1)).toBe('💾 14:05')
})

test('the save mark falls back to an older day when today has no journal yet', async ($, on) => {
  const files = base()
  delete files[`${DATA}/domains/shop-demo/journal/2026-10-31.md`]
  const { clock, statuses } = world(on, files)
  await $.session.start(START)
  await clock.settle()
  const d = new Date(YESTERDAY_SAVED)
  expect(d.getHours()).toBe(18) // the fixture time, independent of the reader
  expect(statuses.at(-1)).toBe('💾 18:00')
})

test('a narrow band shows only the destination, cut to about 40 characters', async ($, on) => {
  world(on, base())
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...band(50), surface })
    expect(await bandText(ui)).toBe('🎯 a customer can request a refund, and ad…')
    await ui.unmount()
  }
})

test('a wide band cuts only the destination and keeps the parked count and check whole', async ($, on) => {
  world(on, base())
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...band(80), surface })
    const text = (await bandText(ui)) ?? ''
    expect(text.endsWith(' · 🅿 2 · ⏳')).toBe(true)
    expect(text).toContain('…')
    expect([...text].length).toBeLessThanOrEqual(80)
    await ui.unmount()
  }
})

test('the band follows the thread when it changes', async ($, on) => {
  const files = base()
  const { clock } = world(on, files)
  await $.session.start(START)
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  expect(await bandText(ui)).toContain('🅿 2 · ⏳')
  files[`${DATA}/domains/shop-demo/threads/refund-flow.md`] = {
    text: thread({ session: SESSION, dest: 'refunds by email only', check: '⚠️ no admin button yet', parked: [] }),
    mtimeMs: NOW + 1_000,
  }
  await clock.advance(5_000)
  expect(await bandText(ui)).toBe('🎯 refunds by email only · 🅿 0 · ⚠️')
  await ui.unmount()
})

test('a thread rewritten within the same mtime but a new size is read again', async ($, on) => {
  const files = base()
  const { clock } = world(on, files)
  await $.session.start(START)
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  const path = `${DATA}/domains/shop-demo/threads/refund-flow.md`
  files[path] = { text: thread({ session: SESSION, dest: 'done means shipped', check: '✅', parked: [] }), mtimeMs: files[path]!.mtimeMs }
  await clock.advance(5_000)
  expect(await bandText(ui)).toBe('🎯 done means shipped · 🅿 0 · ✅')
  await ui.unmount()
})

test('polling starts from the first band drawn when session.start never ran (a reload)', async ($, on) => {
  const files = base()
  const { clock } = world(on, files)
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  files[`${DATA}/domains/shop-demo/threads/refund-flow.md`] = {
    text: thread({ session: SESSION, dest: 'after reload', check: '⏳', parked: [] }),
    mtimeMs: NOW + 1_000,
  }
  await clock.advance(5_000)
  expect(await bandText(ui)).toBe('🎯 after reload · 🅿 0 · ⏳')
  await ui.unmount()
})

test('two session starts keep one poll timer', async ($, on) => {
  const { clock, calls } = world(on, base())
  await $.session.start(START)
  await $.session.start(START)
  await clock.settle()
  const before = calls.sessionId
  await clock.advance(5_000)
  expect(calls.sessionId - before).toBe(1)
})

test('a non-interactive session does not poll', async ($, on) => {
  const { clock, calls } = world(on, base())
  await $.session.start({ cwd: '/', surface: null, isInteractive: false })
  await clock.settle()
  const before = calls.sessionId
  await clock.advance(20_000)
  expect(calls.sessionId).toBe(before)
})

test('session.start and turn.complete do not wait for the scan, and refreshes never overlap', async ($, on) => {
  const { clock, calls } = world(on, base(), { slowMs: 60_000 })
  let started = false
  void $.session.start(START).then(() => {
    started = true
  })
  await clock.settle()
  expect(started).toBe(true)
  let completed = false
  void $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' }).then(() => {
    completed = true
  })
  await clock.settle()
  expect(completed).toBe(true)
  await clock.advance(15_000) // three ticks while the first scan is still listing
  expect(calls.sessionId).toBe(1)
})

test('without CLAUDE_PLUGIN_DATA the band reads the onscope data dir that holds domains', async ($, on) => {
  const files: Files = {
    ...threadsIn('/cfg/plugins/data/onscope-inline'),
    '/cfg/plugins/data/onscope-onscope/broker.json': { text: '{}', mtimeMs: NOW },
    '/cfg/plugins/data/other-plugin/domains/x/threads/t.md': { text: thread({ session: SESSION, dest: 'not ours', check: '⏳', parked: [] }), mtimeMs: NOW },
  }
  world(on, files, { env: { CLAUDE_CONFIG_DIR: '/cfg', HOME: '/home/someone' } })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  expect(await bandText(ui)).toBe(`🎯 ${LONG_DEST} · 🅿 2 · ⏳`)
  await ui.unmount()
})

test('two onscope data dirs with domains: the one written most recently wins', async ($, on) => {
  const old = threadsIn('/home/someone/.claude/plugins/data/onscope-onscope')
  for (const f of Object.values(old)) f.mtimeMs -= 86_400_000 * 3
  const files: Files = {
    ...old,
    '/home/someone/.claude/plugins/data/onscope-acme-market/domains/shop-demo/threads/t.md': {
      text: thread({ session: SESSION, dest: 'the newer install', check: '✅', parked: [] }),
      mtimeMs: NOW,
    },
  }
  world(on, files, { env: { HOME: '/home/someone' } })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  expect(await bandText(ui)).toBe('🎯 the newer install · 🅿 0 · ✅')
  await ui.unmount()
})

test('with neither HOME nor CLAUDE_CONFIG_DIR set there is no band and nothing is scanned', async ($, on) => {
  const { clock, calls } = world(on, {}, { env: {} })
  await $.session.start(START)
  await clock.settle()
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  expect(await bandText(ui)).toBeUndefined()
  expect(calls.listed).toEqual([]) // no guessed path such as "undefined/.claude" is listed
  await ui.unmount()
})

test('placeholder bullets under Parked are not counted', async ($, on) => {
  const files = base()
  files[`${DATA}/domains/shop-demo/threads/refund-flow.md`]!.text = thread({
    session: SESSION, dest: 'x', check: '⏳', parked: ['none', 'ไม่มี', '-', 'Real idea (card: efgh)'],
  })
  world(on, files)
  await $.session.start(START)
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  expect(await bandText(ui)).toBe('🎯 x · 🅿 1 · ⏳')
  await ui.unmount()
})

test('a CRLF thread with a BOM and quoted values still draws', async ($, on) => {
  const files = base()
  const text = thread({ session: `"${SESSION}"`, dest: 'quoted and CRLF', check: '✅', parked: ['one'] })
  files[`${DATA}/domains/shop-demo/threads/refund-flow.md`]!.text = `﻿${text.replace(/\n/g, '\r\n')}`
  world(on, files)
  await $.session.start(START)
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  expect(await bandText(ui)).toBe('🎯 quoted and CRLF · 🅿 1 · ✅')
  await ui.unmount()
})

test('a thread with no frontmatter or no Destination draws no band', async ($, on) => {
  const noFrontmatter = '# Refund flow\n**Destination:** loose file\n**Check:** ⏳\n'
  const noDestination = thread({ session: SESSION, dest: 'x', check: '⏳', parked: [] }).replace(/^\*\*Destination:\*\*.*\n/m, '')
  expect(parseThread(noFrontmatter).session).toBe('')
  expect(parseThread(noDestination).destination).toBe('')
  const files = base()
  files[`${DATA}/domains/shop-demo/threads/refund-flow.md`]!.text = noFrontmatter
  files[`${DATA}/domains/shop-demo/threads/other.md`] = { text: noDestination, mtimeMs: NOW }
  world(on, files)
  await $.session.start(START)
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  expect(await bandText(ui)).toBeUndefined()
  await ui.unmount()
})

test('the reader gives the pane its title, first next step, nodes and waiting question', async () => {
  const t = parseThread(thread({ session: SESSION, dest: 'x', check: '⏳', parked: [] })
    .replace('waiting_on_owner: null', 'waiting_on_owner: "push to main?"'))
  expect(t.title).toBe('Refund flow')
  expect(t.next).toBe('Add the approve button in admin.')
  expect(t.nodes).toEqual(['table:orders', 'service:payment'])
  expect(t.waitingOnOwner).toBe('push to main?')
  expect(parseThread(thread({ session: SESSION, dest: 'x', check: '⏳', parked: [] })).waitingOnOwner).toBeNull()
})
