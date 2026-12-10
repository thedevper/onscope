import { expect } from 'claude-code/testing'
import realShell from '../fixtures/real/session-shell'
import { type Files, textOf, AGENTS, ASK_PUSH, BG_WORKERS, BUSY_W3, CLAUDE_BIN, CLONE, CONFIG, DATA, IDLE_W3, NOW, OLD, START, asking, asks, eventsOfKind, journal, limitLine, pane, stallToasts, psLine, test, texts, thread, threads, woke, workers, world } from './helpers/master-pane-world'

const SHELL_W3 = { ...AGENTS[1]!, status: realShell.agents.status, state: realShell.agents.state }
const sessionFile = (status: string, pid = AGENTS[1]!.pid) => ({ [`${CONFIG}/sessions/${pid}.json`]: { text: JSON.stringify({ ...realShell.session, pid, sessionId: 'sess-w3', status }), mtimeMs: NOW } })
const STALL_1 = { [`${DATA}/broker.json`]: { text: JSON.stringify({ version: 1, stallMinutes: 1 }), mtimeMs: OLD } }
const SH = "/bin/zsh -c source /Users/owner/.claude/shell-snapshots/snapshot-zsh-1.sh && eval 'sleep 900'"

// #760: the hung look (ps, lsof, a stat of each output file, each up to 5 s) ran awaited inside the poll tick, so a
// slow look held every later step and every later tick (until TICK_STUCK_MS). With a stat held, ticks go on: each
// reads workers.json again.
test('a slow hung look does not hold the poll tick', async ($, on) => {
  const out = '/private/tmp/claude-501/-work-demo/sess-w3/tasks/b1.output'
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH), ...sessionFile('shell'), ...STALL_1, [out]: { text: 'waiting\n', mtimeMs: NOW - 60_000 } }, { agents: [AGENTS[0], SHELL_W3] })
  w.live.tree = [psLine(12, 1, 12, 'claude bg-spare --bg-spare /tmp/x.sock'), psLine(30001, 12, 30001, SH)].join('\n')
  w.live.outs = { 30001: out }
  let stats = 0
  let release = () => {}
  w.live.onStat = (path) => (path === out ? (stats++, new Promise<void>(r => (release = r))) : Promise.resolve())
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  await w.clock.advance(5_000)
  expect(stats).toBe(1)
  const regReads = () => w.reads.filter(p => p === `${DATA}/workers.json`).length
  const before = regReads()
  await w.clock.advance(10_000)
  const after = regReads()
  release()
  expect(after).toBeGreaterThan(before)
  expect(stats).toBe(1) // the held look is not started again beside itself
  await ui.unmount()
})

// #866 (#926 item): a look whose stat never answers is not waited for for ever: once it has run HUNG_STUCK_MS (5 min) the
// next look takes over, and the old one, should it resume, writes nothing.
test('a look whose stat never answers is taken over after 5 minutes, not before, and the old one then writes nothing', { mockedBudgetMs: 9 * 60_000 }, async ($, on) => {
  const out = '/private/tmp/claude-501/-work-demo/sess-w3/tasks/b1.output'
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH), ...sessionFile('shell'), ...STALL_1, [out]: { text: 'waiting\n', mtimeMs: NOW - 60_000 } }, { agents: [AGENTS[0], SHELL_W3] })
  w.live.tree = [psLine(12, 1, 12, 'claude bg-spare --bg-spare /tmp/x.sock'), psLine(30001, 12, 30001, SH)].join('\n')
  w.live.outs = { 30001: out }
  let stats = 0
  const held: (() => void)[] = []
  w.live.onStat = (path) => (path === out ? (stats++, stats === 1 ? new Promise<void>(r => held.push(r)) : Promise.resolve()) : Promise.resolve())
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  await w.clock.advance(5_000)
  expect(stats).toBe(1)
  for (let i = 0; i < 4; i++) await w.clock.advance(60_000) // 4 minutes: the look still runs, no second one beside it
  expect(stats).toBe(1)
  for (let i = 0; i < 3 && stats < 2; i++) await w.clock.advance(60_000) // past 5 minutes: taken over
  expect(stats).toBe(2)
  const seen = eventsOfKind(w, 'shell.hung').length
  held[0]!() // the first look resumes late: it is no longer the worker's look
  await w.clock.advance(1_000)
  expect(eventsOfKind(w, 'shell.hung')).toHaveLength(seen)
  await ui.unmount()
})

