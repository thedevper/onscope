// Pane and inbox fixes of #655 and #647: a request already decided no longer counts as waiting, and a worker that waits
// on a background task of its own, or on a time its Next names, shows as waiting rather than stalled.
import { expect } from 'claude-code/testing'
import { type Files, type Ui, AGENTS, CLONE, DATA, NOW, OLD, QUEUE, START, journal, pane, request, rowOf, stale, test, threads, workers, world } from './helpers/master-pane-world'

const W3 = { session: 'sess-w3', worker: 'worker-3', cwd: '/work/shop-demo-web-workers/worker-3', input: { command: 'git push -u origin feat/demo > tmp/push.log 2>&1', run_in_background: true } }
const STEM = '1793471160963-31327'
const lane = async (ui: Ui, col: string) => (await ui.findAll({ key: `col-${col}` }))[0]?.text ?? ''

// #655: the broker left both files behind after the call ran; --pending lists nothing for the worker.
test('a request whose .decision is beside it is not waiting: its working worker shows under ทำงาน', async ($, on) => {
  world(on, { ...workers(), ...threads(), ...request(W3), [`${QUEUE}/${STEM}.decision`]: { text: `allow ${'0'.repeat(32)}`, mtimeMs: NOW - 60_000 } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).not.toContain('รออนุมัติ')
  expect(await lane(ui, 'ทำงาน')).toContain('worker-3')
  expect(await lane(ui, 'รอคุณ')).not.toContain('worker-3')
  expect((await ui.findAll({ key: `allow-${STEM}` })).length).toBe(0)
  await ui.unmount()
})

test('a request pressed allow in this pane stops counting as waiting, though the broker has not cleared it', async ($, on) => {
  const w = world(on, { ...workers(), ...threads(), ...request(W3) })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).toContain('รออนุมัติ')
  await ui.press({ key: `allow-${STEM}` })
  expect(Object.keys(w.decisions())).toEqual([`${STEM}.decision`])
  await w.clock.advance(1_000)
  expect(await rowOf(ui, 'worker-3')).not.toContain('รออนุมัติ')
  expect(await lane(ui, 'ทำงาน')).toContain('worker-3')
  await ui.unmount()
})

test('a request still open keeps its worker under รอคุณ', async ($, on) => {
  world(on, { ...workers(), ...threads(), ...request(W3) })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).toContain('รออนุมัติ: Bash')
  expect(await lane(ui, 'รอคุณ')).toContain('worker-3')
  await ui.unmount()
})

// #647: the worker-3 of stale() is idle and unchanged for 20 minutes; stallMinutes 5.
const TREE = '/work/shop-demo-web-workers/worker-3'
const CHECKOUT = `${DATA}/domains/shop-demo/threads/checkout.md`
const quiet = (next?: string) => {
  const f = stale({ [`${DATA}/broker.json`]: { text: JSON.stringify({ version: 1, stallMinutes: 5 }), mtimeMs: OLD } })
  const old = f[CHECKOUT]
  if (next && !(old && 'text' in old)) throw new Error('stale() wrote no checkout thread text')
  if (next && old && 'text' in old) f[CHECKOUT] = { ...old, text: old.text.replace('- Wire the approve button.', `- ${next}`) }
  return f
}
const IDLE = AGENTS.map(a => ({ ...a, status: 'idle', state: 'idle' }))
const stallsOf = (w: { toasts: string[] }) => w.toasts.filter(t => t.includes('worker-3 ค้าง'))
const clock = (ms: number) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }

test('a worker whose Next waits until a time still ahead shows that wait, not a stall', async ($, on) => {
  const until = clock(NOW + 30 * 60_000)
  const w = world(on, quiet(`tmp/wait-then-run.sh runs in the background; รอ script ถึง ${until} แล้วค่อย push`), { agents: IDLE })
  await $.session.start(START)
  await w.clock.advance(1_000)
  const ui = await $.ui.mount(pane('terminal'))
  const row = await rowOf(ui, 'worker-3')
  expect(row).toContain(`รอ script ถึง ${until}`)
  expect(row).not.toContain('ค้าง')
  expect(stallsOf(w)).toEqual([])
  await ui.unmount()
})

