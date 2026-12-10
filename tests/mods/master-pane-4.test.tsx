import { expect } from 'claude-code/testing'
import { lastLive, liveAgents, othersOf, remember } from '../../mods/lib/live'
import { clockTime, parseThread } from '../../mods/lib/threads'
import { flush } from '../../mods/lib/events'
import { holds, stateOf, stopAndWake } from '../../mods/lib/wake'
import type { Listed } from '../../mods/lib/wake'
import type { TestBody } from 'claude-code/testing'
import realAgents from '../fixtures/real/claude-agents'
import realEvents from '../fixtures/real/pane-events'
import realPeer from '../fixtures/real/peer-message'
import realPs from '../fixtures/real/ps-pid-command'
import realThread from '../fixtures/real/thread-waiting'
import realShell from '../fixtures/real/session-shell'
import realWakeFork from '../fixtures/real/wake-fork'
import realWorkers from '../fixtures/real/workers'
import { LIMIT_WAKE } from '../../mods/lib/limit'
import { type Files, typed,
  CONFIG, DATA, NOW, CLONE, test, request, workers, thread, threads, AGENTS, world, woke, pane, START, texts, label,
  asking, sends, closedSession, missPolls, DAY, WAKE_FAILS, journal, OLD, rowOf, stallToasts, withStatus, peer, stored,
  DONE, none, eventsOf, asks, BG_WORKERS, REAL_EVENTS, CLAUDE_BIN, IDLE_W3, bgRuns, ASK_CLIP, ASK_PUSH, BUSY_W3,
  eventsOfKind, peerEntry, REAL_ANSWER, iso, limitLine, CHECKOUT, inSet, SET, psLine, stale,
} from './helpers/master-pane-world'


// Incident 2026-11-08: an approval held 40 minutes as busy while the worker's turn had ended and only a background wait
// loop ran. The listing said busy, state blocked; only <config>/sessions/<pid>.json said 'shell' (tests/fixtures/real).
const SHELL_W3 = { ...AGENTS[1]!, status: realShell.agents.status, state: realShell.agents.state }
const sessionFile = (status: string, pid = AGENTS[1]!.pid) => ({ [`${CONFIG}/sessions/${pid}.json`]: { text: JSON.stringify({ ...realShell.session, pid, sessionId: 'sess-w3', status }), mtimeMs: NOW } })

test('a held approval says the worker only runs a background shell, for how long, and is sent at the owner\'s press', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH), ...sessionFile(realShell.session.status) }, { agents: [AGENTS[0], SHELL_W3] })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  expect(w.live.stops).toEqual([])
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  await w.clock.advance(120_000)
  await ui.unmount()
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toMatch(/worker-3 จบเทิร์นแล้ว เหลือแค่ shell เบื้องหลังที่ยังรันอยู่ .*\(พักไว้ 2 นาที\)/)
  expect(await label(ui, 'stopshell-worker-3')).toBe('หยุด shell แล้วส่ง')
  // Without the press nothing is stopped, however long it is held.
  expect(w.live.stops).toEqual([])
  expect(w.live.wakes).toEqual([])
  expect(eventsOfKind(w, 'held.shell')).toMatchObject([{ worker: 'worker-3', session: 'sess-w3', pid: 12, shell: true }])
  // The press: stopped, its background shell (left running by claude stop, under pid 1) ended, then woken with the
  // answer, as an idle one is.
  const sh = "/bin/zsh -c source /Users/owner/.claude/shell-snapshots/snapshot-zsh-1.sh && eval 'until grep -q x y; do sleep 3; done'"
  w.live.trees = [[psLine(12, 1, 12, 'claude bg-spare --bg-spare /tmp/x.sock'), psLine(30001, 12, 30001, sh), psLine(30002, 30001, 30001, 'sleep 3')].join('\n'), [psLine(30001, 1, 30001, sh), psLine(30002, 30001, 30001, 'sleep 3')].join('\n'), '']
  await ui.press({ key: 'stopshell-worker-3' })
  await w.clock.advance(250) // the SIGTERM grace's first read (wake.mjs endGroups) finds the group gone
  expect(w.live.stops).toEqual(['a2'])
  expect(w.live.kills).toEqual([['-TERM', '--', '-30001']])
  expect(w.live.wakes).toEqual([['--resume', 'sess-w3', '--bg', 'ไม่ push']])
  expect(w.toasts.at(-1)).toMatch(/ส่งคำตอบที่ค้างไว้ให้ worker-3 แล้ว/)
  await w.clock.advance(1_000) // the event log is written by the poll
  expect(eventsOfKind(w, 'wake').at(-1)).toMatchObject({ outcome: 'sent', stopShell: true, detail: 'background shells ended after the stop: 30001' })
  expect(w.toasts.some(t => /อาจยังรันอยู่/.test(t))).toBe(false)
  await ui.unmount()
  ui = await $.ui.mount(pane('terminal'))
  expect(await ui.findAll({ key: 'stopshell-worker-3' })).toHaveLength(0)
  await ui.unmount()
})

test('the press tells the owner when a background shell may still run after the stop (ps could not list them)', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH), ...sessionFile('shell') }, { agents: [AGENTS[0], SHELL_W3] })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  for (let i = 0; i < 2; i++) await w.clock.advance(5_000)
  await ui.unmount()
  ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'stopshell-worker-3' }) // no live.trees: ps -axo fails
  expect(w.live.wakes).toEqual([['--resume', 'sess-w3', '--bg', 'ไม่ push']])
  expect(w.live.kills).toEqual([])
  expect(w.toasts.some(t => /shell เบื้องหลังของ session sess-w3 อาจยังรันอยู่หลังหยุด/.test(t))).toBe(true)
  await ui.unmount()
})

test('the press quotes the clause that says what may still run, not the one that ended', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH), ...sessionFile('shell') }, { agents: [AGENTS[0], SHELL_W3] })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  for (let i = 0; i < 2; i++) await w.clock.advance(5_000)
  await ui.unmount()
  ui = await $.ui.mount(pane('terminal'))
  // Two shells: 30001 ends on SIGTERM, 30003's job 30004 (a group of its own) outlives it.
  const sh = "/bin/zsh -c source /Users/owner/.claude/shell-snapshots/snapshot-zsh-1.sh && eval 'sleep 9'"
  const job = psLine(30004, 30003, 30004, 'sleep 311')
  w.live.trees = [[psLine(12, 1, 12, 'claude bg-spare --bg-spare /tmp/x.sock'), psLine(30001, 12, 30001, sh), psLine(30003, 12, 30003, sh), job].join('\n'), [psLine(30001, 1, 30001, sh), psLine(30003, 1, 30003, sh), job].join('\n'), psLine(30004, 1, 30004, 'sleep 311')]
  await ui.press({ key: 'stopshell-worker-3' })
  await w.clock.advance(250)
  expect(w.live.kills).toEqual([['-TERM', '--', '-30001'], ['-TERM', '--', '-30003']])
  expect(w.toasts.find(t => /อาจยังรันอยู่หลังหยุด/.test(t))).toContain('(jobs of background shells may still run (in groups of their own, not signalled): 30003)')
  await ui.unmount()
})

test('without the press a shell-only worker\'s held approval waits and goes at the first idle poll, as before', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH), ...sessionFile('shell') }, { agents: [AGENTS[0], SHELL_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  expect(w.live.stops).toEqual([])
  expect(w.live.wakes).toEqual([])
  // Its shell ends on its own: idle, and the poll sends it.
  w.live.agents = [AGENTS[0], IDLE_W3]
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(w.live.wakes).toEqual([['--resume', 'sess-w3', '--bg', 'ไม่ push']])
  expect(eventsOfKind(w, 'wake').every(e => !e.stopShell)).toBe(true)
  await ui.unmount()
})

test('a worker truly mid-turn is never offered the stop; one whose turn begins before the press is not stopped', async ($, on) => {
  // Mid-turn: the listing says busy and so does its session file (realShell.midTurn).
  const files: Files = { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH), ...sessionFile(realShell.midTurn.session.status) }
  const w = world(on, files, { agents: [AGENTS[0], { ...AGENTS[1]!, ...realShell.midTurn.agents }] })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  await ui.unmount()
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toContain('worker-3 กำลังทำงานอยู่ จะส่งให้เองเมื่อว่าง')
  expect(await texts(ui)).not.toContain('shell เบื้องหลัง')
  expect(await ui.findAll({ key: 'stopshell-worker-3' })).toHaveLength(0)
  // A file of another session at the same pid (left by an ended process whose pid was given out again) says nothing.
  files[`${CONFIG}/sessions/12.json`] = { text: JSON.stringify({ ...realShell.session, pid: 12, sessionId: 'sess-old', status: 'shell' }), mtimeMs: NOW }
  w.live.agents = [AGENTS[0], SHELL_W3]
  for (let i = 0; i < 2; i++) await w.clock.advance(5_000)
  await ui.unmount()
  ui = await $.ui.mount(pane('terminal'))
  expect(await ui.findAll({ key: 'stopshell-worker-3' })).toHaveLength(0)
  // Shell-only now: the stop is offered. A turn begins before the press (the file reads busy again): nothing stopped.
  Object.assign(files, sessionFile('shell'))
  w.live.agents = [AGENTS[0], SHELL_W3]
  for (let i = 0; i < 2; i++) await w.clock.advance(5_000)
  await ui.unmount()
  ui = await $.ui.mount(pane('terminal'))
  expect(await ui.findAll({ key: 'stopshell-worker-3' })).toHaveLength(1)
  Object.assign(files, sessionFile('busy'))
  await ui.press({ key: 'stopshell-worker-3' })
  expect(w.live.stops).toEqual([])
  expect(w.live.wakes).toEqual([])
  expect(w.toasts.at(-1)).toMatch(/ไม่ได้หยุด worker-3 เพราะตอนนี้ไม่ได้เหลือแค่ shell เบื้องหลังแล้ว/)
  await ui.unmount()
})

test('dedupe: a held approval is never counted as delivered by a cross-session message of the same words', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  w.live.transcript = `${peerEntry('ไม่ push', NOW + 1_000)}\n`
  w.live.agents = [AGENTS[0], IDLE_W3]
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  expect(w.live.wakes).toEqual([['--resume', 'sess-w3', '--bg', 'ไม่ push']])
  await ui.unmount()
})

test('dedupe: a held answer already in the worker transcript is marked delivered and never sent again', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  // It reached the worker another way (the master passed it on) before the worker went idle.
  w.live.transcript = `${JSON.stringify({ type: 'user', timestamp: new Date(NOW + 1_000).toISOString(), message: { role: 'user', content: 'ไม่ push' } })}\n`
  w.live.agents = [AGENTS[0], IDLE_W3]
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  expect(w.live.stops).toEqual([])
  expect(w.live.wakes).toEqual([])
  expect(eventsOfKind(w, 'delivery').some(e => e.outcome === 'already there')).toBe(true)
  expect(w.toasts.some(t => /คำตอบที่ค้างไว้ถึง worker-3 แล้ว ไม่ส่งซ้ำ/.test(t))).toBe(true)
  await ui.unmount()
})

test('a stopped background worker (not listed) is woken with the answer directly, nothing to stop', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [AGENTS[0]] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  expect(w.live.stops).toEqual([])
  expect(w.live.wakes).toEqual([['--resume', 'sess-w3', '--bg', 'คลิปเดิม']])
  expect(w.toasts.at(-1)).toMatch(/ตอบ worker-3 แล้ว: คลิปเดิม/)
  await ui.unmount()
})

test('a wake that starts a copy every time: each copy is stopped, the wake is tried once more, then the answer is copied', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [AGENTS[0]] })
  w.live.wakeOut = 'note: background session sess-w3 keeps its own saved options, so the flags you passed started a copy as 7c8751ef.\n'
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const pressed = ui.press({ key: 'ans-worker-3-1' })
  await w.clock.advance(5_000) // not listed at the start, so no pid to watch: 5 s before the retry
  await pressed
  expect(w.live.stops).toEqual(['7c8751ef', '7c8751ef'])
  expect(w.copies).toEqual(['ถ่ายใหม่'])
  expect(w.toasts.at(-1)).toMatch(/เปิดสำเนาของ session/)
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(w.live.wakes).toHaveLength(2)
  await ui.unmount()
})

test('อื่นๆ on a background worker puts @worker question → in the master box; the typed reply wakes the worker', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-other' })
  expect(w.fills.at(-1)).toBe('@worker-3 ใช้คลิปรีวิวเดิมหรือถ่ายใหม่? → ')
  expect(w.runs.filter(r => r[0] === 'cmux')).toEqual([])
  await ui.unmount()
  expect(await $.prompt.submit(typed('@worker-3 ใช้คลิปรีวิวเดิมหรือถ่ายใหม่? → ถ่ายสั้นๆ ใหม่'))).toEqual({ drop: 'onscope: ส่งให้ worker-3 แล้ว' })
  expect(w.live.wakes).toEqual([['--resume', 'sess-w3', '--bg', 'ใช้คลิปรีวิวเดิมหรือถ่ายใหม่? → ถ่ายสั้นๆ ใหม่']])
})

test('a @worker reply to a busy worker\'s open approval is held for stop-then-wake, never forwarded; any other busy reply enters the master', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }, { agents: [AGENTS[0], BUSY_W3] })
  const passed: string[] = []
  on('prompt.submit', (_, e) => (passed.push(e.text), { text: e.text }))
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-other' })
  const line = w.fills.at(-1)!
  expect(line).toMatch(/^@worker-3 .*push branch ขึ้น origin\? → $/)
  // Another busy reply, naming no question: forwarded (the master passes it on with SendMessage), and the toast says
  // that message cannot carry the open approval.
  await $.prompt.submit(typed('@worker-3 เช็ค CI ด้วย'))
  expect(passed).toEqual(['@worker-3 เช็ค CI ด้วย'])
  expect(w.toasts.at(-1)).toMatch(/worker-3 กำลังทำงานและมีคำขออนุมัติค้างอยู่ .*ใช้อนุมัติไม่ได้ จะตอบคำขออนุมัติ กด อื่นๆ ของคำถามนั้น หรือกดตัวเลือก/)
  // The reply to the approval: held, never to the master model, nothing sent as a peer.
  const r = await $.prompt.submit(typed(`${line}push ได้`))
  expect(JSON.stringify(r)).toMatch(/เก็บคำตอบไว้แล้ว worker-3 กำลังทำงานอยู่ จะส่งให้เองเมื่อว่าง/)
  expect(passed).toHaveLength(1)
  expect(w.sends).toEqual([])
  expect(w.live.stops).toEqual([])
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(w.sends).toEqual([])
  expect(w.live.wakes).toEqual([])
  // Idle: woken with it as a user message, once.
  w.live.agents = [AGENTS[0], IDLE_W3]
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(w.live.wakes).toEqual([['--resume', 'sess-w3', '--bg', line.slice('@worker-3 '.length) + 'push ได้']])
  expect(w.sends).toEqual([])
  await ui.unmount()
})

// A busy worker's @reply that names no question: the approval toast only while that worker has an open [อนุมัติ].
for (const [why, waiting, approval] of [['no approval open', 'ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่]', false], ['an approval beside a plain question', `ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่] ;; ${ASK_PUSH}`, true], ['only an approval open', ASK_PUSH, true]] as const) {
  test(`a busy worker's @reply naming no question, ${why}: forwarded to the master${approval ? ', with the approval toast' : ''}`, async ($, on) => {
    const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(waiting) }, { agents: [AGENTS[0], BUSY_W3] })
    const passed: string[] = []
    on('prompt.submit', (_, e) => (passed.push(e.text), { text: e.text }))
    await $.session.start(START)
    await $.prompt.submit(typed('@worker-3 เช็ค CI ด้วย'))
    expect(passed).toEqual(['@worker-3 เช็ค CI ด้วย'])
    expect(w.toasts.at(-1)).toMatch(approval ? /มีคำขออนุมัติค้างอยู่/ : /ให้ master ส่งต่อแทน/)
    // A reply naming the plain question, with an approval open beside it, is neither an approval reply nor a bare one.
    if (approval && waiting.startsWith('ใช้คลิปเดิม')) {
      await $.prompt.submit(typed('@worker-3 ใช้คลิปเดิม? → ถ่ายใหม่'))
      expect(passed).toHaveLength(2)
      expect(w.toasts.at(-1)).toMatch(/ให้ master ส่งต่อแทน/)
    }
    expect(w.live.stops).toEqual([])
  })
}

test('ปิด worker on a background worker stops its session after the checks, and never removes its worktree', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), ...withStatus('checkout', 'done') }, { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'end-worker-3' })
  expect(w.live.stops).toEqual(['a2'])
  expect(bgRuns(w).filter(r => r.startsWith('rm'))).toEqual([])
  expect(w.toasts.at(-1)).toMatch(/ปิด worker-3 แล้ว \(หยุด session และออกจากรายการ; worktree ยังอยู่\)/)
  // Stopped first, then taken out of the registry.
  const ends = w.runs.map((r, i) => [r, i] as const).filter(([r]) => r[0] === 'node' && r.includes('--end')).map(([, i]) => i)
  const stop = w.runs.findIndex(r => r[0] === '/usr/local/bin/claude' && r[1] === 'stop')
  expect(ends).toHaveLength(1)
  expect(stop).toBeLessThan(ends[0]!)
  await ui.unmount()
})

test('ปิด worker on a background worker not listed because the listing failed keeps it in the registry', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), ...withStatus('checkout', 'done') }, { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  w.live.agents = 'not json' as never // the listing fails from here on
  await w.clock.advance(61_000)
  await ui.press({ key: 'end-worker-3' })
  expect(w.runs.filter(r => r[0] === 'node' && r.includes('--end'))).toEqual([])
  expect(w.toasts.at(-1)).toMatch(/ยังไม่ปิด worker-3 \(อ่านรายการ session ไม่ได้\)/)
  await ui.unmount()
})

// A background worker whose process has ended on a question, in the real listing's shape (tests/fixtures/real: the
// blocked background entry less pid and status, as Claude Code 2.1.319 listed it on 2026-11-06), placed as worker-3.
const REAL_BLOCKED = (realAgents as Listed[]).find(a => a.kind === 'background' && a.state === 'blocked')!
const { pid: _endedPid, status: _endedStatus, ...REAL_ENDED } = REAL_BLOCKED
const asW3 = (a: object) => ({ ...a, sessionId: 'sess-w3', name: 'worker-3', cwd: AGENTS[1]!.cwd })
const ENDED_W3 = asW3(REAL_ENDED)

test('ปิด worker on a background worker whose process has ended stops nothing, and takes it out of the registry', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), ...withStatus('checkout', 'done') }, { agents: [AGENTS[0], ENDED_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'end-worker-3' })
  expect(w.live.stops).toEqual([])
  expect(w.runs.filter(r => r[0] === 'node' && r.includes('--end')).map(r => r.slice(-2))).toEqual([['--end', 'worker-3']])
  expect(w.toasts.at(-1)).toMatch(/ปิด worker-3 แล้ว \(หยุด session และออกจากรายการ; worktree ยังอยู่\)/)
  await ui.unmount()
})