// #820: the "used" check of a withdrawn press counts only this worker's pane-press record of this question since the
// press; another worker's, another question's, a typed one, one with no question and a malformed line are not used.
const PRESSES = `${DATA}/pane-presses.jsonl`
const pressLines = (w: { files: Files }) => (textOf(w.files[PRESSES]) ?? '').split('\n').filter(Boolean).map(l => JSON.parse(l))
const record = (o: Record<string, unknown>) => JSON.stringify({ at: new Date(NOW + 1_000).toISOString(), worker: 'worker-3', id: 'a-00000000', kind: 'question', what: ASK_PUSH, decision: 'deny', choice: 'ไม่ push', by: 'owner', via: 'pane', promptSource: 'pane-press', ...o })
const usedToast = (w: { toasts: string[] }) => w.toasts.some(t => /worker-3 ใช้คำตอบ .* ไปแล้ว/.test(t))

for (const [what, lines] of [
  ["another worker's record", [record({ worker: 'worker-2' })]],
  ["another question's record", [record({ what: '[อนุมัติ] merge PR #9? [yes | no]' })]],
  ['a typed record', [record({ promptSource: 'typed' })]],
  ['a record with no question', [record({ what: undefined })]],
  ['malformed lines', ['{"worker": "worker-3", "promptSource": "pane-press"', 'not json', 'null']],
] as const)
  test(`#820: withdrawing a held press with only ${what} in approvals.jsonl says nothing was used`, async ($, on) => {
    const files: Record<string, { text: string; mtimeMs: number }> = { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }
    const w = world(on, files, { agents: [AGENTS[0], BUSY_W3] })
    await $.session.start(START)
    const ui = await $.ui.mount(pane('terminal'))
    await ui.press({ key: 'ans-worker-3-1' })
    files[`${DATA}/approvals.jsonl`] = { text: `${lines.join('\n')}\n`, mtimeMs: NOW + 1_000 }
    await ui.press({ key: 'unqueue-worker-3' })
    expect(usedToast(w)).toBe(false)
    expect(w.toasts.some(t => /ตรวจไม่ได้/.test(t))).toBe(false)
    await ui.unmount()
  })

// #820 item 7: an approvals.jsonl that exists but cannot be read is not "not used": the owner is told it could not be checked.
test('#820: withdrawing a held press while approvals.jsonl cannot be read says it could not be checked', async ($, on) => {
  const files: Record<string, object> = { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }
  const w = world(on, files as never, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  files[`${DATA}/approvals.jsonl`] = { unreadable: true, mtimeMs: NOW + 1_000 }
  await ui.press({ key: 'unqueue-worker-3' })
  expect(usedToast(w)).toBe(false)
  expect(w.toasts.some(t => /ตรวจไม่ได้ว่า worker-3 รับคำตอบ/.test(t))).toBe(true)
  await ui.unmount()
})

// #820 item 5: a plain answer (no [อนุมัติ]) to a busy worker is no press: nothing goes to pane-presses.jsonl.
test('#820: a plain answer to a busy worker writes no press line', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking('push main now? [push | wait]') }, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  await w.clock.advance(5_000)
  expect(pressLines(w)).toEqual([])
  await ui.unmount()
})