for (const [what, next] of [
  ['a Next whose stated time has passed', `รอ script ถึง ${clock(NOW - 10 * 60_000)} แล้วค่อย push`],
  // Five minutes before the thread was written: a time gone by, not tomorrow's.
  ['a Next that tells of a wait already over', `was waiting on CI, passed ${clock(OLD - 5 * 60_000)}`],
  // รอบ (a round) holds the letters of รอ (wait) but is no wait.
  ['a Next that names a round, not a wait', `ส่งรอบสอง ${clock(NOW + 30 * 60_000)}`],
]) test(`${what} leaves the stall mark`, async ($, on) => {
  const w = world(on, quiet(next), { agents: IDLE })
  await $.session.start(START)
  await w.clock.advance(1_000)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).toContain('⚠ ค้าง')
  expect(stallsOf(w)).toHaveLength(1)
  await ui.unmount()
})

test('a worker with a live background shell of its own, or a process left running in its worktree, is waiting, not stalled', async ($, on) => {
  const w = world(on, quiet(), { agents: IDLE })
  // worker-3's claude is pid 12: its Bash tool's background shell (40) runs a sleep (41).
  w.live.ptree = '   12     1 /usr/local/bin/claude\n   40    12 /bin/zsh\n   41    40 sleep\n'
  w.live.cwds = { 12: TREE, 40: TREE, 41: `${TREE}/tmp` }
  await $.session.start(START)
  await w.clock.advance(1_000)
  let ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).toContain('รองานเบื้องหลัง')
  expect(await rowOf(ui, 'worker-3')).not.toContain('ค้าง')
  expect(stallsOf(w)).toEqual([])
  await ui.unmount()
  // The shell ended; a script it started with nohup, now under launchd, still runs in the worktree.
  w.live.ptree = '   12     1 /usr/local/bin/claude\n   50     1 /bin/bash\n'
  w.live.cwds = { 12: TREE, 50: TREE }
  await w.clock.advance(31_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).toContain('รองานเบื้องหลัง')
  expect(stallsOf(w)).toEqual([])
  await ui.unmount()
  // Nothing of its own runs any more: the stall mark comes back.
  w.live.ptree = '   12     1 /usr/local/bin/claude\n'
  w.live.cwds = { 12: TREE }
  await w.clock.advance(31_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).toContain('⚠ ค้าง')
  expect(stallsOf(w)).toHaveLength(1)
  await ui.unmount()
})

test('the claude process itself, its caffeinate and its MCP servers are no task, nor a process in another folder: the worker stalls', async ($, on) => {
  const w = world(on, quiet(), { agents: IDLE })
  // The pane's zsh (11) that started claude stays in the worktree too; a background session's claude shows as
  // `claude bg-spare`; an npx MCP server (61) runs a shell (62) and a node (63) under it.
  w.live.ptree = '   11     1 -zsh\n   12    11 /usr/local/bin/claude bg-spare\n   60    12 caffeinate\n   61    12 node\n   62    61 sh\n   63    62 node\n   70     1 /bin/zsh\n'
  w.live.cwds = { 11: TREE, 12: TREE, 60: TREE, 61: TREE, 62: TREE, 63: TREE, 70: '/work/shop-demo-web-workers/worker-30' }
  await $.session.start(START)
  await w.clock.advance(1_000)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).toContain('⚠ ค้าง')
  expect(stallsOf(w)).toHaveLength(1)
  await ui.unmount()
})