test('ปิด worker on an ended background worker with an unpushed commit keeps it and says why, as for an idle one', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), ...withStatus('checkout', 'done') }, { agents: [AGENTS[0], ENDED_W3] })
  w.live.git = { status: '', unpushed: 'abc1234 feat: checkout\n' }
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'end-worker-3' })
  expect(w.live.stops).toEqual([])
  expect(w.runs.filter(r => r[0] === 'node' && r.includes('--end'))).toEqual([])
  expect(w.toasts.at(-1)).toMatch(/ยังไม่ปิด worker-3 \(worktree มี commit ที่ยังไม่ push\)/)
  await ui.unmount()
})

test('ปิด worker on an ended background worker woken before the close keeps it: the listing is read again first', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), ...withStatus('checkout', 'done') }, { agents: [AGENTS[0], ENDED_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  // The press's own read shows it ended; an answer wakes it (a new pid, busy) before the read right before the close.
  let reads = 0
  w.live.agents = { toJSON: () => (reads++ === 0 ? [AGENTS[0], ENDED_W3] : [AGENTS[0], asW3({ ...REAL_BLOCKED, status: 'busy', state: 'working' })]) } as never
  await ui.press({ key: 'end-worker-3' })
  expect(reads).toBe(2)
  expect(w.live.stops).toEqual([])
  expect(w.runs.filter(r => r[0] === 'node' && r.includes('--end'))).toEqual([])
  expect(w.toasts.at(-1)).toMatch(/ยังไม่ปิด worker-3 \(worker ยังทำงานอยู่\)/)
  await ui.unmount()
})

test('ปิด worker on an ended background worker seen only in a stale listing keeps it in the registry', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), ...withStatus('checkout', 'done') }, { agents: [AGENTS[0], ENDED_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  w.live.agents = 'not json' as never // the press's read fails: the last good listing, still under a minute old, shows it ended
  await w.clock.advance(5_000)
  await ui.press({ key: 'end-worker-3' })
  expect(w.runs.filter(r => r[0] === 'node' && r.includes('--end'))).toEqual([])
  expect(w.toasts.at(-1)).toMatch(/ยังไม่ปิด worker-3 \(อ่านรายการ session ไม่ได้\)/)
  await ui.unmount()
})

test('ปิด worker on a background worker still running in the real blocked shape keeps today\'s checks', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), ...withStatus('checkout', 'done') }, { agents: [AGENTS[0], asW3(REAL_BLOCKED)] })
  w.live.git = { status: ' M src/x.ts\n', unpushed: '' }
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'end-worker-3' })
  expect(w.live.stops).toEqual([])
  expect(w.runs.filter(r => r[0] === 'node' && r.includes('--end'))).toEqual([])
  expect(w.toasts.at(-1)).toMatch(/ยังไม่ปิด worker-3 \(worktree มีงานที่ยังไม่ commit\)/)
  await ui.unmount()
})

test('a stopped background worker is never answered through another session found in its worktree', async ($, on) => {
  // The owner's own claude, no name, opened in the worker's worktree after it started: the registry's session only.
  const owners = { pid: 77, id: 'ff00ff00', cwd: '/work/shop-demo-web-workers/worker-3', kind: 'interactive', startedAt: NOW - 60_000, sessionId: 'sess-owner', status: 'idle' }
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [AGENTS[0], owners] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  expect(w.live.stops).toEqual([])
  expect(w.live.wakes).toEqual([['--resume', 'sess-w3', '--bg', 'ถ่ายใหม่']])
  await ui.unmount()
})

test('a background worker waiting on a permission prompt is never stopped: a non-approval answer goes as a message, no wake', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [AGENTS[0], { ...AGENTS[1]!, status: 'waiting', waitingFor: 'permission prompt' }] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  expect(w.live.stops).toEqual([])
  expect(w.live.wakes).toEqual([])
  // The message is the nudge to its inbox line, whose words are the answer (#628).
  expect(w.sends.map(x => x.text)).toEqual([expect.stringContaining('--inbox worker-3')])
  expect(sends(w)).toEqual(['ถ่ายใหม่'])
  await ui.unmount()
})

test('a background worker waiting for input is woken with the answer; one waiting on a permission prompt holds an approval', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }, { agents: [AGENTS[0], { ...AGENTS[1]!, status: 'waiting', waitingFor: 'permission prompt' }] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  expect(w.live.wakes).toEqual([])
  w.live.agents = [AGENTS[0], { ...AGENTS[1]!, status: 'waiting', waitingFor: 'input needed' }]
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(w.live.stops).toEqual(['a2'])
  expect(w.live.wakes).toEqual([['--resume', 'sess-w3', '--bg', 'ไม่ push']])
  await ui.unmount()
})

test('a wake whose words differ: listed again is sent only when its transcript shows the answer, else unconfirmed', async () => {
  let calls = 0
  const run = async (argv: string[]) => {
    if (argv[1] === 'agents') return { exitCode: 0, stdout: JSON.stringify(calls++ ? [{ sessionId: 's1', kind: 'background', status: 'busy' }] : []), stderr: '' }
    return { exitCode: 0, stdout: 'resumed in the background\n', stderr: '' }
  }
  const since: number[] = []
  expect(await stopAndWake(run, 'c', 's1', 'x', { now: async () => 42, landed: async t => (since.push(t), true) })).toEqual({ outcome: 'sent', detail: 'listed after the wake, the answer in its transcript' })
  expect(since).toEqual([42])
  calls = 0
  // Something else resumed it (the owner), or the transcript cannot tell: never counted as sent.
  expect((await stopAndWake(run, 'c', 's1', 'x', { landed: async () => false })).outcome).toBe('unconfirmed')
  calls = 0
  expect((await stopAndWake(run, 'c', 's1', 'x')).outcome).toBe('unconfirmed')
})

test('stopAndWake never stops the session open in the owner\'s terminal, nor one that turned busy since its first listing', async () => {
  const calls: string[] = []
  const lists = (...ls: object[][]) => async (argv: string[]) => {
    calls.push(argv.slice(1).join(' '))
    if (argv[1] === 'agents') return { exitCode: 0, stdout: JSON.stringify(ls.length > 1 ? ls.shift() : ls[0]), stderr: '' }
    return { exitCode: 0, stdout: argv[1] === 'stop' ? '' : 'note: woke session s0000000 with its saved options.\n', stderr: '' }
  }
  const idle = { pid: 5, sessionId: 's', id: 'ab12cd34', kind: 'background', status: 'idle', state: 'done' }
  // `claude --resume <id>` in a terminal: the same session, listed interactive and idle.
  expect(await stopAndWake(lists([{ ...idle, kind: 'interactive' }]), 'c', 's', 'x')).toEqual({ outcome: 'open', detail: 'listed as interactive' })
  expect(calls).toEqual(['agents --json'])
  calls.length = 0
  // Idle at the first listing, busy (a press, a job) right before the stop.
  expect(await stopAndWake(lists([idle], [{ ...idle, status: 'busy' }]), 'c', 's', 'x')).toEqual({ outcome: 'busy', detail: 'busy' })
  expect(calls).toEqual(['agents --json', 'agents --json'])
  calls.length = 0
  // Opened in a terminal between the two listings, or another process under the same session.
  expect((await stopAndWake(lists([idle], [{ ...idle, kind: 'interactive' }]), 'c', 's', 'x')).outcome).toBe('open')
  expect((await stopAndWake(lists([idle], [{ ...idle, pid: 6 }]), 'c', 's', 'x')).outcome).toBe('busy')
  expect(calls.filter(c => c.startsWith('stop') || c.startsWith('--resume'))).toEqual([])
})

test('a wake worded differently: a background session new since it is a suspect whatever its folder or name; only one holding the answer is stopped', async () => {
  const calls: string[] = []
  const checked: [string | undefined, number][] = []
  let woke = false
  const original = { pid: 5, sessionId: 's', id: 'ab12cd34', kind: 'background', name: 'worker-3', cwd: '/w/worker-3', status: 'idle' }
  const older = { pid: 8, sessionId: 'other', id: 'cc00cc00', kind: 'background', name: 'worker-4', cwd: '/w/worker-4', status: 'busy', startedAt: 10 }
  // As spike 1d measured: the copy runs in the caller's folder (the master's) under a new, AI-titled name.
  const copy = { pid: 9, sessionId: 'copy-1', id: '0c46a485', kind: 'background', name: 'Fix the wake', cwd: '/work/master', status: 'busy', startedAt: 101 }
  // The owner's own background session, started just then, with other text.
  const theirs = { pid: 10, sessionId: 'mine-1', id: 'dd11dd11', kind: 'background', name: 'notes', cwd: '/work/master', status: 'busy', startedAt: 102 }
  // New in the listing but started before the wake: not a suspect.
  const early = { pid: 11, sessionId: 'early-1', id: 'ee22ee22', kind: 'background', cwd: '/work/master', status: 'busy', startedAt: 99 }
  let extra: object[] = [copy, theirs, early]
  const run = async (argv: string[]) => {
    calls.push(argv.slice(1).join(' '))
    if (argv[1] === 'agents') return { exitCode: 0, stdout: JSON.stringify(woke ? [original, older, ...extra] : [older]), stderr: '' }
    if (argv[1] === '--resume') woke = true
    return { exitCode: 0, stdout: argv[1] === 'stop' ? '' : 'session s is running; continued as a new session\n', stderr: '' }
  }
  const copied = async (a: { sessionId?: string }, since: number) => (checked.push([a.sessionId, since]), a.sessionId === 'copy-1')
  expect(await stopAndWake(run, 'c', 's', 'x', { now: async () => 100, copied, landed: async () => true })).toEqual({ outcome: 'forked', detail: '0c46a485; left running: dd11dd11 (notes)' })
  // The owner's session is read three times (a copy may write the answer late), never stopped.
  expect(checked).toEqual([['copy-1', 100], ['mine-1', 100], ['mine-1', 100], ['mine-1', 100]])
  expect(calls).toEqual(['agents --json', '--resume s --bg x', 'agents --json', 'stop 0c46a485'])
  // Only the owner's session is new: never stopped. The worker's own transcript shows the answer, so it is sent.
  woke = false
  calls.length = 0
  extra = [theirs]
  expect(await stopAndWake(run, 'c', 's', 'x', { now: async () => 100, copied, landed: async () => true })).toEqual({ outcome: 'sent', detail: 'listed after the wake, the answer in its transcript; left running: dd11dd11 (notes)' })
  // Nor shown there: forked, the suspect named and left running, and not retried.
  woke = false
  expect(await stopAndWake(run, 'c', 's', 'x', { now: async () => 100, copied, landed: async () => false })).toEqual({ outcome: 'forked', detail: 'suspected copy not stopped (the answer not in its transcript); left running: dd11dd11 (notes)' })
  expect(calls.filter(c => c.startsWith('stop'))).toEqual([])
})

test('a copy that shows in the listing late, or writes the answer late, is still caught and stopped', async () => {
  const calls: string[] = []
  const copy = { pid: 9, sessionId: 'copy-1', id: '0c46a485', kind: 'background', name: 'Fix the wake', cwd: '/work/master', status: 'busy', startedAt: 101 }
  let listings = 0
  let reads = 0
  const run = async (argv: string[]) => {
    calls.push(argv.slice(1).join(' '))
    // Stopped before the wake (not listed); the copy shows only at the second listing after it.
    if (argv[1] === 'agents') return { exitCode: 0, stdout: JSON.stringify(listings++ >= 2 ? [copy] : []), stderr: '' }
    return { exitCode: 0, stdout: '', stderr: '' }
  }
  const pauses: number[] = []
  const r = await stopAndWake(run, 'c', 's', 'x', { now: async () => 100, pause: async ms => void pauses.push(ms), copied: async () => ++reads >= 2 })
  // Found by its transcript, so it holds the answer and may have acted on it: stopped, and the wake is not retried.
  expect(r).toEqual({ outcome: 'forked', detail: '0c46a485' })
  expect(calls).toEqual(['agents --json', '--resume s --bg x', 'agents --json', 'agents --json', 'stop 0c46a485'])
  expect(pauses).toEqual([1_000, 1_000])
  // Another registered worker woken just then with the same answer is never a suspect, so never read nor stopped.
  listings = 0
  calls.length = 0
  const read: (string | undefined)[] = []
  const sibling = { ...copy, sessionId: 'w2-sess', id: 'b2b2b2b2', name: 'worker-2' }
  const run2 = async (argv: string[]) => (argv[1] === 'agents' ? { exitCode: 0, stdout: JSON.stringify(listings++ ? [sibling] : []), stderr: '' } : (calls.push(argv.slice(1).join(' ')), { exitCode: 0, stdout: '', stderr: '' }))
  expect((await stopAndWake(run2, 'c', 's', 'x', { now: async () => 100, others: new Set(['w2-sess']), copied: async a => (read.push(a.sessionId), true) })).outcome).toBe('unreached')
  expect(read).toEqual([])
  expect(calls).toEqual(['--resume s --bg x'])
})

// The real fork (tests/fixtures/real/wake-fork.ts): Claude Code dropped the stopped session from `claude agents
// --json` at its firstTerminalAt, but its process ran on until the service settled it 2.3 s later, and a wake in
// between started a copy. Replayed on a clock where each call takes the measured 0.16 s.
const forkReplay = (o: { pid?: boolean } = {}) => {
  const [orig, copy] = realWakeFork.agents
  const terminal = Date.parse(realWakeFork.jobs.a0000020.firstTerminalAt)
  const settled = Date.parse(realWakeFork.daemon.find(l => l.includes('settled a0000020'))!.slice(1, 25))
  const pid = realWakeFork.events[0]!.pid as number
  const idle = { ...orig, ...(o.pid === false ? {} : { pid }), status: 'idle', state: 'blocked' }
  const r = { t: Date.parse(realWakeFork.events[0]!.at), stopped: false, calls: [] as string[], wakesAt: [] as number[], settled }
  const ok = (stdout = '') => ({ exitCode: 0, stdout, stderr: '' })
  const run = async (argv: string[]) => {
    r.t += 160
    r.calls.push(argv[0] === '/bin/ps' ? `ps ${argv[2]}` : argv.slice(1, 3).join(' '))
    if (argv[0] === '/bin/ps') return r.t < settled ? ok(`${argv[2]}\n`) : { exitCode: 1, stdout: '', stderr: '' }
    if (argv[1] === 'agents') return ok(JSON.stringify(r.stopped && r.t >= terminal ? [] : [idle]))
    if (argv[1] === 'stop') return ((r.stopped ||= argv[2] === orig!.id), ok(`stopped ${argv[2]}\n`))
    r.wakesAt.push(r.t)
    return ok(r.t < settled
      ? `note: session ${orig!.id} is already running in the background, so this started a copy as ${copy!.id}.\n`
      : `note: woke session ${orig!.id} with its saved options (--settings, --name, --permission-mode).\n`)
  }
  return { r, run, session: orig!.sessionId, copy: copy!.id }
}

test('the real fork replayed: the wake waits past the listing until the stopped process has ended, and wakes once', async () => {
  const { r, run, session } = forkReplay()
  const res = await stopAndWake(run, 'c', session, 'alpha', { pause: async ms => void (r.t += ms) })
  expect(res).toEqual({ outcome: 'sent', detail: '' })
  expect(r.wakesAt).toHaveLength(1)
  expect(r.wakesAt[0]!).toBeGreaterThanOrEqual(r.settled)
  // Not listed right after the stop, yet still running: its pid is read until it has ended.
  expect(r.calls.slice(0, 5)).toEqual(['agents --json', 'agents --json', 'stop a0000020', 'agents --json', 'ps 20001'])
  expect(r.calls.filter(c => c === 'ps 20001').length).toBeGreaterThan(1)
  expect(r.calls.filter(c => c.startsWith('stop'))).toEqual(['stop a0000020'])
})

test('the real fork with no pid to watch: the copy is stopped and, 5 s later, the wake is tried once more by itself', async () => {
  const { r, run, session, copy } = forkReplay({ pid: false })
  const pauses: number[] = []
  const res = await stopAndWake(run, 'c', session, 'alpha', { pause: async ms => void (pauses.push(ms), (r.t += ms)) })
  expect(res).toEqual({ outcome: 'sent', detail: `retried once after copy ${realWakeFork.events[1]!.detail}` })
  expect(r.wakesAt).toHaveLength(2)
  expect(r.wakesAt[0]!).toBeLessThan(r.settled) // as on 2026-11-06
  expect(r.wakesAt[1]!).toBeGreaterThanOrEqual(r.settled)
  expect(r.calls.filter(c => c.startsWith('stop'))).toEqual(['stop a0000020', `stop ${copy}`])
  expect(pauses).toContain(5_000)
})

test('after a fork no retry when the copy could not be stopped, when the answer landed, or while the session is back', async () => {
  const COPY = 'note: session ab12cd34 is already running in the background, so this started a copy as 7af02a54.\n'
  let calls: string[] = []
  const resumes = () => calls.filter(c => c.startsWith('--resume')).length
  const fake = (listing: () => object[], stopExit = 0) => async (argv: string[]) => {
    calls.push(argv.slice(1).join(' '))
    if (argv[1] === 'agents') return { exitCode: 0, stdout: JSON.stringify(listing()), stderr: '' }
    if (argv[1] === 'stop') return { exitCode: stopExit, stdout: '', stderr: stopExit ? 'no such session' : '' }
    return { exitCode: 0, stdout: COPY, stderr: '' }
  }
  // The copy's stop fails: it may act on the answer, so the worker is never sent it a second time.
  expect(await stopAndWake(fake(() => [], 1), 'c', 'ab12cd34-1', 'x')).toEqual({ outcome: 'forked', detail: '7af02a54 (claude stop failed)' })
  expect(resumes()).toBe(1)
  // The worker's own transcript shows the answer since the wake (it woke after all): sent, not retried.
  calls = []
  expect(await stopAndWake(fake(() => []), 'c', 'ab12cd34-1', 'x', { now: async () => 7, landed: async t => t === 7 })).toEqual({ outcome: 'sent', detail: 'copy 7af02a54; the answer in its transcript, not retried' })
  expect(resumes()).toBe(1)
  // The named copy's own transcript holds the answer: it started on it, so stopped and not retried.
  calls = []
  const named = { sessionId: 'copy-1', id: '7af02a54', kind: 'background', cwd: '/work/master' }
  let k = 0
  const read: string[] = []
  expect(await stopAndWake(fake(() => (k++ ? [named] : [])), 'c', 'ab12cd34-1', 'x', { copied: async c => (read.push(c.sessionId!), true) })).toEqual({ outcome: 'forked', detail: '7af02a54 (the answer in its transcript)' })
  expect(read).toEqual(['copy-1'])
  expect(resumes()).toBe(1)
  // Listed again after the copy: the session runs (Claude Code said so), and the stopped copy holds no answer, so the
  // answer reached no one: busy, sent by SendMessage or once idle, never "it may have reached it" (#423). Not retried.
  calls = []
  let n = 0
  const back = fake(() => (n++ ? [{ sessionId: 'ab12cd34-1', id: 'ab12cd34', kind: 'background', status: 'busy' }] : []))
  expect(await stopAndWake(back, 'c', 'ab12cd34-1', 'x', { tries: 3 })).toEqual({ outcome: 'busy', detail: 'running: Claude Code started copy 7af02a54 instead, stopped with no answer in it' })
  expect(resumes()).toBe(1)
  expect(calls.filter(c => c.startsWith('stop'))).toEqual(['stop 7af02a54'])
})