// #820 item 3: a held press whose question left the thread (pruneAnswers, its s.queued clause) gets its withdraw line.
test('#820: a held press whose question left the thread gets its withdraw line', async ($, on) => {
  const files: Record<string, { text: string; mtimeMs: number }> = { ...BG_WORKERS(), ...CLAUDE_BIN, ...asks({ checkout: [ASK_PUSH, 1, [1]] }) }
  const w = world(on, files, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  await w.clock.advance(5_000)
  Object.assign(files, asks({ checkout: ['', 1, []] }))
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  expect(pressLines(w).map(l => [l.choice ?? null, l.withdrawn ?? false])).toEqual([['push', false], [null, true]])
  await ui.unmount()
})

// #820 item 2: a set held with one approval and one plain question; a record with no question matches no row of it,
// not the plain row (which has no question to match either).
test('#820: a record with no question is not the plain row of a held set being used', async ($, on) => {
  const Q1 = '[อนุมัติ] push main? [yes | no]'
  const Q2 = 'keep the old route? [yes | no]'
  const files: Record<string, { text: string; mtimeMs: number }> = { ...BG_WORKERS(), ...CLAUDE_BIN, ...asks({ checkout: [`${Q1} ;; ${Q2}`, 1, [1, 1]] }) }
  const w = world(on, files, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  await ui.press({ key: 'ans-worker-3-1-0' })
  expect(pressLines(w).map(l => l.what)).toEqual([Q1])
  files[`${DATA}/approvals.jsonl`] = { text: `${record({ what: undefined })}\n`, mtimeMs: NOW + 1_000 }
  await ui.press({ key: 'unqueue-worker-3' })
  expect(pressLines(w).at(-1)).toMatchObject({ what: Q1, withdrawn: true })
  expect(usedToast(w)).toBe(false)
  await ui.unmount()
})

// #820 item 3, the other side of the prune's s.queued clause: a press already sent is not withdrawn when its question
// leaves the thread (the worker answered it).
test('#820: a sent press whose question left the thread gets no withdraw line', async ($, on) => {
  const files: Record<string, { text: string; mtimeMs: number }> = { ...BG_WORKERS(), ...CLAUDE_BIN, ...asks({ checkout: [ASK_PUSH, 1, [1]] }) }
  const w = world(on, files, { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  await w.clock.advance(5_000)
  Object.assign(files, asks({ checkout: ['', 1, []] }))
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  expect(pressLines(w).filter(l => l.withdrawn)).toEqual([])
  await ui.unmount()
})

// #844 item 1: the loose side passes held = false. A done thread no worker holds, its session live (so the first
// rule does not hide it), keeps its review item hidden when the pane never saw it turn done; treated as held, it showed.
test('#844: a review item of a done loose thread whose session runs stays hidden when its turn to done is unknown', async ($, on) => {
  const loose = { pid: 13, id: 'a3', cwd: '/work/shop-demo-api', kind: 'interactive', startedAt: NOW - 600_000, sessionId: 'sess-loose', name: 'side-task', status: 'idle', state: 'done' }
  const old = thread('thread:old', 'old work', '[รีวิว] keep the old bucket? [keep (แนะนำ) | delete]').replace('session: sess-x', 'session: sess-loose').replace(/^status: .*$/m, 'status: done')
  world(on, { ...workers(), ...threads(), [`${DATA}/domains/shop-demo/threads/old.md`]: { text: old, mtimeMs: NOW - 60_000 } }, { agents: [...AGENTS, loose] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const all = (await ui.findAll({})).map(n => n.text).join('\n')
  expect(all).not.toContain('keep the old bucket?')
  await ui.unmount()
})

// #778 (#771 review): the check-ignore answers were kept for good, so a tmp/ path later un-ignored (or force-added)
// stayed hidden from the ON SCOPE strip. An answer is kept IGNORED_TTL_MS (10 min), then git is asked again.
test('ON SCOPE strip: a tmp/ path git no longer ignores shows again after the kept answer expires', { mockedBudgetMs: 15 * 60_000 }, async ($, on) => {
  const w = world(on, {
    ...workers([{ name: 'worker-2', kind: 'bg', session: 'sess-w2', repo: 'shop-demo-api', worktree: CLONE, owns: 'handlers/refunds/**', thread: 'thread:refund-flow', started: new Date(NOW - 600_000).toISOString() }]),
    ...threads(),
    ...journal('sess-w2', [`10:01 edit    ${CLONE}/handlers/refunds/approve.go`, `10:02 edit    ${CLONE}/tmp/pr.md`]),
  })
  let ignored = true
  w.live.checkIgnore = paths => (ignored ? { exitCode: 0, stdout: paths.map(p => `${p}\0`).join(''), stderr: '' } : { exitCode: 1, stdout: '', stderr: '' })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  const strip = async () => (await ui.findAll({ key: 'onscope-strip' }))[0]?.text ?? ''
  expect(await strip()).not.toMatch(/tmp\/pr\.md/)
  ignored = false
  await w.clock.advance(60_000)
  await ui.unmount()
  ui = await $.ui.mount(pane('terminal'))
  expect(await strip()).not.toMatch(/tmp\/pr\.md/) // kept: git not asked again within the TTL
  await w.clock.advance(10 * 60_000)
  await ui.unmount()
  ui = await $.ui.mount(pane('terminal'))
  expect(await strip()).toMatch(/นอก owns: tmp\/pr\.md/)
  await ui.unmount()
})

// #820 (#866 item 5, the dropQueued exists check): no approvals.jsonl at all (nothing recorded yet) is "not used", never "could not check": the read fails, and the
// file is looked for before the owner is told it could not be checked.
test('#820: withdrawing a held press with no approvals.jsonl says neither used nor could not check', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  await ui.press({ key: 'unqueue-worker-3' })
  expect(usedToast(w)).toBe(false)
  expect(w.toasts.some(t => /ตรวจไม่ได้/.test(t))).toBe(false)
  await ui.unmount()
})

// #743: after a usage limit the owner logged in to another account in the master; the background workers kept the old
// login (a session reads its credential at its start), so each wake hit the same limit. The pane reads the account
// (oauthAccount.accountUuid in <config>/.claude.json): a worker that stopped at the limit before the account changed
// says it needs a respawn, waits on the owner, and is not woken after the reset.
test('#743: after the account changes, a worker stopped at the limit on the old login says respawn and is not woken', { mockedBudgetMs: 6 * 60_000 }, async ($, on) => {
  const ACCOUNT = `${CONFIG}/.claude.json`
  const account = (uuid: string, at: number) => ({ text: JSON.stringify({ numStartups: 3, oauthAccount: { accountUuid: uuid, displayName: 'someone' } }), mtimeMs: at })
  const files: Record<string, { text: string; mtimeMs: number }> = { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), ...STALL_1, [ACCOUNT]: account('acct-1', NOW - 600_000) }
  const w = world(on, files, { agents: [AGENTS[0], IDLE_W3] })
  const reset = NOW + 120_000
  w.live.transcript = `${limitLine(NOW - 60_000, reset)}\n`
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'row-worker-3' }))[0]?.text).toContain('จะปลุกเองหลังรีเซ็ต')
  await ui.unmount()
  await w.clock.advance(2_000) // the first look reads acct-1: no change
  expect(eventsOfKind(w, 'account.changed')).toHaveLength(0)
  files[ACCOUNT] = account('acct-2', NOW + 30_000)
  await w.clock.advance(61_000)
  expect(eventsOfKind(w, 'account.changed')).toHaveLength(1)
  // #866: the account and the change's time (the file's write) are kept for the next load.
  expect(w.store.get('masterPaneAccount')).toEqual({ uuid: 'acct-2', changedAt: NOW + 30_000 })
  ui = await $.ui.mount(pane('terminal'))
  const row = (await ui.findAll({ key: 'row-worker-3' }))[0]?.text ?? ''
  expect(row).toContain('บัญชีเปลี่ยนแล้ว')
  expect(row).toContain('claude respawn sess-w3')
  // #866: only the owner can respawn it, so its row counts in รอคุณ though it asks nothing (worker-2, at the same limit
  // through the world's one transcript, is the other).
  expect((await texts(ui)).replace(/\s+/g, ' ')).toContain('รอคุณ 2')
  await ui.unmount()
  await w.clock.advance(reset + 3 * 60_000 - (await w.clock.now()))
  expect(w.sends).toEqual([])
  expect(woke(w)).toEqual([])
  expect(stallToasts(w)).toEqual([]) // it waits on the owner: no stall raised past the 1-minute stall limit
})