// #655: the decided request is no open item anywhere: not in 🔔, not a new-request toast, and no hold on the stall pass.
for (const decided of [true, false]) test(`a request ${decided ? 'decided' : 'still open'} ${decided ? 'neither counts in 🔔 nor toasts, and its idle worker can stall' : 'counts in 🔔, toasts, and holds the stall pass'}`, async ($, on) => {
  const w = world(on, { ...quiet(), ...request(W3), ...(decided ? { [`${QUEUE}/${STEM}.decision`]: { text: `allow ${'0'.repeat(32)}`, mtimeMs: NOW - 60_000 } } : {}) }, { agents: IDLE })
  await $.session.start(START)
  await w.clock.advance(1_000)
  const ui = await $.ui.mount(pane('terminal'))
  const asked = w.toasts.filter(t => t.includes('มีคำขออนุมัติใหม่'))
  if (decided) {
    expect(w.statuses.at(-1) ?? '').not.toContain('รอคุณ')
    expect(asked).toEqual([])
    expect(stallsOf(w)).toHaveLength(1)
  } else {
    expect(w.statuses.at(-1)).toContain('1 รอคุณ')
    expect(asked).toHaveLength(1)
    expect(stallsOf(w)).toEqual([])
  }
  await ui.unmount()
})

// The thread file, to write it again (a worker that moves).
const f8 = (w: { files: Record<string, unknown> }) => w.files[CHECKOUT] as { mtimeMs: number }

// The master's samples of a Next that names a time but waits on nothing: a negated wait, or รอ inside another word.
for (const next of ['ไม่ต้องรอ CI … push ก่อน 15:30', "don't wait for CI, the 15:30 deploy window", 'do not wait on review: merge at 15:10', 'ปรับการออกแบบ modal แล้วส่งรีวิว 15:30', 'ไม่ต้อง รอ CI ถึง 15:30'])
  test(`a Next that waits on nothing (${next}) leaves the stall mark`, async ($, on) => {
    const w = world(on, quiet(next.replace(/1\d:\d\d/, clock(NOW + 30 * 60_000))), { agents: IDLE })
    await $.session.start(START)
    await w.clock.advance(1_000)
    const ui = await $.ui.mount(pane('terminal'))
    expect(await rowOf(ui, 'worker-3')).toContain('⚠ ค้าง')
    expect(stallsOf(w)).toHaveLength(1)
    await ui.unmount()
  })

test('a process left running in a subfolder of the worktree is its own task; ps failing finds none, so the worker stalls', async ($, on) => {
  const w = world(on, quiet(), { agents: IDLE })
  // Only the sleep (41, under launchd) runs in the worktree, from its tmp folder.
  w.live.ptree = '   12     1 /usr/local/bin/claude\n   41     1 sleep\n'
  w.live.cwds = { 12: '/work/elsewhere', 41: `${TREE}/tmp` }
  await $.session.start(START)
  await w.clock.advance(1_000)
  let ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).toContain('รองานเบื้องหลัง')
  expect(stallsOf(w)).toEqual([])
  await ui.unmount()
  w.live.psFails = true
  await w.clock.advance(31_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).toContain('⚠ ค้าง')
  expect(stallsOf(w)).toHaveLength(1)
  await ui.unmount()
})

test('a wait of its own is looked at again only after 30 s, and leaves the row once the worker moves again', async ($, on) => {
  const w = world(on, quiet(), { agents: IDLE })
  w.live.ptree = '   12     1 /usr/local/bin/claude\n   41     1 sleep\n'
  w.live.cwds = { 41: TREE }
  await $.session.start(START)
  await w.clock.advance(1_000)
  let ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).toContain('รองานเบื้องหลัง')
  await ui.unmount()
  // The sleep ended 10 s later: the wait stands until its recheck is due, then the stall mark comes.
  w.live.ptree = '   12     1 /usr/local/bin/claude\n'
  w.live.cwds = {}
  await w.clock.advance(10_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).toContain('รองานเบื้องหลัง')
  expect(stallsOf(w)).toEqual([])
  await ui.unmount()
  // A new task, then the thread moves (a write now): the worker is no longer idle-long, and the wait leaves its row.
  w.live.ptree = '   12     1 /usr/local/bin/claude\n   41     1 sleep\n'
  w.live.cwds = { 41: TREE }
  await w.clock.advance(1_000)
  f8(w).mtimeMs = NOW + 12_000
  await w.clock.advance(31_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).not.toContain('รองานเบื้องหลัง')
  expect(await rowOf(ui, 'worker-3')).not.toContain('ค้าง')
  await ui.unmount()
})

