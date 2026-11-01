import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { destructive, parseRequest } from '../../mods/lib/requests'

// The engine beneath the master pane: a data dir of invented files in the docs/formats.md shapes
// (the broker queue, workers.json, threads), `claude agents --json`, `/bin/mv`, the store, toasts.
const CONFIG = '/fake-config'
const DATA = `${CONFIG}/onscope`
const QUEUE = `${DATA}/queue`
const NOW = new Date(2026, 10, 1, 10, 15).getTime()
const NONCE = '0123456789abcdef0123456789abcdef'
const CLONE = '/work/shop-demo-api-workers/worker-2'
const MASTER_ENV = { CLAUDE_CONFIG_DIR: CONFIG, ONSCOPE_MASTER: DATA }
const PANE = 'onscope-master'

type Files = Record<string, { text: string; mtimeMs: number } | { unreadable: true; mtimeMs: number }>

const request = (o: Partial<Record<string, unknown>> = {}, stem = '1793471160963-31327') => ({
  [`${QUEUE}/${stem}.json`]: {
    text: JSON.stringify({
      id: stem,
      nonce: NONCE,
      tool: 'Bash',
      input: { command: 'npm test -- --watch=false', description: 'Run the tests' },
      cwd: CLONE,
      session: 'sess-w2',
      worker: 'worker-2',
      created: new Date(NOW - 120_000).toISOString(),
      expires: new Date(NOW + 480_000).toISOString(),
      ...o,
    }),
    mtimeMs: NOW - 120_000,
  },
})

const workers = (list = [
  { name: 'worker-2', session: 'sess-w2', repo: 'shop-demo-api', worktree: CLONE, thread: 'thread:refund-flow', started: new Date(NOW - 600_000).toISOString() },
  { name: 'worker-3', session: 'sess-w3', repo: 'shop-demo-web', worktree: '/work/shop-demo-web-workers/worker-3', thread: 'thread:checkout', started: new Date(NOW - 1_800_000).toISOString() },
]) => ({ [`${DATA}/workers.json`]: { text: JSON.stringify({ version: 1, workers: list }), mtimeMs: NOW - 600_000 } })

const thread = (id: string, dest: string) => `---
id: ${id}
domain: shop-demo
status: in-progress
session: sess-x
updated: 2026-11-01T10:00
waiting_on_owner: null
---
# ${id}
**Destination:** ${dest}
**Check:** ⏳

## Next
- Wire the approve button.
`

const threads = () => ({
  [`${DATA}/domains/shop-demo/threads/refund-flow.md`]: { text: thread('thread:refund-flow', 'admin approves a refund in one click'), mtimeMs: NOW - 60_000 },
  [`${DATA}/domains/shop-demo/threads/checkout.md`]: { text: thread('thread:checkout', 'new checkout page'), mtimeMs: NOW - 60_000 },
})

const AGENTS = [
  { pid: 11, id: 'a1', cwd: CLONE, kind: 'background', startedAt: NOW - 600_000, sessionId: 'sess-w2', name: 'worker-2', status: 'blocked', state: 'waiting' },
  { pid: 12, id: 'a2', cwd: '/work/shop-demo-web-workers/worker-3', kind: 'background', startedAt: NOW - 1_800_000, sessionId: 'sess-w3', name: 'worker-3', status: 'busy', state: 'working' },
]

type Entry = { name: string; kind: 'file' | 'dir'; size: number; mtimeMs: number; isLink: boolean }