// The look-alike (the first test's first read is no change either): a worker stopped after the change is woken as before.
test('#743: a worker stopped at the limit after the account changed is woken after its reset', { mockedBudgetMs: 6 * 60_000 }, async ($, on) => {
  const ACCOUNT = `${CONFIG}/.claude.json`
  const files: Record<string, { text: string; mtimeMs: number }> = { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), [ACCOUNT]: { text: JSON.stringify({ oauthAccount: { accountUuid: 'acct-2' } }), mtimeMs: NOW } }
  const w = world(on, files, { agents: [AGENTS[0], IDLE_W3] })
  w.store.set('masterPaneAccount', { uuid: 'acct-2', changedAt: NOW - 3_600_000 })
  const reset = NOW + 60_000
  w.live.transcript = `${limitLine(NOW - 60_000, reset)}\n`
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const row = (await ui.findAll({ key: 'row-worker-3' }))[0]?.text ?? ''
  expect(row).toContain('จะปลุกเองหลังรีเซ็ต')
  expect(row).not.toContain('บัญชีเปลี่ยน')
  await ui.unmount()
  await w.clock.advance(reset + 90_000 - (await w.clock.now()))
  expect(woke(w).length + w.sends.length).toBe(1)
})

// Review: the login is the process's, not the stop's. A worker whose process started before the change and hits the
// limit after it is still on the old login; the respawn names the session it is listed live under.
test('#743: a worker started before the account change that hits the limit after it says respawn its live session', { mockedBudgetMs: 6 * 60_000 }, async ($, on) => {
  const files: Record<string, { text: string; mtimeMs: number }> = { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), [`${CONFIG}/.claude.json`]: { text: JSON.stringify({ oauthAccount: { accountUuid: 'acct-2' } }), mtimeMs: NOW } }
  const moved = { ...IDLE_W3, sessionId: 'sess-w3-live', startedAt: NOW - 7_200_000 }
  const w = world(on, files, { agents: [AGENTS[0], moved] })
  w.store.set('masterPaneAccount', { uuid: 'acct-2', changedAt: NOW - 3_600_000 })
  w.live.transcript = `${limitLine(NOW - 60_000, NOW + 60_000)}\n`
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const row = (await ui.findAll({ key: 'row-worker-3' }))[0]?.text ?? ''
  expect(row).toContain('บัญชีเปลี่ยนแล้ว')
  expect(row).toContain('claude respawn sess-w3-live')
  await ui.unmount()
})

