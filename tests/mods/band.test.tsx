import { expect, mock, test as kitTest } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { On } from 'claude-code'

import { dataDir } from '../../mods/lib/paths'
import { parseThread } from '../../mods/lib/threads'
import realThread from '../fixtures/real/thread-waiting'
import { CONFIG, DATA, LONG_DEST, NOW, SAVED, SESSION, YESTERDAY_SAVED, base, thread, threadsIn } from './band-fixtures'
import type { Files } from './band-fixtures'
import { WALL_BASE_MS } from './helpers/wall'

// Each test's time includes the kit loading the whole plugin, which follows the machine's load (#383): helpers/wall.ts.
const test = (name: string, body: TestBody) => kitTest(name, { timeoutMs: WALL_BASE_MS }, body)

const band = (bodyColumns: number) =>
  ({
    plugin: 'onscope',
    component: 'AbovePrompt',
    requestId: 'band',
    props: {
      hasSurvey: false,
      isCollapsed: false,
      isWorking: false,
      maxRows: 10,
      bodyColumns,
      scroll: { offset: 0, bodyRows: 10 },
      view: {},
    },
  }) as const

type Entry = { name: string; kind: 'file' | 'dir'; size: number; mtimeMs: number; isLink: boolean }

// The engine beneath the mod: a data dir made of `files`, this session's id, a clock, the status
// line. `slowMs` makes every directory listing take that long on the mocked clock; `surfaces` is
// where the session draws (none in a -p run).
function world(
  on: On,
  files: Files,
  o: { env?: Record<string, string>; slowMs?: number; session?: string; surfaces?: ('terminal' | 'desktop')[] } = {},
) {
  const statuses: (string | undefined)[] = []
  const calls = { sessionId: 0, listed: [] as string[] }
  const env: Record<string, string> = o.env ?? { CLAUDE_CONFIG_DIR: CONFIG }
  on('env.get', (_, e) => ({ value: env[e.name] })) // an unset variable answers undefined, as a session does
  const clock = mock.clock(on, { now: NOW })
  on('session.id', () => {
    calls.sessionId++
    return { value: o.session ?? SESSION }
  })
  on('session.surfaces', () => ({ value: o.surfaces ?? ['terminal'] }))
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

test("the save mark is the time of this session's newest journal file", async ($, on) => {
  const { clock, statuses } = world(on, base())
  await $.session.start(START)
  await clock.settle()
  expect(statuses.at(-1)).toBe('💾 14:05')
})

test('the save mark falls back to an older day when today has no journal yet', async ($, on) => {
  const files = base()
  delete files[`${DATA}/domains/shop-demo/journal/2026-10-31-${SESSION}.md`]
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

// #753: on a resume Claude Code holds every engine call for tens of seconds while it loads a big transcript; a band
// draw that waited on its reads ran past its signal, and two such overruns unloaded the whole plugin.
test('a band draw does not wait on its reads; the band comes when they answer', async ($, on) => {
  const { clock } = world(on, base(), { slowMs: 60_000 })
  void $.session.start(START)
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  expect(await bandText(ui)).toBeUndefined()
  for (let i = 0; i < 10 && !(await bandText(ui)); i++) await clock.advance(60_000) // one held listing after another
  expect(await bandText(ui)).toBe(`🎯 ${LONG_DEST} · 🅿 2 · ⏳`)
  await ui.unmount()
})

// Mirrors tests/paths.test.mjs: dataDir() is <config dir>/onscope, the config dir being
// CLAUDE_CONFIG_DIR, else three levels above a CLAUDE_PLUGIN_DATA shaped <config>/plugins/data/<id>,
// else HOME/.claude; an empty value falls through.
const envOf = (env: Record<string, string>) => ({ plugin: { root: '/plugin' }, env: { get: async (name: string) => env[name] } }) as unknown as Parameters<typeof dataDir>[0]

test('dataDir: CLAUDE_CONFIG_DIR wins over HOME and CLAUDE_PLUGIN_DATA', async () => {
  const $env = envOf({ HOME: '/home/someone', CLAUDE_CONFIG_DIR: '/cfg', CLAUDE_PLUGIN_DATA: '/elsewhere/plugins/data/onscope-x' })
  expect(await dataDir($env)).toBe('/cfg/onscope')
})

test('dataDir: HOME/.claude/onscope without CLAUDE_CONFIG_DIR', async () => {
  const $env = envOf({ HOME: '/home/someone' })
  expect(await dataDir($env)).toBe('/home/someone/.claude/onscope')
})

test('dataDir: the config dir is read back from a CLAUDE_PLUGIN_DATA of the right shape', async () => {
  const $env = envOf({ HOME: '/home/someone', CLAUDE_PLUGIN_DATA: '/cfg/plugins/data/onscope-some-market' })
  expect(await dataDir($env)).toBe('/cfg/onscope')
})

test('dataDir: a CLAUDE_PLUGIN_DATA of another shape is ignored', async () => {
  const $env = envOf({ HOME: '/home/someone', CLAUDE_PLUGIN_DATA: '/home/someone/elsewhere' })
  expect(await dataDir($env)).toBe('/home/someone/.claude/onscope')
})

test('dataDir: empty values fall through', async () => {
  const $env = envOf({ HOME: '/home/someone', CLAUDE_CONFIG_DIR: '', CLAUDE_PLUGIN_DATA: '' })
  expect(await dataDir($env)).toBe('/home/someone/.claude/onscope')
})

test('dataDir: nothing set gives no data dir', async () => {
  const $env = envOf({})
  expect(await dataDir($env)).toBeUndefined()
})

test('dataDir: the documented trailing slash works, and a path with .. is normalised first', async () => {
  expect(await dataDir(envOf({ HOME: '/home/someone', CLAUDE_PLUGIN_DATA: '/cfg/plugins/data/onscope-x/' }))).toBe('/cfg/onscope')
  expect(await dataDir(envOf({ HOME: '/home/someone', CLAUDE_PLUGIN_DATA: '/cfg/sub/../plugins/data/x' }))).toBe('/cfg/onscope')
  expect(await dataDir(envOf({ HOME: '/home/someone', CLAUDE_CONFIG_DIR: '/cfg/sub/../' }))).toBe('/cfg/onscope')
  expect(await dataDir(envOf({ HOME: '/home/someone/./x/..//' }))).toBe('/home/someone/.claude/onscope')
})

test('dataDir: a relative, root-level or id-less CLAUDE_PLUGIN_DATA falls back to HOME', async () => {
  for (const bad of ['plugins/data/x', 'relative/plugins/data/x', '/plugins/data/x', '/cfg/plugins/data', '~/plugins/data/x']) {
    expect(await dataDir(envOf({ HOME: '/home/someone', CLAUDE_PLUGIN_DATA: bad }))).toBe('/home/someone/.claude/onscope')
  }
})

// A set CLAUDE_CONFIG_DIR names the profile the user chose: a bad one is refused (scripts throw),
// never replaced by HOME or CLAUDE_PLUGIN_DATA, so the band shows another profile's data never.
test('dataDir: a relative or root CLAUDE_CONFIG_DIR gives no data dir, never a fallback', async () => {
  for (const bad of ['relcfg', './relcfg', '/', '//', '/..']) {
    expect(await dataDir(envOf({ HOME: '/home/someone', CLAUDE_CONFIG_DIR: bad, CLAUDE_PLUGIN_DATA: '/cfg/plugins/data/x' })))
      .toBeUndefined()
  }
})

// A mod has no os.userInfo(), so where scripts fall back to the account's home, the band gives
// no data dir and draws nothing rather than guess.
test('dataDir: an empty or relative HOME gives no data dir', async () => {
  for (const home of ['', 'relhome', './relhome']) expect(await dataDir(envOf({ HOME: home }))).toBeUndefined()
})

test('dataDir: HOME=/ is a real home (root in a container)', async () => {
  expect(await dataDir(envOf({ HOME: '/' }))).toBe('/.claude/onscope')
  expect(await dataDir(envOf({ HOME: '//' }))).toBe('/.claude/onscope')
})

test('with only HOME set the band reads HOME/.claude/onscope, not plugins/data', async ($, on) => {
  const files: Files = {
    ...threadsIn('/home/someone/.claude/onscope'),
    '/home/someone/.claude/plugins/data/onscope-inline/domains/x/threads/t.md': {
      text: thread({ session: SESSION, dest: 'not the data dir', check: '⏳', parked: [] }),
      mtimeMs: NOW,
    },
  }
  world(on, files, { env: { HOME: '/home/someone' } })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  expect(await bandText(ui)).toBe(`🎯 ${LONG_DEST} · 🅿 2 · ⏳`)
  await ui.unmount()
})

test("another session's save does not move this session's save mark", async ($, on) => {
  const files = base()
  const { clock, statuses } = world(on, files)
  await $.session.start(START)
  await clock.settle()
  expect(statuses.at(-1)).toBe('💾 14:05')
  files[`${DATA}/domains/shop-demo/journal/2026-10-31-sess-other.md`] = { text: 'more\n', mtimeMs: NOW + 1_000 }
  files[`${DATA}/domains/_unsorted/journal/2026-10-31-sess-other.md`] = { text: 'more\n', mtimeMs: NOW + 2_000 }
  await clock.advance(5_000)
  expect(statuses.filter(Boolean).every(s => s === '💾 14:05')).toBe(true)
})

test("with no thread, the save mark comes only from this session's journal files, in any domain", async ($, on) => {
  const files = base()
  delete files[`${DATA}/domains/shop-demo/threads/refund-flow.md`]
  files[`${DATA}/domains/other-demo/journal/2026-10-31-sess-other.md`] = { text: 'x\n', mtimeMs: NOW }
  const { clock, statuses } = world(on, files)
  await $.session.start(START)
  await clock.settle()
  expect(statuses.at(-1)).toBe('💾 14:05')
})

test('with no thread and no journal of this session there is no save mark', async ($, on) => {
  const files = base()
  delete files[`${DATA}/domains/shop-demo/threads/refund-flow.md`]
  delete files[`${DATA}/domains/shop-demo/journal/2026-10-30-${SESSION}.md`]
  delete files[`${DATA}/domains/shop-demo/journal/2026-10-31-${SESSION}.md`]
  const { clock, statuses } = world(on, files)
  await $.session.start(START)
  await clock.settle()
  expect(statuses.filter(Boolean)).toEqual([])
})

test('the journal suffix is the session id slugged as M2 writes it', async ($, on) => {
  const files = base()
  delete files[`${DATA}/domains/shop-demo/threads/refund-flow.md`]
  files[`${DATA}/domains/shop-demo/journal/2026-10-31-sessab.md`] = { text: 'x\n', mtimeMs: SAVED + 60_000 }
  const { clock, statuses } = world(on, files, { session: 'sess.a/b' })
  await $.session.start(START)
  await clock.settle()
  expect(statuses.at(-1)).toBe('💾 14:06')
})

test("a slug that is a dash-suffix of another session's slug does not take that session's saves", async ($, on) => {
  const files = base()
  delete files[`${DATA}/domains/shop-demo/threads/refund-flow.md`]
  files[`${DATA}/domains/shop-demo/journal/2026-10-31-a.md`] = { text: 'mine\n', mtimeMs: SAVED }
  files[`${DATA}/domains/shop-demo/journal/2026-10-31-b-a.md`] = { text: 'theirs\n', mtimeMs: NOW }
  const { clock, statuses } = world(on, files, { session: 'a' })
  await $.session.start(START)
  await clock.settle()
  expect(statuses.at(-1)).toBe('💾 14:05')
})

test('a journal name must be exactly <date>-<slug>.md', async ($, on) => {
  const files = base()
  delete files[`${DATA}/domains/shop-demo/threads/refund-flow.md`]
  delete files[`${DATA}/domains/shop-demo/journal/2026-10-30-${SESSION}.md`]
  delete files[`${DATA}/domains/shop-demo/journal/2026-10-31-${SESSION}.md`]
  files[`${DATA}/domains/shop-demo/journal/notes-${SESSION}.md`] = { text: 'x\n', mtimeMs: NOW }
  files[`${DATA}/domains/shop-demo/journal/2026-10-31-x-${SESSION}.md`] = { text: 'x\n', mtimeMs: NOW }
  const { clock, statuses } = world(on, files)
  await $.session.start(START)
  await clock.settle()
  expect(statuses.filter(Boolean)).toEqual([])
})

test('the thread matches when M2 wrote the slugged session id', async ($, on) => {
  const files = base()
  files[`${DATA}/domains/shop-demo/threads/refund-flow.md`]!.text = thread({ session: 'sessab', dest: 'slugged', check: '⏳', parked: [] })
  world(on, files, { session: 'sess.a/b' })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  expect(await bandText(ui)).toBe('🎯 slugged · 🅿 0 · ⏳')
  await ui.unmount()
})

test('a non-interactive session does not poll even after a band is drawn', async ($, on) => {
  const { clock, calls } = world(on, base())
  await $.session.start({ cwd: '/', surface: null, isInteractive: false })
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  await clock.settle()
  const before = calls.sessionId
  await clock.advance(20_000)
  expect(calls.sessionId).toBe(before)
  await ui.unmount()
})

test('a band drawn where the session has no surface (a -p run) does not start polling', async ($, on) => {
  const { clock, calls } = world(on, base(), { surfaces: [] })
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  await clock.settle()
  const before = calls.sessionId
  await clock.advance(20_000)
  expect(calls.sessionId).toBe(before)
  await ui.unmount()
})

test('a thread deleted and written back with the same mtime and size is read again (cache eviction)', async ($, on) => {
  const files = base()
  const { clock } = world(on, files)
  await $.session.start(START)
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  const path = `${DATA}/domains/shop-demo/threads/refund-flow.md`
  const before = thread({ session: SESSION, dest: 'first version', check: '⏳', parked: [] })
  const after = thread({ session: SESSION, dest: 'other version', check: '⏳', parked: [] })
  expect(after.length).toBe(before.length)
  files[path] = { text: before, mtimeMs: NOW + 1_000 }
  await clock.advance(5_000)
  expect(await bandText(ui)).toBe('🎯 first version · 🅿 0 · ⏳')
  delete files[path]
  await clock.advance(5_000)
  expect(await bandText(ui)).toBeUndefined()
  files[path] = { text: after, mtimeMs: NOW + 1_000 }
  await clock.advance(5_000)
  expect(await bandText(ui)).toBe('🎯 other version · 🅿 0 · ⏳')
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

test('the reader takes waiting_stamps only when it holds one stamp per question; else a question takes waiting_at', () => {
  const a = '2026-11-04T15:20:00.000Z'
  const b = '2026-11-04T15:26:07.512Z'
  const set = '2026-11-04T15:30:00.000Z'
  const at = (stamps: string, waiting: string) => parseThread(`---\nid: thread:x\nwaiting_at: ${set}\nwaiting_stamps: ${stamps}\nwaiting_on_owner: ${waiting}\n---\n# x\n`).waitingStamps
  expect(at(`${a} ;; ${b}`, 'q1? [x | y] ;; q2? [x | y]')).toEqual([Date.parse(a), Date.parse(b)])
  expect(at(a, 'q1? [x | y] ;; q2? [x | y]')).toEqual([Date.parse(set), Date.parse(set)]) // an older map.mjs rewrote the questions
  expect(at('', 'q1? [x | y]')).toEqual([Date.parse(set)]) // a thread written before waiting_stamps
  expect(at('null', 'null')).toEqual([])
  expect(at(`${a} ;; junk`, 'q1? [x | y] ;; q2? [x | y]')).toEqual([Date.parse(a), Date.parse(set)])
})

test('waiting_stamps counts only when its waiting_stamps_at is waiting_at, or is missing (the rule map.mjs uses)', () => {
  const a = '2026-11-04T15:20:00.000Z'
  const b = '2026-11-04T15:26:07.512Z'
  const set = '2026-11-04T15:30:00.000Z'
  const at = (tag: string) =>
    parseThread(`---\nid: thread:x\nwaiting_at: ${set}\nwaiting_stamps: ${a} ;; ${b}\n${tag}waiting_on_owner: q1? [x | y] ;; q2? [x | y]\n---\n# x\n`).waitingStamps
  expect(at(`waiting_stamps_at: ${set}\n`)).toEqual([Date.parse(a), Date.parse(b)]) // written together: trusted
  // an older map.mjs rewrote the questions and waiting_at but left the stamps (and their tag): they belong to other questions
  expect(at(`waiting_stamps_at: ${b}\n`)).toEqual([Date.parse(set), Date.parse(set)])
  expect(at('')).toEqual([Date.parse(a), Date.parse(b)]) // a map.mjs from before the tag: trusted while the count matches
  // a hand comment makes the raw lines differ, so map.mjs reads the stamps as missing: the reader agrees
  expect(at(`waiting_stamps_at: ${set}  # by hand\n`)).toEqual([Date.parse(set), Date.parse(set)])
})

test('the reader on a real thread file (tests/fixtures/real): its open question, waiting_at and waiting_set', async () => {
  const raw = realThread.split('\n')
  const front = (key: string) => raw.find(l => l.startsWith(`${key}: `))!.slice(key.length + 2)
  const t = parseThread(realThread)
  expect(t.id).toBe(front('id'))
  expect(t.status).toBe('waiting')
  expect(t.session).toBe(front('session'))
  expect(t.waitingOnOwner).toBe(front('waiting_on_owner'))
  expect(t.waitingOnOwner).toMatch(/\[[^\]]+ \| [^\]]+\]$/)
  expect(t.waitingAt).toBe(Date.parse(front('waiting_at')))
  expect(t.waitingSet).toBe(front('waiting_set'))
  expect(t.waitingStamps).toEqual([t.waitingAt]) // written before waiting_stamps: stamped by waiting_at
  expect(t.destination).not.toBe('')
  expect(t.check).toBe(raw.find(l => l.startsWith('**Check:** '))!.slice('**Check:** '.length))
  expect(t.next).toBe(raw[raw.indexOf('## Next') + 1]!.replace(/^- /, ''))
})

// #778 (#771 review): a session.start under another session (a /clear) drew the last session's band until the first
// read of the new one answered; and a refresh whose read never answered held every later one for good.
test('a new session.start drops the old band at once, before its own read answers', async ($, on) => {
  const o: { session?: string; slowMs?: number } = {}
  const { clock } = world(on, base(), o)
  await $.session.start(START)
  await clock.settle()
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  expect(await bandText(ui)).toBe(`🎯 ${LONG_DEST} · 🅿 2 · ⏳`)
  await ui.unmount()
  o.session = 'sess-new'
  o.slowMs = 60_000
  await $.session.start(START)
  await clock.settle()
  const ui2 = await $.ui.mount({ ...band(140), surface: 'terminal' })
  expect(await bandText(ui2)).toBeUndefined()
  await ui2.unmount()
})

test('a refresh stuck past two minutes no longer holds the next one', async ($, on) => {
  const o: { slowMs?: number } = { slowMs: 60 * 60_000 }
  const { clock, calls } = world(on, base(), o)
  await $.session.start(START)
  await clock.settle()
  await clock.advance(15_000)
  expect(calls.sessionId).toBe(1)
  o.slowMs = 0
  await clock.advance(130_000)
  expect(calls.sessionId).toBeGreaterThan(1)
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  expect(await bandText(ui)).toBe(`🎯 ${LONG_DEST} · 🅿 2 · ⏳`)
  await ui.unmount()
})

// #866: a stuck refresh that answers after a newer one ran changes nothing: not the band, not the save mark. The stuck
// one read session sess-a (its band); the newer ones read sess-new (no thread, no band). It lands at a time no poll
// shares (2 min + 1.234 s after its start), and the band is read 1 ms later.
const BUSY_STUCK_PLUS = 120_000 + 500 // past BUSY_STUCK_MS: the next poll takes over
test('a stuck refresh that answers late draws nothing and writes no save mark', async ($, on) => {
  const o: { session?: string; slowMs?: number } = { slowMs: 120_000 + 1_234 }
  const { clock, statuses } = world(on, base(), o)
  await $.session.start(START)
  await clock.settle()
  o.session = 'sess-new'
  o.slowMs = 0
  await clock.advance(BUSY_STUCK_PLUS) // the stuck one is taken over: the newer reads sess-new
  const marks = statuses.length
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  expect(await bandText(ui)).toBeUndefined()
  await clock.advance(120_000 + 1_235 - BUSY_STUCK_PLUS) // 1 ms past the stuck one's answer
  expect(await bandText(ui)).toBeUndefined()
  expect(statuses.slice(marks).filter(Boolean)).toEqual([])
  await ui.unmount()
})

// #778 (#771 review): after a reload no session.start comes, so the first band drawn reads the thread itself: the band
// is there once that read answers, not only at the poll's first tick 5 s later.
test('the first band drawn after a reload reads the thread at once, before any poll tick', async ($, on) => {
  const { clock } = world(on, base())
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  await clock.settle()
  expect(await bandText(ui)).toBe(`🎯 ${LONG_DEST} · 🅿 2 · ⏳`)
  await ui.unmount()
})