function world(on: On, files: Files, o: { env?: Record<string, string>; agents?: unknown; storeHangs?: boolean } = {}) {
  const env: Record<string, string> = o.env ?? MASTER_ENV
  const writes: { path: string; text: string }[] = []
  const runs: string[][] = []
  const toasts: string[] = []
  const tools: string[] = []
  const listed: string[] = []
  const store = new Map<string, unknown>()
  const clock = mock.clock(on, { now: NOW })
  on('env.get', (_, e) => ({ value: env[e.name] }))
  on('session.id', () => ({ value: 'sess-master' }))
  on('session.surfaces', () => ({ value: ['terminal'] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.receive', (_, e) => ({ text: e.text }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('command.register', () => ({ value: undefined }) as never)
  on('tool.register', (_, e) => {
    tools.push(e.name)
    return { value: undefined } as never
  })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box />
  })
  on('store.get', async (_, e) => {
    if (o.storeHangs) await new Promise(() => undefined)
    return { value: store.get(e.key) }
  })
  on('store.set', (_, e) => {
    store.set(e.key, e.value)
    return { value: undefined }
  })
  on('fs.read', (_, e) => {
    const f = files[e.path]
    if (!f || 'unreadable' in f) throw new Error(`EACCES ${e.path}`)
    return { value: f.text }
  })
  on('fs.exists', (_, e) => ({ value: e.path in files || Object.keys(files).some(p => p.startsWith(`${e.path}/`)) }))
  on('fs.write', (_, e) => {
    writes.push({ path: e.path, text: e.text })
    files[e.path] = { text: e.text, mtimeMs: NOW }
    return { value: undefined }
  })
  const under = (dir: string) => Object.entries(files).filter(([p]) => p.startsWith(`${dir}/`))
  on('fs.list', (_, e) => {
    listed.push(e.path)
    const seen = new Map<string, Entry>()
    for (const [path, f] of under(e.path)) {
      const [name, ...rest] = path.slice(e.path.length + 1).split('/')
      if (!name) continue
      seen.set(name, rest.length ? { name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false } : { name, kind: 'file', size: 'text' in f ? f.text.length : 1, mtimeMs: f.mtimeMs, isLink: false })
    }
    if (!seen.size) throw new Error(`ENOENT ${e.path}`)
    return { value: [...seen.values()] }
  })
  on('process.run', (_, e): never => {
    runs.push([...e.argv])
    if (e.argv[0] === '/bin/mv') {
      const [, , from, to] = e.argv
      const f = from === undefined ? undefined : files[from]
      if (!f || !to || !from) return { value: { exitCode: 1, stdout: '', stderr: 'mv: no such file' } } as never
      files[to] = f
      delete files[from]
      return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
    }
    if (e.argv.includes('agents')) return { value: { exitCode: 0, stdout: JSON.stringify(o.agents ?? AGENTS), stderr: '' } } as never
    return { value: { exitCode: 127, stdout: '', stderr: 'not found' } } as never
  })
  // What landed in the queue as a decision, by file name.
  const decisions = () => Object.fromEntries(Object.entries(files).filter(([p]) => p.endsWith('.decision')).map(([p, f]) => [p.slice(QUEUE.length + 1), 'text' in f ? f.text : '']))
  return { clock, writes, runs, toasts, tools, listed, store, decisions, files }
}

const pane = (surface: 'terminal' | 'desktop', bodyColumns = 140) =>
  ({
    plugin: 'onscope',
    component: 'Pane',
    requestId: PANE,
    surface,
    props: { title: 'onscope master', isFocused: true, bodyColumns, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
  }) as const

const SURFACES = ['terminal', 'desktop'] as const
const START = { cwd: '/work/master', surface: 'terminal', isInteractive: true } as const
const MASTER_CMD = { command: 'master', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 160 } } as const
type Ui = { findAll: (q: { type?: string; key?: string; text?: string | RegExp }) => Promise<{ key?: string; text: string; props: Record<string, unknown> }[]> }
const texts = async (ui: Ui) => (await ui.findAll({ type: 'Text' })).map(t => t.text).join('\n')
const buttons = async (ui: Ui) => (await ui.findAll({ type: 'Button' })).filter(b => /^(allow|deny)-/.test(b.key ?? ''))

test('a pending request is drawn as a card: worker, tool, command, cwd, age', async ($, on) => {
  world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount(pane(surface))
    const all = await texts(ui)
    expect(all).toContain('worker-2')
    expect(all).toContain('Bash')
    expect(all).toContain('npm test -- --watch=false')
    expect(all).toContain(CLONE)
    expect(all).toMatch(/2m ago/)
    expect(all).not.toMatch(/destructive/)
    await ui.unmount()
  }
})

test('a destructive request carries the destructive marker and its reason', async ($, on) => {
  world(on, { ...request({ input: { command: 'rm -rf build/cache' } }), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toMatch(/⚠ destructive: deletes files/)
  await ui.unmount()
})

test('Allow writes `allow <nonce>` through a temp file in the queue folder and a rename', async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const allow = (await buttons(ui)).find(b => b.key?.startsWith('allow-'))
  expect(allow?.props.variant).toBe('primary')
  await ui.press({ key: 'allow-1793471160963-31327' })
  expect(w.decisions()).toEqual({ '1793471160963-31327.decision': `allow ${NONCE}` })
  // Never a write to the decision file itself: the text goes to a temp file beside it, then mv.
  expect(w.writes.map(x => x.path).filter(p => p.endsWith('.decision'))).toEqual([])
  expect(w.writes).toHaveLength(1)
  const tmp = w.writes[0]?.path ?? ''
  expect(tmp.startsWith(`${QUEUE}/.`)).toBe(true)
  expect(tmp.endsWith('.tmp')).toBe(true)
  expect(w.runs.filter(r => r[0] === '/bin/mv')).toEqual([['/bin/mv', '-f', tmp, `${QUEUE}/1793471160963-31327.decision`]])
  // Decided: the card keeps no buttons, so a second press cannot write again.
  expect(await buttons(ui)).toEqual([])
  await ui.unmount()
})

test('Deny writes `deny`', async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('desktop'))
  await ui.press({ key: 'deny-1793471160963-31327' })
  expect(w.decisions()).toEqual({ '1793471160963-31327.decision': 'deny' })
  await ui.unmount()
})