// Review (Gemini): the account is read each minute, stop or not, so the change's time is known when a stop comes later.
// A worker whose process started after the change and then hits the limit is on the new login: it is woken, as usual.
// #866: the change is dated by the file's write (NOW + 30 s), not by the look that noticed it a minute later: a worker
// started in between (NOW + 45 s) is on the new login.
for (const [when, startedAt] of [['after the look that saw it', NOW + 120_000], ['between the login and the look that saw it', NOW + 45_000]] as const)
test(`#743: an account change seen with no worker at the limit dates it; a worker started ${when} is not told to respawn`, { mockedBudgetMs: 8 * 60_000 }, async ($, on) => {
  const ACCOUNT = `${CONFIG}/.claude.json`
  const files: Record<string, { text: string; mtimeMs: number }> = { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), [ACCOUNT]: { text: JSON.stringify({ oauthAccount: { accountUuid: 'acct-1' } }), mtimeMs: NOW - 600_000 } }
  const fresh = { ...IDLE_W3, startedAt } // started after the /login below
  const w = world(on, files, { agents: [AGENTS[0], fresh] })
  w.store.set('masterPaneAccount', { uuid: 'acct-1', changedAt: NOW - 86_400_000 })
  await $.session.start(START)
  await w.clock.advance(2_000)
  files[ACCOUNT] = { text: JSON.stringify({ oauthAccount: { accountUuid: 'acct-2' } }), mtimeMs: NOW + 30_000 }
  await w.clock.advance(61_000)
  expect(eventsOfKind(w, 'account.changed')).toHaveLength(1)
  await w.clock.advance(180_000)
  const t = await w.clock.now()
  w.live.transcript = `${limitLine(t - 10_000, t + 60_000)}\n`
  await w.clock.advance(61_000)
  const ui = await $.ui.mount(pane('terminal'))
  const row = (await ui.findAll({ key: 'row-worker-3' }))[0]?.text ?? ''
  expect(row).toContain('จะปลุกเองหลังรีเซ็ต')
  expect(row).not.toContain('บัญชีเปลี่ยน')
  await ui.unmount()
})