test('a session gone between the two listings before the stop is woken only once its process has ended', async () => {
  const calls: string[] = []
  let n = 0
  let ps = 2
  const idle = { pid: 5, sessionId: 'ab12cd34-1', id: 'ab12cd34', kind: 'background', status: 'idle', state: 'done' }
  const run = async (argv: string[]) => {
    calls.push(argv[0] === '/bin/ps' ? `ps ${argv[2]}` : argv.slice(1, 3).join(' '))
    if (argv[0] === '/bin/ps') return ps-- > 0 ? { exitCode: 0, stdout: '5\n', stderr: '' } : { exitCode: 1, stdout: '', stderr: '' }
    if (argv[1] === 'agents') return { exitCode: 0, stdout: JSON.stringify(n++ ? [] : [idle]), stderr: '' }
    return { exitCode: 0, stdout: 'note: woke session ab12cd34 with its saved options.\n', stderr: '' }
  }
  expect(await stopAndWake(run, 'c', 'ab12cd34-1', 'x')).toEqual({ outcome: 'sent', detail: '' })
  expect(calls).toEqual(['agents --json', 'agents --json', 'agents --json', 'ps 5', 'ps 5', 'ps 5', '--resume ab12cd34-1'])
})

test('a press on a background worker whose process outlives the listing: woken only once it has ended, no copy', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [AGENTS[0], IDLE_W3] })
  w.live.dieLag = 3
  w.live.woken = IDLE_W3
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const pressed = ui.press({ key: 'ans-worker-3-1' })
  for (let i = 0; i < 4; i++) await w.clock.advance(250)
  await pressed
  expect(w.live.stops).toEqual(['a2'])
  expect(w.live.wakes).toEqual([['--resume', 'sess-w3', '--bg', 'ถ่ายใหม่']])
  const order = w.runs.map(r => (r[0] === '/bin/ps' && r[1] === '-p' ? 'ps' : r[1] === '--resume' ? 'wake' : '')).filter(Boolean)
  expect(order).toEqual(['ps', 'ps', 'ps', 'ps', 'wake'])
  expect(w.toasts.at(-1)).toMatch(/ตอบ worker-3 แล้ว: ถ่ายใหม่/)
  await ui.unmount()
})

// #423 in the pane: the listing no longer names the worker, yet its session file names a process that still runs.
// The press is held as busy for that process to end; a wake meanwhile would start a copy.
test('a press on a background worker the listing dropped while its process runs: held as busy, no wake and no copy', async ($, on) => {
  const files = { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP), [`${CONFIG}/sessions/4242.json`]: { text: JSON.stringify({ pid: 4242, sessionId: 'sess-w3', kind: 'bg', status: 'idle' }), mtimeMs: NOW } }
  const w = world(on, files, { agents: [AGENTS[0]] })
  w.live.dying.set('sess-w3', { pid: 4242, left: 1_000 })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const pressed = ui.press({ key: 'ans-worker-3-1' })
  for (let i = 0; i < 60; i++) await w.clock.advance(250) // the wait for its process to end, which it never does
  await pressed
  expect(w.live.wakes).toEqual([])
  expect(w.copies).toEqual([])
  expect(eventsOf(w).filter(e => e.kind === 'wake').map(e => [e.outcome, e.detail])).toEqual([['busy', 'its process 4242 still runs']])
  await ui.unmount()
})

// Two session files name the worker: one left by a process that ended (its pid since given out again) and the
// resumed one, which still runs. The newest start is waited for, whichever file the folder lists first.
test('a press whose worker has a stale session file beside its running one: the running one is waited for', async ($, on) => {
  const files = { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP),
    [`${CONFIG}/sessions/1111.json`]: { text: JSON.stringify({ pid: 1111, sessionId: 'sess-w3', kind: 'bg', status: 'idle', startedAt: NOW - 7_200_000 }), mtimeMs: NOW - 7_200_000 },
    [`${CONFIG}/sessions/4242.json`]: { text: JSON.stringify({ pid: 4242, sessionId: 'sess-w3', kind: 'bg', status: 'idle', startedAt: NOW - 60_000 }), mtimeMs: NOW } }
  const w = world(on, files, { agents: [AGENTS[0]] })
  w.live.dying.set('sess-w3', { pid: 4242, left: 1_000 })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const pressed = ui.press({ key: 'ans-worker-3-1' })
  for (let i = 0; i < 60; i++) await w.clock.advance(250)
  await pressed
  expect(w.live.wakes).toEqual([])
  expect(eventsOf(w).filter(e => e.kind === 'wake').map(e => [e.outcome, e.detail])).toEqual([['busy', 'its process 4242 still runs']])
  await ui.unmount()
})

test('a press whose first wake forks: the copy is stopped and the one retry wakes the worker, so nothing is pressed again', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [AGENTS[0], IDLE_W3] })
  w.live.wakeOuts = ['note: session sess-w3 is already running in the background, so this started a copy as 02a01685.\n']
  w.live.woken = IDLE_W3
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const pressed = ui.press({ key: 'ans-worker-3-1' })
  await w.clock.advance(5_000) // the wait before the retry
  await pressed
  expect(w.live.stops).toEqual(['a2', '02a01685'])
  expect(w.live.wakes).toEqual([['--resume', 'sess-w3', '--bg', 'ถ่ายใหม่'], ['--resume', 'sess-w3', '--bg', 'ถ่ายใหม่']])
  expect(w.copies).toEqual([])
  expect(w.toasts.at(-1)).toMatch(/ตอบ worker-3 แล้ว: ถ่ายใหม่/)
  await w.clock.advance(5_000)
  expect(eventsOf(w).filter(e => e.kind === 'wake').map(e => [e.outcome, e.detail])).toEqual([['sent', 'retried once after copy 02a01685']])
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(w.live.wakes).toHaveLength(2)
  await ui.unmount()
})

test('a wake worded differently that starts a copy in the master\'s folder: the copy\'s own transcript is read, and it is stopped', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [AGENTS[0]] })
  w.live.wakeOut = 'resumed in the background\n'
  w.live.woken = { pid: 9, sessionId: 'copy-1', id: '0c46a485', kind: 'background', name: 'Answer the question', cwd: '/work/master', startedAt: NOW + 3_600_000 }
  // Only the copy's own transcript holds the answer; the worker's has none.
  w.live.transcriptAt = { [`${CONFIG}/projects/-work-master/copy-1.jsonl`]: `${JSON.stringify({ type: 'user', timestamp: new Date(NOW + 3_600_000).toISOString(), message: { content: 'ถ่ายใหม่' } })}\n` }
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  expect(w.runs.some(r => r[0] === '/usr/bin/tail' && r.at(-1)!.endsWith('/projects/-work-master/copy-1.jsonl'))).toBe(true)
  // The copy holds the answer and may have acted on it: stopped, the answer copied for the owner, never retried.
  expect(w.live.stops).toEqual(['0c46a485'])
  expect(w.copies).toEqual(['ถ่ายใหม่'])
  expect(w.toasts.at(-1)).toMatch(/เปิดสำเนาของ session/)
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(w.live.wakes).toHaveLength(1)
  await ui.unmount()
})

test('a @worker reply whose wake fails stays in the master box; it never goes to the master model', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads() }, { agents: [AGENTS[0]] })
  w.live.wakeOut = 'error: could not reach the background service\n'
  const passed: string[] = []
  on('prompt.submit', (_, e) => (passed.push(e.text), { text: e.text }))
  await $.session.start(START)
  // Nothing new shows after the failed wake: the listing is read again twice, a second apart, before it counts as unreached.
  const submitted = $.prompt.submit(typed('@worker-3 ลองอีกที'))
  for (let i = 0; i < 3; i++) await w.clock.advance(1_000)
  const r = await submitted
  expect(JSON.stringify(r)).toMatch(/ส่งให้ worker-3 ไม่ได้ .*ข้อความยังอยู่ในช่องพิมพ์/)
  expect(passed).toEqual([])
})

test('ปิด worker on a busy background worker leaves it running and says why', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), ...withStatus('checkout', 'done') }, { agents: [AGENTS[0], { ...AGENTS[1]!, status: 'busy', state: 'done' }] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'end-worker-3' })
  expect(w.live.stops).toEqual([])
  expect(w.toasts.at(-1)).toMatch(/ยังไม่ปิด worker-3 \(worker ยังทำงานอยู่\) ยังอยู่ในรายการ/)
  expect(w.runs.filter(r => r[0] === 'node' && r.includes('--end'))).toEqual([])
  await ui.unmount()
})

// The owner reopened the worker with plain `claude --resume <id>`: the same session, listed interactive.
const OPEN_W3 = { ...AGENTS[1]!, kind: 'interactive', status: 'idle', state: undefined }

test('a background worker open in the owner\'s terminal is never stopped: the answer is held until it is closed', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [AGENTS[0], OPEN_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  expect(w.live.stops).toEqual([])
  expect(w.live.wakes).toEqual([])
  expect(w.toasts.at(-1)).toMatch(/เก็บคำตอบไว้แล้ว worker-3 เปิดอยู่ใน terminal จะส่งให้เองเมื่อปิด/)
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(w.live.stops).toEqual([])
  expect(w.live.wakes).toEqual([])
  // Closed: no longer listed, so it is woken with the answer.
  w.live.agents = [AGENTS[0]]
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(w.live.stops).toEqual([])
  expect(w.live.wakes).toEqual([['--resume', 'sess-w3', '--bg', 'ถ่ายใหม่ (กดใน master pane เมื่อ 10:15)']])
  await ui.unmount()
})

test('ปิด worker on a background worker open in the owner\'s terminal stops nothing and keeps it', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), ...withStatus('checkout', 'done') }, { agents: [AGENTS[0], OPEN_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'end-worker-3' })
  expect(w.live.stops).toEqual([])
  expect(w.runs.filter(r => r[0] === 'node' && r.includes('--end'))).toEqual([])
  expect(w.toasts.at(-1)).toMatch(/ยังไม่ปิด worker-3 \(เปิดอยู่ใน terminal/)
  await ui.unmount()
})

test('a wake worded differently: sent when the transcript shows the answer since the wake', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [AGENTS[0]] })
  w.live.wakeOut = 'resumed in the background\n'
  w.live.woken = IDLE_W3
  w.live.transcript = `${JSON.stringify({ type: 'user', timestamp: new Date(NOW + 3_600_000).toISOString(), message: { content: 'ถ่ายใหม่' } })}\n`
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  expect(w.toasts.at(-1)).toMatch(/ตอบ worker-3 แล้ว: ถ่ายใหม่/)
  await ui.unmount()
})

test('a wake worded differently whose answer is not in the transcript is copied for the owner and not sent again', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [AGENTS[0]] })
  w.live.wakeOut = 'resumed in the background\n'
  w.live.woken = IDLE_W3
  w.live.transcript = `${JSON.stringify({ type: 'user', timestamp: new Date(NOW - 60_000).toISOString(), message: { content: 'ถ่ายใหม่' } })}\n` // from before the wake
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  expect(w.copies).toEqual(['ถ่ายใหม่'])
  expect(w.toasts.at(-1)).toMatch(/ไม่พบคำตอบใน transcript จึงไม่ส่งซ้ำ/)
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(w.live.wakes).toHaveLength(1)
  await ui.unmount()
})

test('a @worker reply whose wake is unconfirmed stays in the master box with one instruction: look first, then send again', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads() }, { agents: [AGENTS[0]] })
  w.live.wakeOut = 'resumed in the background\n'
  w.live.woken = IDLE_W3
  const passed: string[] = []
  on('prompt.submit', (_, e) => (passed.push(e.text), { text: e.text }))
  await $.session.start(START)
  const r = JSON.stringify(await $.prompt.submit(typed('@worker-3 ลองอีกที')))
  expect(r).toMatch(/ไม่แน่ใจว่าข้อความถึง worker-3 แล้วหรือยัง .*ดูที่ worker-3 ก่อน ถ้ายังไม่ถึงค่อยกด Enter ส่งอีกครั้ง/)
  expect(r).not.toMatch(/ไม่ส่งซ้ำ/)
  expect(passed).toEqual([])
  expect(w.live.wakes).toHaveLength(1)
})

// Real samples (tests/fixtures/real, see its README): what Claude Code 2.1.319 and cmux 0.65.2 really wrote on a
// machine, redacted to placeholders that keep the links between files (a pid, a session id, a name). Twice a parser
// met real data first in the master's review (ps lines with no session id, #51; a peer message with a header, a
// trailer and origin fields, #55): each parser above that had only hand-written input gets one case on these.
type RealWorker = { name: string; kind?: string; session: string; thread: string }
type RealAgent = { pid: number; id?: string; kind: string; sessionId: string; name: string; status: string; state?: string }
const REAL_WORKERS = realWorkers.workers as RealWorker[]
const REAL_AGENTS = realAgents as RealAgent[]
const REAL_THREAD = parseThread(realThread)
// The worker whose thread holds the open question; the peer message is from it too.
const REAL_ASKER = REAL_WORKERS.find(x => x.thread === REAL_THREAD.id)!
// Optional chaining: a refresh that breaks the links fails the link test below, not the whole file at import.
const REAL_ASKER_AGENT = REAL_AGENTS.find(a => a.sessionId === REAL_ASKER?.session)!
const realFiles = (list = REAL_WORKERS) => ({
  ...workers(list as never),
  [`${DATA}/domains/${REAL_THREAD.domain}/threads/${REAL_THREAD.id.replace(/^thread:/, '')}.md`]: { text: realThread, mtimeMs: NOW - 60_000 },
})

test('the real samples still link up: the peer sender is the asker, a registered worker, at the pid the listing gives its session', () => {
  expect(REAL_ASKER).toBeDefined()
  expect(REAL_ASKER_AGENT).toBeDefined()
  expect(REAL_THREAD.waitingOnOwner).toMatch(/\[[^\]]+ \| [^\]]+\]$/)
  expect(REAL_THREAD.waitingSet).not.toBe('')
  expect(realPeer.origin.name).toBe(REAL_ASKER.name)
  expect(REAL_ASKER_AGENT.pid).toBe(realPeer.origin.verifiedPeerPid)
})

test('stateOf and holds on a real claude agents --json listing: status first; only an idle background session is woken', () => {
  for (const a of REAL_AGENTS) expect(stateOf(a)).toBe(a.status)
  const interactive = REAL_AGENTS.filter(a => a.kind === 'interactive')
  expect(interactive.length).toBeGreaterThan(0)
  for (const a of interactive) {
    expect(a.state).toBeUndefined()
    expect(holds(a)).toBe(true)
  }
  // A background worker waiting on its owner's answer: idle, though its state reads blocked.
  expect(REAL_ASKER_AGENT).toMatchObject({ kind: 'background', status: 'idle', state: 'blocked' })
  expect(holds(REAL_ASKER_AGENT)).toBe(false)
  const busy = REAL_AGENTS.filter(a => a.kind === 'background' && a.status === 'busy')
  expect(busy.length).toBeGreaterThan(0)
  for (const a of busy) expect(holds(a)).toBe(true)
})

test('a real peer message: sender, verified pid and body come from its origin, and the whole text still reaches the master', async ($, on) => {
  const w = world(on, realFiles(), { agents: REAL_AGENTS })
  await $.session.start(START)
  expect(await $.session.receive(realPeer as never)).toMatchObject({ text: realPeer.text })
  // Neither a PR link nor done: the row's ล่าสุด note.
  expect(stored(w).get(REAL_ASKER.name)).toMatchObject({ text: '', note: { text: realPeer.origin.body.trim() } })
  // The same message from another real session's pid (the master's) writes nothing, a report included.
  const other = REAL_AGENTS.find(a => a.name === 'onscope-master')!.pid
  await $.session.receive({ ...realPeer, origin: { ...realPeer.origin, verifiedPeerPid: other, body: 'PR https://github.com/example/repo/pull/2' } } as never)
  expect(stored(w).get(REAL_ASKER.name)?.text).toBe('')
})

test('a STATUS in the real text (its header and trailer) with no parsed origin is taken from the envelope', async ($, on) => {
  world(on, realFiles(), { agents: REAL_AGENTS })
  await $.session.start(START)
  const status = `ONSCOPE-STATUS {"id":"s1","worker":"${REAL_ASKER.name}","state":"working","next":"write the tab"}`
  const r = await $.session.receive({ origin: { kind: 'peer' }, text: realPeer.text.replace(realPeer.origin.body, status) })
  expect(r).toMatchObject({ consumed: expect.any(String) })
  const ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: `row-${REAL_ASKER.name}` }))[0]?.text).toContain('write the tab')
  await ui.unmount()
})

test('a press on the real question of a real background worker: its registered session in the real listing is stopped by job id, then woken', async ($, on) => {
  const agent = REAL_ASKER_AGENT
  const w = world(on, { ...realFiles(), ...CLAUDE_BIN }, { agents: REAL_AGENTS })
  w.live.woken = agent
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const options = /\[([^\]]*)\]\s*$/.exec(REAL_THREAD.waitingOnOwner!)![1]!.split(' | ')
  await ui.press({ key: `ans-${REAL_ASKER.name}-1` })
  expect(w.live.stops).toEqual([agent.id])
  expect(w.live.wakes).toEqual([['--resume', REAL_ASKER.session, '--bg', options[1]]])
  expect(w.runs.filter(r => r[0] === 'cmux')).toEqual([])
  await ui.unmount()
})