const DESTRUCTIVE: [string, Record<string, unknown>][] = [
  ['rm', { input: { command: 'rm -rf node_modules' } }],
  ['force push', { input: { command: 'git push --force origin onscope/worker-2' } }],
  ['reset --hard', { input: { command: 'git reset --hard HEAD~3' } }],
  ['DROP', { input: { command: `psql -c 'DROP TABLE orders'` } }],
  ['TRUNCATE', { input: { command: `mysql -e "truncate table refunds"` } }],
  ['write outside the clone', { tool: 'Write', input: { file_path: '/work/shop-demo-api/handlers/x.go', content: 'x' } }],
  ['redirect outside the clone', { input: { command: 'echo hi > /etc/hosts' } }],
  ['an unknown tool', { tool: 'mcp__db__query', input: { sql: 'select 1' } }],
]

for (const [name, o] of DESTRUCTIVE) {
  test(`destructive (${name}): no primary button; Allow needs a second press`, async ($, on) => {
    const w = world(on, { ...request(o), ...workers(), ...threads() })
    await $.session.start(START)
    const ui = await $.ui.mount(pane('terminal'))
    const before = await buttons(ui)
    expect(before.map(b => b.key).sort()).toEqual(['allow-1793471160963-31327', 'deny-1793471160963-31327'])
    expect(before.filter(b => b.props.variant === 'primary')).toEqual([])
    expect(before.filter(b => b.props.hotkey !== undefined)).toEqual([])
    await ui.press({ key: 'allow-1793471160963-31327' })
    expect(w.decisions()).toEqual({})
    expect(w.writes).toEqual([])
    expect((await ui.findAll({ key: 'allow-1793471160963-31327' }))[0]?.text).toMatch(/Confirm allow/)
    await ui.press({ key: 'allow-1793471160963-31327' })
    expect(w.decisions()).toEqual({ '1793471160963-31327.decision': `allow ${NONCE}` })
    await ui.unmount()
  })
}

test('the classifier leaves plain work inside the clone alone', () => {
  const req = (o: Record<string, unknown>) => {
    const r = parseRequest('1-1', JSON.stringify({ id: '1-1', nonce: NONCE, tool: 'Bash', input: {}, cwd: CLONE, session: 's', worker: 'w', created: '2026-11-01T10:00:00Z', expires: '2026-11-01T10:10:00Z', ...o }))
    if (typeof r === 'string') throw new Error(r)
    return r
  }
  expect(destructive(req({ input: { command: 'npm test' } }), CLONE)).toBeUndefined()
  expect(destructive(req({ input: { command: 'go test ./... > out.txt' } }), CLONE)).toBeUndefined()
  expect(destructive(req({ tool: 'Edit', input: { file_path: `${CLONE}/handlers/refunds.go` } }), CLONE)).toBeUndefined()
  expect(destructive(req({ tool: 'Edit', input: { file_path: 'handlers/refunds.go' } }), CLONE)).toBeUndefined()
  expect(destructive(req({ tool: 'Edit', input: { file_path: `${CLONE}/../x.go` } }), CLONE)).toBe('writes outside the worker clone')
  // With no clone on record, a write cannot be judged inside: destructive.
  expect(destructive(req({ tool: 'Edit', input: { file_path: `${CLONE}/a.go` } }), undefined)).toBe('writes outside the worker clone')
  expect(destructive(req({ input: { command: `bash -c "rm -rf ~"` } }), CLONE)).toBe('deletes files')
  expect(destructive(req({ input: { command: 'git clean -fdx' } }), CLONE)).toBe('git clean')
  expect(destructive(req({ input: { command: 'cp a.txt ~/a.txt' } }), CLONE)).toBe('writes outside the worker clone')
})

