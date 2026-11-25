// เปิด session and เปิดกลับมา from a master in Orca (2026-11-25): cmux, running unseen behind Orca, took the press and
// the owner in Orca saw nothing. In Orca the view is a new Orca tab under the master's own card (its folder) in Orca's
// sidebar, whatever repo the worker is in, its command going into the worker's folder; opened only on the press; a
// second press switches to it. cmux and Terminal.app stay as they were outside Orca. 0.4.13 opened it under the
// worker's worktree, which Orca lists as no card (orca worktree list, 2026-11-25): the tab came out orphaned.
import { expect } from 'claude-code/testing'
import { CLEAN, loginQuote } from '../../skills/master/scripts/lib/orca.mjs'
import { AGENTS, BG_WORKERS, CLAUDE_BIN, MASTER_ENV, START, closedSession, missPolls, pane, test, threads, withStatus, world } from './helpers/master-pane-world'

const ORCA_ENV = { ...MASTER_ENV, TERM_PROGRAM: 'Orca', HOME: '/Users/owner', USER: 'owner' }
const REPO = '/work/shop-demo-web'
const TREE = `${REPO}/.claude/worktrees/worker-3`
// worker-3 idle in a Claude Code worktree of its repo, as `claude --bg --worktree` makes one.
const W3 = { ...AGENTS[1]!, cwd: TREE, status: 'idle', state: 'done' }
const orcaRuns = (w: { runs: string[][] }) => w.runs.filter(r => r[0] === '/usr/bin/env')
const creates = (w: { live: { orca: { calls: string[][] } } }) => w.live.orca.calls.filter(c => c[0] === 'terminal' && c[1] === 'create')
const at = (c: string[] | undefined, flag: string) => c?.[c.indexOf(flag) + 1]
// The master's folder (MASTER_ENV's ONSCOPE_CWD): its card in Orca, where orca-bridge opened the master.
const MASTER = '/work/master'

test('in Orca, เปิด session opens a focused tab under the master\'s card that goes into the worker\'s folder; no cmux', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads() }, { agents: [AGENTS[0], W3], cmux: true, env: ORCA_ENV })
  w.live.orca.repos.push({ path: MASTER, externalWorktreeVisibility: 'hide' }, { path: REPO, externalWorktreeVisibility: 'show' })
  w.live.gitCommon = `${REPO}/.git`
  await $.session.start(START)
  expect(orcaRuns(w)).toEqual([]) // nothing before the press
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'open-worker-3' })
  await ui.unmount()
  expect(w.runs.some(r => r[0] === 'cmux' && r[1] === 'new-workspace')).toBe(false)
  expect(w.runs.some(r => r[0] === 'node' && r[2] === 'open')).toBe(false)
  // Each call with a clean environment of its own, from Orca.app's CLI, answering in JSON.
  expect(orcaRuns(w)[0]!.slice(0, 6)).toEqual(['/usr/bin/env', '-i', 'HOME=/Users/owner', 'USER=owner', 'PATH=/usr/bin:/bin', '/Applications/Orca.app/Contents/Resources/bin/orca'])
  expect(orcaRuns(w).every(r => r.at(-1) === '--json')).toBe(true)
  // One call: the master's card, never the worker's worktree or its repo's card.
  expect(w.live.orca.calls.map(c => c.slice(0, 2).join(' '))).toEqual(['terminal create'])
  const create = creates(w).at(-1)
  expect(at(create, '--worktree')).toBe(`path:${MASTER}`)
  expect(at(create, '--title')).toBe('worker-3')
  expect(create?.at(-1)).toBe('--focus')
  // Orca's variables out, the master's config folder in, then attach; the tab goes when attach ends.
  const command = at(create, '--command') ?? ''
  expect(command.startsWith("/bin/sh -c '")).toBe(true)
  expect(command).toContain(loginQuote(CLEAN).slice(1, -1))
  expect(command).toContain(`CLAUDE_CONFIG_DIR=$1; export CLAUDE_CONFIG_DIR; cd "$2" && exec '\\''/usr/local/bin/claude'\\'' attach '\\''a2'\\''' sh '/fake-config' '${TREE}'; exit`)
  expect(w.toasts).toEqual([])
})

test('in Orca, a master card Orca does not know yet is added as a folder project, then the tab opens there', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads() }, { agents: [AGENTS[0], W3], env: ORCA_ENV })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'open-worker-3' })
  await ui.unmount()
  expect(w.live.orca.calls.map(c => c.slice(0, 2).join(' '))).toEqual(['terminal create', 'repo list', 'repo add', 'terminal create'])
  expect(w.live.orca.calls[2]).toEqual(['repo', 'add', '--path', MASTER, '--kind', 'folder'])
  expect(at(creates(w).at(-1), '--worktree')).toBe(`path:${MASTER}`)
})