test('real ps lines: a background session runs as claude bg-spare, no id or name; the pid its last listing gave keeps เปิดกลับมา hidden', async ($, on) => {
  // A background session no registered worker holds, with a loose thread asking from it.
  const gone = REAL_AGENTS.find(a => a.kind === 'background' && a.sessionId !== REAL_ASKER.session)!
  const line = realPs.split('\n').find(l => new RegExp(`^\\s*${gone.pid}\\s`).test(l))!
  expect(line).toMatch(/\sclaude bg-spare --bg-spare \S+$/)
  expect(line).not.toContain(gone.sessionId)
  const old = thread('thread:old', 'old work', 'keep the old bucket? [keep it | delete it]').replace('session: sess-x', `session: ${gone.sessionId}`)
  const w = world(on, { ...realFiles([REAL_ASKER]), [`${DATA}/domains/shop-demo/threads/old.md`]: { text: old, mtimeMs: NOW - 60_000 } }, { idle: true, cmux: true, agents: REAL_AGENTS })
  await $.session.start(START)
  await w.clock.advance(5_000)
  w.live.agents = REAL_AGENTS.filter(a => a !== gone)
  w.live.procs = realPs
  await missPolls(w)
  const ui = await $.ui.mount(pane('terminal'))
  const reopenShown = async () => (await ui.findAll({ type: 'Button' })).map(b => b.key).includes('reopen-thread:old')
  expect(await reopenShown()).toBe(false)
  w.live.procs = realPs.split('\n').filter(l => l !== line).join('\n')
  await missPolls(w, 1)
  expect(await reopenShown()).toBe(true)
  await ui.unmount()
})

test('incidents older than 30 days are removed at the pane\'s first flush; newer ones and other files stay', async ($, on) => {
  const inc = (name: string, age: number) => ({ [`${DATA}/incidents/${name}`]: { text: '{"version":1}', mtimeMs: NOW - age } })
  const DAY = 86_400_000
  const w = world(on, { ...workers(), ...threads(), ...inc('2026-09-01T10-00-00-000.json', 61 * DAY), ...inc('2026-10-01T09-00-00-000.json', 30 * DAY + 60_000), ...inc('2026-10-02T09-45-00-000.json', 30 * DAY - 30 * 60_000), ...inc('2026-10-31T10-00-00-000.json', DAY), ...inc('notes.txt', 90 * DAY) }, { idle: true })
  const left = () => Object.keys(w.files).filter(p => p.includes('/incidents/')).map(p => p.slice(`${DATA}/incidents/`.length)).sort()
  const removed = () => w.runs.filter(r => r[0] === '/bin/rm' && r.at(-1)?.includes('/incidents/')).map(r => r.slice(1))
  await $.session.start(START)
  await w.clock.advance(2_000)
  expect(left()).toEqual(['2026-10-02T09-45-00-000.json', '2026-10-31T10-00-00-000.json', 'notes.txt'])
  expect(removed()).toEqual([['-f', '--', `${DATA}/incidents/2026-09-01T10-00-00-000.json`, `${DATA}/incidents/2026-10-01T09-00-00-000.json`]])
})

// A master left running: an incident that turns 30 days old meanwhile goes at the next hourly prune. flush() is run
// on a stub engine, so an hour on the clock runs no pane polls (3,600 of them timed out in CI). The stub's clock starts
// far past any prune an earlier test left in the module (its last prune time is module state).
test('the hourly prune removes an incident that turned 30 days old since the last one, and not before the hour', async () => {
  const DAY = 86_400_000
  let now = NOW + 365 * DAY
  const path = `${DATA}/incidents/2026-10-02T09-45-00-000.json`
  const files = new Map([[path, now - 30 * DAY + 30 * 60_000]])
  const removed: string[][] = []
  const stub = {
    clock: { now: async () => now },
    fs: {
      read: async () => { throw new Error('ENOENT') },
      stat: async () => { throw new Error('ENOENT') },
      list: async (dir: string) => [...files].filter(([p]) => p.startsWith(`${dir}/`)).map(([p, mtimeMs]) => ({ name: p.slice(dir.length + 1), kind: 'file', size: 13, mtimeMs, isLink: false })),
    },
    process: {
      run: async (argv: string[]) => {
        if (argv[0] === '/bin/rm') (removed.push(argv.slice(1)), argv.slice(3).forEach(p => files.delete(p)))
        return { exitCode: 0, stdout: '', stderr: '' }
      },
    },
  } as unknown as Parameters<typeof flush>[0]
  await flush(stub, DATA)
  expect(files.has(path)).toBe(true)
  now += 31 * 60_000 // 30 days old now, but the last prune was under an hour ago
  await flush(stub, DATA)
  expect(files.has(path)).toBe(true)
  now += 30 * 60_000
  await flush(stub, DATA)
  expect(removed).toEqual([['-f', '--', path]])
  expect(files.has(path)).toBe(false)
})

test('with no incidents folder, the prune removes nothing', async ($, on) => {
  const w = world(on, { ...workers(), ...threads() }, { idle: true })
  await $.session.start(START)
  await w.clock.advance(2_000)
  expect(w.runs.filter(r => r[0] === '/bin/rm' && r.at(-1)?.includes('/incidents/'))).toEqual([])
})

test('รายงานปัญหา (r) cuts each answer and draft in the incident to 200 characters, as the event log does', async ($, on) => {
  const long = `คลิปเดิม แต่ตัดช่วงท้ายออก ${'และเพิ่มคำบรรยายภาษาไทยทุกฉาก '.repeat(12)}`
  const w = world(on, { ...workers(), ...asking('ใช้คลิปรีวิวเดิมหรือถ่ายใหม่? [คลิปเดิม | ถ่ายใหม่]') }, { idle: true, cmux: true })
  w.store.set('masterPaneAnswered', [['worker-3\nใช้คลิปรีวิวเดิมหรือถ่ายใหม่?', { text: long, at: NOW - 60_000, seen: false, queued: true }]])
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'report' })
  await ui.unmount()
  const path = Object.keys(w.files).find(p => p.startsWith(`${DATA}/incidents/`))!
  const f = w.files[path]!
  const text = 'text' in f ? f.text : ''
  expect(text).not.toContain(long)
  const [, sent] = JSON.parse(text).pane.answered[0]
  expect([...sent.text]).toHaveLength(200)
  expect(sent.text).toBe(`${[...long].slice(0, 199).join('')}…`)
})

test('รายงานปัญหา (r) redacts an answer before cutting it: a key across the 200-character cut leaves no part behind', async ($, on) => {
  const key = 'sk-' + 'Q7'.repeat(13)
  const text = `${'ก'.repeat(185)} ${key} end`
  const w = world(on, { ...workers(), ...asking('ใช้คลิปรีวิวเดิมหรือถ่ายใหม่? [คลิปเดิม | ถ่ายใหม่]') }, { idle: true, cmux: true })
  w.store.set('masterPaneAnswered', [['worker-3\nใช้คลิปรีวิวเดิมหรือถ่ายใหม่?', { text, at: NOW - 60_000, seen: false, queued: true }]])
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'report' })
  await ui.unmount()
  const path = Object.keys(w.files).find(p => p.startsWith(`${DATA}/incidents/`))!
  const f = w.files[path]!
  expect('text' in f ? f.text : '').not.toContain('sk-Q7Q7')
})

test('รายงานปัญหา (r) carries real pane-events.jsonl lines into the incident as written', async ($, on) => {
  const w = world(on, { ...workers(), ...threads(), [`${DATA}/pane-events.jsonl`]: { text: realEvents, mtimeMs: NOW } }, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'report' })
  await ui.unmount()
  const path = Object.keys(w.files).find(p => p.startsWith(`${DATA}/incidents/`))!
  const f = w.files[path]!
  const inc = JSON.parse('text' in f ? f.text : '{}')
  const lines = REAL_EVENTS
  expect(inc.events.slice(0, lines.length)).toEqual(lines)
})
const answerLine = (text: string, at: number) => JSON.stringify({ ...REAL_ANSWER, timestamp: iso(at), message: { role: 'user', content: text } })
const WORKING_W3 = { ...AGENTS[1]!, status: 'busy', state: 'working' }

// 976 s of mocked time, over the 5-minute default: the first wake (the reset a minute out, its grace: 128 s), "never
// woken again" past the pane's LIMIT_RETRY_MAX_MS (10 minutes, waited 12) and the later reset's wake (128 s).
test('a worker stopped at the usage limit shows so with its reset, is woken once after it, and its answer stays answered', { mockedBudgetMs: 17 * 60_000 }, async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [AGENTS[0], IDLE_W3] })
  w.live.woken = IDLE_W3
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  expect(woke(w)).toEqual(['คลิปเดิม'])
  // The woken turn hits the limit a second later; the listing keeps it busy, as on 2026-11-08. The timeline is kept
  // short (MOCKED_BUDGET_MS): each wake check sits just before or after the moment it is about.
  const reset = NOW + 60_000
  w.live.agents = [AGENTS[0], WORKING_W3]
  w.live.transcript = `${answerLine('คลิปเดิม', NOW + 500)}\n${limitLine(NOW + 1_000, reset)}\n`
  await ui.unmount()
  await w.clock.advance(31_000) // the transcript is read again at most every 30 s
  ui = await $.ui.mount(pane('terminal'))
  const row = (await ui.findAll({ key: 'row-worker-3' }))[0]?.text ?? ''
  expect(row).toContain(`⏸ หยุดที่ usage limit · รีเซ็ต ${clockTime(reset)} จะปลุกเองหลังรีเซ็ต`)
  expect(row).not.toContain('ทำงาน')
  // Answered stays answered: no choice is offered again.
  const choices = async () => (await ui.findAll({ type: 'Button' })).map(b => b.key).filter(k => /^ans-worker-3-/.test(k ?? ''))
  expect(await choices()).toEqual([])
  await ui.unmount()
  // A message worker-3 sent after the answer: the limit wake is the pane's, not the owner's answer, so it stays new (#548).
  await $.session.receive(peer('worker-3', 'ติด usage limit ก่อนเสร็จ'))
  // Before the reset and its grace (a minute): nothing, 2 s short of it.
  await w.clock.advance(reset + 58_000 - (await w.clock.now()))
  expect(w.sends).toEqual([])
  // After it: once, as a cross-session message since the listing says busy (stop-then-wake holds a busy session).
  for (let i = 0; i < 10; i++) await w.clock.advance(1_000)
  expect(w.sends.map(s => s.text)).toEqual([LIMIT_WAKE])
  expect(woke(w)).toEqual(['คลิปเดิม'])
  expect((w.store.get('masterPaneFeed') as { text: string; seen: boolean }[]).map(f => [f.text, f.seen])).toEqual([['ติด usage limit ก่อนเสร็จ', false]])
  expect(w.toasts).toContain('onscope: usage limit รีเซ็ตแล้ว ปลุก worker-3 ให้ทำต่อแล้ว')
  // Its next turn hits the limit again with the same reset: never woken again for it, past the longest retry back-off
  // and stall hold (the reset, its grace and 10 minutes).
  const again = (await w.clock.now()) - 1_000
  w.live.transcript += `${answerLine(LIMIT_WAKE, again - 500)}\n${limitLine(again, reset)}\n`
  for (let i = 0; i < 12; i++) await w.clock.advance(60_000)
  expect(w.sends.map(s => s.text)).toEqual([LIMIT_WAKE])
  ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'row-worker-3' }))[0]?.text).toContain('ปลุกแล้วหลังรีเซ็ต')
  expect(await choices()).toEqual([])
  // The owner's answer is still the one kept for that question; the wake answered nothing.
  expect((w.store.get('masterPaneAnswered') as [string, { text: string }][]).map(([k, s]) => [k, s.text])).toEqual([['worker-3\nใช้คลิปรีวิวเดิมหรือถ่ายใหม่?', 'คลิปเดิม']])
  await ui.unmount()
  // Hit again with a later reset: woken once more, after that one and its grace only.
  const hit = await w.clock.now()
  const next = hit + 60_000
  w.live.transcript += `${answerLine('x', hit - 100_000)}\n${limitLine(hit, next)}\n`
  await w.clock.advance(next + 58_000 - hit)
  expect(w.sends.map(s => s.text)).toEqual([LIMIT_WAKE])
  for (let i = 0; i < 10; i++) await w.clock.advance(1_000)
  expect(w.sends.map(s => s.text)).toEqual([LIMIT_WAKE, LIMIT_WAKE])
  expect(eventsOfKind(w, 'limit.wake').map(e => [e.method, e.outcome])).toEqual([['peer', 'sent'], ['peer', 'sent']])
})

// The stall limit at its least (1 minute): the "no stall" checks below wait three times it, not 15 minutes of polls.
const STALL_1 = { [`${DATA}/broker.json`]: { text: JSON.stringify({ version: 1, stallMinutes: 1 }), mtimeMs: OLD } }

// 720 s of mocked time, over the 5-minute default: the wake (the reset 30 s out, its grace: 120 s) and "never twice"
// past the pane's LIMIT_RETRY_MAX_MS (10 minutes).
test('an idle worker stopped at the limit is woken by stop-then-wake with the continue message, and never twice', { mockedBudgetMs: 13 * 60_000 }, async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), ...STALL_1 }, { agents: [AGENTS[0], IDLE_W3] })
  w.live.woken = IDLE_W3
  w.live.transcript = `${limitLine(NOW - 120_000, NOW + 30_000)}\n`
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  for (let i = 0; i < 12; i++) await w.clock.advance(10_000)
  expect(w.live.stops).toEqual(['a2'])
  expect(woke(w)).toEqual([LIMIT_WAKE])
  expect(w.sends).toEqual([])
  // Woken, it is listed busy again; the transcript has not moved yet: no second wake, past the longest retry (10
  // minutes). A wake that did not take (the transcript never moves on) is a stall again: the owner hears of it once.
  for (let i = 0; i < 10; i++) await w.clock.advance(60_000)
  expect(woke(w)).toEqual([LIMIT_WAKE])
  expect(w.toasts.filter(t => t.includes('worker-3 ค้าง')).length).toBe(1)
  await ui.unmount()
})

test('a limit stop whose reset cannot be read shows the stop, never wakes, raises no stall, and offers ตอบ', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), ...STALL_1 }, { agents: [AGENTS[0], WORKING_W3] })
  w.live.transcript = `${limitLine(NOW - 60_000, undefined, "You've hit your weekly limit · resets Nov 12, 9am")}\n`
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  const row = (await ui.findAll({ key: 'row-worker-3' }))[0]?.text ?? ''
  expect(row).toContain('⏸ หยุดที่ usage limit · อ่านเวลารีเซ็ตไม่ได้ จึงไม่ปลุกเอง กด ตอบ เพื่อสั่งให้ทำต่อ')
  // #743: the row names the fix, worker.mjs --wake alone (the master never claude stops a worker); the pane runs none.
  expect(row).toContain('แก้: worker.mjs --wake worker-3')
  expect(row).not.toContain('claude stop')
  // A terminal worker (worker-2, the owner's own open session) at the same stop: no fix line, the owner answers it.
  const terminal = (await ui.findAll({ key: 'row-worker-2' }))[0]?.text ?? ''
  expect(terminal).toContain('usage limit')
  expect(terminal).not.toContain('แก้:')
  expect(w.live.stops).toEqual([])
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toContain('reply-worker-3')
  // Only the owner's ตอบ wakes these two, so the รอคุณ counter counts them as the board's รอคุณ column does (#764).
  const board = (await ui.findAll({ key: 'col-รอคุณ' }))[0]?.text ?? ''
  expect(board).toMatch(/^รอคุณ 2/)
  expect((await ui.findAll({ key: 'count-รอคุณ' }))[0]?.text).toBe('รอคุณ2')
  await ui.unmount()
  for (let i = 0; i < 3; i++) await w.clock.advance(60_000)
  expect(woke(w)).toEqual([])
  expect(w.sends).toEqual([])
  expect(w.toasts.filter(t => t.includes('ค้าง'))).toEqual([])
  // A message after the stop is a new turn: the row reads the listing again.
  w.live.transcript += `${answerLine('ไปต่อ', await w.clock.now())}\n`
  await w.clock.advance(31_000)
  ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'row-worker-3' }))[0]?.text).not.toContain('usage limit')
  await ui.unmount()
})

test('a worker resumed between the last read and the wake time gets no limit wake: the transcript is read again first', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads() }, { agents: [AGENTS[0], IDLE_W3] })
  w.live.transcript = `${limitLine(NOW - 120_000, NOW + 15_000)}\n`
  await $.session.start(START)
  // The wake is due at the reset and its grace (75 s); the throttled reads come every 30 s, the last before it at
  // about 61 s. The owner's own message lands at 70 s.
  for (let i = 0; i < 70; i++) await w.clock.advance(1_000)
  w.live.transcript += `${answerLine('ทำต่อเลย', NOW + 70_000)}\n`
  for (let i = 0; i < 60; i++) await w.clock.advance(1_000)
  expect(woke(w)).toEqual([])
  expect(w.sends).toEqual([])
})

test('a worker stopped at the limit raises no stall even when the pane is not drawn and it is no background worker', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), ...STALL_1 }, { agents: [{ ...AGENTS[0]!, status: 'idle', state: 'done' }, WORKING_W3] })
  w.live.transcript = `${limitLine(NOW - 60_000, undefined, "You've hit your 5-hour limit")}\n`
  await $.session.start(START)
  for (let i = 0; i < 3; i++) await w.clock.advance(60_000)
  expect(w.toasts.filter(t => t.includes('ค้าง'))).toEqual([])
  // The same workers with a transcript that ends on their own reply do stall.
  w.live.transcript = `${JSON.stringify({ type: 'assistant', timestamp: iso(NOW - 60_000), message: { content: [{ type: 'text', text: 'done' }] } })}\n`
  await w.clock.advance(60_000)
  expect(w.toasts.filter(t => t.includes('ค้าง')).length).toBeGreaterThan(0)
})

test('a kept answer still to go is the wake: no limit wake beside it while it waits to be tried again', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [AGENTS[0]] })
  // Stopped at the limit, its reset passed a minute ago.
  w.live.transcript = `${limitLine(NOW - 300_000, NOW - 60_000)}\n`
  w.live.wakeOuts = [WAKE_FAILS]
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  // The answer's wake failed: kept, tried again after 1, 2 … listings. The limit wake never goes beside it.
  for (let i = 0; i < 20 && woke(w).length < 2; i++) await w.clock.advance(1_000)
  expect(woke(w)).toEqual(['คลิปเดิม', 'คลิปเดิม (กดใน master pane เมื่อ 10:15)'])
  expect(eventsOfKind(w, 'limit.seen').filter(e => e.worker === 'worker-3')).toHaveLength(1) // a draw and the poll read it once
  await ui.unmount()
})

for (const status of ['done', 'parked']) test(`a worker whose thread is ${status} is not woken at the limit's reset`, async ($, on) => {
  const files = { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads() }
  files[`${DATA}/domains/shop-demo/threads/checkout.md`] = { text: thread('thread:checkout', 'new checkout page').replace('status: in-progress', `status: ${status}`), mtimeMs: NOW - 60_000 }
  const w = world(on, files, { agents: [AGENTS[0], IDLE_W3] })
  w.live.transcript = `${limitLine(NOW - 300_000, NOW - 60_000)}\n`
  await $.session.start(START)
  for (let i = 0; i < 10; i++) await w.clock.advance(10_000)
  expect(woke(w)).toEqual([])
  expect(w.sends).toEqual([])
})