test('a malformed request shows an error card with Deny only, and Deny writes deny', async ($, on) => {
  const w = world(on, { [`${QUEUE}/1793471160963-31327.json`]: { text: '{"id": "1793471160963-31327", "nonce": ', mtimeMs: NOW }, ...workers() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toMatch(/cannot be shown: the request file is not JSON/)
  expect((await buttons(ui)).map(b => b.key)).toEqual(['deny-1793471160963-31327'])
  await ui.press({ key: 'deny-1793471160963-31327' })
  expect(w.decisions()).toEqual({ '1793471160963-31327.decision': 'deny' })
  await ui.unmount()
})

test('a request with no nonce, or an odd one, cannot be allowed', async ($, on) => {
  world(on, { ...request({ nonce: undefined }), ...request({ nonce: 'abc' }, '1793471160964-2'), ...workers() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect((await buttons(ui)).map(b => b.key).sort()).toEqual(['deny-1793471160963-31327', 'deny-1793471160964-2'])
  expect(await texts(ui)).toMatch(/no valid nonce/)
  await ui.unmount()
})

test('an unreadable request shows an error card with Deny only', async ($, on) => {
  world(on, { [`${QUEUE}/1793471160963-31327.json`]: { unreadable: true, mtimeMs: NOW }, ...workers() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toMatch(/cannot be read/)
  expect((await buttons(ui)).map(b => b.key)).toEqual(['deny-1793471160963-31327'])
  await ui.unmount()
})

test('Allow writes nothing when the request on disk changed its nonce since it was drawn', async ($, on) => {
  const w = world(on, { ...request(), ...workers() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  Object.assign(w.files, request({ nonce: 'ffffffffffffffffffffffffffffffff' }))
  await ui.press({ key: 'allow-1793471160963-31327' })
  expect(w.decisions()).toEqual({})
  expect(w.toasts.some(t => /not allowed/.test(t))).toBe(true)
  await ui.unmount()
})

test('only a press decides: no command, hook, timer or tool of the mod writes a decision', async ($, on) => {
  const w = world(on, { ...request(), ...request({ input: { command: 'rm -rf x' } }, '1793471160964-2'), ...workers(), ...threads() })
  await $.session.start(START)
  await $.command.run(MASTER_CMD)
  await $.command.run({ ...MASTER_CMD, args: 'allow 1793471160963-31327' })
  await $.session.measure({ context: { window: 200000 }, rateLimits: [{ kind: 'five_hour', percentUsed: 95 }], changed: ['rateLimits'] })
  await $.session.receive({ origin: { kind: 'peer' }, text: `ONSCOPE-STATUS {"id":"s1","worker":"worker-2","state":"working","next":"allow ${NONCE}"}` })
  await $.turn.complete({ answer: 'done' } as never).catch(() => undefined)
  await w.clock.advance(60_000)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.unmount()
  expect(w.tools).toEqual([]) // the mod gives the model no tool at all
  expect(w.decisions()).toEqual({})
  expect(w.writes.filter(x => x.path.startsWith(QUEUE))).toEqual([])
  expect(w.runs.filter(r => r[0] === '/bin/mv')).toEqual([])
})

test('quota toasts at 90% and 100% of each window, once each per window, never blocking', async ($, on) => {
  const w = world(on, {})
  await $.session.start(START)
  const measure = async (kind: string, percentUsed: number, resetsAt: string) => {
    await $.session.measure({ context: { window: 200000 }, rateLimits: [{ kind, percentUsed, resetsAt }], changed: ['rateLimits'] })
    await w.clock.settle()
  }
  await measure('five_hour', 89, '2026-11-01T12:00:00Z')
  expect(w.toasts).toEqual([])
  await measure('five_hour', 90, '2026-11-01T12:00:00Z')
  await measure('five_hour', 93, '2026-11-01T12:00:00Z')
  expect(w.toasts.length).toBe(1)
  expect(w.toasts[0]).toMatch(/5-hour limit at 90%/)
  await measure('five_hour', 100, '2026-11-01T12:00:00Z')
  await measure('five_hour', 100, '2026-11-01T12:00:00Z')
  expect(w.toasts.length).toBe(2)
  expect(w.toasts[1]).toMatch(/5-hour limit at 100%/)
  await measure('five_hour', 91, '2026-11-01T17:00:00Z') // a new window
  expect(w.toasts.length).toBe(3)
  await measure('seven_day', 100, '2026-11-06T00:00:00Z') // straight to 100: one toast, not two
  expect(w.toasts.length).toBe(4)
  expect(w.toasts[3]).toMatch(/weekly limit at 100%/)
})

test('a quota toast never holds up the measurement', async ($, on) => {
  world(on, {}, { storeHangs: true })
  await $.session.start(START)
  const r = await $.session.measure({ context: { window: 200000 }, rateLimits: [{ kind: 'five_hour', percentUsed: 99 }], changed: ['rateLimits'] })
  expect(r.changed).toEqual(['rateLimits'])
})

test('rows: one per worker with state, waiting-for, destination and thread', async ($, on) => {
  world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount(pane(surface))
    const rows = (await ui.findAll({ type: 'Box' })).filter(t => /^row-/.test(t.key ?? ''))
    expect(rows.map(r => r.key).sort()).toEqual(['row-worker-2', 'row-worker-3'])
    const w2 = rows.find(r => r.key === 'row-worker-2')?.text ?? ''
    expect(w2).toContain('waiting')
    expect(w2).toContain('approval: Bash')
    expect(w2).toContain('admin approves a refund in one click')
    expect(w2).toContain('thread:refund-flow')
    const w3 = rows.find(r => r.key === 'row-worker-3')?.text ?? ''
    expect(w3).toContain('working')
    expect(w3).toContain('new checkout page')
    await ui.unmount()
  }
})

test('STATUS messages from peers are taken by the mod and deduped by id', async ($, on) => {
  world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  const status = (id: string, next: string) => `<cross-session-message from-name="worker-3">\nONSCOPE-STATUS {"id":"${id}","worker":"worker-3","state":"working","next":"${next}"}\n</cross-session-message>`
  expect(await $.session.receive({ origin: { kind: 'peer' }, text: status('m1', 'write tests') })).toMatchObject({ consumed: expect.any(String) })
  expect(await $.session.receive({ origin: { kind: 'peer' }, text: status('m2', 'open the PR') })).toMatchObject({ consumed: expect.any(String) })
  // S6: a message can arrive twice; the late copy of m1 must not roll the row back.
  expect(await $.session.receive({ origin: { kind: 'peer' }, text: status('m1', 'write tests') })).toMatchObject({ consumed: expect.any(String) })
  const ui = await $.ui.mount(pane('terminal'))
  const row = (await ui.findAll({ key: 'row-worker-3' }))[0]?.text ?? ''
  expect(row).toContain('open the PR')
  expect(row).not.toContain('write tests')
  await ui.unmount()
  // Anything else, and a STATUS line from the person's own bridge, reaches the model.
  expect(await $.session.receive({ origin: { kind: 'peer' }, text: 'hello master' })).toEqual({ text: 'hello master' })
  expect(await $.session.receive({ origin: { kind: 'bridge' }, text: status('m3', 'x') })).toMatchObject({ text: expect.any(String) })
})

test('views: t tree (default), b board, l timeline', async ($, on) => {
  world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount(pane(surface))
    expect(await ui.findAll({ key: 'view-t' })).toHaveLength(1)
    expect(await texts(ui)).toMatch(/🎯 admin approves a refund in one click/)
    await ui.press({ key: 'view-b' })
    expect(await texts(ui)).toMatch(/Working 1[\s\S]*Waiting 1/)
    await ui.press({ key: 'view-l' })
    expect(await texts(ui)).toMatch(/▰/)
    await ui.press({ key: 'view-t' })
    expect(await texts(ui)).toMatch(/🎯 new checkout page/)
    await ui.unmount()
  }
})

test('empty state: nothing waiting and no workers draws one dim line and nothing else', async ($, on) => {
  world(on, {}, { agents: [] })
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount(pane(surface))
    expect(await texts(ui)).toMatch(/Nothing waiting for you ✨ 0 sessions working/)
    expect(await ui.findAll({ type: 'Button' })).toEqual([])
    await ui.unmount()
  }
})

test('nothing waiting with workers running: the empty line, then the rows', async ($, on) => {
  world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toMatch(/Nothing waiting for you ✨ 1 sessions working/)
  expect(await buttons(ui)).toEqual([])
  await ui.unmount()
})

test('outside a master session the pane reads no queue and offers no button', async ($, on) => {
  const w = world(on, { ...request(), ...workers() }, { env: { CLAUDE_CONFIG_DIR: CONFIG } })
  await $.session.start(START)
  const r = await $.command.run(MASTER_CMD)
  expect(r.text).toMatch(/not a master session/)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toMatch(/not a master session/)
  expect(await ui.findAll({ type: 'Button' })).toEqual([])
  expect(w.listed.filter(p => p.startsWith(QUEUE))).toEqual([])
  await ui.unmount()
})

test('a worker session (ONSCOPE_CLAIM set) is never a master, even with ONSCOPE_MASTER', async ($, on) => {
  const w = world(on, { ...request(), ...workers() }, { env: { ...MASTER_ENV, ONSCOPE_CLAIM: 'token' } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await ui.findAll({ type: 'Button' })).toEqual([])
  expect(w.listed.filter(p => p.startsWith(QUEUE))).toEqual([])
  await ui.unmount()
})