test('in Orca, a second เปิด session switches to the tab while it runs; once it has ended, a new one opens', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads() }, { agents: [AGENTS[0], W3], env: ORCA_ENV })
  w.live.orca.repos.push({ path: MASTER, externalWorktreeVisibility: 'hide' })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'open-worker-3' })
  await ui.press({ key: 'open-worker-3' })
  expect(creates(w)).toHaveLength(1)
  expect(w.live.orca.calls.slice(1)).toEqual([['terminal', 'show', '--terminal', 'term_1'], ['terminal', 'switch', '--terminal', 'term_1']])
  // The attach ended (its tab's shell exited): after the hold a press opens a new tab.
  w.live.orca.tabs.set('term_1', false)
  await w.clock.advance(11_000)
  await ui.press({ key: 'open-worker-3' })
  await ui.unmount()
  expect(creates(w)).toHaveLength(2)
  expect(w.live.orca.calls.filter(c => c[1] === 'switch')).toHaveLength(1)
})

test('in Orca, ปิด worker closes the tab เปิด session opened, and no cmux workspace', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), ...withStatus('checkout', 'done') }, { agents: [AGENTS[0], W3], env: ORCA_ENV })
  w.live.orca.repos.push({ path: MASTER, externalWorktreeVisibility: 'hide' })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'open-worker-3' })
  await ui.press({ key: 'end-worker-3' })
  await ui.unmount()
  expect(w.live.orca.calls.at(-1)).toEqual(['terminal', 'close', '--terminal', 'term_1', '--tab'])
  expect(w.runs.some(r => r[1] === 'close-workspace')).toBe(false)
})

test('Orca refusing falls back to cmux as before and the toast says Orca refused', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads() }, { agents: [AGENTS[0], W3], cmux: true, env: ORCA_ENV })
  w.live.orca.refuse = 'Orca is not running'
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'open-worker-3' })
  await ui.unmount()
  expect(w.runs.some(r => r[0] === 'cmux' && r[1] === 'new-workspace')).toBe(true)
  expect(w.toasts.at(-1)).toMatch(/Orca ไม่ยอมเปิดแท็บ \(orca terminal create failed: Orca is not running\) จึงเปิด worker-3 ใน cmux แทน/)
})

test('an Orca tab cut off by its timeout opens nothing else: it may still open', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads() }, { agents: [AGENTS[0], W3], cmux: true, termOpen: 0, env: ORCA_ENV })
  w.live.orca.hangs = true
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'open-worker-3' })
  await ui.unmount()
  expect(w.runs.some(r => r[0] === 'cmux' || (r[0] === 'node' && r[2] === 'open'))).toBe(false)
  expect(w.toasts.at(-1)).toMatch(/orca terminal create did not answer in time อาจยังเปิด worker-3 อยู่ จึงไม่เปิดที่อื่นซ้ำ/)
})

test('outside Orca, เปิด session runs no Orca call; a second press just after opens no second cmux workspace', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads() }, { agents: [AGENTS[0], W3], cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'open-worker-3' })
  await ui.press({ key: 'open-worker-3' })
  expect(w.runs.filter(r => r[0] === 'cmux' && r[1] === 'new-workspace')).toHaveLength(1)
  expect(w.toasts.at(-1)).toMatch(/เพิ่งเปิด worker-3 ไป/)
  await w.clock.advance(11_000)
  await ui.press({ key: 'open-worker-3' })
  await ui.unmount()
  expect(w.runs.filter(r => r[0] === 'cmux' && r[1] === 'new-workspace')).toHaveLength(2)
  expect(orcaRuns(w)).toEqual([])
})

test('in Orca, เปิดกลับมา opens the session in a new Orca tab that stays when it ends, and says so', async ($, on) => {
  const w = world(on, { ...closedSession('/work/old') }, { cmux: true, env: ORCA_ENV })
  w.live.orca.repos.push({ path: MASTER, externalWorktreeVisibility: 'hide' })
  await $.session.start(START)
  await missPolls(w)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'reopen-thread:old' })
  await ui.unmount()
  const create = creates(w).at(-1)
  expect(at(create, '--worktree')).toBe(`path:${MASTER}`)
  expect(at(create, '--command')).toMatch(/cd "\$2" && exec '\\''\/usr\/local\/bin\/claude'\\'' --permission-mode bypassPermissions --resume '\\''sess-gone'\\''' sh '\/fake-config' '\/work\/old'$/)
  expect(w.runs.some(r => r[0] === 'cmux')).toBe(false)
  expect(w.toasts.at(-1)).toBe('onscope: เปิด session sess-gon กลับมาแล้วในแท็บ Orca ใหม่ (/work/old)')
})

test('in Orca, a tab still running that Orca will not switch to is not opened a second time: the toast says where it is', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads() }, { agents: [AGENTS[0], W3], env: ORCA_ENV })
  w.live.orca.repos.push({ path: MASTER, externalWorktreeVisibility: 'hide' })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'open-worker-3' })
  w.live.orca.noSwitch = true
  await w.clock.advance(11_000)
  await ui.press({ key: 'open-worker-3' })
  await ui.unmount()
  expect(creates(w)).toHaveLength(1)
  expect(w.toasts.at(-1)).toBe('onscope: worker-3 เปิดอยู่ในแท็บ Orca แล้ว แต่ Orca ไม่ยอมสลับไปให้ ลองกดที่แท็บ worker-3 ใน Orca เอง')
})