// Limit wakes go a few at a time, spaced (lib/limit.ts limitWakesNow; Orca #56795: a resume that woke ~152 sessions at
// once crashed its host). Three busy workers stopped at the limit, its reset past: two go, the third after the gap.
// Busy background workers, each stopped at the limit with its reset two minutes past; `woken`: the limit wakes so far.
async function limitWorld(...[$, on, names, files = {}, reset = NOW - 120_000]: [...Parameters<TestBody>, string[], Files?, number?]) {
  const tree = (n: string) => `/work/shop-demo-web-workers/${n}`
  const reg = workers(names.map(n => ({ name: n, kind: 'bg', session: `sess-${n}`, repo: 'shop-demo-web', worktree: tree(n), owns: null, thread: 'thread:checkout', started: new Date(NOW - 1_800_000).toISOString() })))
  const agents = names.map((n, i) => ({ ...WORKING_W3, pid: 30 + i, id: `a-${n}`, cwd: tree(n), sessionId: `sess-${n}`, name: n }))
  const w = world(on, { ...reg, ...CLAUDE_BIN, ...threads(), ...files }, { agents })
  w.live.transcript = `${limitLine(reset - 180_000, reset)}\n`
  await $.session.start(START)
  return { w, woken: () => eventsOfKind(w, 'limit.wake').map(e => e.worker) }
}

test('workers stopped at the limit are woken two at a time, the next batch 30 s after the last', async ($, on) => {
  const { w, woken } = await limitWorld($, on, ['worker-3', 'worker-4', 'worker-5'])
  for (let i = 0; i < 10 && woken().length < 2; i++) await w.clock.advance(1_000)
  const first = await w.clock.now()
  expect(woken()).toEqual(['worker-3', 'worker-4'])
  // Within the gap: none more.
  await w.clock.advance(first + 25_000 - (await w.clock.now()))
  expect(woken()).toEqual(['worker-3', 'worker-4'])
  for (let i = 0; i < 15 && woken().length < 3; i++) await w.clock.advance(1_000)
  expect(woken()).toEqual(['worker-3', 'worker-4', 'worker-5'])
  expect(await w.clock.now()).toBeGreaterThanOrEqual(first + 30_000)
  expect(w.sends.map(s => s.text)).toEqual([LIMIT_WAKE, LIMIT_WAKE, LIMIT_WAKE])
})

test('broker.json limitWakeAtOnce sets the batch: 1 wakes one worker at a time', async ($, on) => {
  const { w, woken } = await limitWorld($, on, ['worker-3', 'worker-4'], { [`${DATA}/broker.json`]: { text: JSON.stringify({ version: 1, limitWakeAtOnce: 1 }), mtimeMs: OLD } })
  for (let i = 0; i < 10 && !woken().length; i++) await w.clock.advance(1_000)
  const first = await w.clock.now()
  await w.clock.advance(first + 25_000 - first)
  expect(woken()).toEqual(['worker-3'])
  for (let i = 0; i < 15 && woken().length < 2; i++) await w.clock.advance(1_000)
  expect(woken()).toEqual(['worker-3', 'worker-4'])
})

test('a worker stopped at the limit with an [อนุมัติ] question still open is not woken: that answer wakes it', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }, { agents: [AGENTS[0], WORKING_W3] })
  w.live.transcript = `${limitLine(NOW - 300_000, NOW - 120_000)}\n`
  await $.session.start(START)
  for (let i = 0; i < 10; i++) await w.clock.advance(10_000)
  expect(w.sends).toEqual([])
  expect(woke(w)).toEqual([])
  expect(eventsOfKind(w, 'limit.wake')).toEqual([])
  // Its row asks the owner, never promises a wake of its own.
  const ui = await $.ui.mount(pane('terminal'))
  const row = (await ui.findAll({ key: 'row-worker-3' }))[0]?.text ?? ''
  expect(row).toContain('รอคำตอบ')
  expect(row).not.toContain('จะปลุกเอง')
  await ui.unmount()
})

// Review of #988: a permission card waiting in the queue holds a limit wake as an [อนุมัติ] question does.
test('a worker stopped at the limit with a permission request waiting in the queue is not woken', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), ...request({ session: 'sess-w3', worker: 'worker-3' }) }, { agents: [AGENTS[0], WORKING_W3] })
  w.live.transcript = `${limitLine(NOW - 300_000, NOW - 120_000)}\n`
  await $.session.start(START)
  for (let i = 0; i < 10; i++) await w.clock.advance(10_000)
  expect(eventsOfKind(w, 'limit.wake')).toEqual([])
  expect(w.sends).toEqual([])
})

// Review of #988: a threads read that fails may hide an open [อนุมัติ] question, so no limit wake goes on it; the next
// complete read decides.
test('no limit wake goes while the thread listing fails: an open [อนุมัติ] it hides still holds the worker', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }, { agents: [AGENTS[0], WORKING_W3] })
  w.live.transcript = `${limitLine(NOW - 300_000, NOW - 120_000)}\n`
  w.live.failPaths.add(`${DATA}/domains/shop-demo/threads`)
  await $.session.start(START)
  for (let i = 0; i < 10; i++) await w.clock.advance(10_000)
  expect(eventsOfKind(w, 'limit.wake')).toEqual([])
  w.live.failPaths.clear()
  for (let i = 0; i < 5; i++) await w.clock.advance(10_000)
  expect(eventsOfKind(w, 'limit.wake')).toEqual([])
  expect(w.sends).toEqual([])
})

test('a limit wake held while the thread listing fails goes on the next complete read', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads() }, { agents: [AGENTS[0], WORKING_W3] })
  w.live.transcript = `${limitLine(NOW - 300_000, NOW - 120_000)}\n`
  w.live.failPaths.add(`${DATA}/domains/shop-demo/threads`)
  await $.session.start(START)
  for (let i = 0; i < 10; i++) await w.clock.advance(10_000)
  expect(eventsOfKind(w, 'limit.wake')).toEqual([])
  w.live.failPaths.clear()
  for (let i = 0; i < 10 && !eventsOfKind(w, 'limit.wake').length; i++) await w.clock.advance(1_000)
  expect(eventsOfKind(w, 'limit.wake').map(e => e.worker)).toEqual(['worker-3'])
})

test('a limit stop the pane cannot wake (no background worker) asks the owner; a woken one stays so after a reload', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads() }, { agents: [{ ...AGENTS[0]!, status: 'idle', state: 'done' }, IDLE_W3] })
  const reset = NOW - 120_000
  w.live.transcript = `${limitLine(NOW - 600_000, reset)}\n`
  // A wake this pane already sent for that reset, kept in the store before a reload.
  w.store.set('masterPaneLimitWoken', [`sess-w3\n${reset}`])
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'row-worker-2' }))[0]?.text).toContain(`⏸ หยุดที่ usage limit · รีเซ็ต ${clockTime(reset)} · กด ตอบ เพื่อสั่งให้ทำต่อ`)
  expect((await ui.findAll({ key: 'row-worker-3' }))[0]?.text).toContain(`⏸ หยุดที่ usage limit · รีเซ็ต ${clockTime(reset)} · ปลุกแล้วหลังรีเซ็ต`)
  await ui.unmount()
  for (let i = 0; i < 6; i++) await w.clock.advance(10_000)
  expect(woke(w)).toEqual([])
  expect(w.sends).toEqual([])
})

// A worker whose session changed (a restart, a resume under a new id) while workers.json keeps the old one: the real
// listing shows it under its own name and worktree with a new session id. Its row, its stall check and its last message
// follow that live session, found once per poll (session id, then name, then worktree).
const RESTARTED = REAL_WORKERS.find(x => x.name === 'worker-hhhhhh')!
const RESTARTED_ID = 'a0000099-0000-4000-8000-000000000099'
const restartedAgents = () => REAL_AGENTS.map(a => (a.name === RESTARTED.name ? { ...a, sessionId: RESTARTED_ID, id: RESTARTED_ID.slice(0, 8) } : a))
const realJournal = (session: string, lines: string[]) => ({ [`${DATA}/domains/onscope/journal/2026-11-06-${session}.md`]: { text: `${lines.join('\n')}\n`, mtimeMs: NOW - 30_000 } })

test('a worker whose session changed shows its live session: state and last message from the agent found by its name', async ($, on) => {
  const tree = (RESTARTED as unknown as { worktree: string }).worktree
  world(on, { ...realFiles(), ...realJournal(RESTARTED_ID, ['14:01 prompt  go', `14:02 edit    ${tree}/after-restart.md`, '14:05 stop    Picked up after the restart.']) }, { agents: restartedAgents() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const row = (await ui.findAll({ key: `row-${RESTARTED.name}` }))[0]?.text ?? ''
  expect(row).not.toContain('หยุดพัก')
  // The ON SCOPE strip counts the live session's edits too.
  expect((await ui.findAll({ key: 'onscope-strip' }))[0]?.text).toContain('after-restart.md')
  await ui.press({ key: 'view-l' })
  expect(await texts(ui)).toContain('Picked up after the restart.')
  await ui.unmount()
})

test('a worker whose session changed is still checked for a stall, under its live session', async ($, on) => {
  const list = REAL_WORKERS.map(x => (x.name === RESTARTED.name ? { ...x, started: new Date(NOW - 20 * 60_000).toISOString() } : x))
  const w = world(on, realFiles(list), { agents: restartedAgents() })
  await $.session.start(START)
  await w.clock.advance(1_000)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, RESTARTED.name)).toContain('⚠ ค้าง 20 นาที')
  expect(stallToasts(w).filter(t => t.includes(RESTARTED.name))).toHaveLength(1)
  // The slow read looked for the live session's transcript, not the registry's old one.
  expect(w.stats.some(p => p.endsWith(`/${RESTARTED_ID}.jsonl`))).toBe(true)
  await ui.unmount()
})

for (const [which, session] of [['live', RESTARTED_ID], ['old', RESTARTED.session]] as const) {
  test(`a request from the ${which} session of a moved worker is its pending card and holds its stall`, async ($, on) => {
    const list = REAL_WORKERS.map(x => (x.name === RESTARTED.name ? { ...x, started: new Date(NOW - 20 * 60_000).toISOString() } : x))
    const w = world(on, { ...realFiles(list), ...request({ session, worker: RESTARTED.name }) }, { agents: restartedAgents() })
    await $.session.start(START)
    await w.clock.advance(1_000)
    const ui = await $.ui.mount(pane('terminal'))
    const row = await rowOf(ui, RESTARTED.name)
    expect(row).not.toContain('ค้าง')
    expect(row).toContain('Bash') // the row's pending tool
    expect(stallToasts(w)).toEqual([])
    await ui.unmount()
  })
}

test('a moved worker stopped at the usage limit is read from its live transcript and woken after the reset under that live session', async ($, on) => {
  const tree = (RESTARTED as unknown as { worktree: string }).worktree
  const w = world(on, { ...realFiles(), ...CLAUDE_BIN }, { agents: restartedAgents().map(a => (a.name === RESTARTED.name ? { ...a, status: 'idle', state: 'blocked' } : a)) })
  const reset = NOW - 120_000
  w.live.transcript = `${limitLine(NOW - 600_000, reset)}\n`
  w.live.transcriptAt = { [`${CONFIG}/projects/${tree.replace(/[^A-Za-z0-9]/g, '-')}/${RESTARTED_ID}.jsonl`]: w.live.transcript }
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, RESTARTED.name)).toContain(`⏸ หยุดที่ usage limit · รีเซ็ต ${clockTime(reset)}`)
  expect(await rowOf(ui, RESTARTED.name)).not.toContain('กด ตอบ')
  await ui.unmount()
  for (let i = 0; i < 3; i++) await w.clock.advance(10_000)
  expect(w.live.wakes.map(x => [x[1], x.at(-1)])).toEqual([[RESTARTED_ID, LIMIT_WAKE]])
  expect(JSON.stringify(w.live.wakes)).not.toContain(RESTARTED.session)
})

test('the name and worktree fallbacks take only one background session that no other worker claims', () => {
  const [a, b, c] = REAL_WORKERS
  const listed = (x: RealAgent) => ({ ...x, sessionId: `${x.sessionId}-new` })
  const bg = REAL_AGENTS.filter(x => x.kind === 'background')
  const byName = (n: string) => bg.find(x => x.name === n)!
  // Its registry session wins; a changed one is found by name.
  const found = liveAgents(REAL_WORKERS, [...REAL_AGENTS.filter(x => x.name !== b!.name), listed(byName(b!.name))])
  expect(found.get(a!.name)?.sessionId).toBe(a!.session)
  expect(found.get(b!.name)?.sessionId).toBe(`${byName(b!.name).sessionId}-new`)
  // By worktree when the name changed too; an interactive claude in the worktree (the owner's own) is never taken.
  const renamed = { ...listed(byName(c!.name)), name: 'something-else' }
  const owner = { ...REAL_AGENTS.find(x => x.kind === 'interactive')!, cwd: (c as unknown as { worktree: string }).worktree, name: c!.name }
  expect(liveAgents([c!], [renamed]).get(c!.name)).toBe(renamed)
  expect(liveAgents([c!], [owner]).get(c!.name)).toBeUndefined()
  // Two candidates: none (a wrong row is worse than none); one another worker's session claims: not taken.
  expect(liveAgents([c!], [renamed, { ...renamed, sessionId: 'other' }]).get(c!.name)).toBeUndefined()
  expect(liveAgents([a!, { ...c!, session: 'gone' }], [{ ...byName(a!.name), name: c!.name }]).get(c!.name)).toBeUndefined()
  // Two workers on one worktree: the folder alone names neither.
  const twin = { ...c!, name: 'worker-twin', session: 'gone' }
  expect(liveAgents([c!, twin], [renamed]).size).toBe(0)
  // One listing, one result: the same listing and registry give back the same map.
  const listing = [renamed]
  expect(liveAgents([c!], listing)).toBe(liveAgents([{ ...c! }], listing))
})

// A worker resumed under a new session id while workers.json keeps its start-time one: the answer, the wake, the
// attach and the report's pid check go to the session the listing shows under its name, never the old id (a wake of
// that one starts a copy of the worker's history beside the running worker).
const MOVED = 'sess-w3-new'
const movedAgents = (o: Record<string, unknown> = {}) => [AGENTS[0], { ...AGENTS[1], sessionId: MOVED, id: 'a9', ...o }]
for (const [state, o] of [['idle', { status: 'idle', state: 'done' }], ['busy', {}]] as const) {
  test(`an answer to a ${state} worker resumed under a new session id reaches that live session`, async ($, on) => {
    const w = world(on, { ...workers(), ...asking('ใช้คลิปรีวิวเดิมหรือถ่ายใหม่? [คลิปเดิม | ถ่ายใหม่]') }, { agents: movedAgents(o), cmux: true })
    await $.session.start(START)
    const ui = await $.ui.mount(pane('terminal'))
    await ui.press({ key: 'ans-worker-3-1' })
    await ui.unmount()
    if (state === 'idle') expect(w.live.wakes.map(x => x[1])).toEqual([MOVED])
    else expect(w.sends.map(s => s.to)).toEqual([MOVED])
    // Never the registry's old id: no wake, stop or message names it.
    expect(JSON.stringify([w.live.wakes, w.sends])).not.toContain('"sess-w3"')
  })
}

test('a worker resumed under a new session id is opened to watch by its live job', async ($, on) => {
  const w = world(on, { ...workers(), ...threads() }, { agents: movedAgents(), cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'open-worker-3' })
  await ui.unmount()
  const argv = w.runs.find(r => r[0] === 'cmux' && r[1] === 'new-workspace') ?? []
  expect(argv[argv.indexOf('--command') + 1]).toMatch(/ attach 'a9'; exit$/)
})

// เปิด session's view goes when attach ends: its line ends with `; exit` (cmux closes a workspace whose shell exits),
// and a Terminal window is opened with --close (Terminal's default profile leaves a dead window). ปิด worker closes
// the cmux workspaces it opened, by the ref cmux printed, and only once the worker is stopped and out of the registry.
test('เปิด session in cmux exits with attach, and ปิด worker closes that workspace', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), ...withStatus('checkout', 'done') }, { agents: [AGENTS[0], IDLE_W3], cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'open-worker-3' })
  const argv = w.runs.find(r => r[0] === 'cmux' && r[1] === 'new-workspace') ?? []
  expect(argv[argv.indexOf('--command') + 1]).toBe("'/usr/local/bin/claude' attach 'a2'; exit")
  expect(w.runs.some(r => r[1] === 'close-workspace')).toBe(false)
  await ui.press({ key: 'end-worker-3' })
  await ui.unmount()
  const close = w.runs.findIndex(r => r[0] === 'cmux' && r[1] === 'close-workspace')
  expect(w.runs[close]).toEqual(['cmux', 'close-workspace', '--workspace', 'workspace:7', '--force'])
  expect(close).toBeGreaterThan(w.runs.findIndex(r => r[0] === 'node' && r.includes('--end')))
})

test('ปิด worker that could not stop the worker closes no workspace', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), ...withStatus('checkout', 'done') }, { agents: [AGENTS[0], AGENTS[1]], cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'open-worker-3' })
  await ui.press({ key: 'end-worker-3' })
  await ui.unmount()
  expect(w.toasts.at(-1)).toMatch(/ยังไม่ปิด worker-3/)
  expect(w.runs.some(r => r[1] === 'close-workspace')).toBe(false)
})

test('เปิด session refused by cmux opens a Terminal window that closes itself when attach ends', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads() }, { agents: [AGENTS[0], IDLE_W3], termOpen: 0 })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'open-worker-3' })
  await ui.unmount()
  const open = w.runs.find(r => r[0] === 'node' && r[2] === 'open') ?? []
  expect(open.slice(3)).toEqual(['/work/shop-demo-web-workers/worker-3', "'/usr/local/bin/claude' attach 'a2'", '--close'])
})

test('a report from a worker resumed under a new session id is kept: its pid is checked against its live session', async ($, on) => {
  const w = world(on, { ...workers(), ...threads() }, { agents: movedAgents() })
  await $.session.start(START)
  await $.session.receive(peer('worker-3', DONE))
  expect(stored(w).get('worker-3')?.text).toContain('https://github.com/acme/shop/pull/55')
  // A message under another worker's name from this pid still writes nothing.
  await $.session.receive(peer('worker-2', DONE, 12))
  expect(stored(w).has('worker-2')).toBe(false)
})

for (const [which, agents] of [
  ['an interactive session of its name', [AGENTS[0], { ...AGENTS[1], sessionId: MOVED, kind: 'interactive' }]],
  ['either of two background sessions of its name', [AGENTS[0], { ...AGENTS[1], sessionId: MOVED }, { ...AGENTS[1], sessionId: 'sess-w3-other', pid: 13 }]],
] as const) {
  test(`while a worker's registry session is not listed, ${which} writes no report`, async ($, on) => {
    const w = world(on, { ...workers(), ...threads() }, { agents })
    await $.session.start(START)
    await $.session.receive(peer('worker-3', DONE))
    await $.session.receive(peer('worker-3', DONE, 13))
    expect(stored(w).has('worker-3')).toBe(false)
  })
}