// #1075 item: the stall pass keeps the time a wait of its own was checked; after a clock set back 10 minutes that time is
// 10 minutes ahead, so the recheck must run from now (stallPass clamps it) and not wait the set-back out. (10 minutes, not
// an hour: the worker's files are 20 minutes old, and a longer set-back would put them in the future, so no stall at all.)
test('a clock set back 10 minutes: a wait of its own is looked at again within 30 s, not after the set-back', { mockedBudgetMs: 3 * 60_000 }, async ($, on) => {
  const w = world(on, quiet(), { agents: IDLE })
  w.live.ptree = '   12     1 /usr/local/bin/claude\n   41     1 sleep\n'
  w.live.cwds = { 41: TREE }
  await $.session.start(START)
  await w.clock.advance(1_000)
  let ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).toContain('รองานเบื้องหลัง')
  await ui.unmount()
  w.live.skew = 600_000 // set back; the sleep ends
  w.live.ptree = '   12     1 /usr/local/bin/claude\n'
  w.live.cwds = {}
  await w.clock.advance(5_000) // the pane sees the set-back
  await w.clock.advance(40_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).toContain('⚠ ค้าง')
  expect(stallsOf(w)).toHaveLength(1)
  await ui.unmount()
})

// #779: the kit lays nothing out, so the props that decide the wide row are pinned: the counters keep their own width
// (no shrink), and ON SCOPE starts from no width (width 0) with its 18-column floor, so its truncate-end lines cut to
// what is left and it never falls to its border near 90 columns.
const long = Array.from({ length: 6 }, (_, i) => `10:0${i} edit    ${CLONE}/docs/very/long/path/number-${i}/file-with-a-long-name.md`)
test('wide cockpit: counters never shrink, ON SCOPE takes what is left and truncates', async ($, on) => {
  world(on, { ...workers(), ...threads(), ...journal('sess-w2', long) })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal', 200))
  const [counters] = await ui.findAll({ key: 'counters' })
  const [scope] = await ui.findAll({ key: 'onscope-strip' })
  expect(counters?.props).toMatchObject({ flexShrink: 0 })
  expect(scope?.props).toMatchObject({ width: 0, minWidth: 18, flexGrow: 1 })
  // Each of its lines stays one cut line: the warnings and the bar.
  const warned = await ui.findAll({ type: 'Text', text: /นอก owns/ })
  expect(warned.length).toBeGreaterThan(0)
  for (const t of warned) expect(t.props.wrap).toBe('truncate-end')
  const bars = (await ui.findAll({ type: 'Text', text: /━/ })).filter(t => t.props.wrap !== undefined || /^[━ ]+$/.test(t.text ?? ''))
  expect(bars.some(t => t.props.wrap === 'truncate-end')).toBe(true)
  await ui.unmount()
})

// Docked, ON SCOPE sits beside the quota with its 18 columns: a width-0 start there could leave only its border.
test('docked cockpit: ON SCOPE keeps its own minimum width beside the quota', async ($, on) => {
  world(on, { ...workers(), ...threads(), ...journal('sess-w2', long) })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal', 60))
  const [scope] = await ui.findAll({ key: 'onscope-strip' })
  expect(scope?.props.minWidth).toBe(18)
  expect(scope?.props.width).toBeUndefined()
  await ui.unmount()
})

// #764.3: worker-2 of AGENTS is blocked with no request or question of its own (it waits on the master's review). No
// board column named รอคุณ is drawn under the รอคุณ box when that box says nothing waits.
test('no รอคุณ column under a รอคุณ box that says nothing waits', async ($, on) => {
  world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'waiting' }))[0]?.text).toMatch(/ไม่มีอะไรรอคุณ/)
  expect((await ui.findAll({ key: 'count-รอคุณ' }))[0]?.text).toBe('รอคุณ0')
  expect(await ui.findAll({ key: 'col-รอคุณ' })).toEqual([])
  await ui.unmount()
})