// worker.mjs runs through the master's shim D/bin/worker.mjs (the installed version, whatever this pane loaded with),
// and from the plugin root when there is no shim, or when the shim refuses with "onscope is not installed" (a dev
// checkout, no install recorded): then once more, from the plugin root.
const FROM_ROOT = (name: string) => new RegExp(`^/(?!fake-config/).+/skills/master/scripts/${name.replace('.', '\\.')}$`)
for (const [which, shim, notInstalled] of [['through the shim in the data folder', true, false], ['from the plugin root when no shim is there', false, false], ['from the plugin root when the shim says onscope is not installed', true, true]] as const) {
  test(`ผูก session runs worker.mjs ${which}`, async ($, on) => {
    const list = [{ name: 'worker-2', session: null, repo: 'shop-demo-api', worktree: CLONE, owns: null, thread: 'thread:refund-flow', started: new Date(NOW - 600_000).toISOString() }]
    const files = { ...workers(list as never), ...threads(), ...(shim ? { [`${DATA}/bin/worker.mjs`]: { text: '// shim', mtimeMs: NOW } } : {}) }
    const w = world(on, files, { agents: [{ ...AGENTS[0], name: 'worker-2' }] })
    w.live.notInstalled = notInstalled
    await $.session.start(START)
    const ui = await $.ui.mount(pane('terminal'))
    await ui.press({ key: 'bind-worker-2' })
    await ui.unmount()
    const binds = w.runs.filter(r => r[0] === 'node' && r.includes('--bind')).map(r => r[1])
    if (shim) expect(binds[0]).toBe(`${DATA}/bin/worker.mjs`)
    expect(binds).toHaveLength(shim && notInstalled ? 2 : 1)
    if (!shim || notInstalled) expect(binds.at(-1)).toMatch(FROM_ROOT('worker.mjs'))
  })
}

// openView's Terminal window: through the shim D/bin/terminal.mjs when it is there (a plugin update leaves this pane's
// own plugin root stale, and its folder may be gone), else, or when the shim finds no installed onscope, the plugin root's.
// A shim run cut off by its timeout may already have opened the window: nothing runs after it.
test('reopen\'s Terminal shim cut off by its timeout runs no second terminal.mjs', async ($, on) => {
  const w = world(on, { ...closedSession('/work/old'), [`${DATA}/bin/terminal.mjs`]: { text: '// shim', mtimeMs: NOW } }, { termOpen: 0 })
  w.live.shimHangs = true
  await $.session.start(START)
  await missPolls(w)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'reopen-thread:old' })
  await ui.unmount()
  expect(w.runs.filter(r => r[0] === 'node' && r[2] === 'open').map(r => r[1])).toEqual([`${DATA}/bin/terminal.mjs`])
})
for (const [which, shim, notInstalled] of [['through the shim', true, false], ['from the plugin root with no shim', false, false], ['from the plugin root when the shim finds no install', true, true]] as const) {
  test(`reopen's Terminal window runs terminal.mjs ${which}`, async ($, on) => {
    const w = world(on, { ...closedSession('/work/old'), ...(shim ? { [`${DATA}/bin/terminal.mjs`]: { text: '// shim', mtimeMs: NOW } } : {}) }, { termOpen: 0 })
    w.live.notInstalled = notInstalled
    await $.session.start(START)
    await missPolls(w)
    const ui = await $.ui.mount(pane('terminal'))
    await ui.press({ key: 'reopen-thread:old' })
    await ui.unmount()
    const opens = w.runs.filter(r => r[0] === 'node' && r[2] === 'open').map(r => r[1]!)
    if (shim) expect(opens[0]).toBe(`${DATA}/bin/terminal.mjs`)
    expect(opens).toHaveLength(shim && notInstalled ? 2 : 1)
    if (!shim || notInstalled) expect(opens.at(-1)).toMatch(FROM_ROOT('terminal.mjs'))
    expect(w.toasts.at(-1)).toMatch(/หน้าต่าง Terminal ใหม่/)
  })
}

// A worker resumed under a new session id that has since stopped: off the listing, so the listing cannot name its live
// id, and the registry still holds the start-time one, whose wake resumes the history from before the move. The pane
// remembers the last live id it listed for the worker (store key masterPaneLastLive) and wakes that one.
test('a moved worker that has since stopped is woken at its last live id, not the registry\'s old one', async ($, on) => {
  const w = world(on, { ...workers(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: movedAgents() })
  await $.session.start(START)
  await w.clock.advance(1_000)
  w.live.agents = [AGENTS[0]] // it stopped
  await w.clock.advance(6_000) // past the listing's cache
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  await ui.unmount()
  expect(w.live.wakes.map(x => x[1])).toEqual([MOVED])
  expect(JSON.stringify(w.live.wakes)).not.toContain('"sess-w3"')
  // Kept in the store, so a reloaded pane still knows it.
  expect(w.store.get('masterPaneLastLive')).toEqual([['worker-3', ['sess-w3', MOVED]]])
})

test('a remembered live id goes once the registry id is listed again, and is never used for another binding', async ($, on) => {
  const w = world(on, { ...workers(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: movedAgents() })
  await $.session.start(START)
  await w.clock.advance(6_000)
  expect(w.store.get('masterPaneLastLive')).toEqual([['worker-3', ['sess-w3', MOVED]]])
  w.live.agents = AGENTS // listed again under the registry's id: that is its live session now
  await w.clock.advance(6_000)
  expect(w.store.get('masterPaneLastLive')).toEqual([])
  // Moved again and stopped, then bound to another session (worker.mjs --bind): the memory of the old binding is not used.
  w.live.agents = movedAgents()
  await w.clock.advance(6_000)
  w.live.agents = [AGENTS[0]]
  await w.clock.advance(6_000)
  expect(w.store.get('masterPaneLastLive')).toEqual([['worker-3', ['sess-w3', MOVED]]])
  Object.assign(w.files, workers([
    { name: 'worker-2', kind: 'bg', session: 'sess-w2', repo: 'shop-demo-api', worktree: CLONE, owns: null, thread: 'thread:refund-flow', started: new Date(NOW - 600_000).toISOString() },
    { name: 'worker-3', kind: 'bg', session: 'sess-w3-bound', repo: 'shop-demo-web', worktree: '/work/shop-demo-web-workers/worker-3', owns: null, thread: 'thread:checkout', started: new Date(NOW - 1_800_000).toISOString() },
  ]))
  await w.clock.advance(1_000)
  expect(w.store.get('masterPaneLastLive')).toEqual([])
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  await ui.unmount()
  expect(w.live.wakes.map(x => x[1])).toEqual(['sess-w3-bound'])
})

// worker.mjs --wake reads the last live ids from D/last-live.json (the pane's store is its own): the pane writes the
// same pairs there whenever they change, whole (a temp file moved into place), so a moved worker stopped since is
// woken at its last live id by the master too (card 2026-11-11, #203).
test('the pane writes each moved worker\'s last live id to last-live.json for worker.mjs, and keeps it current', async ($, on) => {
  const w = world(on, { ...workers(), ...CLAUDE_BIN }, { agents: movedAgents() })
  await $.session.start(START)
  await w.clock.advance(6_000)
  const file = () => { const f = w.files[`${DATA}/last-live.json`]; return f && 'text' in f ? JSON.parse(f.text) : undefined }
  expect(file()).toEqual([['worker-3', ['sess-w3', MOVED]]])
  expect(Object.keys(w.files).filter(p => p.startsWith(`${DATA}/last-live.json.`))).toEqual([]) // no temp file left
  w.live.agents = AGENTS // listed again under the registry's id: forgotten, in the file too
  await w.clock.advance(6_000)
  expect(file()).toEqual([])
})

// code-review of #moved-wake: the file was written only when the pairs changed, so a pane that loaded them from its
// store (a pane opened after the upgrade, a reload) never wrote them, nor rewrote a file that differs.
test('pairs the pane loads from its store are written to last-live.json too, and a file that differs is rewritten', async ($, on) => {
  const w = world(on, { ...workers(), ...CLAUDE_BIN }, { agents: [AGENTS[0]] }) // worker-3 stopped since it moved
  w.store.set('masterPaneLastLive', [['worker-3', ['sess-w3', MOVED]]])
  await $.session.start(START)
  await w.clock.advance(1_000)
  const file = () => { const f = w.files[`${DATA}/last-live.json`]; return f && 'text' in f ? JSON.parse(f.text) : undefined }
  expect(file()).toEqual([['worker-3', ['sess-w3', MOVED]]])
  w.files[`${DATA}/last-live.json`] = { text: '[]', mtimeMs: NOW }
  await w.clock.advance(6_000)
  expect(file()).toEqual([['worker-3', ['sess-w3', MOVED]]])
})

// LATER card (from #192): a moved worker stopped since showed อ่านล่าสุด and the ล่าสุด summary of the registry's old
// session; the row reads the session it will be woken at (its last live id) as well.
test('the row of a moved worker that has since stopped reads its last live session: ล่าสุด and อ่านล่าสุด', async ($, on) => {
  const tree = '/work/shop-demo-web-workers/worker-3'
  const w = world(on, { ...workers(), ...threads(), ...CLAUDE_BIN, ...journal(MOVED, ['10:04 prompt  go', '10:06 stop    Finished the moved work.']) }, { agents: movedAgents() })
  await $.session.start(START)
  await w.clock.advance(1_000)
  w.live.agents = [AGENTS[0]] // it stopped
  await w.clock.advance(6_000)
  w.live.transcriptAt = { [`${CONFIG}/projects/${tree.replace(/[^A-Za-z0-9]/g, '-')}/${MOVED}.jsonl`]: JSON.stringify({ type: 'assistant', message: { id: 'm9', content: [{ type: 'text', text: 'said under the moved id' }] } }) }
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'view-l' })
  expect(await texts(ui)).toContain('Finished the moved work.')
  await ui.press({ key: 'view-m' })
  await ui.press({ key: 'last-worker-3' })
  expect(w.runs.filter(r => r[0] === '/usr/bin/tail').at(-1)?.at(-1)).toContain(`/${MOVED}.jsonl`)
  expect(await texts(ui)).toContain('said under the moved id')
  await ui.unmount()
})

// Two workers woken at once with the same answer: worker-2 moved (live id W2_MOVED; the registry says sess-w2) and
// stopped, and comes back while worker-3's wake looks for a copy. A registered worker's live id is never a suspect:
// before, only registry ids were exempt, so the moved worker-2 holding the same answer was stopped as worker-3's copy.
const W2_MOVED = 'sess-w2-new'
test('a wake\'s others are every other worker\'s session: by the registry, as listed now, and as last listed', () => {
  const reg = [{ name: 'a', kind: 'bg', session: 'a-old' }, { name: 'b', kind: 'bg', session: 'b-old' }, { name: 'c', kind: 'bg', session: null }]
  const moved = new Map<string, readonly [string, string]>()
  // a listed under a new id (found by its name): remembered, and one of b's others.
  const found = liveAgents(reg, [{ sessionId: 'a-new', name: 'a', kind: 'background' }])
  expect(remember(moved, reg, found)).toBe(true)
  expect(remember(moved, reg, found)).toBe(false)
  expect([...othersOf(reg, found, moved, 'b-old')].sort()).toEqual(['a-new', 'a-old'])
  // a stopped since: off the listing, still one of b's others by its last live id; never its own wake's other.
  const none = liveAgents(reg, [])
  expect(remember(moved, reg, none)).toBe(false)
  expect(lastLive(moved, reg[0]!)).toBe('a-new')
  expect([...othersOf(reg, none, moved, 'b-old')].sort()).toEqual(['a-new', 'a-old'])
  expect(othersOf(reg, none, moved, 'a-new').has('a-new')).toBe(false)
  // Forgotten when a leaves the registry.
  expect(remember(moved, reg.slice(1), none)).toBe(true)
  expect(moved.size).toBe(0)
})
test('a moved worker woken at the same time is never taken for another wake\'s copy', async ($, on) => {
  const w = world(on, { ...workers(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [{ ...AGENTS[0], sessionId: W2_MOVED, id: 'b7' }] })
  await $.session.start(START)
  await w.clock.advance(1_000)
  w.live.agents = []
  await w.clock.advance(6_000) // past the listing's cache: only the remembered id names worker-2 now
  w.live.wakeOut = 'resumed in the background\n'
  w.live.woken = { ...AGENTS[0], sessionId: W2_MOVED, id: 'b7', status: 'busy', state: 'working', startedAt: NOW + 3_600_000 }
  w.live.transcript = `${JSON.stringify({ type: 'user', timestamp: new Date(NOW + 3_600_000).toISOString(), message: { content: 'ถ่ายใหม่' } })}\n`
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  await ui.unmount()
  expect(w.live.wakes.map(x => x[1])).toEqual(['sess-w3'])
  expect(w.live.stops).toEqual([])
})

// LATER card 'heldThreads by live session': worker-3 runs under MOVED (found by its name) while the registry still
// says sess-w3. A thread its live session opens is its own: before, heldThreads matched the registry id only, so that
// thread's question was neither the worker's (no registry match) nor loose (its session's name is a registered
// worker's), and was never shown. Stopped since, it is matched by the last live id the pane listed for it.
test('a thread a worker opens under a moved session id asks as that worker, listed and stopped since', async ($, on) => {
  const extra = thread('thread:extra', 'more work', 'merge both PRs? [merge them | wait]').replace('session: sess-x', `session: ${MOVED}`)
  const w = world(on, { ...workers(), ...threads(), [`${DATA}/domains/shop-demo/threads/extra.md`]: { text: extra, mtimeMs: NOW - 60_000 } }, { agents: movedAgents({ status: 'idle', state: 'done' }), cmux: true })
  await $.session.start(START)
  const asks = async () => {
    const ui = await $.ui.mount(pane('terminal'))
    const all = (await texts(ui)).replace(/\s+/g, ' ')
    const keys = (await ui.findAll({ type: 'Button' })).map(b => b.key ?? '')
    await ui.unmount()
    return all.includes('merge both PRs?') && keys.some(k => k.startsWith('ans-worker-3') && k.endsWith('-0'))
  }
  expect(await asks()).toBe(true)
  w.live.agents = [AGENTS[0]]
  await w.clock.advance(6_000)
  expect(w.store.get('masterPaneLastLive')).toEqual([['worker-3', ['sess-w3', MOVED]]])
  expect(await asks()).toBe(true)
})

// #411: a quiet poll tick made about 25 engine calls (12 clock reads, 7 env reads, workers.json and last-live.json
// read again), each costly under load, so the tests that advance the clock over many ticks ran out of time. A quiet
// tick now reads the clock and env once each, and a file the data folder's listing shows unchanged is not read.
test('a quiet poll tick stays cheap in engine calls', async ($, on) => {
  const counts: Record<string, number> = {}
  const read: string[] = []
  let counting = false
  const counted = ((ch: string, h: (...a: unknown[]) => unknown) =>
    on(ch as never, ((...a: unknown[]) => {
      if (counting) {
        counts[ch] = (counts[ch] ?? 0) + 1
        if (ch === 'fs.read') read.push(String((a[1] as { path?: string } | undefined)?.path).replace(/^.*\//, ''))
      }
      return h(...a)
    }) as never)) as unknown as typeof on
  const w = world(counted, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), ...asking(ASK_PUSH), ...request() })
  await $.session.start(START)
  for (let i = 0; i < 5; i++) await w.clock.advance(1_000)
  const logged = eventsOf(w).length
  counting = true
  const N = 20
  for (let i = 0; i < N; i++) await w.clock.advance(1_000)
  counting = false
  // #889: a quiet tick costs one clock.now at its start and one in the log flush; each line it logs costs one more
  // (lib/events.ts note). Once seen at 44 on the developer Mac, never reproduced (40 in 6 runs at load 120-188): a
  // logged line fails here first and names itself.
  expect(eventsOf(w).slice(logged).map(e => e.kind)).toEqual([])
  const total = Object.values(counts).reduce((a, b) => a + b, 0)
  expect(total).toBeLessThanOrEqual(12 * N)
  expect(counts['clock.now'] ?? 0).toBeLessThanOrEqual(2 * N)
  expect(counts['env.get'] ?? 0).toBeLessThanOrEqual(N)
  expect(read.filter(f => f === 'workers.json' || f === 'last-live.json')).toEqual([])
})

// #420: the owner pressed one choice in the pane, then gave a newer answer for the same question through the master's
// chat; the kept press must not reach the worker after it.
test('a kept answer is never sent after a newer answer for the same question reached the worker through the master', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  // The master forwarded the owner's newer pick, naming the old one.
  w.live.transcript = `${peerEntry('ตอบ: push (final, supersedes ไม่ push)', NOW + 1_000)}\n`
  w.live.agents = [AGENTS[0], IDLE_W3]
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  expect(w.live.stops).toEqual([])
  expect(w.live.wakes).toEqual([])
  expect(eventsOfKind(w, 'delivery').filter(e => e.outcome === 'superseded')).toMatchObject([{ worker: 'worker-3', text: 'ไม่ push' }])
  expect(w.toasts.some(t => /ไม่ส่งคำตอบ "ไม่ push" ที่ค้างไว้ให้ worker-3 เพราะมีคำตอบใหม่กว่าถึงแล้ว/.test(t))).toBe(true)
  // Its question is open again, to answer anew if the owner wants.
  await ui.unmount()
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toContain('ยังไม่ถึง')
  await ui.unmount()
})

test('a kept answer is still sent when a later message names no other choice of its question', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  // "ไม่ push" holds the pressed "push" only; "pushed" is not the choice "push".
  w.live.transcript = `${peerEntry('the branch was pushed yesterday', NOW + 1_000)}\n`
  w.live.agents = [AGENTS[0], IDLE_W3]
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  expect(w.live.wakes).toEqual([['--resume', 'sess-w3', '--bg', 'push']])
  await ui.unmount()
})

test('a kept answer is never sent once its worker asked the question anew', async ($, on) => {
  const files = { ...BG_WORKERS(), ...CLAUDE_BIN, ...asks({ checkout: [ASK_PUSH, 1, [1]] }) }
  const w = world(on, files, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  await w.clock.advance(5_000)
  // The worker took the question out and asked it again: a new stamp, newer than the press.
  Object.assign(files, asks({ checkout: [ASK_PUSH, -1, [-1]] }))
  await w.clock.advance(60_000)
  w.live.agents = [AGENTS[0], IDLE_W3]
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  expect(w.live.wakes).toEqual([])
  expect(eventsOfKind(w, 'delivery').filter(e => e.outcome === 'asked again')).toMatchObject([{ worker: 'worker-3', text: 'ไม่ push' }])
  expect(w.toasts.some(t => /ไม่ส่งคำตอบ "ไม่ push" ที่ค้างไว้ให้ worker-3 เพราะคำถามถูกถามใหม่หลังกด/.test(t))).toBe(true)
  await ui.unmount()
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toContain('ยังไม่ถึง')
  await ui.unmount()
})

test('a kept answer is still sent when only waiting_at moved: a thread without stamps rewrote its line', async ($, on) => {
  const files = { ...BG_WORKERS(), ...CLAUDE_BIN, ...asks({ checkout: [ASK_PUSH, 1] }) }
  const w = world(on, files, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  await w.clock.advance(5_000)
  // The worker wrote its waiting line again (a note, another field): waiting_at is newer than the press, no stamp is.
  Object.assign(files, asks({ checkout: [ASK_PUSH, -1] }))
  await w.clock.advance(60_000)
  w.live.agents = [AGENTS[0], IDLE_W3]
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  expect(w.live.wakes.map(a => a.at(-1))).toEqual(['ไม่ push'])
  expect(eventsOfKind(w, 'delivery').filter(e => e.outcome === 'asked again')).toEqual([])
  await ui.unmount()
})

test('a kept answer sent later carries the time the owner pressed it, so the worker can order it', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [AGENTS[0]] })
  w.live.wakeOuts = [WAKE_FAILS]
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  await w.clock.advance(2_000)
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(w.live.wakes.map(a => a.at(-1))).toEqual(['ถ่ายใหม่', 'ถ่ายใหม่ (กดใน master pane เมื่อ 10:15)'])
  await ui.unmount()
})

// Master review of #443: a retry after midnight sends, and looks for, the words of the first try.
test('a kept answer tried before midnight is found by the words that went, not sent again after it', async ($, on) => {
  const before = new Date(2026, 9, 31, 23, 58).getTime()
  const said = 'ถ่ายใหม่ (กดใน master pane เมื่อ 23:58)'
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_CLIP) }, { agents: [AGENTS[0], IDLE_W3] })
  w.store.set('masterPaneAnswered', [['worker-3\nใช้คลิปรีวิวเดิมหรือถ่ายใหม่?', { text: 'ถ่ายใหม่', at: before, seen: false, queued: true, approval: false, others: ['คลิปเดิม'], choice: 'ถ่ายใหม่', said }]])
  // The first try's wake reached the worker before midnight; its result was lost.
  w.live.transcript = `${answerLine(said, before + 30_000)}\n`
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(w.live.wakes).toEqual([])
  expect(eventsOfKind(w, 'delivery').filter(e => e.outcome === 'already there')).toMatchObject([{ worker: 'worker-3', text: 'ถ่ายใหม่' }])
  await ui.unmount()
})

// Master review of #443: the pane's own answer to a question since closed is no newer answer for another one.
test('the pane\'s own earlier answer to a closed question never drops a kept answer to another', async ($, on) => {
  const OLD_BRANCH = 'ลบ branch เก่า? [ไม่ | ลบ]'
  const PUSH = '[อนุมัติ] push branch ขึ้น origin? [อนุมัติ | ไม่]'
  const files = { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), [CHECKOUT]: { text: inSet(OLD_BRANCH, SET, NOW - 60_000), mtimeMs: NOW - 60_000 } }
  const w = world(on, files, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' }) // "ไม่" to the old branch, asked alone: a message at once
  const [mine] = sends(w)
  expect(mine).toBe('ไม่')
  await ui.unmount()
  // Before the worker reads it, it asks for the push too; the owner อนุมัติ it, held for the busy worker.
  files[CHECKOUT] = { text: inSet(`${OLD_BRANCH} ;; ${PUSH}`, SET, NOW - 60_000), mtimeMs: NOW + 1_000 }
  await w.clock.advance(5_000)
  ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1-0' })
  // The worker reads the pane's "ไม่" after the push was pressed, and closes that question.
  w.live.transcript = `${peerEntry(mine!, NOW + 6_000)}\n`
  files[CHECKOUT] = { text: inSet(PUSH, SET, NOW - 60_000), mtimeMs: NOW + 7_000 }
  await w.clock.advance(5_000)
  w.live.agents = [AGENTS[0], IDLE_W3]
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  expect(eventsOfKind(w, 'delivery').filter(e => e.outcome === 'superseded')).toEqual([])
  expect(w.live.wakes.map(a => a.at(-1))).toEqual(['push branch ขึ้น origin? → อนุมัติ'])
  await ui.unmount()
})

const ASK_MERGE = '[อนุมัติ] merge PR #9? [merge | รอก่อน]'
// Master review of #443: one question of a kept set asked anew drops the whole set, told once.
test('a kept set is never sent once one of its questions is asked anew, and the owner is told once', async ($, on) => {
  const files = { ...BG_WORKERS(), ...CLAUDE_BIN, ...asks({ checkout: [`${ASK_PUSH} ;; ${ASK_MERGE}`, 1, [1, 1]] }) }
  const w = world(on, files, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  await ui.press({ key: 'ans-worker-3-1-1' })
  await w.clock.advance(5_000)
  Object.assign(files, asks({ checkout: [`${ASK_PUSH} ;; ${ASK_MERGE}`, -1, [-1, 1]] }))
  await w.clock.advance(60_000)
  w.live.agents = [AGENTS[0], IDLE_W3]
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  expect(w.live.wakes).toEqual([])
  expect(eventsOfKind(w, 'delivery').filter(e => e.outcome === 'asked again')).toHaveLength(1)
  expect(w.toasts.filter(t => /เพราะคำถามถูกถามใหม่หลังกด/.test(t))).toHaveLength(1)
  await ui.unmount()
})

// Review of #443: a stamp map.mjs could not have written (unreadable) leaves its question unstamped, so a rewrite of the
// line (waiting_at moves) never reads as that question asked anew: the kept set still goes.
test('a question whose own stamp is unreadable is never asked anew by a rewrite: the kept set still goes', async ($, on) => {
  const junk = (f: Record<string, { text: string; mtimeMs: number }>) => {
    const t = f[CHECKOUT]!
    return { [CHECKOUT]: { ...t, text: t.text.replace(/^(waiting_stamps: \S+ ;; )\S+$/m, '$1junk') } }
  }
  const files = { ...BG_WORKERS(), ...CLAUDE_BIN, ...asks({ checkout: [`${ASK_PUSH} ;; ${ASK_MERGE}`, 1, [1, 1]] }) }
  Object.assign(files, junk(files))
  expect(files[CHECKOUT]!.text).toMatch(/^waiting_stamps: \S+ ;; junk$/m)
  const w = world(on, files, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  await ui.press({ key: 'ans-worker-3-1-1' })
  await w.clock.advance(5_000)
  // The worker writes its line again (a note, a status): waiting_at moves past the presses, its stamps stay.
  const again = { ...asks({ checkout: [`${ASK_PUSH} ;; ${ASK_MERGE}`, -1, [1, 1]] }) }
  Object.assign(files, junk(again))
  await w.clock.advance(60_000)
  w.live.agents = [AGENTS[0], IDLE_W3]
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  expect(eventsOfKind(w, 'delivery').filter(e => e.outcome === 'asked again')).toEqual([])
  expect(w.live.wakes).toHaveLength(1)
  await ui.unmount()
})

// Master review of #443: a set with a newer answer for only one of its questions still goes, whole.
test('a kept set is still sent when a newer answer reached only one of its questions', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(`${ASK_PUSH} ;; ${ASK_MERGE}`) }, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  await ui.press({ key: 'ans-worker-3-1-1' })
  await w.clock.advance(15_000)
  // After both presses (kept at NOW + 10 s): "push" answers the first question anew; the second has no newer answer.
  w.live.transcript = `${peerEntry('ตอบ: push', NOW + 20_000)}\n`
  w.live.agents = [AGENTS[0], IDLE_W3]
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  expect(eventsOfKind(w, 'delivery').filter(e => e.outcome === 'superseded')).toEqual([])
  expect(w.live.wakes).toHaveLength(1)
  await ui.unmount()
})

// #425: an [อนุมัติ] question the owner answered in the master chat (worker.mjs --approve recorded it) closes in the pane
// at once, read-only, so one decision is never answered twice. A record of the same words before this ask, or from
// another worker, closes nothing.
test('an approval answered in the master chat closes its pane row at once, read-only; an older or other record does not', async ($, on) => {
  const files: Record<string, { text: string; mtimeMs: number }> = { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }
  const rec = (worker: string, at: number) => JSON.stringify({ at: iso(at), worker, id: 'a-00000000', kind: 'question', what: ASK_PUSH, decision: 'allow', choice: 'push', by: 'owner', via: 'master', master: 'sess-master' })
  const w = world(on, files, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await label(ui, 'ans-worker-3-0')).toBe('push')
  files[`${DATA}/approvals.jsonl`] = { text: `${rec('worker-2', NOW + 1_000)}\n${rec('worker-3', NOW - 2 * 60 * 60 * 1000)}\n`, mtimeMs: NOW + 1_000 }
  await w.clock.advance(5_000)
  expect(await label(ui, 'ans-worker-3-0')).toBe('push')
  expect(await texts(ui)).not.toMatch(/ตอบแล้วใน chat ของ master/)
  files[`${DATA}/approvals.jsonl`] = { text: `${files[`${DATA}/approvals.jsonl`]!.text}${rec('worker-3', NOW + 6_000)}\n`, mtimeMs: NOW + 6_000 }
  await w.clock.advance(5_000)
  expect(await label(ui, 'ans-worker-3-0')).toBeUndefined()
  expect(await label(ui, 'ans-worker-3-no')).toBeUndefined()
  expect(await texts(ui)).toMatch(/✓ ตอบแล้วใน chat ของ master: อนุมัติ "push" \(\d\d:\d\d\) รอ worker-3 รับ/)
  expect(w.live.wakes).toEqual([])
  await ui.unmount()
})

// #425 in a set: the approval decided in the chat counts as answered there, so the set's other question is sent at its
// own press, alone, never held for a row with no buttons and never carrying the approval a second time.
test('a set whose approval was answered in the master chat sends its other question at once, without the approval', async ($, on) => {
  const files: Record<string, { text: string; mtimeMs: number }> = { ...workers(), ...asking(`${ASK_PUSH} ;; ${ASK_CLIP}`) }
  files[`${DATA}/approvals.jsonl`] = { text: `${JSON.stringify({ at: iso(NOW + 1_000), worker: 'worker-3', id: 'a-00000000', kind: 'question', what: ASK_PUSH, decision: 'allow', choice: 'push', by: 'owner', via: 'master', master: 'sess-master' })}\n`, mtimeMs: NOW + 1_000 }
  const w = world(on, files, { agents: [AGENTS[0]] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await w.clock.advance(5_000)
  expect(await texts(ui)).toMatch(/ตอบแล้วใน chat ของ master/)
  await ui.press({ key: 'ans-worker-3-1-1' })
  await w.clock.advance(2_000)
  expect(eventsOfKind(w, 'answer.held')).toEqual([])
  expect(sends(w)).toHaveLength(1)
  expect(sends(w)[0]).toContain('ถ่ายใหม่')
  expect(sends(w)[0]).not.toContain('push')
  await ui.unmount()
})

// pane-approvals-batch (1), #425: twins (one approval two workers ask) lose their buttons only once every one is
// decided; with one decided in the master chat, a press answers only the other, never the decided one a second time.
test('a twin decided in the master chat keeps the buttons for the other twin, and a press answers only that one', async ($, on) => {
  const REFUND = `${DATA}/domains/shop-demo/threads/refund-flow.md`
  const rec = (worker: string, at: number) => JSON.stringify({ at: iso(at), worker, id: 'a-00000000', kind: 'question', what: ASK_PUSH, decision: 'allow', choice: 'push', by: 'owner', via: 'master', master: 'sess-master' })
  const files: Record<string, { text: string; mtimeMs: number }> = {
    ...workers(), ...threads(),
    [REFUND]: { text: thread('thread:refund-flow', 'admin approves a refund in one click', ASK_PUSH), mtimeMs: NOW - 60_000 },
    [CHECKOUT]: { text: thread('thread:checkout', 'new checkout page', ASK_PUSH), mtimeMs: NOW - 60_000 },
  }
  const w = world(on, files, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const answer = async () => (await ui.findAll({ type: 'Button' })).map(b => b.key ?? '').find(k => /^ans-worker-\d-0$/.test(k))
  expect(await answer()).toBeDefined()
  for (const [worker, at] of [['worker-3', NOW + 1_000], ['worker-2', NOW + 6_000]] as const) {
    files[`${DATA}/approvals.jsonl`] = { text: `${rec(worker, at)}\n`, mtimeMs: at }
    await w.clock.advance(5_000)
    const other = worker === 'worker-3' ? 'worker-2' : 'worker-3'
    expect(await texts(ui)).toContain(`ตอบแล้วใน chat ของ master: ${worker} กดที่นี่ตอบเฉพาะ ${other}`)
    expect(await answer()).toBeDefined()
  }
  await ui.press({ key: (await answer())! })
  expect(((w.store.get('masterPaneAnswered') ?? []) as [string, unknown][]).map(([k]) => k.split('\n')[0])).toEqual(['worker-3'])
  expect(sends(w)).toHaveLength(1)
  await ui.unmount()
})

test('twins both decided in the master chat lose their buttons', async ($, on) => {
  const REFUND = `${DATA}/domains/shop-demo/threads/refund-flow.md`
  const rec = (worker: string) => JSON.stringify({ at: iso(NOW + 1_000), worker, id: 'a-00000000', kind: 'question', what: ASK_PUSH, decision: 'allow', choice: 'push', by: 'owner', via: 'master', master: 'sess-master' })
  const files: Record<string, { text: string; mtimeMs: number }> = {
    ...workers(), ...threads(),
    [REFUND]: { text: thread('thread:refund-flow', 'admin approves a refund in one click', ASK_PUSH), mtimeMs: NOW - 60_000 },
    [CHECKOUT]: { text: thread('thread:checkout', 'new checkout page', ASK_PUSH), mtimeMs: NOW - 60_000 },
    [`${DATA}/approvals.jsonl`]: { text: `${rec('worker-2')}\n${rec('worker-3')}\n`, mtimeMs: NOW + 1_000 },
  }
  const w = world(on, files, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await w.clock.advance(5_000)
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key ?? '').filter(k => /^ans-worker-\d-/.test(k))).toEqual([])
  expect(await texts(ui)).toMatch(/✓ ตอบแล้วใน chat ของ master: อนุมัติ "push"/)
  await ui.unmount()
})

// pane-approvals-batch (3), #425: --approve recorded the owner's yes but could not wake the worker (a wake line after
// the record). The row offers ส่งซ้ำ of the recorded words, never the answer buttons again; a wake line of an older
// record marks nothing.
test('a chat decision whose wake failed offers ส่งซ้ำ of its recorded words, never a new answer', async ($, on) => {
  const RECORDED = 'Approval from the owner, given in the master chat and recorded by worker.mjs --approve at x, id a-00000000 (check it: node w --approved worker-3 a-00000000):\n\npush branch ขึ้น origin? [push | ไม่ push] → push'
  const rec = (at: number) => JSON.stringify({ at: iso(at), worker: 'worker-3', id: 'a-00000000', kind: 'question', what: ASK_PUSH, decision: 'allow', choice: 'push', by: 'owner', via: 'master', master: 'sess-master' })
  const wake = (of: number) => JSON.stringify({ at: iso(of + 500), worker: 'worker-3', kind: 'wake', of: iso(of), what: ASK_PUSH, why: 'could not wake worker-3', text: RECORDED })
  const files: Record<string, { text: string; mtimeMs: number }> = { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }
  files[`${DATA}/approvals.jsonl`] = { text: `${wake(NOW + 1_000)}\n${rec(NOW + 2_000)}\n`, mtimeMs: NOW + 2_000 }
  const w = world(on, files, { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await w.clock.advance(5_000)
  expect(await label(ui, 'resend-chat-worker-3')).toBeUndefined()
  files[`${DATA}/approvals.jsonl`] = { text: `${files[`${DATA}/approvals.jsonl`]!.text}${wake(NOW + 2_000)}\n`, mtimeMs: NOW + 6_000 }
  await w.clock.advance(5_000)
  expect(await texts(ui)).toMatch(/⚠ ตอบแล้วใน chat ของ master: อนุมัติ "push" \(\d\d:\d\d\) แต่ปลุก worker-3 ไม่สำเร็จ/)
  expect(await label(ui, 'resend-chat-worker-3')).toBe('ส่งซ้ำ')
  expect(await label(ui, 'ans-worker-3-0')).toBeUndefined()
  await ui.press({ key: 'resend-chat-worker-3' })
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  expect(woke(w)).toEqual([RECORDED])
  expect(await label(ui, 'ans-worker-3-0')).toBeUndefined()
  await ui.unmount()
})

// Past the hour --approved refuses a master record, so a wake that never landed leaves the question open: no ส่งซ้ำ of
// words the worker cannot check, the answer buttons back.
test('a chat decision whose wake failed over an hour ago offers the buttons again, not ส่งซ้ำ', async ($, on) => {
  // A stamped ask, so the record counts for that ask with no hour of its own; only the failed wake ends it.
  const at = NOW - 3_700_000
  const rec = JSON.stringify({ at: iso(at), worker: 'worker-3', id: 'a-00000000', kind: 'question', what: ASK_PUSH, decision: 'allow', choice: 'push', by: 'owner', via: 'master', master: 'sess-master' })
  const wake = JSON.stringify({ at: iso(at + 500), worker: 'worker-3', kind: 'wake', of: iso(at), what: ASK_PUSH, why: 'could not wake worker-3', text: 'Approval from the owner … → push' })
  const files: Record<string, { text: string; mtimeMs: number }> = { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }
  files[CHECKOUT] = { text: thread('thread:checkout', 'new checkout page', ASK_PUSH).replace('waiting_on_owner:', `waiting_at: ${iso(NOW - 4_000_000)}\nwaiting_stamps: ${iso(NOW - 4_000_000)}\nwaiting_on_owner:`), mtimeMs: NOW - 60_000 }
  files[`${DATA}/approvals.jsonl`] = { text: `${rec}\n`, mtimeMs: at }
  const w = world(on, files, { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await w.clock.advance(5_000)
  // Delivered (no wake line): the record stands past the hour, as before.
  expect(await label(ui, 'ans-worker-3-0')).toBeUndefined()
  files[`${DATA}/approvals.jsonl`] = { text: `${rec}\n${wake}\n`, mtimeMs: NOW + 6_000 }
  await w.clock.advance(5_000)
  expect(await label(ui, 'resend-chat-worker-3')).toBeUndefined()
  expect(await label(ui, 'ans-worker-3-0')).toBeDefined()
  await ui.unmount()
})

// Twins: each twin's own failed wake shows on the row with its own ส่งซ้ำ, sending only that twin's recorded words.
test('a twin whose chat decision could not be delivered gets its own ส่งซ้ำ on the row', async ($, on) => {
  const REFUND = `${DATA}/domains/shop-demo/threads/refund-flow.md`
  const rec = (worker: string) => JSON.stringify({ at: iso(NOW + 1_000), worker, id: 'a-00000000', kind: 'question', what: ASK_PUSH, decision: 'allow', choice: 'push', by: 'owner', via: 'master', master: 'sess-master' })
  const wake = JSON.stringify({ at: iso(NOW + 1_500), worker: 'worker-3', kind: 'wake', of: iso(NOW + 1_000), what: ASK_PUSH, why: 'could not wake worker-3', text: 'words for worker-3' })
  const files: Record<string, { text: string; mtimeMs: number }> = {
    ...workers(), ...threads(),
    [REFUND]: { text: thread('thread:refund-flow', 'admin approves a refund in one click', ASK_PUSH), mtimeMs: NOW - 60_000 },
    [CHECKOUT]: { text: thread('thread:checkout', 'new checkout page', ASK_PUSH), mtimeMs: NOW - 60_000 },
    [`${DATA}/approvals.jsonl`]: { text: `${rec('worker-2')}\n${rec('worker-3')}\n${wake}\n`, mtimeMs: NOW + 1_500 },
  }
  const w = world(on, files, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await w.clock.advance(5_000)
  expect(await texts(ui)).toMatch(/⚠ ตอบแล้วใน chat ของ master: อนุมัติ "push" \(\d\d:\d\d\) แต่ปลุก worker-3 ไม่สำเร็จ/)
  expect(await texts(ui)).not.toMatch(/แต่ปลุก worker-2 ไม่สำเร็จ/)
  const keys = (await ui.findAll({ type: 'Button' })).map(b => b.key ?? '')
  expect(keys.filter(k => k.startsWith('resend-chat-'))).toHaveLength(1)
  expect(keys.filter(k => /^ans-worker-\d-/.test(k))).toEqual([])
  await ui.unmount()
})

// #457: two live masters write one pane-events.jsonl, so the heartbeat names its master's session; pane-watch.mjs
// reads only its own master's stamps.
test("the pane's poll.start and poll.alive carry its master's session id", async ($, on) => {
  const w = world(on, { ...workers(), ...asking(ASK_CLIP) })
  await $.session.start(START)
  await w.clock.advance(2_000)
  expect(eventsOfKind(w, 'poll.start')).toMatchObject([{ by: 'session.start', master: 'sess-master' }])
  expect(eventsOfKind(w, 'poll.alive')).toMatchObject([{ master: 'sess-master' }])
})

// #457 review: a /clear or /resume goes on under another id with no new poll.start; the next tick stamps it at once,
// not ALIVE_MS later, so pane-watch finds this master's id before its grace ends.
// Master review of #464: the id is read at each tick, so a session.end seen before the id moves stamps no old id.
test('a master that goes on under another id writes poll.alive with the new id at the next tick', async ($, on) => {
  const w = world(on, { ...workers(), ...asking(ASK_CLIP) })
  await $.session.start(START)
  await w.clock.advance(2_000)
  expect(eventsOfKind(w, 'poll.alive')).toMatchObject([{ master: 'sess-master' }])
  await $.session.end({ sessionId: 'sess-master', reason: 'clear', resume: { id: 'sess-master' } })
  await w.clock.advance(2_000)
  expect(eventsOfKind(w, 'poll.alive')).toHaveLength(1) // ended, id not moved yet: nothing to stamp
  w.self.id = 'sess-master-2'
  await w.clock.advance(2_000)
  expect(eventsOfKind(w, 'poll.alive')).toMatchObject([{ master: 'sess-master' }, { master: 'sess-master-2' }])
})

// #778 (#771 review): a tick whose session id read gives nothing keeps the last stamp: no poll.alive without a master,
// which pane-watch would read as another master's line.
test('a tick that cannot read the session id writes no unstamped poll.alive', async ($, on) => {
  const w = world(on, { ...workers(), ...asking(ASK_CLIP) })
  await $.session.start(START)
  await w.clock.advance(2_000)
  expect(eventsOfKind(w, 'poll.alive')).toMatchObject([{ master: 'sess-master' }])
  w.self.id = undefined as never
  for (let i = 0; i < 3; i++) await w.clock.advance(2_000)
  expect(eventsOfKind(w, 'poll.alive').map(e => e.master)).toEqual(['sess-master'])
})

// #697: a held worker's background shell that used no CPU and wrote nothing for the stall limit is named hung on the
// kept answer's item, with หยุด shell แล้วส่ง recommended; nothing is stopped or killed without the press.
test('a held worker\'s background shell with no CPU and no new output for the stall limit is shown hung, never killed', { mockedBudgetMs: 6 * 60_000 }, async ($, on) => {
  const out = '/private/tmp/claude-501/-work-demo/sess-w3/tasks/b1.output'
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH), ...sessionFile('shell'), ...STALL_1, [out]: { text: 'waiting\n', mtimeMs: NOW - 60_000 } }, { agents: [AGENTS[0], SHELL_W3] })
  const sh = "/bin/zsh -c source /Users/owner/.claude/shell-snapshots/snapshot-zsh-1.sh && eval 'until grep -q x y; do sleep 3; done'"
  const tree = (cpu: string) => [psLine(12, 1, 12, 'claude bg-spare --bg-spare /tmp/x.sock'), psLine(30001, 12, 30001, sh, cpu), psLine(30002, 30001, 30001, 'sleep 3')].join('\n')
  w.live.tree = tree('0:00.40')
  w.live.outs = { 30001: out }
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  for (let i = 0; i < 3; i++) await w.clock.advance(60_000)
  await ui.unmount()
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toMatch(/⚠ hung: ไม่มี CPU และไม่มี output ใหม่มา \d+ นาที แนะนำ หยุด shell แล้วส่ง/)
  expect(await label(ui, 'stopshell-worker-3')).toBe('หยุด shell แล้วส่ง (แนะนำ)')
  expect(eventsOfKind(w, 'shell.hung')).toMatchObject([{ worker: 'worker-3', pid: 12, shells: [30001] }])
  expect(w.live.kills).toEqual([])
  expect(w.live.stops).toEqual([])
  // An lsof that times out leaves the look as it was: still hung, its clock not started again.
  w.live.lsofFails = true
  await w.clock.advance(60_000)
  w.live.lsofFails = false
  await ui.unmount()
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toMatch(/⚠ hung: ไม่มี CPU และไม่มี output ใหม่มา \d+ นาที/)
  // Its tree uses CPU again at each look: no longer hung.
  for (let i = 1; i <= 2; i++) (w.live.tree = tree(`0:0${i}.10`)), await w.clock.advance(60_000)
  await ui.unmount()
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toContain('hung:')
  expect(await label(ui, 'stopshell-worker-3')).toBe('หยุด shell แล้วส่ง')
  expect(w.live.kills).toEqual([])
  await ui.unmount()
})

test('a shell whose output file cannot be read is never shown hung', { mockedBudgetMs: 6 * 60_000 }, async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH), ...sessionFile('shell'), ...STALL_1 }, { agents: [AGENTS[0], SHELL_W3] })
  const sh = "/bin/zsh -c source /Users/owner/.claude/shell-snapshots/snapshot-zsh-1.sh && eval 'sleep 900'"
  w.live.tree = [psLine(12, 1, 12, 'claude bg-spare --bg-spare /tmp/x.sock'), psLine(30001, 12, 30001, sh)].join('\n')
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  for (let i = 0; i < 4; i++) await w.clock.advance(60_000)
  await ui.unmount()
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toContain('shell เบื้องหลัง')
  expect(await texts(ui)).not.toContain('hung:')
  await ui.unmount()
})

// #742: a worker whose last tool call was cancelled by Claude Code (a connector that connected late), with no approval
// in the queue, shows one row sign naming the fix; no chat line, no toast, nothing stopped.
const toolUse = (id: string, at: number, name = 'Bash') => JSON.stringify({ type: 'assistant', timestamp: iso(at), message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input: { command: 'npm test' } }] } })
const toolResult = (id: string, at: number, text: string) => JSON.stringify({ type: 'user', timestamp: iso(at), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text, is_error: true }] } })
const CANCEL = "The user doesn't want to take this action right now. STOP what you are doing and wait for the user to tell you how to proceed."

test('a worker whose last tool call was refused with no approval queued shows one row sign with the fix', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads() }, { agents: [AGENTS[0], IDLE_W3] })
  w.live.transcript = `${toolUse('toolu_1', NOW - 120_000)}\n${toolResult('toolu_1', NOW - 119_000, 'ok')}\n${toolUse('toolu_2', NOW - 60_000)}\n${toolResult('toolu_2', NOW - 59_000, CANCEL)}\n`
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const row = (await ui.findAll({ key: 'row-worker-3' }))[0]?.text ?? ''
  expect(row).toContain('⚠ tool call ล่าสุด (Bash) ถูกยกเลิก ไม่มีคำขออนุมัติค้าง (ถ้าไม่ใช่คุณกดยกเลิก) · แก้: worker.mjs --wake worker-3 (ยังเปิดอยู่: ส่ง nudge ที่มันพิมพ์)')
  await w.clock.advance(1_000) // the event log is written by the poll
  // The world's one transcript is every worker's: worker-3's event is noted once.
  expect(eventsOfKind(w, 'refused.seen').filter(e => e.worker === 'worker-3')).toMatchObject([{ session: 'sess-w3', tool: 'Bash' }])
  expect(w.sends).toEqual([])
  expect(w.toasts.filter(t => t.includes('worker-3'))).toEqual([])
  expect(w.live.stops).toEqual([])
  expect(w.live.wakes).toEqual([])
  await ui.unmount()
})

const OLD_CANCEL = `${toolUse('toolu_2', NOW - 3 * 86_400_000)}\n${toolResult('toolu_2', NOW - 3 * 86_400_000 + 1_000, CANCEL)}\n`
for (const [why, files, agents] of [
  ['done', () => withStatus('checkout', 'done'), [AGENTS[0], IDLE_W3]],
  ['parked', () => withStatus('checkout', 'parked'), [AGENTS[0], IDLE_W3]],
  ['ended', () => ({}), [AGENTS[0], { ...IDLE_W3, status: undefined, pid: undefined }]],
  ['unlisted', () => ({}), [AGENTS[0]]],
] as const) {
  test(`worker-3 ${why}: no refusal sign: its old last call stays for good`, async ($, on) => {
    const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), ...files() }, { agents })
    w.live.transcript = OLD_CANCEL
    await $.session.start(START)
    const ui = await $.ui.mount(pane('terminal'))
    expect((await ui.findAll({ key: 'row-worker-3' }))[0]?.text ?? '').not.toContain('ถูกยกเลิก')
    await ui.unmount()
  })
}

test('a busy worker shows no refusal sign: it is past the refused call', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads() }, { agents: [AGENTS[0], BUSY_W3] })
  w.live.transcript = `${toolUse('toolu_2', NOW - 60_000)}\n${toolResult('toolu_2', NOW - 59_000, CANCEL)}\n`
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'row-worker-3' }))[0]?.text ?? '').not.toContain("ถูกยกเลิก ไม่มีคำขออนุมัติ")
  await ui.unmount()
})

test('a refused call followed by a later call shows no refusal sign', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads() }, { agents: [AGENTS[0], IDLE_W3] })
  w.live.transcript = `${toolUse('toolu_2', NOW - 60_000)}\n${toolResult('toolu_2', NOW - 59_000, CANCEL)}\n${toolUse('toolu_3', NOW - 30_000)}\n${toolResult('toolu_3', NOW - 29_000, 'done')}\n`
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'row-worker-3' }))[0]?.text ?? '').not.toContain('ถูกยกเลิก')
  await ui.unmount()
})

test('a refused call with its approval still in the queue shows the approval, not the refusal sign', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), ...request({ session: 'sess-w3', worker: 'worker-3', cwd: '/work/shop-demo-web-workers/worker-3', input: { command: 'git push' } }) }, { agents: [AGENTS[0], IDLE_W3] })
  w.live.transcript = `${toolUse('toolu_2', NOW - 60_000)}\n${toolResult('toolu_2', NOW - 59_000, CANCEL)}\n`
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const row = (await ui.findAll({ key: 'row-worker-3' }))[0]?.text ?? ''
  expect(row).toContain('รออนุมัติ: Bash')
  expect(row).not.toContain('ถูกยกเลิก')
  await ui.unmount()
})

// #1027 item 3: a clock set back an hour moves the batch mark to now (limitPass), so the next batch starts after the
// 30 s gap from the set-back. Were the mark left in the future, limitWakesNow would clamp `since` to 0 until the clock
// caught up: the next batch would wait the hour and 30 s out.
test('a clock set back an hour moves the limit batch mark to now: the next batch starts 30 s on, not after the set-back', { mockedBudgetMs: 3 * 60_000 }, async ($, on) => {
  const { w, woken } = await limitWorld($, on, ['worker-3', 'worker-4', 'worker-5'], { [`${DATA}/broker.json`]: { text: JSON.stringify({ version: 1, limitWakeAtOnce: 1 }), mtimeMs: OLD } }, NOW - 2 * 3_600_000) // reset two hours past: still past after the set-back
  for (let i = 0; i < 10 && !woken().length; i++) await w.clock.advance(1_000)
  expect(woken()).toEqual(['worker-3'])
  const back = (await w.clock.now()) - 3_600_000
  w.live.skew = 3_600_000
  // Inside the gap from the set-back: none more.
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  expect(woken()).toEqual(['worker-3'])
  for (let i = 0; i < 6 && woken().length < 2; i++) await w.clock.advance(5_000)
  expect(woken()).toEqual(['worker-3', 'worker-4'])
  expect((await w.clock.now()) - w.live.skew - back).toBeLessThan(60_000)
})

// #1027 item 6: the retry time of a wake not delivered, and the transcript's re-read time, were kept as they stood
// after a clock set back, so both waited out the whole set-back. They run from the new time (like the batch mark).
test('a clock set back an hour: a limit wake not delivered is tried again about 30 s on, not after the set-back', { mockedBudgetMs: 3 * 60_000 }, async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads() }, { agents: [AGENTS[0], WORKING_W3], undelivered: true })
  w.live.transcript = `${limitLine(NOW - 2 * 3_600_000 - 180_000, NOW - 2 * 3_600_000)}\n`
  await $.session.start(START)
  for (let i = 0; i < 10 && !eventsOfKind(w, 'limit.wake').length; i++) await w.clock.advance(1_000)
  expect(eventsOfKind(w, 'limit.wake').map(e => e.outcome)).toEqual(['unreached'])
  w.live.skew = 3_600_000 // set back; the retry was due 30 s after the failed wake
  for (let i = 0; i < 12 && eventsOfKind(w, 'limit.wake').length < 2; i++) await w.clock.advance(5_000)
  expect(eventsOfKind(w, 'limit.wake').map(e => e.outcome)).toEqual(['unreached', 'unreached'])
})

test('a clock set back an hour: a transcript that moved on is read again within 30 s, not after the set-back', { mockedBudgetMs: 3 * 60_000 }, async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads() }, { agents: [AGENTS[0], WORKING_W3] })
  w.live.transcript = `${limitLine(NOW - 60_000, NOW + 3_600_000)}\n` // reset far off: shown, not woken
  await $.session.start(START)
  await w.clock.advance(31_000)
  let ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'row-worker-3' }))[0]?.text).toContain('usage limit')
  await ui.unmount()
  w.live.skew = 3_600_000
  await w.clock.advance(5_000) // the pane sees the set-back
  w.live.transcript += `${answerLine('ไปต่อ', await w.clock.now())}\n`
  await w.clock.advance(35_000)
  ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'row-worker-3' }))[0]?.text).not.toContain('usage limit')
  await ui.unmount()
})

// #988 item 2: a bad limitWakeAtOnce, or a broker.json that does not parse, used to give the default 2 with no word. The
// owner is told once per distinct problem; the wake still goes with the default.
for (const [what, text, why] of [
  ['a string', JSON.stringify({ version: 1, limitWakeAtOnce: '5' }), 'limitWakeAtOnce'],
  ['out of range', JSON.stringify({ version: 1, limitWakeAtOnce: 50 }), 'limitWakeAtOnce'],
  ['not whole', JSON.stringify({ version: 1, limitWakeAtOnce: 2.5 }), 'limitWakeAtOnce'],
  ['a file that does not parse', '{"version": 1, "limitWakeAtOnce": 3', 'broker.json'],
] as const) test(`a limitWakeAtOnce that is ${what} says so once and the default 2 still wakes`, async ($, on) => {
  const { w, woken } = await limitWorld($, on, ['worker-3', 'worker-4', 'worker-5'], { [`${DATA}/broker.json`]: { text, mtimeMs: OLD } })
  for (let i = 0; i < 10 && woken().length < 2; i++) await w.clock.advance(1_000)
  expect(woken()).toEqual(['worker-3', 'worker-4'])
  for (let i = 0; i < 45 && woken().length < 3; i++) await w.clock.advance(1_000)
  expect(woken()).toHaveLength(3) // read again for the second batch: still told once
  const told = w.toasts.filter(t => t.includes('limitWakeAtOnce') || t.includes('broker.json'))
  expect(told).toHaveLength(1)
  expect(told[0]).toContain(why)
})

test('a good or missing limitWakeAtOnce says nothing', async ($, on) => {
  const { w, woken } = await limitWorld($, on, ['worker-3', 'worker-4'], { [`${DATA}/broker.json`]: { text: JSON.stringify({ version: 1, limitWakeAtOnce: 1 }), mtimeMs: OLD } })
  for (let i = 0; i < 40 && woken().length < 2; i++) await w.clock.advance(1_000)
  expect(w.toasts.filter(t => t.includes('limitWakeAtOnce'))).toEqual([])
})

// #1037 item 3: the stall pass read its slow signals at most every RECHECK_MS from the time stored with them; after a
// clock set back an hour those times were an hour ahead, so a stalled worker that moved again kept its mark (and a wait of
// its own kept its hold) until the clock caught up. They run from the new time, as the limit pass's do.
test('a clock set back an hour: a stalled worker that moves again loses its mark within about 30 s, not after the set-back', { mockedBudgetMs: 3 * 60_000 }, async ($, on) => {
  const w = world(on, stale({ [`${DATA}/broker.json`]: { text: JSON.stringify({ version: 1, stallMinutes: 5 }), mtimeMs: OLD } }))
  await $.session.start(START)
  await w.clock.advance(1_000)
  let ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).toContain('ค้าง')
  await ui.unmount()
  w.live.skew = 3_600_000 // set back; the stall pass has read its slow signals just before
  await w.clock.advance(5_000)
  w.files['/work/shop-demo-web-workers/worker-3/.git/refs/heads/feat/worker-3'] = { text: 'abc\n', mtimeMs: NOW - 60_000 } // its branch head moves
  await w.clock.advance(40_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).not.toContain('ค้าง')
  await ui.unmount()
})
